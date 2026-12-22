"""Print practice examples from only the three original public packs.

This is a reproducible sample format, not the original training or evaluation set.
The script never opens a study database, conversation, backup or local model.
"""
import json
from pathlib import Path


def examples():
    folder = Path(__file__).resolve().parents[1] / 'problems'
    for pack in ('foundations', 'operations', 'networks'):
        for item in json.loads((folder / f'{pack}.json').read_text(encoding='utf8')):
            contract = item['description']
            yield dict(question=contract + '\nWhat is one hint to start?', answer=item['hints'][0])
            first, second = item['solutions']
            yield dict(question=contract + '\nCompare two ways to solve this.',
                       answer='\n'.join(f"{s['title']} ({s['time']} time, {s['space']} space). "
                                        f"{s['explanation']}" for s in (first, second)))


if __name__ == '__main__':
    for row in examples():
        print(json.dumps(row, ensure_ascii=False))
