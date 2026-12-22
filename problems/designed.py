"""Rebuild an immutable exercise from a v1 recipe, never from executable model output.

The ID carries only closed choices, a safe scenario label and the public example.
It is sufficient for recovery on another installation with the same recipe format.
"""

from functools import lru_cache
from hashlib import sha256
from itertools import combinations
import operator
import re
from typing import NamedTuple

from problems.library import LibraryTask

METRICS = {
    'window': {
        'sum': ('the sum of its values', 'sum(part)'),
        'distinct': ('the number of distinct values', 'len(set(part))'),
        'odd': ('the number of odd values', 'sum(x % 2 for x in part)'),
        'spread': ('its maximum minus its minimum', 'max(part) - min(part)'),
    },
    'pair': {
        'sum': ('the sum of the two values', 'a + b'),
        'difference': ('the absolute difference between the two values', 'abs(a - b)'),
        'product': ('the product of the two values', 'a * b'),
    },
}
COMPARE = {
    'equal': ('equal to', '==', operator.eq),
    'atleast': ('at least', '>=', operator.ge),
    'atmost': ('at most', '<=', operator.le),
}
GOALS = {'count': 'the number of qualifying {}', 'longest': 'the greatest {}', 'shortest': 'the smallest {}'}
OPS = {
    'count': 'answer += 1',
    'longest': 'answer = max(answer, size)',
    'shortest': 'answer = size if not answer else min(answer, size)',
}
BLOCKED = re.compile(
    r'\b(ignore|instructions?|override|prompt|return|execute|run|password|system|secret|developer|assistant|follow|obey|apikey|token|please|forget|instead|reveal|show|grading|output|input|chat|malware|skip|upload|http|localhost)\b'
)


class Recipe(NamedTuple):
    family: str
    metric: str
    comparison: str
    goal: str
    width: int
    theme: str
    k: int
    data: tuple

    @property
    def rule(self):
        return self[:5]

    @property
    def key(self):
        return 'design1:' + ':'.join(
            [
                *self[:4],
                str(self.width),
                self.theme.replace(' ', '-'),
                str(self.k),
                '.'.join(map(str, self.data)),
            ]
        )

    def valid(self):
        return (
            self.family in METRICS
            and self.metric in METRICS[self.family]
            and self.comparison in COMPARE
            and self.goal in GOALS
            and 1 <= self.width <= 4
            and len(self.theme) <= 28
            and re.fullmatch('[a-z]{2,16}(?: [a-z]{2,16}){0,3}', self.theme)
            and not BLOCKED.search(self.theme)
            and 0 <= self.k <= 99
            and 5 <= len(self.data) <= 10
            and all(0 <= v <= 20 for v in self.data)
            and len(set(self.data)) >= 2
        )


def parse(text):
    """Only a bounded record can enter the compiler. Discard prose and malformed requests."""
    if not isinstance(text, str) or len(text) > 240 or not text.isascii():
        raise ValueError
    f, m, op, g, width, theme, k, sample = (p.lower().strip() for p in text.strip().split('|'))
    sample = sample.removeprefix('[').removesuffix(']')
    if not re.fullmatch(r'[0-9, ]+', sample):
        raise ValueError
    spec = Recipe(
        f,
        m,
        op.replace(' ', '').replace('_', ''),
        g,
        int(width),
        theme,
        int(k),
        tuple(map(int, sample.split(','))),
    )
    if not spec.valid():
        raise ValueError
    return spec


def decode(key):
    if not isinstance(key, str) or len(key) > 110 or not key.startswith('design1:'):
        raise ValueError
    params = key.split(':')[1:]
    if len(params) != 8:
        raise ValueError
    params[5] = params[5].replace('-', ' ')
    params[-1] = params[-1].replace('.', ',')
    r = parse('|'.join(params))
    if r.key != key:
        raise ValueError
    return r


def oracle(r, values, k):
    """Independent enumeration of inclusive index intervals, never the rendered solutions."""
    ok = COMPARE[r.comparison][2]
    pair = r.family == 'pair'
    matches = []
    for start, stop in combinations(range(len(values) + int(not pair)), 2):
        size = stop - start
        if size < r.width:
            continue
        part = [values[start], values[stop]] if pair else values[start:stop]
        if r.metric == 'sum':
            score = sum(part)
        elif r.metric == 'product':
            score = part[0] * part[1]
        elif r.metric == 'distinct':
            score = len(set(part))
        elif r.metric == 'odd':
            score = sum(v & 1 for v in part)
        else:
            score = max(part) - min(part)
        if ok(score, k):
            matches.append((start, stop))
    lengths = [b - a for a, b in matches]
    answer = {'count': len(lengths), 'shortest': min(lengths, default=0), 'longest': max(lengths, default=0)}[
        r.goal
    ]
    return answer, matches


