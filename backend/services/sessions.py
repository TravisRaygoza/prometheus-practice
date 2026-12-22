"""Plan and assessment lifecycle. The server owns order, protection, time and evidence."""

from datetime import datetime, timedelta
import json
import re

from backend.api.sessions import CONFIG, STEP, ANSWER
from backend.models.records import digest, execution, Refusal, selection_length, stamp, uid
from backend.repositories import retry
from backend.repositories.practice import Study, starter_selection
from backend.schemas.practice import validate
from backend.services.practice import grade, runner_receipt
from problems.registry import ALL_TASKS as TASKS, CUSTOM
from backend.services import variations
from problems import reviewer_interview


def require(ok, message="This session changed. Reload to continue.", status=409):
    if not ok:
        raise Refusal(status, "study_session", message)


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def check_text(value):
    # Final reports are immutable. Reject secrets before they can block backups.
    from backend.services.junli import contains_secret

    if contains_secret(value):
        raise Refusal(422, 'sensitive', 'Remove the possible credential and try saving again.')


def daily(db):
    return db.execute(
        """SELECT * FROM study_sessions WHERE mode='today' AND status IN ('active','paused')"""
    ).fetchone()


def title(task):
    name = task.SUMMARY["title"]
    if task.VARIANT == "classic":
        return f"#{task.SUMMARY['number']} {name}"
    if task.ID.startswith(('original:', 'interview:')):
        return task.SUMMARY["group"] + ' · ' + name
    return task.SUMMARY["group"] + ' · Real World · ' + name


def step(item):
    return dict(item, title=title(TASKS[item['problemId']]), outcome='', notes='')


def selection(db, config, exclude=()):
    from backend.services import planning

    if config['collection'] in (variations.CUSTOM_SET, variations.PROOF):
        return variations.select(db, config)
    choices = planning.options(db)
    for key in ('collection', 'topic'):
        require(not config[key] or config[key] in choices[key + 's'], "Choose an available filter.", 422)
    require(
        config['mode'] != 'today' or config['minutes'] in (20, 35, 60), "Choose 20, 35 or 60 minutes.", 422
    )
    return planning.select(db, config, exclude=exclude)


def preview(db, config):
    plan = selection(db, config)
    # The exam setup must not reveal candidates, selection order or strategy.
    return dict(
        eligible=plan['eligible'],
        starter=plan['starter'],
        items=[step(i) for i in plan['items']] if config['mode'] == 'today' else [],
    )


def make(db, config, token, identity):
    is_daily = config['mode'] == 'today'
    if is_daily:
        require(not daily(db), "Finish or resume today's plan first.")
    else:
        store = Study(db, next(iter(TASKS.values())))
        store.expire()
        require(not store.pending(), "Finish the running Python check first.")
    plan = selection(db, config)
    items = plan['items']
    require(items, "No matching problems. Change a filter first.")
    require(is_daily or len(items) == config['count'], "Fewer tasks are available. Review the count first.")
    now = stamp()
    deadline = ''
    if not is_daily and config['minutes']:
        deadline = (datetime.fromisoformat(now) + timedelta(minutes=config['minutes'])).isoformat(
            timespec='milliseconds'
        )
    body = dict(
        index=0,
        config=config,
        starter=plan['starter'],
        last=token,
        deadline=deadline,
        quiet=False,
        items=[],
        excluded=[],
    )
    for item in items:
        task = TASKS[item['problemId']]
        if is_daily:
            entry = step(item)
        else:
            code = '' if task.VARIANT == 'discussion' else task.STARTER
            anchor, cursor = starter_selection(task, code)
            answer = dict(
                code=code,
                anchor=anchor,
                head=cursor,
                plan='',
                time='',
                space='',
                explanation='',
                flagged=False,
                skipped=False,
            )
            entry = dict(
                problemId=task.ID,
                version=task.VERSION,
                fixture=task.FIXTURE,
                reason=item['reason'],
                prompt=item['prompt'],
                answer=answer,
                outcome='',
                attempts=0,
                run='',
                revisions=[],
                revision=0,
            )
            if task.ID in CUSTOM:
                Study(db, task).initialize()
                if 'proof' in item:
                    entry['proof'] = item['proof']
        body['items'].append(entry)
    db.execute(
        """INSERT INTO study_sessions(id,mode,status,created,updated,revision,body)
                  VALUES(?,?,'active',?,?,0,?)""",
        (identity, config['mode'], now, now, encode(body)),
    )
    return fetch(db, identity)


