"""Versioned, data-only Practice transfers. Caller owns the immediate transaction.

An export excludes launch credentials, transport receipts and derived catalog
content. No column names, queries, grading code or DDL come from an input file.
The checksum detects accidental edits. It is not proof of authorship.
"""
from contextlib import closing
from datetime import datetime
import json
import re
import sqlite3

from backend.database.practice import STEPS
from backend.models.records import Refusal, digest, selection_length, stamp
from backend.repositories.practice import Study
from problems.registry import ALL_TASKS as TASKS, installed


FORMAT = 'prometheus-practice'
VERSION = 1
SCHEMA = 10
MENTOR_TABLES = ('rehearsals','rehearsal_turns','mentor_visits')
SESSION_TABLE = 'study_sessions'
ENDED = ('completed', 'abandoned')
# Foreign-key order. The first field is the row ID except on assistance.
COLUMNS = {
    'progress': 'problem flagged rating known_since',
    'attempts': 'id problem version variant started starter_hash closed',
    'drafts': 'id attempt revision hash code anchor head saved',
    'assistance': 'attempt revision reason created',
    'executions': 'id attempt revision hash code assisted stale action fixture runtime status created ended results message retry',
    'conversations': 'id title language updated active',
    'turns': 'id thread label problem attempt revision hash model question answer status error created ended',
    'retries': 'attempt started ended outcome',
    'saved_solutions': 'id attempt revision hash code name assisted passed_run created',
    'complexity_answers': 'id attempt revision hash code time space explanation created',
    'review_decisions': 'id problem action note recommendation support created',
    'junli_records': 'id identity problem source kind label status created detail code imported evidence',
    SESSION_TABLE: 'id mode status created updated revision body',
    'rehearsals': 'id card stage answer followup rating revision assisted updated',
    'rehearsal_turns': 'id rehearsal revision',
    'mentor_visits': 'id attempt revision target created ended',
    'mentor_memory': 'id category scope note source revision created updated',
    'portable_conflicts': 'id origin reason incoming created',
}
FIELDS = {name: names.split() for name, names in COLUMNS.items()}
CONFLICTS = 'portable_conflicts'
REASONS = {
    'progress': 'Different rating. Your local rating was kept.',
    'drafts': 'Different draft. Your open editor was kept.',
    'conversations': 'The local conversation settings were kept.',
    SESSION_TABLE: 'A different plan or exam was saved separately. Local progress was kept.',
    'rehearsals': 'Different rehearsal responses. Your local answers were kept.',
    'mentor_memory': 'Different memory notes. The local note was kept.',
    'other': 'A record with the same identity had different data. The local version was kept.',
}
INTEGER = {'flagged', 'revision', 'anchor', 'head', 'assisted', 'stale', 'retry', 'active'}
DATES = {'started', 'closed', 'saved', 'created', 'ended', 'updated'}
HEX32 = re.compile('[a-f0-9]{32}')
HEX64 = re.compile('[a-f0-9]{64}')


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def _require(valid):
    if not valid:
        raise Refusal(422, 'backup', 'Invalid or incompatible Practice backup. No study records changed.')


def _idle(db):
    # Old transfer checkpoints are read-only, so never run a migration on them.
    version = db.execute('PRAGMA user_version').fetchone()[0]
    _require(version in (6, 7, 8, 9, SCHEMA))
    if version >= 7 and db.execute("""SELECT 1 FROM study_sessions
            WHERE mode<>'today' AND status NOT IN ('completed','abandoned')""").fetchone():
        raise Refusal(409, 'busy', 'Finish or exit the exam before transferring progress.')
    if (db.execute("SELECT 1 FROM retries WHERE ended IS NULL").fetchone() or
            db.execute("SELECT 1 FROM turns WHERE status='running'").fetchone() or
            db.execute("SELECT 1 FROM executions WHERE status='running'").fetchone()):
        raise Refusal(409, 'busy', 'Finish the independent retry, run or chat reply before transferring progress.')