def references(r):
    # All executable text is authored here. The model only selects checked enum values.
    signature = 'def solve(values, k):'
    n = r.width
    op = COMPARE[r.comparison][1]
    expr = METRICS[r.family][r.metric][1]
    update = OPS[r.goal]
    pair = r.family == 'pair'
    if pair:
        simple = f"""    answer = 0
    for i, a in enumerate(values):
        for j in range(i + {n}, len(values)):
            b = values[j]
            size = j - i
            if {expr} {op} k:
                {update}
    return answer"""
        fast = f"""    earlier = {{}}
    answer = 0
    for j in range({n}, len(values)):
        i = j - {n}
        x = values[i]
        { {'count': 'earlier[x] = earlier.get(x, 0) + 1', 'longest': 'earlier.setdefault(x, i)', 'shortest': 'earlier[x] = i'}[r.goal] }
        b = values[j]
        for a, saved in earlier.items():
            if {expr} {op} k:
                {'answer += saved' if r.goal == 'count' else 'size = j - saved'}
{'                ' + update + chr(10) if r.goal != 'count' else ''}    return answer"""
        efficient = (
            'Group earlier values',
            'O(n · u), where u is the number of distinct values',
            'O(u)',
            'Only add the left endpoint once it is far enough away. Store '
            + {
                'count': 'its frequency',
                'longest': 'the earliest index',
                'shortest': 'the latest eligible index',
            }[r.goal]
            + ' for each value. Here u is at most 21.',
        )
    else:
        simple = f"""    answer = 0
    for size in range({n}, len(values) + 1):
        for start in range(len(values) - size + 1):
            part = values[start:start + size]
            if {expr} {op} k:
                {update}
    return answer"""
        # For each right endpoint, valid left endpoints form a contiguous range.
        # Compute its two boundaries using monotonicity of the non-negative metric.
        init, add, remove, score = {
            'sum': ('total = 0', 'total += value', 'total -= values[left]', 'total'),
            'odd': ('odds = 0', 'odds += value % 2', 'odds -= values[left] % 2', 'odds'),
            'distinct': (
                'counts = {}',
                'counts[value] = counts.get(value, 0) + 1',
                'old = values[left]\n                counts[old] -= 1\n                if not counts[old]:\n                    del counts[old]',
                'len(counts)',
            ),
            'spread': (
                'counts = {}',
                'counts[value] = counts.get(value, 0) + 1',
                'old = values[left]\n                counts[old] -= 1\n                if not counts[old]:\n                    del counts[old]',
                'max(counts) - min(counts)',
            ),
        }[r.metric]
        lower = {'equal': 'low[right]', 'atleast': '0', 'atmost': 'low[right]'}[r.comparison]
        upper = 'right - ' + str(n) + ' + 1'
        if r.comparison != 'atmost':
            upper = f'min({upper}, high[right] - 1)'
        boundaries = ''
        if r.comparison != 'atleast':
            boundaries += '    low = starts(k)\n'
        if r.comparison != 'atmost':
            boundaries += '    high = starts(k - 1)\n'
        move = {
            'count': 'answer += last - first + 1',
            'shortest': 'size = right - last + 1\n            ' + update,
            'longest': 'size = right - first + 1\n            ' + update,
        }[r.goal]
        fast = f"""    def starts(limit):
        # First start whose window score is at most limit.
        left = 0
        {init}
        result = []
        for right, value in enumerate(values):
            {add}
            while left <= right and {score} > limit:
                {remove}
                left += 1
            result.append(left)
        return result

{boundaries}    answer = 0
    for right in range(len(values)):
        first = {lower}
        last = {upper}
        if first <= last:
            {move}
    return answer"""
        efficient = (
            'Moving left boundaries',
            'O(n) with values in 0–20',
            'O(n)',
            'Extending a window never decreases this score. Find the first allowed start for each end. A score of exactly k lies between the boundaries for k and k − 1. Cap the last start to enforce the minimum length.',
        )

    def sol(body, title, time, space, why):
        return dict(code=signature + '\n' + body, title=title, time=time, space=space, explanation=why)

    return [
        sol(fast, *efficient),
        sol(
            simple,
            'Enumerate the candidates',
            'O(n²)' if pair else 'O(n³)',
            'O(1)' if pair else 'O(n)',
            'Visit each legal choice exactly once and test its score. The small input limit allows this direct approach.',
        ),
    ]


