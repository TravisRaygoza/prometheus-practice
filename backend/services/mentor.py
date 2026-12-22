"""Grounded side trips and reviewable Python suggestions for one saved draft."""

import ast
import json
import re

from backend.models.records import Refusal, digest, stamp
from backend.repositories.practice import Study
from backend.services import explore, learning, planning
from backend.services.practice import PracticeService
from problems.registry import ALL_TASKS, CUSTOM


def title(task):
    prefix = '#' + str(task.SUMMARY['number']) if task.VARIANT == 'classic' else task.SUMMARY['group']
    return prefix + ' · ' + task.SUMMARY['title']


def link(task, reason, identity=''):
    return dict(id=identity or task.ID, problemId=task.ID, title=title(task), reason=reason)


def choices(task, number=None):
    """Prefer explicit curricular links. A shared topic is never an equivalence."""
    offered = {}

    def add(key, why):
        target = ALL_TASKS.get(key)
        if (
            target
            and key != task.ID
            and target.VARIANT != 'discussion'
            and key not in offered
            and target.ID not in CUSTOM
        ):
            offered[key] = link(target, why)

    def number_link(n, why):
        for target in ALL_TASKS.values():
            if target.SUMMARY['group'].startswith('W') and target.SUMMARY['number'] == n and target.ID != task.ID:
                add(target.ID, why)
                return

    if number:
        number_link(number, 'This weekly exercise uses a related technique. Compare its return contract before coding.')
        return list(offered.values())

    meta = task.SUMMARY
    prep = planning._PREP.get(meta['group'])
    if prep:
        candidates = [t for t in ALL_TASKS.values() if t.SUMMARY['group'] == prep]
        if candidates:
            first = min(candidates, key=lambda t: t.VARIANT != task.VARIANT)
            add(first.ID, 'Practice the earlier step in this sequence. What state carries over?')
    for key in getattr(task, 'PARENTS', ())[:1]:
        add(key, 'Recover the original rule, then decide what the changed requirement needs.')
    twin = meta.get('twinId')
    if twin:
        add(twin, 'Compare these two callers. What value, type and ordering does each require?')
    # Still offer a real drill on tasks without an authored prerequisite.
    shared = planning._skills(task)
    ranks = {'Easy': 0, 'Medium': 1, 'Hard': 2}
    pool = []
    for key, target in ALL_TASKS.items():
        if (
            target.VARIANT not in ('classic', 'real-world')
            or key in CUSTOM
            or target.SUMMARY['group'] == meta['group']
        ):
            continue
        common = shared & planning._skills(target)
        if common:
            specific = set(meta['tags']) & set(target.SUMMARY['tags'])
            rank = ranks.get(target.SUMMARY['difficulty'], 3)
            if not specific and len(common) == 1 and offered:
                continue
            pool.append(
                (
                    rank > ranks.get(meta['difficulty'], 3),
                    -len(specific),
                    -len(common),
                    rank,
                    key,
                    sorted(common),
                )
            )
    for *_, key, tags in sorted(pool):
        if len(offered) >= 3:
            break
        add(
            key,
            'Related practice · ' + ', '.join(tags[:2]) + '. Find the shared step and the different output.',
        )
    return list(offered.values())[:3]


def outcome(db, visit):
    row = db.execute(
        """SELECT status,assisted FROM executions e JOIN attempts a ON a.id=e.attempt
       WHERE a.problem=? AND e.action='submit' AND e.stale=0 AND e.status IN ('passed','failed')
       AND e.ended>=? AND (? IS NULL OR e.ended<=?) ORDER BY e.ended DESC,e.rowid DESC LIMIT 1""",
        (visit['target'], visit['created'], visit['ended'], visit['ended']),
    ).fetchone()
    msg = 'No graded submission yet.'
    if row:
        msg = (
            'Latest submit '
            + row['status']
            + (' with help.' if row['assisted'] else ' without recorded help.')
        )
    return msg


def recent(db, attempt):
    visit = db.execute(
        'SELECT * FROM mentor_visits WHERE attempt=? AND ended IS NOT NULL ORDER BY ended DESC,rowid DESC LIMIT 1',
        (attempt,),
    ).fetchone()
    if visit and visit['target'] in ALL_TASKS:
        return dict(title=title(ALL_TASKS[visit['target']]), result=outcome(db, visit))


def report(db, source, visit):
    return link(
        source,
        outcome(db, visit) + ' Return to your saved draft and name the part you can reuse.',
        visit['id'],
    )


