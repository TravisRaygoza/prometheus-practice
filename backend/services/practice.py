"""Use the authored fixture as the source of truth, never a client verdict."""
from problems import library
from problems.catalog import return_rules, versions
from backend.repositories import retry
from backend.models.records import Refusal, draft, selection_length


def cases_for(task, action):
    return task.EXAMPLES if action == "run" else task.SUITE


def public_case(case):
    if "inputs" in case:
        return dict(id=case["id"], inputs=case["inputs"])
    return dict(id=case["id"], nums=case["nums"], target=case["target"])


def runner_receipt(task, action, run_id):
    cases = cases_for(task, action)
    items = [public_case(c) for c in cases]
    if task.RUNNER == 'practice':
        for item, case in zip(items, cases):
            item["inputs"] = dict(case["inputs"], fixture=library.fixture(task, case))
    return dict(id=run_id, runner=task.RUNNER, cases=items)


def typed_equal(actual, expected):
    """Preserve nested types (including bool vs int) and ordered lists, not map insertion order."""
    if type(actual) is not type(expected):
        return False
    if isinstance(expected, dict):
        return actual.keys() == expected.keys() and all(typed_equal(actual[k], v) for k, v in expected.items())
    if isinstance(expected, list):
        return len(actual) == len(expected) and all(typed_equal(a, b) for a, b in zip(actual, expected))
    return actual == expected


def matches(task, case, result):
    if "error" in result:
        return False
    value = result["value"]
    if task.RUNNER == "twoSum":
        return task.valid_pair(case, value)
    expected = case["expected"]
    if task.RUNNER in ("voucher_method", "voucher_function", "reviewer_function"):
        return (result.get("unchanged") is True and result.get("kind") == type(expected).__name__
                and typed_equal(value, expected))
    # The isolated Python bridge tags tuples before JSON turns them into lists.
    kind = "tuple" if isinstance(expected, list) else type(expected).__name__
    return result.get("kind") == kind and type(value) is type(expected) and value == expected


def grade(task, action, outputs):
    cases = cases_for(task, action)
    if not cases or [case["id"] for case in cases] != [out["id"] for out in outputs]:
        raise Refusal(422, "case_mismatch", "Return each requested case once in order.")
    if task.RUNNER == "practice":
        results = []
        for case, out in zip(cases, outputs):
            result = library.evaluate(task, case, out)
            if 'error' not in result:
                result['raw'] = out['value']
            results.append(dict(public_case(case), expected=case["expected"], **result))
        return results
    return [dict(public_case(case), **out, expected=case["expected"], passed=matches(task, case, out))
            for case, out in zip(cases, outputs)]