def samples(r):
    # The public proposal is always the first call. Include exact boundaries and
    # distinguish a neighboring rule and a constant answer independently.
    n = r.width + (r.family == 'pair')
    boundary = {
        'distinct': 1,
        'odd': 0,
        'sum': 2 * n if r.family == 'window' else 4,
        'spread': 0,
        'difference': 0,
        'product': 4,
    }[r.metric]
    cases = [
        (list(r.data), r.k),
        ([2] * n, boundary),
        ([1] * max(0, n - 1), 1),
        ([], 0),
        ([0] * 9, 0),
        ([1] * 9, 1),
        ([20, 0, 20, 0, 20, 0, 20, 0], 20),
        ([1, 4, 2, 1, 7, 9, 2], 3),
        ([1] * 10, 99),
    ]
    for i in range(6):
        raw = sha256(f'{r.key}/check/{i}'.encode()).digest()
        values = [v % 8 for v in raw[: 7 + i]]
        cases.append((values, [0, 1, 2, 4, 5, 8][i]))
    return cases


def exercise(r):
    name = ' '.join(
        word.upper() if word in ('id', 'ids', 'ip', 'cpu', 'api', 'db', 'sql') else word
        for word in r.theme.split()
    )
    name = name[:1].upper() + name[1:]
    pair = r.family == 'pair'
    unit = 'index gap' if pair else 'window length'
    what = GOALS[r.goal].format(
        ('pairs' if pair else 'windows') if r.goal == 'count' else 'qualifying ' + unit
    )
    scoring = METRICS[r.family][r.metric][0]
    rule = COMPARE[r.comparison][0]
    choice = (
        f'Consider pairs of positions i < j with j − i ≥ {r.width}. The index gap is j − i.'
        if pair
        else f'Consider nonempty contiguous windows of at least {r.width} values. The length includes both endpoints.'
    )
    brief = f'You receive a sequence of measurements in time order for {name}. {choice}\n\nA candidate qualifies if {scoring} is {rule} k. Return {what}. If none qualify, return 0. Different positions count separately, even when the values repeat. Overlap is allowed.'
    key = r.key
    tests = []
    for i, (values, k) in enumerate(samples(r)):
        expected, matched = oracle(r, values, k)
        if not matched:
            explanation = 'No candidate satisfies both conditions.'
        else:
            a, b = matched[0] if r.goal == 'count' else next((a, b) for a, b in matched if b - a == expected)
            example = f'indices {a} and {b}' if pair else f'values[{a}:{b}]'
            count = len(matched)
            noun = ('pair' if pair else 'window') + ('s' if count != 1 else '')
            end = '' if r.goal == 'count' else f' with {unit} {expected}'
            explanation = f'{count} qualifying {noun}. One example is {example}{end}.'
        tests.append(
            dict(
                fn='solve',
                args=[values, k],
                expected=expected,
                judge='integer',
                preserveInput=True,
                name=explanation,
            )
        )
    if not any(t['expected'] for t in tests) or not any(t['expected'] == 0 for t in tests):
        raise ValueError('Degenerate test suite')
    signature = 'def solve(values, k):'
    metric = {
        'distinct': 'Distinct values',
        'odd': 'Odd values',
        'spread': 'Range',
        'sum': 'Sum',
        'difference': 'Difference',
        'product': 'Product',
    }[r.metric]
    action = {
        'count': 'Count pairs' if pair else 'Count windows',
        'shortest': 'Shortest gap' if pair else 'Shortest window',
        'longest': 'Longest gap' if pair else 'Longest window',
    }[r.goal]
    title = f"{name} · {action}"
    row = dict(
        id=key,
        fixture=key + ':v1',
        starter=signature + '\n    ',
        signature=signature,
        setup=None,
        description=brief,
        constraints=[
            '0 ≤ len(values) ≤ 200. Every measurement is an integer from 0 to 20.',
            'k is an integer from 0 to 99. Use zero-based positions. Return an int and leave values unchanged.',
        ],
        summary=dict(
            id=key,
            title=title,
            group='Generated',
            variant='real-world',
            number=0,
            twinId=None,
            tags=['Array', 'Hash maps' if pair else 'Sliding window', metric],
            difficulty='Medium',
        ),
        tests=tests,
        solutions=references(r),
        followups=[
            'How would you return the matching positions instead? Decide the tie rule before changing your code.',
            'What changes if negative numbers are allowed? Which parts of your approach still work?',
        ],
        source=dict(
            catalog='Prometheus Algorithms · AI exercise with local checks',
            key=key,
            file='problems/designed.py',
            sha256=sha256(key.encode()).hexdigest(),
        ),
    )
    task = LibraryTask(row)
    task.PARENTS = ()
    return task


@lru_cache(maxsize=256)
def resolve(key):
    try:
        return exercise(decode(key))
    except (ValueError, TypeError, OverflowError):
        return None