def _read(db):
    version = db.execute('PRAGMA user_version').fetchone()[0]
    tables = {}
    for table, names in FIELDS.items():
        if ((version == 6 and table == SESSION_TABLE) or (version < 9 and table in MENTOR_TABLES)
                or (version < 10 and table == 'mentor_memory')):
            tables[table] = []
            continue
        columns = ','.join('NULL AS known_since' if version < 8 and name == 'known_since' else name for name in names)
        tables[table] = [dict(row) for row in db.execute(f"SELECT {columns} FROM {table} ORDER BY rowid")]
    return tables


def fingerprint(db):
    """Stable plan input. Ignore server-only receipts and export timestamps."""
    _idle(db)
    # An apply saves a recovery copy first. A copy that cannot pass the
    # credential check would be unusable through the Recovery screen.
    records = _read(db)
    _safe(records)
    return digest(_json(records))


def conflicts(db):
    return [dict(table=row['origin'], reason=REASONS.get(row['reason'], REASONS['other']), createdAt=row['created'])
            for row in db.execute("SELECT origin, reason, created FROM portable_conflicts ORDER BY rowid DESC LIMIT 20")]


def _safe(tables):
    from backend.services.junli import contains_secret
    def check(value):
        if isinstance(value, str) and contains_secret(value):
            raise Refusal(422, 'sensitive', 'Possible credential in study content. Review it before transfer.')

    def check_nested(value):
        # Scan the decoded strings too. Escaped quotes in a JSON string can
        # otherwise disguise a token in a draft or a written response.
        if isinstance(value, dict):
            for key, field in value.items():
                check(key)
                check_nested(field)
        elif isinstance(value, list):
            for field in value:
                check_nested(field)
        else:
            check(value)

    # Test individual strings before serializing, including content copied
    # into a message, source editor, execution result or personal note.
    for table, rows in tables.items():
        for row in rows:
            if table == SESSION_TABLE:
                check_nested(json.loads(row['body']))
            elif table == CONFLICTS and row['origin'] == SESSION_TABLE:
                check_nested(json.loads(json.loads(row['incoming'])['body']))
            for key, value in row.items():
                if key in {'code', 'detail', 'incoming', 'message', 'results', 'question', 'answer', 'followup',
                           'error', 'title', 'label', 'name', 'time', 'space', 'explanation', 'note'}:
                    check(value)


def export(db):
    _idle(db)
    tables = _read(db)
    _safe(tables)
    data = dict(format=FORMAT, version=VERSION, schema=SCHEMA, createdAt=stamp(), tables=tables)
    return dict(data, checksum=digest(_json(data)))


def _insert(db, table, rows):
    names = FIELDS[table]
    if table == 'progress' and db.execute('PRAGMA user_version').fetchone()[0] < 8:
        names = names[:-1]
    db.executemany(f"INSERT INTO {table} ({','.join(names)}) VALUES({','.join('?' for _ in names)})",
                   ([row[name] for name in names] for row in rows))


def _date(value):
    if type(value) is not str or len(value) > 40:
        return False
    parsed = datetime.fromisoformat(value)
    return parsed.tzinfo is not None and parsed.year < 9999