def fetch(db, identity):
    row = db.execute("SELECT * FROM study_sessions WHERE id=?", (identity,)).fetchone()
    require(row, "This session is unavailable.", 404)
    return row


def problem(item):
    task = TASKS.get(item['problemId'])
    require(
        task and task.VERSION == item['version'] and task.FIXTURE == item['fixture'],
        "The problem version changed. Keep this session for recovery.",
    )
    return task


def daily_outcome(db, item, start):
    if item['stage'] not in ('code', 'interview'):
        return 'Recorded' if item['notes'].strip() else 'Reviewed'
    task = TASKS[item['problemId']]
    store = Study(db, task)
    current = store.active()
    if task.VARIANT == 'discussion':
        return 'Rehearsed' if current['saved'] >= start and current['revision'] else 'Reviewed'
    result = db.execute(
        """SELECT e.* FROM executions e JOIN attempts a ON a.id=e.attempt
        WHERE a.problem=? AND a.version=? AND a.variant=? AND e.created>=? AND e.fixture=? AND e.runtime=?
        AND e.action='submit' AND e.message!='Protected exam submission' AND e.stale=0 AND e.status IN ('passed','failed')
        ORDER BY e.ended DESC,e.rowid DESC LIMIT 1""",
        (*store.key, start, task.FIXTURE, task.RUNTIME),
    ).fetchone()
    if not result:
        return 'Practiced · no Submit'
    status = 'Passed' if result['status'] == 'passed' else 'Needs review'
    return status + (' · assisted' if result['assisted'] else ' · no recorded help')


def replace_step(db, body, index, target=''):
    from backend.services import planning

    items = body['items']
    old = items[index]
    require(old['stage'] in ('interview', 'code') and not old['outcome'], 'Choose an unfinished coding step.')
    used = [i['problemId'] for i in items if i['stage'] in ('interview', 'code')]
    if target:
        require(
            target in TASKS
            and TASKS[target].VARIANT != 'discussion'
            and not any(planning.same_family(i, target) for i in used),
            'Choose a different coding problem.',
        )
        alt = dict(
            problemId=target,
            stage='code',
            reason='You selected this exercise.',
            prompt='State the return contract before implementing your plan.',
        )
    else:
        plan = selection(db, body['config'], used + body['excluded'])
        alt = next((i for i in plan['items'] if i['stage'] in ('interview', 'code')), None)
        require(alt, 'No more matching replacements are available. Your step is unchanged.')
    body['excluded'] = list(dict.fromkeys(body['excluded'] + [old['problemId']]))
    items[index] = step(dict(alt, minutes=old['minutes']))
    for i in items:
        if i['stage'] in ('reflect', 'recall') and not i['outcome'] and i['problemId'] == old['problemId']:
            i.update(
                problemId=alt['problemId'],
                title=items[index]['title'],
                reason='Linked to your new exercise.',
                prompt='State the expected output for a tiny input.'
                if i['stage'] == 'recall'
                else 'Which step dominates the time and what extra state stays in memory?',
            )