def plan(store, current, number):
    task = store.task
    db = store.db
    earlier = learning.Plan(db, focus=task)
    observation = 'Start with the contract. Tell me what looks familiar and what feels uncertain.'
    prompt = 'Give me a tiny input. What exact Python value should come back?'
    last = store.one(
        """SELECT * FROM executions WHERE attempt=? AND revision=? AND hash=?
        AND action IN ('run','submit') AND status IN ('failed','passed') AND stale=0
        ORDER BY ended DESC,rowid DESC LIMIT 1""",
        (current['attempt'], current['revision'], current['hash']),
    )
    if last and last['status'] == 'failed':
        bad = next((r for r in json.loads(last['results']) if not r['passed']), None)
        if bad:
            if 'error' in bad:
                observation = 'Case ' + bad['id'] + ' raised an error.'
                prompt = 'Which variable or operation is involved on the failing line?'
            else:
                diff, prompt = learning.mismatch(task, bad)
                observation = 'Case ' + bad['id'] + ' · ' + diff + '.'
                if diff == 'different result':
                    prompt = 'What does the caller need? Predict the value, type and order before editing.'
    elif last:
        observation = (
            'The '
            + ('examples' if last['action'] == 'run' else 'submission checks')
            + ' passed on this draft.'
        )
        prompt = 'Which condition keeps your answer correct? What changes if you remove it?'
    elif earlier.best:
        observation = earlier.best['reason']
        prompt = earlier.best['prompt']
    result = dict(choices=choices(task, number), prompt=prompt, observation=observation)
    visit = store.one(
        """SELECT m.*,a.problem FROM mentor_visits m JOIN attempts a ON a.id=m.attempt
        WHERE m.target=? AND m.ended IS NULL ORDER BY m.created DESC LIMIT 1""",
        (task.ID,),
    )
    if visit and visit['problem'] in ALL_TASKS:
        result['back'] = report(db, ALL_TASKS[visit['problem']], visit)
    return result


def incompatible():
    raise Refusal(
        422,
        'edit',
        'I need one complete Python block with your starter signature. Ask for a smaller complete edit or keep the suggestion in chat.',
    )


def signatures(source):
    tree = ast.parse(source)

    def functions(nodes, prefix=''):
        for node in nodes:
            if isinstance(node, ast.ClassDef):
                yield from functions(node.body, prefix + node.name + '.')
            if isinstance(node, ast.FunctionDef):
                args = node.args
                yield prefix + node.name, tuple(x.arg for x in args.posonlyargs + args.args + args.kwonlyargs)

    return tree, dict(functions(tree.body))


def contract_signatures(starter):
    # Catalog starters can contain several consecutive empty function suites.
    # Complete only that private parse buffer, never the learner's document.
    lines = starter.splitlines()
    next_indent = -1
    for i in range(len(lines) - 1, -1, -1):
        line = lines[i]
        stripped = line.strip()
        if not stripped or stripped.startswith('#'):
            continue
        indent = len(line) - len(line.lstrip())
        if stripped.endswith(':') and next_indent <= indent:
            lines[i] = line.rstrip() + ' pass'
        next_indent = indent
    return signatures('\n'.join(lines))[1]


def proposed(task, answer):
    blocks = re.findall(r'(?ms)^```(?:python|py)?[ \t]*\n(.*?)^```[ \t]*$', answer)
    if len(blocks) != 1 or len(blocks[0]) > 16000 or '\x00' in blocks[0]:
        incompatible()
    code = blocks[0].strip('\n')
    try:
        expected = contract_signatures(task.STARTER)
        tree, actual = signatures(code)
        # Syntax/entrypoint check only. This module never runs submitted source.
        if not expected:
            incompatible()
        if not expected.items() <= actual.items():
            # A few shipped solutions use older positional parameter names or omit
            # an optional serialization helper. Accept only a complete interface
            # already present in that task's own immutable catalog. No body matching.
            interfaces = (signatures(s['code'])[1] for s in task.SOLUTIONS)
            if not any(shape and shape.items() <= actual.items() for shape in interfaces):
                incompatible()
        allowed = {
            'typing',
            'collections',
            'math',
            'heapq',
            'bisect',
            'itertools',
            'functools',
            'operator',
            're',
            'statistics',
            'string',
            'dataclasses',
            'fractions',
            'csv',
            'random',
            '__future__',
        }
        for item in tree.body:
            if isinstance(item, ast.Assign) and all(isinstance(t, ast.Name) for t in item.targets):
                if all(
                    isinstance(
                        n, (ast.Tuple, ast.List, ast.Load, ast.Constant, ast.UnaryOp, ast.USub, ast.UAdd)
                    )
                    for n in ast.walk(item.value)
                ):
                    continue
            if not isinstance(item, (ast.Import, ast.ImportFrom, ast.ClassDef, ast.FunctionDef)):
                incompatible()
        for node in ast.walk(tree):
            # Guard a concrete model failure: a write following an unconditional
            # return in the same suite. A dedented write belongs to its parent.
            for field in ('body', 'orelse', 'finalbody'):
                suite = getattr(node, field, None)
                if isinstance(suite, list) and any(
                    isinstance(s, (ast.Return, ast.Raise, ast.Continue, ast.Break)) for s in suite[:-1]
                ):
                    raise Refusal(
                        422,
                        'unreachable',
                        'This suggestion has unreachable code. Check indentation after a return, raise, continue or break. Your draft is unchanged.',
                    )
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == 'io':
                if node.attr not in ('StringIO', 'BytesIO'):
                    incompatible()
            if isinstance(node, ast.Import) and any(
                m.name not in allowed and not (m.name == 'io' and not m.asname) for m in node.names
            ):
                incompatible()
            if isinstance(node, ast.ImportFrom) and (node.level or node.module not in allowed):
                incompatible()
            if isinstance(node, ast.Name) and node.id in {
                'open',
                'exec',
                'eval',
                'compile',
                '__import__',
                'breakpoint',
            }:
                incompatible()
            if isinstance(node, ast.FunctionDef):
                for dec in node.decorator_list:
                    if isinstance(dec, ast.Name) and dec.id == 'cache':
                        continue
                    if (
                        isinstance(dec, ast.Call)
                        and isinstance(dec.func, ast.Name)
                        and dec.func.id == 'lru_cache'
                        and not dec.keywords
                        and len(dec.args) <= 1
                        and all(
                            isinstance(a, ast.Constant) and (a.value is None or type(a.value) is int)
                            for a in dec.args
                        )
                    ):
                        continue
                    incompatible()
    except (SyntaxError, ValueError, TypeError, RecursionError, OverflowError):
        incompatible()
    return code


