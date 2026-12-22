"""Controlled variation draws and delayed, independent checks of changed rules."""

from collections import defaultdict
from datetime import datetime, timedelta
from random import SystemRandom
import json

from backend.models.records import stamp, digest, Refusal
from backend.repositories.practice import Study
from problems.registry import ALL_TASKS, CUSTOM

PROOF = 'Prove You Know It'
CUSTOM_SET = 'Custom'
NAMES = dict(
    pairs='Target pairs',
    balance='Net changes',
    distinct='Distinct symbols',
    threshold='Threshold windows',
    signals='Signal spikes',
    coverage='Shift coverage',
    grid='Connected cells',
    bounds='Sorted boundaries',
    ranking='Ranked data',
    spacing='Placement and spacing',
)
_DRAW = SystemRandom()


def exposure(db):
    # Presence in the on-demand library means a learner opened this contract.
    seen = {r[0] for r in db.execute("SELECT problem FROM progress WHERE problem LIKE 'practice:%'")}
    for row in db.execute("SELECT body FROM study_sessions WHERE mode!='today'"):
        seen.update(item['problemId'] for item in json.loads(row[0])['items'])
    return seen


def proof_pool(db, seen):
    # An exact parent link is required. Do not infer equivalence from skills.
    green = {
        row['problem']: row['known_since']
        for row in db.execute(
            "SELECT problem, known_since FROM progress WHERE rating='known' AND known_since IS NOT NULL"
        )
    }
    now = datetime.fromisoformat(stamp())
    available, waiting = {}, {}

    def opens(key):
        since = datetime.fromisoformat(green[key])
        recent = db.execute(
            """SELECT MAX(e.ended) FROM attempts a JOIN executions e ON e.attempt=a.id
            WHERE a.problem=? AND e.action='submit' AND e.stale=0 AND e.status IN ('passed','failed')""",
            (key,),
        ).fetchone()[0]
        start = max(since, datetime.fromisoformat(recent)) if recent else since
        return start + timedelta(days=1)

    dates = {}
    for task in CUSTOM.values():
        if task.ID in seen:
            continue
        parents = [key for key in task.PARENTS if key in green and key in ALL_TASKS]
        if not parents:
            continue
        # Every eligible source has its own delay, including its latest Submit.
        for key in parents:
            if key not in dates:
                dates[key] = opens(key)
        origin = min(parents, key=dates.get)
        due = dates[origin]
        if due <= now:
            store = Study(db, ALL_TASKS[origin])
            had_help = bool(
                db.execute(
                    """SELECT 1 FROM attempts a JOIN assistance h ON h.attempt=a.id
                    WHERE a.problem=? LIMIT 1""",
                    (origin,),
                ).fetchone()
            )
            available[task.ID] = dict(
                origin=origin,
                since=green[origin],
                due=due.isoformat(),
                assisted=had_help,
                submitted=store.summary()['solved'],
            )
        else:
            waiting[task.FAMILY] = min(due, waiting.get(task.FAMILY, due))
    return available, waiting


def options(db):
    seen = exposure(db)
    pool, waiting = proof_pool(db, seen)
    ready = {CUSTOM[k].FAMILY for k in pool}
    later = [date for family, date in waiting.items() if family not in ready]
    families = []
    for key, name in NAMES.items():
        tasks = [t for t in CUSTOM.values() if t.FAMILY == key]
        if tasks:
            families.append(
                dict(id=key, title=name, available=sum(t.ID not in seen for t in tasks), total=len(tasks))
            )
    return dict(
        families=families,
        ready=len(ready),
        waiting=len(later),
        earliest=min(later).isoformat() if later else '',
    )


def draw(db, data):
    seen = exposure(db)
    choices = [
        key
        for key, t in CUSTOM.items()
        if (not data['family'] or t.FAMILY == data['family'])
        and (data['preference'] == 'any' or key not in seen)
    ]
    if not choices:
        raise Refusal(
            409, 'no_variation', 'No matching unseen exercise. Choose a different family or include repeats.'
        )
    # One request ID gives one draw among the currently eligible contracts.
    key = min(choices, key=lambda k: digest(data['requestId'] + '|' + k))
    return dict(problemId=key)


def select(db, config):
    from backend.services.planning import _skills

    if config['mode'] != 'challenge':
        raise Refusal(422, 'mode', 'Choose a Prometheus challenge for custom practice.')
    proving = config['collection'] == PROOF
    seen = exposure(db)
    if proving and any(config[k] for k in ('topic', 'format', 'difficulty')):
        raise Refusal(422, 'invalid_filter', 'Delayed checks use the eligible ratings without filters.')
    parents, later = proof_pool(db, seen) if proving else ({}, {})
    groups = defaultdict(list)
    for task in CUSTOM.values():
        if proving and task.ID not in parents:
            continue
        if config['format'] not in ('', 'real-world'):
            continue
        if config['difficulty'] and task.SUMMARY['difficulty'] != config['difficulty']:
            continue
        if config['topic'] and config['topic'] not in _skills(task):
            continue
        groups[task.FAMILY].append(task)
    keys = list(groups)
    _DRAW.shuffle(keys)
    items = []
    for family in keys[: config['count']]:
        tasks = groups[family]
        t = _DRAW.choice([t for t in tasks if t.ID not in seen] or tasks)
        reason = (
            'A new rule from a qualified exercise family.'
            if t.ID not in seen
            else 'Another attempt at a familiar contract.'
        )
        item = dict(problemId=t.ID, reason=reason, prompt='Predict the return value before writing code.')
        if proving:
            item['proof'] = parents[t.ID]
        items.append(item)
    return dict(
        items=items, eligible=len(keys), starter=False, dueAt=min(later.values()).isoformat() if later else ''
    )


def debrief(task, item):
    prior = item.get('proof')
    if not prior:
        return []
    parent = ALL_TASKS[prior['origin']]
    source = parent.SUMMARY['title']
    lines = [
        f"Changed requirement from {source} · {task.CHANGE}",
        (
            "Earlier practice had recorded help."
            if prior['assisted']
            else "No help recorded on the original in Practice."
        )
        + (
            " The original has a passing submission."
            if prior['submitted']
            else "The original rating is a self-check."
        ),
    ]
    if item['outcome'] == 'passed':
        lines.append(
            'Passed the changed requirement on its first recorded attempt in Practice. Your original rating stays the same.'
        )
    else:
        lines.append('Your original rating stays the same. No transfer pass was recorded.')
    return lines