def _row(table, row):
    _require(type(row) is dict and row.keys() == set(FIELDS[table]))
    if table == 'junli_records':
        from backend.services.junli import validate_record
        _require(validate_record(row))
        return
    for name, value in row.items():
        if name in INTEGER:
            _require((value is None and table == 'turns' and name == 'revision') or
                     (type(value) is int and 0 <= value <= (2**53-1 if name in ('revision','anchor','head') else 1)))
        elif value is None:
            _require((table, name) in {('progress','rating'), ('progress','known_since'), ('attempts','closed'), ('saved_solutions','passed_run'),
                                       ('mentor_visits','ended'), ('turns','answer'), ('turns','attempt'), ('turns','problem'), ('turns','hash')})
        else:
            _require(type(value) is str)
            if name in DATES:
                _require(_date(value))
            elif name == 'id' and table in ('review_decisions', CONFLICTS) or name in ('hash', 'starter_hash'):
                _require(HEX64.fullmatch(value))
            elif name in ('id', 'attempt', 'thread', 'passed_run'):
                _require(HEX32.fullmatch(value))
            elif name == 'problem':
                _require(1 <= len(value) <= 128)
    if table in ('progress','attempts') and row['problem'].startswith('design1:'):
        _require(row['problem'] in TASKS)
    if table == 'mentor_memory':
        from backend.services.memory import validate_row
        validate_row(row)
    if table == 'rehearsals':
        from backend.api.interviews import cards, validate_stage
        _require(row['card'] in cards() and max(len(row['answer']),len(row['followup'])) <= 6000)
        validate_stage(row['stage'],row['answer'],row['followup'],row['rating'])
    if table == 'mentor_visits':
        _require(row['target'] in TASKS and (not row['ended'] or row['ended'] >= row['created']))
    if table == 'progress' and row['known_since'] is not None:
        _require(row['rating']=='known' and _date(row['known_since']))
    if 'code' in row:
        _require(len(row['code']) <= 65536 and row['hash'] == digest(row['code']))
    if table == SESSION_TABLE:
        # A portable exam can only be inspected as history. Loading a file
        # must never start or resume a protected assessment on this machine.
        _require(row['mode'] == 'today' or row['status'] in ENDED)
        from backend.services.sessions import validate_row
        validate_row(row)
    elif table == 'drafts':
        _require(max(row['anchor'], row['head']) <= selection_length(row['code']))
    elif table == 'attempts':
        task = TASKS.get(row['problem'])
        if task and row['version'] == task.VERSION:
            _require(row['variant'] == task.VARIANT and row['starter_hash'] == digest(task.STARTER))
    elif table == 'turns':
        _require(row['status'] != 'running' and 0 < len(row['question']) <= 6000)
        scope = [row[k] is None for k in ('problem', 'attempt', 'revision', 'hash')]
        _require(all(scope) or not any(scope))
    elif table == 'review_decisions':
        suggestion, support = json.loads(row['recommendation']), json.loads(row['support'])
        _require(type(suggestion) is dict and suggestion['id'] == row['id'] and
                 suggestion['problemId'] == row['problem'] and type(support) is list and
                 all(type(x) is str and HEX32.fullmatch(x) for x in support))
    elif table == CONFLICTS:
        _require(row['origin'] in FIELDS and row['origin'] != CONFLICTS and row['reason'] in REASONS)
        _require(row['id'] == digest(row['origin'] + row['incoming']))
        incoming = json.loads(row['incoming'])
        # v6/7 conflict IDs hash the original text. Validate with current
        # columns without rewriting those bytes or synthesizing a rating date.
        if row['origin'] == 'progress' and isinstance(incoming, dict):
            incoming.setdefault('known_since', None)
        _row(row['origin'], incoming)