def advance(db, row, body, data):
    action = data['action']
    items, pos = body['items'], body['index']
    item = items[pos]
    require(row['status'] in ('active', 'paused'))
    if 'notes' in data and row['status'] == 'active':
        check_text(data['notes'])
        item['notes'] = data['notes']
    if action == 'resume':
        return 'active'
    if action == 'end':
        return 'abandoned'
    require(row['status'] == 'active', 'Resume the plan first.')
    if action == 'pause':
        return 'paused'
    if action == 'quiet':
        body['quiet'] = not body['quiet']
    if action == 'jump':
        dest = data.get('next', -1)
        require(0 <= dest < len(items) and not items[dest]['outcome'], 'Choose an unfinished step.', 422)
        body['index'] = dest
    if action == 'replace':
        replace_step(db, body, pos, data.get('target', ''))
    if action in ('next', 'skip'):
        item['outcome'] = 'Skipped' if action == 'skip' else daily_outcome(db, item, row['created'])
        candidates = [i for i in range(pos + 1, len(items)) if not items[i]['outcome']]
        candidates += [i for i in range(pos) if not items[i]['outcome']]
        if not candidates:
            return 'completed'
        body['index'] = candidates[0]
        # Adapt only a future prompt, never change a chosen task or draft on its own.
        upcoming = items[body['index']]
        if action == 'next' and not body['quiet'] and item['stage'] == 'code':
            if item['outcome'].startswith('Needs review'):
                upcoming['prompt'] = (
                    'Before continuing, predict the exact return on a tiny case and trace the first mismatch.'
                )
            elif item['outcome'] == 'Passed · assisted':
                upcoming['prompt'] = (
                    'Try recalling the invariant before looking at another hint. What state makes it work?'
                )
            elif item['outcome'].startswith('Passed') and upcoming['stage'] == 'code':
                upcoming['prompt'] = 'Start without hints. Which requirement changes your return value?'
    return 'active'


def verify_answer(task, answer):
    require(
        max(answer['anchor'], answer['head']) <= selection_length(answer['code']),
        'Invalid editor selection.',
        422,
    )
    require(
        task.VARIANT != 'discussion' or not answer['code'], 'Use discussion notes for this interview.', 422
    )


def save(body, data):
    index, items = body['index'], body['items']
    require(data.get('index') == index and 'answer' in data and 0 <= data.get('next', -1) < len(items))
    item = items[index]
    answer, old = data['answer'], item['answer']
    verify_answer(problem(item), answer)
    for value in answer.values():
        if isinstance(value, str):
            check_text(value)
    if old['code'] != answer['code']:
        if any(old[k].strip() for k in ('time', 'space', 'explanation')):
            item['revisions'].append(
                dict(
                    hash=digest(old['code']),
                    revision=item['revision'],
                    **{k: old[k] for k in ('time', 'space', 'explanation')},
                )
            )
        item['revision'] += 1
    item['answer'] = answer
    body['index'] = data['next']


def start_grading(body):
    for item in body['items']:
        task = problem(item)
        answer = item['answer']
        if answer['skipped']:
            item['outcome'] = 'skipped'
        elif task.VARIANT == 'discussion':
            item['outcome'] = 'interview' if answer['plan'].strip() else 'skipped'
        elif not answer['code'].strip() or answer['code'].strip() == task.STARTER.strip():
            item['outcome'] = 'skipped'
        else:
            item['outcome'] = 'pending'


def next_work(body):
    body.pop('work', None)
    for index, item in enumerate(body['items']):
        if item['outcome'] == 'pending':
            body['work'] = dict(index=index, runId=uid(), created=stamp())
            return 'grading'
    return 'grading' if any(i['outcome'] == 'unchecked' for i in body['items']) else 'completed'


def record(db, row, item, work, outputs):
    """Add a closed exam attempt. Never overwrite or re-target the open practice draft."""
    task = problem(item)
    results = grade(task, 'submit', outputs)
    now, attempt = stamp(), uid()
    status = 'passed' if all(x['passed'] for x in results) else 'failed'
    ans = item['answer']
    code, rev = ans['code'], item['revision']
    hashed, run_id = digest(code), work['runId']
    db.execute(
        """INSERT INTO attempts(id,problem,version,variant,started,starter_hash,closed)
                  VALUES(?,?,?,?,?,?,?)""",
        (attempt, task.ID, task.VERSION, task.VARIANT, row['created'], digest(task.STARTER), now),
    )
    db.execute(
        """INSERT INTO drafts(id,attempt,revision,hash,code,anchor,head,saved)
                  VALUES(?,?,?,?,?,?,?,?)""",
        (uid(), attempt, rev, hashed, code, ans['anchor'], ans['head'], now),
    )
    db.execute(
        """INSERT INTO executions(id,attempt,revision,hash,code,assisted,action,fixture,runtime,status,
                  created,ended,results,message) VALUES(?,?,?,?,?,0,'submit',?,?,?,?,?,?,?)""",
        (
            run_id,
            attempt,
            rev,
            hashed,
            code,
            task.FIXTURE,
            task.RUNTIME,
            status,
            work['created'],
            now,
            json.dumps(results),
            'Protected exam submission',
        ),
    )
    if any(ans[k].strip() for k in ('time', 'space', 'explanation')):
        db.execute(
            """INSERT INTO complexity_answers(id,attempt,revision,hash,code,time,space,explanation,created)
                      VALUES(?,?,?,?,?,?,?,?,?)""",
            (uid(), attempt, rev, hashed, code, ans['time'], ans['space'], ans['explanation'], now),
        )
    item.update(outcome=status, run=run_id)


