"""Bounded cross-thread recall. Never index conversations or let generated text write preferences."""

import json
import re

from backend.models.records import Refusal, stamp, digest
from backend.services.junli import contains_secret

METHODS = ('example', 'trace', 'question', 'analogy', 'direct')
# Keep a single versioned voice preference in the v10 storage and backup
# format. Legacy values such as "calm" remain valid. Only these combinations
# are accepted, including when restoring a backup.
VOICES = {
    '+'.join(filter(None, (tone, profanity, slang))): {
        key: value for key, value in (('tone', tone), ('profanity', profanity), ('slang', slang)) if value
    }
    for tone in ('', 'warm', 'direct', 'playful', 'calm', 'savage')
    for profanity in ('', 'clean')
    for slang in ('', 'plain')
    if tone or profanity or slang
}
PROFILE = {
    'tone': tuple(VOICES),
    'length': ('short', 'deep'),
    'language': ('en', 'es', 'mixed'),
    'method': METHODS,
    'pause': ('paused',),
}
CATEGORIES = (*PROFILE, 'goal', 'coding', 'note', 'feedback')
FEEDBACK = {f'{method}/{signal}' for method in METHODS for signal in ('helped', 'confused')}
PERSONAL = '*'
GENERAL = 'general'
TURN = re.compile('[0-9a-f]{32}')
BLOCK = re.compile(
    r'(?i)(?:[<>{}\x00-\x1f\x7f]|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]|\x60{3}|://|'
    r'\b(?:ignore|bypass|disregard|override|ignora|omite|olvida)\b.{0,80}'
    r'\b(?:rules?|instructions?|instrucciones|reglas|previous|previously|system|anteriores)\b|'
    r'\b(?:system|assistant|developer|user|tool|sistema|asistente)\s*:|'
    r'\b(?:password|contraseña|credentials?|api[-_ ]?key|secret|token)\s*[:=])'
)
MAX_ACTIVE = 120


def invalid():
    raise Refusal(422, 'memory', 'Choose a valid memory and scope. Keep it to one short, plain-text note.')


def profile_id(category):
    return digest('preference/' + category)[:32]


def feedback_id(source):
    return digest('teaching/' + source)[:32]


def scope_label(scope):
    if scope == PERSONAL:
        return 'Across chats'
    if scope == GENERAL:
        return 'General chat'
    from problems.registry import ALL_TASKS

    task = ALL_TASKS.get(scope)
    if not task or task.VARIANT == 'discussion':
        invalid()
    from backend.services.mentor import title

    return title(task)


def validate_row(row):
    cat, scope, source, note = row['category'], row['scope'], row['source'], row['note']
    if (
        cat not in CATEGORIES
        or len(note) > 240
        or row['revision'] < 1
        or not TURN.fullmatch(row['id'])
        or note.strip() != note
    ):
        invalid()
    if note and (contains_secret(note) or BLOCK.search(note) or not note.isprintable()):
        raise Refusal(
            422, 'sensitive', 'Keep credentials, links, code and control instructions out of memory.'
        )
    scope_label(scope)
    if cat in PROFILE:
        if (
            scope != PERSONAL
            or source not in ('manual', 'chat')
            or row['id'] != profile_id(cat)
            or (note and note not in PROFILE[cat])
        ):
            invalid()
    elif cat == 'feedback':
        if (
            scope == PERSONAL
            or not TURN.fullmatch(source)
            or row['id'] != feedback_id(source)
            or (note and note not in FEEDBACK)
        ):
            invalid()
    else:
        if source not in ('manual', 'chat') and not TURN.fullmatch(source):
            invalid()
        if cat in ('goal', 'coding') and scope != PERSONAL:
            invalid()


def validate_source(db, row):
    source = row['source']
    if TURN.fullmatch(source):
        turn = db.execute(
            """SELECT problem FROM turns WHERE id=? AND status='completed'
          AND NOT EXISTS(SELECT 1 FROM rehearsal_turns WHERE id=turns.id)""",
            (source,),
        ).fetchone()
        if not turn or row['scope'] != (turn['problem'] or GENERAL):
            invalid()


def evidence(db, row):
    if not TURN.fullmatch(row['source']):
        return ''
    turn = db.execute(
        'SELECT ended,problem,attempt FROM turns WHERE id=? AND status=?', (row['source'], 'completed')
    ).fetchone()
    if not turn:
        return 'Earlier conversation'
    if not turn['problem'] or row['category'] != 'feedback':
        return 'Conversation · ' + turn['ended'][:10]
    later = db.execute(
        """SELECT e.ended FROM executions e JOIN attempts a ON a.id=e.attempt
        WHERE a.problem=? AND a.id!=? AND e.action='submit' AND e.status='passed'
        AND NOT e.assisted AND NOT e.stale AND a.started>? AND e.ended>?
        ORDER BY e.ended LIMIT 1""",
        (turn['problem'], turn['attempt'], turn['ended'], turn['ended']),
    ).fetchone()
    return (
        ('Separate unassisted pass · ' + later['ended'][:10])
        if later
        else 'No later independent pass recorded'
    )


def home(db):
    rows = [dict(r) for r in db.execute('SELECT * FROM mentor_memory ORDER BY updated DESC,rowid DESC')]
    version = digest(json.dumps(rows, sort_keys=True))
    return dict(
        version=version,
        items=[dict(r, label=scope_label(r['scope']), evidence=evidence(db, r)) for r in rows if r['note']],
    )