def _verify_references(tables):
    """Reject edited result flags, wrong fixtures and cross-problem associations.

    A consistent historical submission remains historical. Nothing is rerun or
    granted a fresh pass on import.
    """
    from backend.schemas.practice import SCHEMAS, validate
    from backend.services.practice import grade, typed_equal
    owners = {a['id']: a for a in tables['attempts']}
    runs = {e['id']: e for e in tables['executions']}
    _require(set(owners) == {d['attempt'] for d in tables['drafts']})
    for row in tables['drafts']:
        if owners[row['attempt']]['variant'] == 'discussion':
            validate(SCHEMAS['InterviewDraft'], json.loads(row['code']))
            _require(row['anchor'] == row['head'] == 0 or row['revision'] == 0)
    evidence = {(a['attempt'], a['revision'], a['reason']) for a in tables['assistance']}
    for visit in tables['mentor_visits']:
        _require(owners[visit['attempt']]['problem'] != visit['target'])
        _require((visit['attempt'], visit['revision'], 'mentor/'+visit['id']) in evidence)
    rehearsals = {item['id']: item for item in tables['rehearsals']}
    linked = {item['id']: item for item in tables['rehearsal_turns']}
    for turn in tables['turns']:
        if turn['id'] in linked:
            link = linked[turn['id']]
            rehearsal = rehearsals[link['rehearsal']]
            _require(turn['problem'] is None and not turn['attempt'] and link['revision'] <= rehearsal['revision'])
            _require(turn['status'] != 'completed' or rehearsal['assisted'])
        if turn['attempt']:
            _require(owners[turn['attempt']]['problem'] == turn['problem'])
    for copy in tables['saved_solutions']:
        if copy['passed_run']:
            run = runs[copy['passed_run']]
            _require(run['status'] == 'passed' and run['action'] == 'submit' and not run['stale']
                     and all(run[key] == copy[key] for key in ('attempt','revision','hash')))
    seen_runs = set()
    for session in tables[SESSION_TABLE]:
        if session['mode'] == 'today':
            continue
        for item in json.loads(session['body'])['items']:
            if not item.get('run'):
                _require(item['outcome'] not in ('passed', 'failed'))
                continue
            run = runs[item['run']]
            _require(session['status'] == 'completed' and run['id'] not in seen_runs)
            seen_runs.add(run['id'])
            owner = owners[run['attempt']]
            _require(owner['problem'] == item['problemId'] and owner['version'] == item['version']
                     and owner['closed'] == run['ended'] and owner['started'] == session['created']
                     and not run['assisted'] and not run['retry']
                     and run['fixture'] == item['fixture'] and run['revision'] == item['revision']
                     and run['status'] == item['outcome'] and run['status'] in ('passed', 'failed')
                     and run['ended'] and run['action'] == 'submit' and not run['stale']
                     and run['hash'] == digest(item['answer']['code']))
    for run in runs.values():
        output = json.loads(run['results'])
        status = run['status']
        _require((run['action'] == 'reset') == (status == 'saved'))
        if status in ('cancelled','timeout','error','saved'):
            _require(output == [])
            continue
        _require(status in ('passed','failed') and type(output) is list and output)
        owner = owners[run['attempt']]
        task = TASKS.get(owner['problem'])
        if task and owner['version'] == task.VERSION:
            _require(task.FIXTURE == run['fixture'] and task.RUNTIME == run['runtime'])
            fields = SCHEMAS['CaseOutput']['properties']
            outputs = []
            for case in output:
                original = {key: case[key] for key in fields if key in case}
                if task.RUNNER == 'practice' and 'value' in original:
                    # The value shown to the user is a Python display string.
                    # Replay only the worker JSON through the original judge.
                    _require(type(case.get('raw')) is str)
                    original['value'] = case['raw']
                outputs.append(original)
            validate(SCHEMAS['FinishRequest'], dict(requestId=run['id'], outputs=outputs))
            _require(typed_equal(output, grade(task, run['action'], outputs)))
        _require((status == 'passed') == all(item['passed'] is True for item in output))


def _decode(payload):
    _require(type(payload) is dict and payload.keys() == {'format','version','schema','createdAt','tables','checksum'})
    _require(payload['format'] == FORMAT and type(payload['version']) is int and payload['version'] == VERSION
             and type(payload['schema']) is int and payload['schema'] in (6, 7, 8, 9, SCHEMA) and _date(payload['createdAt']))
    _require(payload['checksum'] == digest(_json({k:v for k,v in payload.items() if k != 'checksum'})))
    tables = payload['tables']
    if payload['schema'] < 10:
        _require(type(tables) is dict and tables.get('mentor_memory', []) == [])
        tables = dict(tables, mentor_memory=[])
    if payload['schema'] < 9:
        _require(type(tables) is dict and all(tables.get(name,[]) == [] for name in MENTOR_TABLES))
        tables = dict(tables, **{name:[] for name in MENTOR_TABLES})
    if payload['schema'] == 6:
        _require(type(tables) is dict and tables.keys() == FIELDS.keys() - {SESSION_TABLE})
        tables = dict(tables, study_sessions=[])
    _require(type(tables) is dict and tables.keys() == FIELDS.keys())
    if payload['schema'] < 8:
        _require(isinstance(tables['progress'], list) and all(type(r) is dict and r.get('known_since') is None for r in tables['progress']))
        tables = dict(tables, progress=[dict(r, known_since=None) for r in tables['progress']])
    # Validate dependencies and uniqueness in isolated SQLite using the trusted
    # migrations, with no changes even to temporary tables in the live store.
    with closing(sqlite3.connect(':memory:')) as scratch:
        scratch.execute('PRAGMA foreign_keys=ON')
        for step in STEPS:
            scratch.executescript(step.read_text(encoding='utf-8'))
        for table in FIELDS:
            rows = tables[table]
            _require(type(rows) is list)
            for row in rows:
                _row(table, row)
            _insert(scratch, table, rows)
        from backend.services.memory import validate_source
        for item in tables['mentor_memory']:
            validate_source(scratch, item)
    _safe(tables)
    _verify_references(tables)
    return tables