def assess(db, row, body, data):
    action, status = data['action'], row['status']
    if action == 'abandon':
        require(status in ('active', 'paused'))
        return 'abandoned'
    if action == 'resume':
        require(status == 'paused')
        return 'active'
    if action == 'pause':
        require(status == 'active')
        return 'paused'
    if action == 'save':
        require(status == 'active')
        require(not body['deadline'] or stamp() < body['deadline'], 'Time is up. Submit the last saved work.')
        save(body, data)
        return status
    if action == 'submit':
        require(status in ('active', 'paused'))
        start_grading(body)
        return next_work(body)
    require(status == 'grading')
    work = body.get('work')
    if action in ('error', 'finish'):
        require(work and work['index'] == data.get('index') and work['runId'] == data.get('runId'))
        item = body['items'][work['index']]
        item['attempts'] += 1
        if action == 'finish':
            require('outputs' in data, 'Send all test outputs.', 422)
            record(db, row, item, work, data['outputs'])
        else:
            item['outcome'] = 'unchecked'
        return next_work(body)
    require(not work)
    if action == 'retry':
        jobs = [i for i in body['items'] if i['outcome'] == 'unchecked' and i['attempts'] < 3]
        require(jobs, 'No more automatic checks remain. Release your report.')
        for item in jobs:
            item['outcome'] = 'pending'
        return next_work(body)
    require(action == 'release')
    return 'completed'


def feedback(task, item, complexity):
    if task.VARIANT == 'discussion':
        return [
            'A tie and a set of entirely unowned files call for explicit policies. '
            'Show how your rule handles both, then defend one trade-off.'
        ]
    if item['outcome'] == 'unchecked':
        return ['The runtime did not produce a verdict. No pass or failure was recorded.']
    if item['outcome'] == 'skipped':
        return ['Skipped. No coding verdict was recorded.']
    a = item['answer']
    exact = next((s for s in task.SOLUTIONS if s['code'].strip() == a['code'].strip()), None)
    lines = []
    if item['outcome'] == 'failed':
        lines.append('Trace the first failing case. Compare the actual return type, value and ordering.')
    if not complexity:
        return lines
    if exact:
        lines.append(
            f"Matching reference · {exact['title']}. Time {exact['time']}. Extra space {exact['space']}."
        )
    else:
        lines.append('Costs need discussion. Test results alone cannot establish complexity.')
    for field, label in (('time', 'Time'), ('space', 'Extra space')):
        answer = a[field].strip()
        if not answer:
            lines.append(f'{label} · No estimate recorded.')
        elif not exact:
            lines.append(
                label
                + (
                    ' · Identify the dominant operation and bound its total repetitions.'
                    if field == 'time'
                    else ' · Count peak live data and recursive calls separately from output.'
                )
            )
        else:

            def normalized(val):
                return ''.join(val.lower().replace('²', '^2').replace('**', '^').split())

            match = normalized(answer) == normalized(exact[field])
            lines.append(
                label
                + (
                    ' · Same notation as the reference.'
                    if match
                    else ' · Compare your variables and assumptions with the reference.'
                )
            )
    if not a['explanation'].strip():
        lines.append('Explanation · Define your variables and explain which step dominates.')
    else:
        lines.append(
            'Explanation · Check whether your reasoning covers worst-case inputs and any returned storage.'
        )
    return lines


