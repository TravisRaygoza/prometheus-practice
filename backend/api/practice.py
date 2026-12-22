"""Authenticated Practice API. The loopback host enforces session and origin checks."""
import json
import re
import sqlite3
from urllib.parse import parse_qsl, unquote, urlsplit

from backend.api import learning, transfer, sessions, explore, variations, interviews, mentor, memory, workshop
from backend.database.practice import Database
from backend.models.records import Refusal, digest, uid
from backend.repositories import retry
from backend.repositories.practice import Study
from backend.schemas.practice import SCHEMAS, ID, ref, validate
from backend.services.practice import PracticeService
from problems.registry import installed

PREFIX = "/api/practice"
# Method, template, operation, input, response. One source for dispatch and the external contract.
ROUTES = [
    ("GET", "/retry", "retryStatus", None, "RetryStatus"),
    ("POST", "/problems/{id}/retry", "retry", "RetryRequest", "ProblemView"),
    ("GET", "/problems", "list", "ProblemQuery", "ProblemPage"),
    ("GET", "/progress", "progress", "ProblemQuery", "ProblemPage"),
    ("GET", "/problems/{id}", "view", None, "ProblemView"),
    ("PATCH", "/problems/{id}/progress", "preference", "ProgressPatch", "ProblemSummary"),
    ("PATCH", "/drafts/{id}", "patch", "DraftPatch", "DraftRevision"),
    ("POST", "/runs", "run", "RunRequest", "RunReceipt"),
    ("POST", "/submissions", "submit", "SubmissionRequest", "RunReceipt"),
    ("POST", "/runs/{id}/finish", "finish", "FinishRequest", "Execution"),
    ("POST", "/runs/{id}/cancel", "cancel", "CancelRequest", "Execution"),
    ("POST", "/problems/{id}/solutions", "solutions", "RevealRequest", "SolutionList"),
    ("POST", "/problems/{id}/reset", "reset", "ResetRequest", "ProblemView"),
    *learning.ROUTES,
    *transfer.ROUTES,
    *sessions.ROUTES,
    *explore.ROUTES,
    *variations.ROUTES,
    *interviews.ROUTES,
    *mentor.ROUTES,
    *memory.ROUTES,
    *workshop.ROUTES,
]
SCHEMAS.update(transfer.schemas())
SCHEMAS.update(sessions.SCHEMAS)
SCHEMAS.update(explore.SCHEMAS)
SCHEMAS.update(variations.SCHEMAS)
SCHEMAS.update(interviews.SCHEMAS)
SCHEMAS.update(mentor.SCHEMAS)
SCHEMAS.update(memory.SCHEMAS)
SCHEMAS.update(workshop.SCHEMAS)
LEARNING_OPS = {route[2] for route in learning.ROUTES}


# The host exchanges the launch ticket before entering authenticated dispatch.
SESSION = ("POST", "/session", "session", "SessionTicket", "SessionOpened")


def resolve(method, path, body):
    parsed = urlsplit(path)
    if parsed.netloc or parsed.scheme or parsed.fragment:
        raise Refusal(400, "path", "Invalid practice URL.")
    query = parse_qsl(parsed.query, keep_blank_values=True, max_num_fields=8)
    if (method == "GET" and body) or (method != "GET" and query) or len(dict(query)) != len(query):
        raise Refusal(400, "parameters", "Unexpected request parameters.")
    data = dict(query) if method == "GET" else body
    known_path = False
    for verb, route, operation, schema, _ in ROUTES:
        match = re.fullmatch(PREFIX + route.replace("{id}", "([^/]{1,384})"), parsed.path)
        if not match:
            continue
        if method != verb:
            known_path = True
            continue
        if schema:
            validate(SCHEMAS[schema], data)
        elif data:
            raise Refusal(422, "invalid", "Unexpected parameters.")
        return operation, unquote(match[1]) if match.groups() else None, data
    if known_path:
        raise Refusal(405, "method", "Unexpected request method.")
    raise Refusal(404, "unknown_route", "Unknown practice operation.")


