"""Load the public practice tracks. A reading suggestion never grants solve credit."""
from hashlib import sha256
import json
from pathlib import Path
import re

from problems import library, reviewer_interview
from problems.library import LibraryTask

ROOT = Path(__file__).parent
ORIGINALS = ('foundations', 'operations', 'networks')


def make_task(row, key, group, filename, label, number=0):
    signature = row['signature']
    fn = row.get('entry') or re.match(r'def (\w+)\(', signature)[1]
    starter = row.get('starter', signature + '\n    ')
    tests = [dict(test, fn=test.get('fn', fn)) for test in row['tests']]
    fingerprint = sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()
    library.STARTER_HASHES[key] = [sha256(starter.encode()).hexdigest()]
    return LibraryTask(dict(
        row, id=key, starter=starter, tests=tests, fixture=group + '-' + fingerprint[:12],
        source=dict(catalog=label, key=group, file=filename, sha256=fingerprint),
        summary=dict(id=key, group=group, title=row['title'], number=number,
                     variant='real-world', twinId=None, difficulty=row['difficulty'], tags=row['tags'])
    ))


def read(file):
    return json.loads((ROOT / file).read_text(encoding='utf8'))


def load():
    for pack_index, pack in enumerate(ORIGINALS):
        for index, row in enumerate(read(pack + '.json'), 1):
            group = f'P-{25 * pack_index + index:02}'
            yield make_task(row, 'original:' + group, group, pack + '.json', pack.title())
    for index, row in enumerate(read('weeks.json')):
        # Keep the author's original weekly identifiers for opt-in local backup imports.
        old = index + (11 if index < 20 else 61)
        yield make_task(row, f'junli:{old}:real-world', row['group'], 'weeks.json',
                        'Week ' + row['group'][1], row['number'])
    yield reviewer_interview


TASKS = {task.ID: task for task in load()}


def versions(task):
    return []


def return_rules(task):
    return []
