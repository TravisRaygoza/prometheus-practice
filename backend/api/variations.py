"""Custom practice, separated from the default catalog and protected assessments."""

from backend.repositories import retry
from backend.schemas.practice import COUNT, ID, SHORT, array, obj, enum

ROUTES = [
    ('GET', '/variations', 'practiceVariations', None, 'VariationOptions'),
    ('POST', '/variations/draw', 'drawVariation', 'VariationRequest', 'VariationChoice'),
]
OPERATIONS = {r[2] for r in ROUTES}
SCHEMAS = {
    'VariationOptions': obj(
        dict(
            families=array(obj(dict(id=ID, title=SHORT, available=COUNT, total=COUNT))),
            ready=COUNT,
            waiting=COUNT,
            earliest=SHORT,
        )
    ),
    'VariationRequest': obj(dict(requestId=ID, family=SHORT, preference=enum('fresh', 'any'))),
    'VariationChoice': obj(dict(problemId=ID)),
}


def execute(db, operation, item, data):
    retry.require_unlocked(db)
    from backend.services.variations import options, draw

    return options(db) if operation == 'practiceVariations' else draw(db, data)
