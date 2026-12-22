"""Learning API and its request/response contract. No model or network dependency."""
from backend.models.records import Refusal

ROUTES = [
    ("GET", "/problems/{id}/learning", "learning", None, "LearningView"),
    ("POST", "/problems/{id}/reflect", "reflect", "ReflectionRequest", "Reflection"),
    ("POST", "/problems/{id}/save-solution", "saveSolution", "SaveSolutionRequest", "SavedSolution"),
    ("POST", "/problems/{id}/read-solution", "readSolution", "ReadSolutionRequest", "SavedCode"),
    ("POST", "/problems/{id}/review", "review", "ReviewRequest", "ReviewReceipt"),
]


def build_schemas():
    from backend.schemas.practice import BOOL, CODE, COUNT, ID, SNAPSHOT, TEXT, array, enum, obj, ref, write

    name = dict(TEXT, minLength=1, maxLength=60)
    answer = dict(time=dict(TEXT, maxLength=120), space=dict(TEXT, maxLength=120),
                  explanation=dict(TEXT, maxLength=1200))
    return {
        "ReflectionRequest": write(dict(SNAPSHOT, **answer)),
        "Reflection": obj(dict(SNAPSHOT, **answer, createdAt=TEXT)),
        "SaveSolutionRequest": write(dict(SNAPSHOT, name=name, submissionId=ID), optional=["submissionId"]),
        "SavedSolution": obj(dict(id=ID, name=name, createdAt=TEXT, assisted=BOOL, passed=BOOL, revision=COUNT)),
        "ReadSolutionRequest": write(dict(SNAPSHOT, id=ID)),
        "SavedCode": obj(dict(code=CODE)),
        "ReviewRequest": write(dict(SNAPSHOT, id=ID, action=enum("dismiss", "correct"),
                                    note=dict(TEXT, maxLength=300))),
        "ReviewReceipt": obj(dict(ok=enum(True))),
        "Recommendation": obj(dict(id=ID, problemId=ID, title=TEXT, reason=TEXT, prompt=TEXT,
                                   action=enum("retry", "practice", "complexity"), evidence=array(TEXT))),
        "LearningView": obj(dict(next={"oneOf": [ref("Recommendation"), enum(None)]},
                                 saved=array({"oneOf": [ref("SavedSolution"), obj(dict(
                                     id=ID, name=TEXT, createdAt=TEXT, origin=enum("junli")))]}),
                                 reflections=array(ref("Reflection")),
                                 question=TEXT, stats=obj(dict(attempts=COUNT, assisted=COUNT,
                                                               independent=COUNT, retries=COUNT)))),
    }


def execute(store, operation, item_id, data):
    from backend.services.learning import Learning
    from backend.services.practice import PracticeService

    if store.task.VARIANT == "discussion":
        raise Refusal(409, "discussion", "Choose a coding exercise to review Python work.")
    service = Learning(store)
    if operation == "learning":
        return service.view()
    current = PracticeService(store).current(data)
    if operation == "reflect":
        return service.reflect(current, data)
    if operation == "saveSolution":
        return service.save(current, data["name"].strip(), data.get("submissionId"))
    if operation == "readSolution":
        return service.read(current, data["id"])
    if operation == "review":
        return service.review(data)
    raise Refusal(404, "unknown_route", "Unknown learning operation.")