class PracticeService:
    def __init__(self, store):
        self.store = store
        self.task = store.task
        self.cancelled_turn = None

    def view(self):
        current = self.store.active()
        protected = retry.current(self.store.db) is not None
        return dict(self.store.summary(), **self.task.CONTRACT, attemptId=current["attempt"],
                    followupCount=0 if protected else len(getattr(self.task, "FOLLOWUPS", [])),
                    versions=[] if protected else versions(self.task),
                    returnRules=return_rules(self.task), assisted=bool(current["assisted"]),
                    retry=protected, draft=draft(current), history=[] if protected else self.store.history())

    def current(self, data, draft_id=None):
        current = self.store.active()
        revision = data.get("expectedRevision", data.get("revision", current["revision"]))
        if ((draft_id and draft_id != current["id"]) or
                ("attemptId" in data and data["attemptId"] != current["attempt"]) or
                revision != current["revision"]):
            raise Refusal(409, "conflict", "This draft changed in another window.", current=draft(current))
        return current

    def list_view(self, query):
        term = query.get("q", "").strip().casefold()
        items = []
        for item in self.store.catalog():
            number = str(item["number"])
            if term.removeprefix("#").isdecimal():
                match = number == term.removeprefix("#")
            else:
                search = " ".join([item["title"], item["difficulty"], item["id"], item["variant"],
                                   item["group"], *item["tags"]]).casefold()
                match = term in search
            if match:
                items.append(item)
        return dict(items=items, total=len(items))

    def patch(self, draft_id, data):
        current = self.current(data, draft_id)
        if max(data["anchor"], data["head"]) > selection_length(data["code"]):
            raise Refusal(422, "invalid_selection", "The selection extends beyond the draft.")
        if "restoredFrom" in data:
            previous = self.store.find(data["restoredFrom"])
            if not previous:
                raise Refusal(404, "unknown_snapshot", "This saved attempt is unavailable.")
            self.store.assist(current, "history/" + previous["id"])
        return self.store.save(current, data)

    def start(self, action, data):
        current = self.current(data)
        self.ensure_idle()
        cases = cases_for(self.task, action)
        if not cases:
            raise Refusal(409, "unavailable", "No cases are registered for this action.")
        run_id = self.store.snapshot(current, action)
        return runner_receipt(self.task, action, run_id)

    def ensure_idle(self):
        if self.store.pending():
            raise Refusal(409, "busy", "A run is still active. Stop it first or retry in a minute.")

    def complete(self, run_id, action, data):
        run = self.store.find(run_id)
        if not run:
            raise Refusal(404, "unknown_run", "This run is unavailable.")
        if run["status"] != "running":
            raise Refusal(409, "closed_run", "This run already ended. Check history.")
        current = self.store.active()
        stale = (run["attempt"] != current["attempt"] or run["revision"] != current["revision"]
                 or run["hash"] != current["hash"])
        assisted = bool(run["assisted"] or current["assisted"])
        if action == "cancel":
            return self.store.finish(run_id, data["status"], stale, assisted, [], data["message"])
        if run["fixture"] != self.task.FIXTURE or run["runtime"] != self.task.RUNTIME:
            raise Refusal(409, "version_changed", "The test version changed. Start a new run.")
        results = grade(self.task, run["action"], data["outputs"])
        status = "passed" if all(r["passed"] for r in results) else "failed"
        result = self.store.finish(run_id, status, stale, assisted, results, "")
        if (run["retry"] and run["action"] == "submit" and status == "passed"
                and not stale and not assisted):
            retry.end(self.store.db, current["attempt"], "passed")
        return result

    def change_retry(self, data):
        current = self.current(data)
        self.ensure_idle()
        if data["action"] == "start":
            self.store.reset(current)
            self.cancelled_turn = retry.begin(self.store.db, self.store.active()["attempt"])
        else:
            retry.end(self.store.db, current["attempt"], "exit")
            self.store.assist(current, "retry/exit")
        return self.view()

    def execute(self, operation, item_id, data):
        if operation in ("list", "progress"):
            return self.list_view(data)
        if operation == "patch":
            return self.patch(item_id, data)
        if operation in ("run", "submit"):
            return self.start(operation, data)
        if operation in ("finish", "cancel"):
            return self.complete(item_id, operation, data)
        if item_id != self.task.ID:
            raise Refusal(404, "unknown_task", "This problem is unavailable.")
        if operation == "retry":
            return self.change_retry(data)
        if operation == "preference":
            self.store.preference(data)
            return self.store.summary()
        if operation == "solutions":
            from backend.services.guidance import personal_references

            current = self.current(data)
            ghost = data.get('forGhost', False)
            self.store.assist(current, "ghost" if ghost else "solutions")
            result = dict(solutions=self.task.SOLUTIONS, hints=self.task.HINTS, followups=getattr(self.task, "FOLLOWUPS", []))
            copies = list(personal_references(self.store, for_ghost=ghost))
            if ghost or copies:
                result['saved'] = copies
            return result
        if operation == "reset":
            self.ensure_idle()
            self.store.reset(self.current(data))
        return self.view()