def _index(tables):
    """Preserve repeated help events even when they share an exact timestamp."""
    result = {}
    for name, rows in tables.items():
        if name == 'assistance':
            indexed, occurrences = {}, {}
            for row in rows:
                key = tuple(row[k] for k in FIELDS[name])
                occurrences[key] = occurrences.get(key, 0) + 1
                indexed[(key, occurrences[key])] = row
            result[name] = indexed
        else:
            result[name] = {row[FIELDS[name][0]]: row for row in rows}
    return result


def _pristine(index):
    """New app installs create a starter per task. Those are not learning events."""
    used = {r['attempt'] for table in ('assistance', 'executions', 'turns', 'retries',
                                        'saved_solutions', 'complexity_answers')
            for r in index[table].values()}
    return {d['attempt'] for d in index['drafts'].values()
            if d['revision'] == 0 and d['attempt'] not in used and
            d['saved'] == index['attempts'][d['attempt']]['started'] and
            d['hash'] == index['attempts'][d['attempt']]['starter_hash']}


def _task(attempt):
    return (attempt['problem'], attempt['version'], attempt['variant'])


class _Merge:
    """Plan all effects without modifying the caller's connection."""

    def __init__(self, local, incoming):
        self.local = local
        self.incoming = incoming
        self.added = {t: {} for t in FIELDS}
        self.updated = {t: {} for t in FIELDS}
        self.forgotten_conflicts = set()
        self.conflicts = 0
        self.details = []
        self.empty = _pristine(local)
        self.unused = _pristine(incoming)
        self.skip = set()
        self.archived = set()
        self.local_open = {_task(a): a for a in local['attempts'].values() if not a['closed']}
        self.local_drafts = {r['attempt']: r for r in local['drafts'].values()}
        self.active_thread = any(c['active'] for c in local['conversations'].values())
        self.daily = any(s['mode'] == 'today' and s['status'] not in ENDED
                         for s in local[SESSION_TABLE].values())
        self.local_exam_runs = {item['run'] for s in local[SESSION_TABLE].values()
                                if s['mode'] != 'today'
                                for item in json.loads(s['body'])['items'] if item.get('run')}
        for table, rows in incoming.items():
            for key, row in rows.items():
                old = local[table].get(key)
                if old != row:
                    self.consider(table, key, row, old)
        # Do not retain a forgotten note in the conflicting versions of a backup.
        memory = {**local['mentor_memory'], **self.added['mentor_memory'], **self.updated['mentor_memory']}
        forgotten = {k for k, v in memory.items() if not v['note']}
        for key, row in list(self.added[CONFLICTS].items()):
            if row['origin'] == 'mentor_memory' and json.loads(row['incoming'])['id'] in forgotten:
                del self.added[CONFLICTS][key]
        for key, row in local[CONFLICTS].items():
            if row['origin'] == 'mentor_memory' and json.loads(row['incoming'])['id'] in forgotten:
                self.forgotten_conflicts.add(key)

    def retain(self, table, row):
        original = _json(row)
        key = digest(table + original)
        if key in self.local[CONFLICTS] or key in self.incoming[CONFLICTS]:
            return
        reason = table if table in REASONS else 'other'
        self.added[CONFLICTS][key] = dict(id=key, origin=table, incoming=original,
                                           reason=reason, created=stamp())
        self.conflicts += 1
        if REASONS[reason] not in self.details:
            self.details.append(REASONS[reason])
        if table == 'drafts' and self.incoming['attempts'][row['attempt']]['variant'] != 'discussion':
            # Also make the alternate version available via the existing
            # assisted reveal flow, without granting any new execution credit.
            cid = digest('alternate:' + key)[:32]
            if cid not in self.local['saved_solutions'] and cid not in self.incoming['saved_solutions']:
                copy = {k: row[k] for k in ('attempt', 'revision', 'hash', 'code')}
                self.added['saved_solutions'][cid] = dict(copy, id=cid, name='Alternate draft from backup',
                                                          assisted=1, passed_run=None, created=row['saved'])

    def consider(self, table, key, row, old):
        if table == 'mentor_memory' and old:
            # A merge may never revive a forgotten preference.
            if not old['note']:
                return
            same_history = row['created'] == old['created']
            if same_history and row['revision'] < old['revision']:
                return
            if not row['note']:
                # Fixed preferences share IDs across installs. An unrelated or
                # outdated resume must never switch off a newer local pause.
                if not same_history:
                    return
                self.updated[table][key] = row
                message = 'A forgotten memory will also be forgotten on this computer, including its alternate notes.'
                if message not in self.details:
                    self.details.append(message)
                return
            if same_history and row['revision'] > old['revision']:
                self.updated[table][key] = row
                return
        if table == 'rehearsal_turns':
            if key in self.local['turns']:
                _require(self.local['turns'][key] == self.incoming['turns'][key] and old == row)
            owner = self.local['rehearsals'].get(row['rehearsal'])
            # Do not attach a later or unrelated discussion to an earlier local rehearsal.
            if owner and (owner['card'] != self.incoming['rehearsals'][row['rehearsal']]['card']
                          or row['revision'] > owner['revision']):
                self.added['turns'].pop(key, None)
                self.retain('turns', self.incoming['turns'][key])
                self.retain(table, row)
                return
        if table == 'rehearsals' and old and old['card'] == row['card']:
            if not old['assisted'] and row['assisted']:
                self.updated[table][key] = dict(old, assisted=1)
            if all(old[k]==row[k] for k in row if k!='assisted'):
                return
        if table == SESSION_TABLE:
            if self.daily and row['status'] not in ENDED:
                self.retain(table, row)
                return
            if row['mode'] != 'today':
                # An execution ID collision must never give this exam the
                # local verdict or attach one execution to two debriefs.
                for item in json.loads(row['body'])['items']:
                    run_id = item.get('run')
                    if not run_id:
                        continue
                    run = self.incoming['executions'][run_id]
                    owner = self.incoming['attempts'][run['attempt']]
                    if (self.local['executions'].get(run_id, run) != run
                            or self.local['attempts'].get(owner['id'], owner) != owner
                            or run_id in self.local_exam_runs):
                        self.retain(table, row)
                        return
        if table == 'progress' and old:
            updated = dict(old, flagged=max(old['flagged'], row['flagged']), rating=old['rating'] or row['rating'])
            if updated['rating'] == 'known' and not old['known_since']:
                updated['known_since'] = row['known_since']
            if row['rating'] and row['rating'] != updated['rating']:
                self.retain(table, row)
            if old != updated:
                self.updated[table][key] = updated
            return
        if table == 'attempts':
            if old:
                # Never link a foreign owner's grades or assistance to a
                # colliding identifier, or reopen a closed local attempt.
                _require(all(old[f] == row[f] for f in FIELDS[table] if f != 'closed'))
                return
            active = self.local_open.get(_task(row))
            if not row['closed'] and active:
                if key in self.unused:
                    self.skip.add(key)
                    return
                if active['id'] in self.empty:
                    self.updated[table][active['id']] = dict(active, closed=active['started'])
                else:
                    self.archived.add(key)
                    row = dict(row, closed=stamp())
        if table == 'drafts':
            attempt = row['attempt']
            if attempt in self.skip:
                return
            if attempt in self.archived and self.local_drafts[self.local_open[
                    _task(self.incoming['attempts'][attempt])]['id']]['hash'] != row['hash']:
                self.retain(table, row)
            if old:
                _require(old['attempt'] == attempt)
                if attempt in self.empty and attempt not in self.unused:
                    self.updated[table][key] = row
                elif old['hash'] != row['hash'] and attempt not in self.unused:
                    self.retain(table, row)
                return
            _require(attempt not in self.local_drafts)
        if table == 'conversations':
            if old:
                if old['language'] != row['language'] or old['title'] != row['title']:
                    self.retain(table, row)
                return
            if self.active_thread:
                row = dict(row, active=0)
        if table == 'junli_records' and old:
            if all(old[k] == row[k] for k in row if k != 'imported'):
                return
        if table == 'executions' and old:
            _require(old['attempt'] == row['attempt'])
        if table == 'saved_solutions' and row['passed_run']:
            run = self.local['executions'].get(row['passed_run'])
            if run and run != self.incoming['executions'][row['passed_run']]:
                self.retain(table, row)
                return
        if old:
            if table != CONFLICTS:
                self.retain(table, row)
        else:
            self.added[table][key] = row

    def write(self, db):
        db.executemany("DELETE FROM portable_conflicts WHERE id=? AND origin='mentor_memory'",
                       [(key,) for key in self.forgotten_conflicts])
        for table, rows in self.updated.items():
            if rows:
                key, *rest = FIELDS[table]
                fields = ','.join(f'{f}=?' for f in rest)
                db.executemany(f'UPDATE {table} SET {fields} WHERE {key}=?',
                               ([row[f] for f in rest] + [identity] for identity, row in rows.items()))
        for table, rows in self.added.items():
            _insert(db, table, rows.values())