def view(db, row):
    body = json.loads(row['body'])
    fields = {k: row[k] for k in ('id', 'revision', 'mode', 'created', 'status')}
    fields.update(index=body['index'], config=body['config'])
    if row['mode'] == 'today':
        return dict(fields, items=body['items'], starter=body['starter'], quiet=body['quiet'])
    ended = row['status'] in ('completed', 'abandoned')
    items = []
    for index, item in enumerate(body['items']):
        task = problem(item)
        discussion = task.VARIANT == 'discussion'
        hidden = (row['mode'] == 'surprise' or 'proof' in item) and not ended
        starter = '' if discussion else task.STARTER
        statement = task.CONTRACT['description']
        if discussion:
            statement += '\n\n' + reviewer_interview.EXERCISE
        examples = [dict(case, id=f'example-{n + 1}') for n, case in enumerate(task.CONTRACT['examples'])]
        outcome = item['outcome'] if ended else ('unchecked' if item['outcome'] == 'unchecked' else '')
        public = dict(
            title=f'Question {index + 1}' if hidden else title(task),
            description=statement,
            constraints=task.CONTRACT['constraints'],
            examples=examples,
            starter=starter,
            cursor=getattr(task, 'CURSOR', selection_length(starter)),
            discussion=discussion,
            answer=item['answer'],
            outcome=outcome,
            attempts=item['attempts'],
        )
        if ended:
            public['problemId'] = task.ID
            if row['status'] == 'completed':
                public.update(
                    feedback=[
                        *variations.debrief(task, item),
                        item['reason'],
                        *feedback(task, item, body['config']['complexity']),
                    ],
                    followups=getattr(task, 'FOLLOWUPS', [])[:2],
                )
                if item['run']:
                    public['result'] = execution(Study(db, task).find(item['run']))
        items.append(public)
    work = body.get('work')
    if work:
        i = work['index']
        fields['work'] = dict(
            index=i,
            code=items[i]['answer']['code'],
            receipt=runner_receipt(problem(body['items'][i]), 'submit', work['runId']),
        )
    return dict(fields, deadline=body['deadline'], items=items)


def home(db, active):
    result = dict(recent=[])
    if active:
        result['exam'] = view(db, active)
    elif not retry.current(db):
        from backend.services.planning import options

        result['options'] = options(db)
        current = daily(db)
        if current:
            result['today'] = view(db, current)
        rows = db.execute("""SELECT id,mode,created,status,json_array_length(body,'$.items') AS count,
                             json_extract(body,'$.config.collection') AS collection
                             FROM study_sessions WHERE status IN ('completed','abandoned')
                             ORDER BY updated DESC,rowid DESC LIMIT 50""")
        result['recent'] = [dict(r) for r in rows]
    return result


def handle(db, op, identity, data):
    active = retry.exam(db)
    if op == 'studyHome':
        return home(db, active), None
    if retry.current(db):
        retry.locked()
    token = digest(encode([op, identity, data]))
    if op == 'studyStart':
        previous = daily(db) if data['config']['mode'] == 'today' else active
        if (
            previous
            and (not active or previous['id'] == active['id'])
            and json.loads(previous['body'])['last'] == token
        ):
            return view(db, previous), None
    if active and (op != 'examAction' or identity != active['id']):
        retry.guard_exam(db)
    if op == 'studyPreview':
        return preview(db, data['config']), None
    if op == 'studyStart':
        key = digest('study/start/' + data['requestId'])[:32]
        require(
            not db.execute('SELECT id FROM study_sessions WHERE id=?', (key,)).fetchone(),
            'This session has already started. Reload to see its current status.',
        )
        row = make(db, data['config'], token, key)
        turn = retry.stop_chat(db, 'Protected exam started.') if row['mode'] != 'today' else None
        return view(db, row), turn
    row = fetch(db, identity)
    if op == 'studyReview':
        require(row['status'] in ('completed', 'abandoned'))
        return view(db, row), None
    require((row['mode'] == 'today') == (op == 'studyAdvance'))
    body = json.loads(row['body'])
    if token == body['last']:
        return view(db, row), None
    require(row['revision'] == data['revision'] and row['status'] not in ('completed', 'abandoned'))
    status = (advance if row['mode'] == 'today' else assess)(db, row, body, data)
    body['last'] = token
    db.execute(
        """UPDATE study_sessions SET revision=revision+1,status=?,updated=?,body=? WHERE id=?""",
        (status, stamp(), encode(body), identity),
    )
    return view(db, fetch(db, identity)), None


