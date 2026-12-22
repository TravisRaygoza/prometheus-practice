"""First-party mentor actions. Model replies can supply inert source text only."""

from backend.schemas.practice import ID, TEXT, CODE, COUNT, enum, obj, write, array
from backend.repositories import retry
from backend.services import mentor

ROUTES = [
    ('POST', '/mentor/plan', 'planDetour', 'DetourQuery', 'DetourPlan'),
    ('POST', '/mentor/visit', 'startDetour', 'DetourStart', 'DetourLink'),
    ('POST', '/mentor/return', 'endDetour', 'DetourEnd', 'DetourLink'),
    ('POST', '/mentor/edit', 'previewEdit', 'MentorEdit', 'EditPreview'),
]
OPERATIONS = {r[2] for r in ROUTES}
SCOPE = dict(problemId=ID, attemptId=ID, revision=COUNT)
LINK = obj(dict(id=ID, problemId=ID, title=TEXT, reason=TEXT))
SCHEMAS = {
    'DetourQuery': write(dict(SCOPE, number=dict(COUNT, minimum=1, maximum=99999)), optional=['number']),
    'DetourStart': write(
        dict(SCOPE, target=ID, number=dict(COUNT, minimum=1, maximum=99999)), optional=['number']
    ),
    'DetourEnd': write(dict(SCOPE, visit=ID)),
    'DetourLink': LINK,
    'DetourPlan': obj(
        dict(prompt=TEXT, observation=TEXT, choices=array(LINK, maxItems=3), back=LINK), optional=['back']
    ),
    'MentorEdit': write(dict(SCOPE, turnId=ID, action=enum('preview', 'prepare'))),
    'EditPreview': obj(dict(code=CODE, revision=COUNT, backup=TEXT)),
}


def execute(db, op, data):
    retry.require_unlocked(db)
    return mentor.action(db, op, data)