def edit(store, current, data):
    turn = store.one(
        """SELECT * FROM turns WHERE id=? AND status='completed' AND attempt=?
       AND revision=? AND hash=? AND problem=?""",
        (data['turnId'], current['attempt'], current['revision'], current['hash'], store.task.ID),
    )
    if not turn:
        raise Refusal(
            409, 'edit_stale', 'This answer belongs to an earlier draft. Ask about your current code.'
        )
    code = proposed(store.task, turn['answer'])
    if code.strip() == current['code'].strip():
        raise Refusal(422, 'unchanged', 'This suggestion already matches your draft.')
    backup = ''
    if data['action'] == 'prepare':
        PracticeService(store).ensure_idle()
        backup = learning.Learning(store).save(
            current, 'Before Prometheus edit · r' + str(current['revision'])
        )['id']
    return dict(code=code, revision=current['revision'], backup=backup)


def action(db, op, data):
    task = ALL_TASKS.get(data['problemId'])
    if not task or task.VARIANT == 'discussion':
        raise Refusal(404, 'mentor', 'Open an available Python exercise.')
    store = Study(db, task)
    if not store.active():
        raise Refusal(409, 'mentor', 'Open the task before asking for guidance.')
    current = PracticeService(store).current(data)
    if op == 'previewEdit':
        return edit(store, current, data)
    if op == 'planDetour':
        return plan(store, current, data.get('number'))
    PracticeService(store).ensure_idle()
    if op == 'startDetour':
        choice = next(
            (c for c in choices(task, data.get('number')) if c['problemId'] == data['target']), None
        )
        if not choice:
            raise Refusal(422, 'target', 'This task is outside the suggested path.')
        identity = digest('visit/' + data['requestId'])[:32]
        prior = store.one("SELECT * FROM mentor_visits WHERE id=?", (identity,))
        if prior and (
            prior['attempt'] != current['attempt']
            or prior['revision'] != current['revision']
            or prior['target'] != choice['problemId']
            or prior['ended']
        ):
            raise Refusal(409, 'stale', 'Reopen your mentor suggestions.')
        if not prior:
            db.execute(
                'INSERT INTO mentor_visits VALUES(?,?,?,?,?,NULL)',
                (identity, current['attempt'], current['revision'], choice['problemId'], stamp()),
            )
            store.assist(current, 'mentor/' + identity)
        return dict(choice, id=identity)
    visit = store.one(
        """SELECT m.*,a.problem FROM mentor_visits m JOIN attempts a ON a.id=m.attempt
        WHERE m.id=? AND m.target=?""",
        (data['visit'], task.ID),
    )
    if not visit or visit['problem'] not in ALL_TASKS:
        raise Refusal(409, 'stale', 'Reopen the original exercise from Problems.')
    if not visit['ended']:
        db.execute('UPDATE mentor_visits SET ended=? WHERE id=?', (stamp(), visit['id']))
    return report(db, ALL_TASKS[visit['problem']], visit)