def validate_row(row):
    """Validate portable session envelopes. Never accept an imported exam lock."""

    def check(valid):
        if not valid:
            raise ValueError("Invalid session")

    try:
        body = json.loads(row['body'])
        check(
            type(body) is dict
            and set(body) == {'config', 'index', 'starter', 'last', 'deadline', 'quiet', 'items', 'excluded'}
        )
        validate(CONFIG, body['config'])
        check(body['config']['mode'] == row['mode'])
        check(
            type(body['quiet']) is bool
            and type(body['starter']) is bool
            and re.fullmatch('[0-9a-f]{64}', body['last'])
        )
        check(isinstance(body['excluded'], list) and all(i in TASKS for i in body['excluded']))
        check(
            type(body['items']) is list
            and 0 < len(body['items']) <= 10
            and type(body['index']) is int
            and 0 <= body['index'] < len(body['items'])
        )
        check(body['deadline'] == '' or datetime.fromisoformat(body['deadline']).tzinfo is not None)
        if row['mode'] != 'today':
            check(len(body['items']) == body['config']['count'])
        collection = body['config']['collection']
        custom = collection in (variations.CUSTOM_SET, variations.PROOF)
        seen_families = set()
        if custom:
            check(row['mode'] == 'challenge')
        for item in body['items']:
            check(type(item) is dict and item['problemId'] in TASKS)
            if custom:
                task = CUSTOM[item['problemId']]
                check(task.FAMILY not in seen_families)
                seen_families.add(task.FAMILY)
            if row['mode'] == 'today':
                check(row['status'] in ('active', 'paused', 'completed', 'abandoned'))
                validate(STEP, item)
                check(item['title'] == title(TASKS[item['problemId']]))
                continue
            check(row['status'] in ('completed', 'abandoned'))
            if collection == variations.PROOF:
                proof = item['proof']
                check(set(proof) == {'origin', 'since', 'due', 'assisted', 'submitted'})
                check(proof['origin'] in CUSTOM[item['problemId']].PARENTS)
                check(type(proof['assisted']) is bool and type(proof['submitted']) is bool)
                since, due = (datetime.fromisoformat(proof[k]) for k in ('since', 'due'))
                check(since.tzinfo and due.tzinfo)
                check(since + timedelta(days=1) <= due <= datetime.fromisoformat(row['created']))
            else:
                check('proof' not in item)
            check(
                set(item) - {'proof'}
                == {
                    'problemId',
                    'version',
                    'fixture',
                    'answer',
                    'outcome',
                    'attempts',
                    'run',
                    'revisions',
                    'revision',
                    'reason',
                    'prompt',
                }
            )
            for field in ('reason', 'prompt'):
                validate(STEP['properties'][field], item[field])
            task = problem(item)
            validate(ANSWER, item['answer'])
            verify_answer(task, item['answer'])
            check(item['run'] == '' or re.fullmatch('[0-9a-f]{32}', item['run']))
            check(
                type(item['attempts']) is int
                and 0 <= item['attempts'] <= 3
                and type(item['revision']) is int
                and item['revision'] >= 0
            )
            # Reuse submission eligibility without trusting the imported verdict.
            # Only a completed, included Python answer could have reached a worker.
            expected = dict(item, outcome='')
            if row['status'] == 'completed':
                start_grading({'items': [expected]})
            if expected['outcome'] == 'pending':
                check(item['attempts'] > 0 and item['outcome'] in ('passed', 'failed', 'unchecked'))
                check(bool(item['run']) == (item['outcome'] != 'unchecked'))
            else:
                check(item['outcome'] == expected['outcome'] and item['attempts'] == 0 and not item['run'])
            check(type(item['revisions']) is list)
            for old in item['revisions']:
                check(
                    set(old) == {'hash', 'revision', 'time', 'space', 'explanation'}
                    and re.fullmatch('[0-9a-f]{64}', old['hash'])
                    and type(old['revision']) is int
                    and 0 <= old['revision'] < item['revision']
                )
                for k in ('time', 'space', 'explanation'):
                    validate(ANSWER['properties'][k], old[k])
    except (TypeError, AttributeError, Refusal, KeyError, OverflowError) as err:
        raise ValueError("Invalid saved session") from err