class Practice:
    def __init__(self, database_path, chat=None):
        self.chat = chat
        self.workshop = workshop.Workshop()
        self.db = Database(database_path)
        with self.db.transaction() as db:
            for task in installed(db):
                Study(db, task).initialize()

    @staticmethod
    def check_discussion(store, operation, data):
        if store.task.VARIANT != "discussion":
            return
        if operation in ("run", "submit", "finish", "cancel", "solutions", "retry"):
            raise Refusal(409, "discussion", "Interview practice uses a rubric. No Python grading is available.")
        if operation == "patch":
            try:
                answers = json.loads(data["code"])
            except (ValueError, RecursionError):
                raise Refusal(422, "answers", "Invalid interview notes.")
            validate(SCHEMAS["InterviewDraft"], answers, "interview")
            if data["anchor"] or data["head"] or "restoredFrom" in data:
                raise Refusal(422, "answers", "Use the interview notes editor for this activity.")

    def dispatch(self, method, path, body):
        request_id = uid()
        try:
            if self.chat is not None and path.startswith(PREFIX + "/chat"):
                return self.chat.dispatch(self.db, method, path, body)
            operation, item, data = resolve(method, path, body)
            if operation in workshop.OPERATIONS:
                return 200, self.workshop.execute(self, operation, item, data)
            if operation in memory.OPERATIONS:
                with self.db.transaction() as db:
                    return 200, memory.execute(db, operation, data)
            if operation in mentor.OPERATIONS:
                with self.db.transaction() as db:
                    return 200, mentor.execute(db,operation,data)
            if operation in interviews.OPERATIONS:
                with self.db.transaction() as db:
                    retry.require_unlocked(db)
                    if method == "GET":
                        return 200, interviews.execute(db, operation, item, data)
                    fingerprint = digest(json.dumps([operation, item, data], sort_keys=True))
                    key = data['requestId']
                    old = db.execute("SELECT * FROM receipts WHERE id=?", (key,)).fetchone()
                    if old:
                        if old['digest'] != fingerprint:
                            raise Refusal(409, 'duplicate_request', 'This request ID is already used.')
                        return 200, interviews.detail(db,json.loads(old['response'])['attempt'])
                    response = interviews.execute(db,operation,item,data)
                    receipt = json.dumps(dict(attempt=response['attempt']['id']))
                    db.execute('INSERT INTO receipts VALUES(?,?,?)',(key,fingerprint,receipt))
                    return 200, response
            if operation in variations.OPERATIONS:
                with self.db.transaction() as db:
                    return 200, variations.execute(db, operation, item, data)
            if operation in explore.OPERATIONS:
                with self.db.transaction() as db:
                    return 200, explore.execute(db, operation, item, data)
            if operation in sessions.OPERATIONS:
                from backend.services.sessions import handle
                with self.db.transaction() as db:
                    result, turn = handle(db, operation, item, data)
                if operation == 'studyStart' and data['config']['mode'] != 'today':
                    self.workshop.interrupt(self.chat)
                if turn and self.chat is not None:
                    self.chat.lane.interrupt(turn)
                return 200, result
            if operation in transfer.OPERATIONS:
                with self.db.transaction() as db:
                    return 200, transfer.execute(self.db, db, operation, item, data)
            write = method != "GET"
            if write:
                request_id = data["requestId"]
                fingerprint = digest(json.dumps([operation, item, data], sort_keys=True))
            with self.db.transaction() as db:
                retry.guard_exam(db)
                active = retry.current(db)
                if operation == "retryStatus":
                    return 200, dict(problemId=active["problem"] if active else None)
                store = Study.for_request(db, operation, item, data)
                previous = store.receipt(request_id) if write else None
                if previous and previous["digest"] != fingerprint:
                    raise Refusal(409, "duplicate_request", "This request ID was already used.")
                retry.authorize(db, active, operation, item, data, previous)
                self.check_discussion(store, operation, data)
                store.expire()
                if operation == "solutions" and data.get("forGhost"):
                    if "revision" not in data:
                        raise Refusal(422, "missing_revision", "Open the guide on a saved draft.")
                    if previous:
                        PracticeService(store).current(data)
                if previous:
                    return 200, store.replay(operation, data, previous["response"])
                service = PracticeService(store)
                if operation in LEARNING_OPS:
                    response = learning.execute(store, operation, item, data)
                else:
                    response = service.execute(operation, item, data)
                if write:
                    store.remember(operation, request_id, fingerprint, response)
            if operation == 'retry' and data['action'] == 'start':
                self.workshop.interrupt(self.chat)
            if service.cancelled_turn and self.chat is not None:
                self.chat.lane.interrupt(service.cancelled_turn)
            return 200, response
        except Refusal as exc:
            return exc.status, dict(exc.details, requestId=request_id)
        except (ValueError, UnicodeError, OverflowError):
            return 400, dict(code="bad_request", message="Malformed request.", requestId=request_id)
        except sqlite3.Error:
            return 503, dict(code="storage", message="Study storage is unavailable. Keep your local draft.",
                             requestId=request_id)


def openapi():
    def content(schema):
        return {"application/json": {"schema": ref(schema)}}

    paths = {}
    for verb, path, operation, schema, response in [SESSION, *ROUTES]:
        params = [{"name": "X-Practice-Request", "in": "header", "required": True,
                   "schema": {"type": "string", "const": "1"}}]
        if "{id}" in path:
            params.append({"name": "id", "in": "path", "required": True, "schema": ID})
        endpoint = dict(operationId=operation, parameters=params, responses={
            "200": dict(description="Success", content=content(response)),
            "default": dict(description="Rejected request, conflict or unavailable storage", content=content("Error"))
        })
        if verb == "GET":
            if schema:
                for key, item in SCHEMAS[schema]["properties"].items():
                    params.append({"name": key, "in": "query", "required": False, "schema": item})
        else:
            endpoint["requestBody"] = dict(required=True, content=content(schema))
        if operation == "session":
            endpoint["security"] = []
            endpoint["responses"]["200"]["headers"] = {
                "Set-Cookie": {"description": "Practice session, HttpOnly, SameSite Strict", "schema": {"type": "string"}}}
        paths.setdefault(PREFIX + path, {})[verb.lower()] = endpoint
    spec = dict(openapi="3.1.0", info=dict(title="Prometheus Practice", version="1.11.0"),
                security=[{"practice": []}], paths=paths,
                components=dict(schemas=SCHEMAS.copy(), securitySchemes={"practice": {
                    "type": "apiKey", "in": "cookie", "name": "community_practice"}}))
    from backend.api.chat import extend_openapi
    extend_openapi(spec)
    return spec