def _restore(db, tables):
    # Old transport receipts reference the replaced attempts and turns.
    for name in ['receipts', 'chat_writes', *reversed(FIELDS)]:
        db.execute(f'DELETE FROM {name}')
    for name in FIELDS:
        _insert(db, name, tables[name])
    for task in installed(db):
        Study(db, task).initialize()


def preview_or_merge(db, payload, apply=False, replace=False, expected=None):
    """Preview or apply once. Explicit replacement requires a matching preview."""
    _idle(db)
    try:
        tables = _decode(payload)
        local = _read(db)
        token = digest(_json([digest(_json(local)), payload['checksum'], bool(replace)]))
        if apply and (replace or expected is not None) and token != expected:
            raise Refusal(409, 'preview_changed', 'The backup or local progress changed. Preview it again.')
        here, incoming = _index(local), _index(tables)
        counts = {t:len(rows) for t,rows in tables.items()}
        changed = sum(here[t].get(k) != r for t in FIELDS for k,r in incoming[t].items())
        if replace:
            _require(bool(tables['progress']) and bool(tables['drafts']))
            new = sum(len(incoming[t].keys() - here[t].keys()) for t in FIELDS)
            removed = sum(len(here[t].keys() - incoming[t].keys()) for t in FIELDS)
            summary = dict(added=new, updated=changed-new, removed=removed, conflicts=0,
                           duplicates=sum(counts.values())-changed,
                           details=['Replace local study records, including conversations, with this backup.'])
            if any(s['status'] not in ENDED and incoming[SESSION_TABLE].get(k) != s
                   for k, s in here[SESSION_TABLE].items()):
                summary['details'].insert(0, 'The current daily plan will be replaced. Merge to keep it.')
        else:
            plan = _Merge(here, incoming)
            added = sum(len(rows) for rows in plan.added.values())
            updated = sum(len(rows) for rows in plan.updated.values())
            changed_keys = sum(len(incoming[t].keys() & (plan.added[t].keys() | plan.updated[t].keys())) for t in FIELDS)
            summary = dict(added=added, updated=updated, removed=len(plan.forgotten_conflicts), conflicts=plan.conflicts,
                           duplicates=max(0, sum(counts.values()) - changed_keys - plan.conflicts),
                           details=plan.details)
    except Refusal:
        raise
    except (TypeError, KeyError, ValueError, AttributeError, IndexError, RecursionError, OverflowError,
            sqlite3.IntegrityError, sqlite3.DataError):
        raise Refusal(422, 'backup', 'This backup has invalid or inconsistent records.') from None
    if apply:
        db.execute('SAVEPOINT portable_transfer')
        try:
            if replace:
                _restore(db, tables)
            else:
                plan.write(db)
            db.execute("UPDATE progress SET known_since=? WHERE rating='known' AND known_since IS NULL",
                       (stamp(),))
        except Exception:
            db.execute('ROLLBACK TO portable_transfer')
            raise
        finally:
            db.execute('RELEASE portable_transfer')
    return dict(summary, counts=counts, fingerprint=token)
