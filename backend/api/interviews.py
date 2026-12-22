"""Practice interviews are text rehearsals, never graded executions."""

from backend.schemas.practice import ID, TEXT, BOOL, COUNT, enum, obj, write, array, ref
from backend.repositories import retry
from backend.models.records import uid, Refusal, stamp
from backend.services.junli import contains_secret

ROUTES = [
    ('GET', '/interviews', 'interviewBank', None, 'RehearsalBank'),
    ('POST', '/interviews', 'beginRehearsal', 'RehearsalStart', 'Rehearsal'),
    ('GET', '/interviews/{id}', 'getRehearsal', None, 'Rehearsal'),
    ('POST', '/interviews/{id}', 'saveRehearsal', 'RehearsalUpdate', 'Rehearsal'),
]
OPERATIONS = {r[2] for r in ROUTES}
STAGES = ('answer', 'followup', 'debrief')
SUMMARY = dict(id=ID, company=ID, title=TEXT, kind=ID, source=TEXT, url=TEXT)
REPLY = dict(TEXT, maxLength=6000)
INPUT = dict(
    stage=enum(*STAGES),
    answer=REPLY,
    followupAnswer=REPLY,
    rating=enum('', 'practice', 'confident'),
    revision=COUNT,
)
SCHEMAS = {
    'RehearsalSummary': obj(SUMMARY),
    'RehearsalStart': write(dict(cardId=ID)),
    'RehearsalUpdate': write(INPUT),
    'RehearsalAttempt': obj(dict(INPUT, id=ID, cardId=ID, assisted=BOOL, updated=TEXT)),
    'RehearsalBank': obj(dict(items=array(ref('RehearsalSummary')), attempts=array(ref('RehearsalAttempt')))),
    'Rehearsal': obj(
        dict(
            attempt=ref('RehearsalAttempt'),
            card=obj(
                dict(SUMMARY, prompt=TEXT, followup=TEXT, rubric=array(TEXT), reference=TEXT, codingId=ID),
                optional=['followup', 'rubric', 'reference', 'codingId'],
            ),
        )
    ),
}

from problems.catalog import TASKS

CODING = {t.ID: t.ID for t in TASKS.values() if t.ID.startswith('original:')}


def cards():
    result = {}
    for key in CODING:
        task = TASKS[key]
        result[key] = dict(
            id=key, company=task.CONTRACT['source']['catalog'], kind="Technical", url="",
            source="Prometheus Originals · " + task.SUMMARY['group'], title=task.SUMMARY['title'],
            prompt=task.CONTRACT['description'] + "\n\nExplain a plan without writing code. What would you return?",
            followup=task.FOLLOWUPS[0], reference=task.SOLUTIONS[0]['explanation'],
            rubric=["Specify inputs, outputs and boundaries.", "Explain why your update preserves the invariant.",
                    "Trace a small example, then justify time and extra space.", "Address the changed requirement."]
        )
    return result


def attempt(row):
    return dict(
        id=row['id'],
        cardId=row['card'],
        stage=row['stage'],
        answer=row['answer'],
        followupAnswer=row['followup'],
        rating=row['rating'],
        revision=row['revision'],
        updated=row['updated'],
        assisted=bool(row['assisted']),
    )


def summary(card):
    return {k: card[k] for k in SUMMARY}


def validate_stage(stage, answer, followup, rating):
    if (
        stage == 'answer'
        and followup
        or stage != 'answer'
        and not answer.strip()
        or stage != 'debrief'
        and rating
        or stage == 'debrief'
        and not followup.strip()
    ):
        raise Refusal(422, 'stage', 'Write your answer before continuing.')
    if any(contains_secret(v) for v in (answer, followup)):
        raise Refusal(422, 'sensitive', 'Remove the possible credential from your answer before saving.')


def detail(db, identity):
    row = db.execute('SELECT * FROM rehearsals WHERE id=?', (identity,)).fetchone()
    if not row or row['card'] not in cards():
        raise Refusal(404, 'rehearsal', 'This rehearsal is unavailable.')
    source = cards()[row['card']]
    item = dict(summary(source), prompt=source['prompt'])
    if row['stage'] != 'answer':
        item['followup'] = source['followup']
    if row['stage'] == 'debrief':
        item['rubric'] = source['rubric']
        if source.get('reference'):
            item['reference'] = source['reference']
    if row['card'] in CODING:
        from problems.registry import ALL_TASKS

        key = CODING[row['card']]
        if key in ALL_TASKS:
            item['codingId'] = key
    return dict(card=item, attempt=attempt(row))


def execute(db, op, identity, data):
    retry.require_unlocked(db)
    if op == 'interviewBank':
        return dict(
            items=[summary(c) for c in cards().values()],
            attempts=[
                attempt(r)
                for r in db.execute('SELECT * FROM rehearsals ORDER BY updated DESC,rowid DESC')
                if r['card'] in cards()
            ],
        )
    if op == 'beginRehearsal':
        if data['cardId'] not in cards():
            raise Refusal(404, 'card', 'Choose an available interview.')
        identity = uid()
        db.execute(
            "INSERT INTO rehearsals(id,card,stage,updated) VALUES(?,?,'answer',?)",
            (identity, data['cardId'], stamp()),
        )
    elif op == 'saveRehearsal':
        prior = detail(db, identity)['attempt']
        if prior['revision'] != data['revision']:
            raise Refusal(
                409, 'stale', 'This answer changed elsewhere. Copy your edits and reopen the rehearsal.'
            )
        stage = data['stage']
        if (
            STAGES.index(stage) - STAGES.index(prior['stage']) not in (0, 1)
            or prior['stage'] != 'answer'
            and data['answer'] != prior['answer']
            or prior['stage'] == 'debrief'
            and data['followupAnswer'] != prior['followupAnswer']
            or prior['stage'] == 'answer'
            and data['followupAnswer']
        ):
            raise Refusal(
                422, 'stage', 'Complete one step at a time. Start a new round to change an earlier answer.'
            )
        validate_stage(stage, data['answer'], data['followupAnswer'], data['rating'])
        db.execute(
            """UPDATE rehearsals SET stage=?,answer=?,followup=?,rating=?,revision=revision+1,
                    updated=? WHERE id=?""",
            (stage, data['answer'], data['followupAnswer'], data['rating'], stamp(), identity),
        )
    return detail(db, identity)


def coach(db, data, lang):
    item = detail(db, data['interviewId'])
    card, work = item['card'], item['attempt']
    if work['revision'] != data.get('interviewRevision'):
        raise Refusal(409, 'stale', 'Reopen your updated rehearsal before asking.')

    def excerpt(text, size):
        return text if len(text) <= size else text[:size] + '… [excerpt]'

    notes = dict(
        company=card['company'],
        source=card['source'][:360],
        stage=work['stage'],
        question=excerpt(card['prompt'], 1900),
        answer=excerpt(work['answer'], 1400),
    )
    if 'followup' in card:
        notes.update(
            followup=excerpt(card['followup'], 600), followupAnswer=excerpt(work['followupAnswer'], 850)
        )
    if 'rubric' in card:
        notes['rubric'] = [s[:240] for s in card['rubric'][:4]]
    title = card['company'] + ' · ' + card['title']
    return dict(language=lang, title=title, variant='discussion', interview=notes), title, None
