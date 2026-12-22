"""JSON Schema subset shared by request validation, response tests and OpenAPI 3.1."""
from backend.api.learning import build_schemas
from backend.models.records import Refusal


def obj(fields, optional=(), **kwargs):
    return dict(type="object", properties=fields, required=[k for k in fields if k not in optional],
                additionalProperties=False, **kwargs)


def array(items, **kwargs):
    return dict(type="array", items=items, **kwargs)


def enum(*values):
    return {"enum": list(values)}


def ref(name):
    return {"$ref": "#/components/schemas/" + name}


def write(fields, **kwargs):
    return obj(dict(requestId=ID, **fields), **kwargs)


TEXT = dict(type="string")
CODE = dict(TEXT, maxLength=65536)
ID = dict(TEXT, minLength=1, maxLength=128)
BOOL = dict(type="boolean")
INT = dict(type="integer")
COUNT = dict(INT, minimum=0)
RATING = enum("known", "practice", "learn", None)
PAIR = array(INT, minItems=2, maxItems=2)
# Reuse the same structured payloads for examples, worker receipts and history.
SHORT = dict(TEXT, maxLength=2048)
VOUCHER = obj(dict(id=SHORT, opens=COUNT, closes=COUNT, limit=dict(INT, minimum=1)))
EVENT = obj(dict(event_id=SHORT, user=SHORT, voucher=SHORT, at=COUNT, action=enum('claim', 'release')))
FIELDS = ('clarification', 'policy', 'example', 'tradeoffs')
NOTES = {name: dict(TEXT, maxLength=2000) for name in FIELDS}
DISCUSSION = obj(dict(NOTES, step=dict(COUNT, maximum=4), review=array(enum(*FIELDS), maxItems=4, uniqueItems=True),
                      clarified=array(enum('tie', 'unknown', 'rename', 'ownership'), maxItems=4, uniqueItems=True)),
                 optional=['clarified'])
INPUTS = {"oneOf": [
    obj(dict(call=SHORT, fixture=dict(TEXT, maxLength=4096)), optional=["fixture"]),
    obj(dict(amounts=array(INT), threshold=INT)), obj(dict(target=INT, nums=array(INT))),
    obj(dict(senders=array(TEXT), required=array(TEXT))), obj(dict(s=TEXT, t=TEXT)),
    obj(dict(payload=ref('VoucherPayload'))), obj(dict(payload=ref('ReviewerPayload'))),
]}
RETURN = {"oneOf": [PAIR, INT, SHORT, array(ref('VoucherAvailability'), maxItems=128), ref('ReviewerSelection')]}
CASE = {"oneOf": [obj(dict(id=ID, nums=array(INT), target=INT)), obj(dict(id=ID, inputs=INPUTS))]}
SUMMARY = dict(id=ID, title=TEXT, number=INT, difficulty=TEXT, tags=array(TEXT),
               flagged=BOOL, rating=RATING, solved=BOOL, group=TEXT,
               variant=enum("real-world", "classic", "method", "function", "discussion"), twinId={"type": ["string", "null"]})
OUTPUT = dict(id=ID, value=RETURN, kind=enum("tuple", "str", "int", "list", "dict"), unchanged=BOOL,
              error=dict(TEXT, minLength=1, maxLength=1024),
              stdout=dict(TEXT, maxLength=2048))
