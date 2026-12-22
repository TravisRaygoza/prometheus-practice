"""Explicit, reviewable learner preferences and limited cross-thread memory."""

from backend.schemas.practice import ID, TEXT, COUNT, enum, obj, write, array, ref
from backend.repositories import retry
from backend.services import memory

ROUTES = [
    ('GET', '/memory', 'memoryHome', None, 'MemoryHome'),
    ('POST', '/memory', 'storeMemory', 'MemoryChange', 'MemoryHome'),
]
OPERATIONS = {r[2] for r in ROUTES}
VALUE = dict(TEXT, maxLength=240)
CATEGORY = enum(*memory.CATEGORIES)
SCHEMAS = {
    'MemoryChange': write(
        dict(
            version=ID,
            action=enum('save', 'forget'),
            id=ID,
            category=CATEGORY,
            scope=ID,
            note=VALUE,
            source=ID,
        ),
        optional=['id', 'category', 'scope', 'note', 'source'],
    ),
    'MemoryItem': obj(
        dict(
            id=ID,
            category=CATEGORY,
            scope=ID,
            label=TEXT,
            note=VALUE,
            source=ID,
            revision=COUNT,
            created=TEXT,
            updated=TEXT,
            evidence=TEXT,
        )
    ),
    'MemoryHome': obj(dict(version=ID, items=array(ref('MemoryItem')))),
}


def execute(db, op, data):
    retry.require_unlocked(db)
    return memory.store(db, data) if op == 'storeMemory' else memory.home(db)
