"""Authenticated browsing of the opt-in offline LeetCode index."""

from backend.repositories import retry
from backend.schemas.practice import BOOL, COUNT, ID, SHORT, array, enum, obj, ref

ROUTES = [
    ("GET", "/explore", "exploreList", "ExploreQuery", "ExplorePage"),
    ("GET", "/explore/{id}", "exploreCard", None, "ExploreCard"),
]
OPERATIONS = {route[2] for route in ROUTES}
FIELDS = dict(
    q=dict(SHORT, maxLength=128),
    topic=dict(SHORT, maxLength=60),
    difficulty=enum("Easy", "Medium", "Hard"),
    scope=enum("runnable", "index", "paths"),
    page=dict(ID, maxLength=4),
)
ROW = dict(
    number=COUNT, title=SHORT, difficulty=enum("Easy", "Medium", "Hard"), topics=array(SHORT), runnable=BOOL
)
LINKS = array(obj(dict(entry=ref("ExploreEntry"), reason=SHORT)))
SCHEMAS = {
    "ExploreQuery": obj(FIELDS, optional=list(FIELDS)),
    "ExploreEntry": obj(ROW),
    "ExplorePage": obj(
        dict(
            total=COUNT,
            start=COUNT,
            page=COUNT,
            pages=COUNT,
            topics=array(SHORT),
            items=array(ref("ExploreEntry"), maxItems=20),
        )
    ),
    "ExploreCard": obj(
        dict(
            entry=ref("ExploreEntry"),
            source=SHORT,
            summary=SHORT,
            prompts=array(SHORT),
            prerequisites=LINKS,
            warmups=LINKS,
            related=LINKS,
            next=LINKS,
            versions=array(obj(dict(problemId=ID, group=SHORT))),
        )
    ),
}


def execute(db, operation, item, data):
    retry.require_unlocked(db)
    from backend.services.explore import card, search

    return card(item) if operation == "exploreCard" else search(data)