SNAPSHOT = dict(attemptId=ID, revision=COUNT)
EITHER = [dict(required=["value"]), dict(required=["error"])]
SCHEMAS = {
    "InterviewDraft": DISCUSSION,
    "VoucherPayload": obj(dict(users=array(SHORT), vouchers=array(VOUCHER), events=array(EVENT), cutoff=COUNT)),
    "ReviewerPayload": obj(dict(changes=array(SHORT), ownershipCsv=TEXT)),
    "VoucherAvailability": obj(dict(user=SHORT, available=array(SHORT, maxItems=128))),
    "ReviewerSelection": obj(dict(reviewer={"type": ["string", "null"], "maxLength": 2048},
                                  counts=dict(type="object", additionalProperties=INT, maxProperties=128),
                                  unowned=array(SHORT, maxItems=128))),
    "SessionTicket": obj(dict(ticket=dict(TEXT, minLength=43, maxLength=43), requestId=ID),
                         optional=["requestId"]),
    "SessionOpened": obj(dict(connected=BOOL)),
    "RetryStatus": obj(dict(problemId={"type": ["string", "null"]})),
    "RetryRequest": write(dict(SNAPSHOT, action=enum("start", "exit"))),
    "ProblemQuery": obj(dict(q=dict(TEXT, maxLength=256)), optional=["q"]),
    "ProblemSummary": obj(SUMMARY),
    "ProblemPage": obj(dict(items=array(ref("ProblemSummary")), total=COUNT)),
    "DraftRevision": obj(dict(id=ID, revision=COUNT, code=CODE, anchor=COUNT, head=COUNT,
                              savedAt=TEXT, hash=TEXT)),
    "Example": {"oneOf": [obj(dict(form["properties"], expected=RETURN, explanation=TEXT))
                          for form in CASE["oneOf"]]},
    "ProblemView": obj(dict(SUMMARY, version=TEXT, variant=TEXT, description=TEXT, starter=CODE,
                            followupCount=COUNT, versions=array(obj(dict(id=ID, number=INT, title=TEXT))),
                            returnRules=array(obj(dict(variant=SUMMARY["variant"], rule=TEXT)), maxItems=2),
                            constraints=array(TEXT), examples=array(ref("Example")),
                            source=obj(dict(catalog=TEXT, key=ID, file=TEXT, sha256=TEXT)), runtime=TEXT,
                            attemptId=ID, assisted=BOOL, retry=BOOL, draft=ref("DraftRevision"),
                            history=array(ref("Execution"), maxItems=50))),
    "DraftPatch": write(dict(expectedRevision=COUNT, code=CODE, anchor=COUNT, head=COUNT,
                             restoredFrom=ID), optional=["restoredFrom"]),
    "ProgressPatch": write(dict(flagged=BOOL, rating=RATING), optional=["flagged", "rating"],
                           minProperties=2),
    "RunRequest": write(SNAPSHOT),
    "SubmissionRequest": write(SNAPSHOT),
    "RunReceipt": obj(dict(id=ID, runner=enum("twoSum", "minWindow", "shortest_burst", "minSubArrayLen",
                                               "shortest_covering_excerpt", "voucher_function",
                                               "voucher_method", "reviewer_function", "practice"),
                            cases=array(CASE, minItems=1, maxItems=20))),
    "CaseOutput": obj(OUTPUT, optional=["error", "value", "stdout", "kind", "unchanged"], oneOf=EITHER),
    "FinishRequest": write(dict(outputs=array(ref("CaseOutput"), minItems=1, maxItems=20))),
    "CancelRequest": write(dict(status=enum("cancelled", "timeout", "error"),
                                message=dict(TEXT, maxLength=1024))),
    "CaseResult": {"oneOf": [
        obj(dict(form["properties"], **OUTPUT, expected=RETURN, passed=BOOL, raw=SHORT),
            optional=["raw", "error", "value", "stdout", "kind", "unchanged"], oneOf=EITHER)
        for form in CASE["oneOf"]]},
    "Execution": obj(dict(SNAPSHOT, id=ID, hash=TEXT, code=CODE, fixture=TEXT, runtime=TEXT,
                          action=enum("run", "submit", "reset"),
                          status=enum("passed", "failed", "running", "timeout", "cancelled", "error", "saved"),
                          stale=BOOL, assisted=BOOL, retry=BOOL, createdAt=TEXT, endedAt={"type": ["string", "null"]},
                          results=array(ref("CaseResult")), message=TEXT)),
    "RevealRequest": write(dict(attemptId=ID, revision=COUNT, forGhost=BOOL), optional=["revision","forGhost"]),
    "Solution": obj(dict(title=TEXT, code=CODE, explanation=TEXT, time=TEXT, space=TEXT)),
    "SolutionList": obj(dict(solutions=array(ref("Solution")), hints=array(TEXT), followups=array(TEXT),
                               saved=array(obj(dict(title=SHORT, code=CODE, archiveId=ID),
                                               optional=["archiveId"]), maxItems=16)), optional=["saved"]),
    "ResetRequest": write(SNAPSHOT),
    "Error": obj(dict(code=TEXT, message=TEXT, requestId=TEXT, current=ref("DraftRevision")),
                 optional=["current"]),
}
SCHEMAS.update(build_schemas())


def validate(schema, data, key="payload"):
    if "$ref" in schema:
        name = schema["$ref"].split("/")[-1]
        if name in SCHEMAS:
            return validate(SCHEMAS[name], data, key)
        from backend.schemas.chat import SCHEMAS as CHAT_SCHEMAS
        return validate(CHAT_SCHEMAS[name], data, key)
    kind = schema.get("type")
    if not kind and "oneOf" in schema:
        matches = 0
        for variant in schema["oneOf"]:
            try:
                validate(variant, data, key)
            except Refusal:
                continue
            matches += 1
        valid = matches == 1
    elif "enum" in schema:
        valid = any(type(data) is type(option) and data == option for option in schema["enum"])
    elif kind == "object" and isinstance(schema.get("additionalProperties"), dict):
        valid = type(data) is dict and len(data) <= schema.get("maxProperties", len(data))
        if valid:
            for name, item in data.items():
                validate(SHORT, name, key)
                validate(schema["additionalProperties"], item, key)
    elif kind == "object":
        valid = (type(data) is dict and len(data) >= schema.get("minProperties", 0)
                 and set(schema["required"]) <= data.keys() <= schema["properties"].keys())
        if valid and "oneOf" in schema:
            valid = sum(set(s["required"]) <= data.keys() for s in schema["oneOf"]) == 1
        if valid:
            for name, required in schema.get("dependentRequired", {}).items():
                if name in data and not set(required) <= data.keys():
                    raise Refusal(422, "invalid", "Incomplete request context.")
            for field, value in data.items():
                validate(schema["properties"][field], value, field)
    elif kind == "array":
        valid = (type(data) is list and
                 schema.get("minItems", 0) <= len(data) <= schema.get("maxItems", len(data)))
        if valid:
            for value in data:
                validate(schema["items"], value, key)
            if schema.get("uniqueItems"):
                valid = len(set(data)) == len(data)
    elif isinstance(kind, list):
        if data is None and "null" in kind:
            return
        return validate(dict(schema, type=kind[0]), data, key)
    elif kind == "integer":
        valid = type(data) is int and schema.get("minimum", data) <= data <= schema.get("maximum", data)
    elif kind == "boolean":
        valid = type(data) is bool
    else:
        valid = (type(data) is str and
                 schema.get("minLength", 0) <= len(data) <= schema.get("maxLength", len(data)))
        if valid:
            data.encode("utf-8", "strict")
    if not valid:
        raise Refusal(422, "invalid", "Invalid " + key + ". Check the submitted fields.")