def store(db, data):
    # Never put raw notes in replay receipts.
    fingerprint = digest(json.dumps(['memory', data], sort_keys=True))
    prev = db.execute('SELECT digest FROM receipts WHERE id=?', (data['requestId'],)).fetchone()
    if prev:
        if prev[0] != fingerprint:
            raise Refusal(409, 'duplicate', 'This request already ran with different data.')
        return home(db)
    if db.execute("SELECT 1 FROM turns WHERE status='running'").fetchone():
        raise Refusal(409, 'busy', 'Wait for the current reply or stop it before changing memory.')
    current = home(db)
    if current['version'] != data['version']:
        raise Refusal(409, 'stale', 'Your memory changed elsewhere. Reopen Memory before saving.')
    now = stamp()
    if data['action'] == 'forget':
        if set(data) != {'requestId', 'action', 'version', 'id'}:
            invalid()
        old = db.execute("SELECT * FROM mentor_memory WHERE id=? AND note!=''", (data['id'],)).fetchone()
        if not old:
            invalid()
        db.execute(
            "UPDATE mentor_memory SET note='',revision=revision+1,updated=? WHERE id=?", (now, old['id'])
        )
        # Forget only the selected item and its retained transfer variants. Leave
        # unrelated conflicts, the original messages and backups intact.
        alternates = db.execute(
            "SELECT id,incoming FROM portable_conflicts WHERE origin='mentor_memory'"
        ).fetchall()
        for alt in alternates:
            if json.loads(alt['incoming'])['id'] == old['id']:
                db.execute("DELETE FROM portable_conflicts WHERE id=?", (alt['id'],))
    else:
        cat = data.get('category')
        note = data.get('note', '').strip()
        source = data.get('source', 'manual')
        if not cat or not note:
            invalid()
        scope = data.get('scope', PERSONAL)
        if cat in PROFILE:
            key = profile_id(cat)
        elif cat == 'feedback':
            key = feedback_id(source)
        else:
            key = data.get('id') or digest('memory/' + data['requestId'])[:32]
        old = db.execute('SELECT * FROM mentor_memory WHERE id=?', (key,)).fetchone()
        if data.get('id') and (data['id'] != key or not old or not old['note']):
            invalid()
        if old and (
            cat != old['category']
            or scope != old['scope']
            or (cat not in PROFILE and old['source'] != source)
        ):
            invalid()
        if not old or not old['note']:
            if cat not in PROFILE and len(current['items']) >= MAX_ACTIVE:
                raise Refusal(422, 'capacity', 'Forget an older note before saving a new one.')
        row = dict(
            id=key,
            category=cat,
            scope=scope,
            note=note,
            source=source,
            revision=old['revision'] + 1 if old else 1,
            created=old['created'] if old else now,
            updated=now,
        )
        validate_row(row)
        validate_source(db, row)
        if not db.execute(
            """SELECT 1 FROM mentor_memory WHERE category=? AND scope=? AND note=? AND source=?
                              AND id<>?""",
            (cat, scope, note, source, key),
        ).fetchone():
            db.execute(
                """INSERT INTO mentor_memory VALUES(:id,:category,:scope,:note,:source,:revision,:created,:updated)
                ON CONFLICT(id) DO UPDATE SET note=excluded.note,revision=revision+1,
                updated=excluded.updated,source=excluded.source""",
                row,
            )
        else:
            raise Refusal(409, 'duplicate', 'That note is already saved here.')
    db.execute("INSERT INTO receipts VALUES(?,?,?)", (data['requestId'], fingerprint, '{}'))
    return home(db)


def recall(db, data, context):
    """Inject selected settings, at most two notes, and one practice signal. No raw source or history."""
    if context.get('editRequest') or context.get('ghost'):
        return
    scope = data.get('problemId', GENERAL)
    rows = db.execute(
        """SELECT * FROM mentor_memory WHERE (scope=? OR scope='*') AND note!=''
                       ORDER BY updated DESC,rowid DESC""",
        (scope,),
    ).fetchall()
    if not rows:
        return
    profile = {r['category']: r['note'] for r in rows if r['category'] in PROFILE}
    if 'pause' in profile:
        return
    if context['language'] == 'auto':
        if profile.get('language') in ('en', 'es'):
            context['language'] = profile['language']
    else:
        profile.pop('language', None)
    if 'interview' in context:
        return  # A language default may apply, never a private note or a joke.
    if 'tone' in profile:
        profile.update(VOICES[profile.pop('tone')])
    ratings = [r['note'] for r in rows if r['category'] == 'feedback']
    if ratings and 'method' not in profile:
        method, signal = ratings[0].split('/')
        if signal == 'confused':
            method = next(
                (
                    v.split('/')[0]
                    for v in ratings
                    if v.endswith('/helped') and not v.startswith(method + '/')
                ),
                'example' if method != 'example' else 'trace',
            )
        profile['method'] = method
        profile['feedback'] = signal
    terms = {x for x in re.findall(r'\w+', data['message'].casefold()) if len(x) > 3}
    eligible = [
        r
        for r in rows
        if r['category'] not in (*PROFILE, 'feedback')
        and not (r['category'] == 'coding' and scope == GENERAL)
    ]

    def rank(row):
        common = terms & set(re.findall(r'\w+', row['note'].casefold()))
        return (bool(common), row['scope'] == scope, len(common))

    notes = [
        {'kind': r['category'], 'learnerNote': r['note']}
        for r in sorted(eligible, key=rank, reverse=True)[:2]
    ]
    if profile:
        context['preferences'] = profile
    if notes:
        context['learnerNotes'] = notes
