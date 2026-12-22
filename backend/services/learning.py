"""Derive a single review from current local records, preserving all original evidence."""
import json
from datetime import datetime, timedelta

from backend.models.records import Refusal, digest, stamp, uid
from backend.repositories.practice import Study
from backend.services.junli import saved_solutions
from problems.registry import ALL_TASKS as TASKS, installed

QUESTION = ("What do your input symbols mean? Explain which operations take the most time and how much "
            "extra memory your code needs at its peak. Count the output separately.")
REVIEW_DAYS = (1, 3, 7, 14, 30)


def saved(row):
    return dict(id=row["id"], name=row["name"], createdAt=row["created"], assisted=bool(row["assisted"]),
                passed=row["passed_run"] is not None, revision=row["revision"])


def reflection(row):
    return dict(attemptId=row["attempt"], revision=row["revision"], createdAt=row["created"],
                time=row["time"], space=row["space"], explanation=row["explanation"])


def mismatch(task, result):
    """Name an observable discrepancy and ask a question without inferring its cause."""
    value = result["value"]
    if result.get("unchanged") is False:
        return "input changed", "Which operation could change an input in place?"
    if task.RUNNER in ("shortest_burst", "shortest_covering_excerpt"):
        if type(value) is int:
            return "integer instead of a pair", "What two values does the caller need, and in which order?"
        if type(value) is str:
            return "text instead of a pair", "Which two numbers describe the winning window?"
        if result.get("kind") == "list":
            return "list instead of a tuple", "Which Python type does this caller expect?"
        if result.get("kind") == "tuple" and value == result["expected"][::-1]:
            return "fields in reverse order", "Which value belongs first in the return tuple?"
        if (task.RUNNER == "shortest_burst" and isinstance(value, list) and len(value) == 2
                and value[0] == result["expected"][0] and value[1] != result["expected"][1]):
            return "matching length, different start", "When lengths tie, which start should you keep?"
    if task.RUNNER == "twoSum" and isinstance(value, list) and len(value) == 2 and value[0] == value[1]:
        return "same index twice", "Can those two positions refer to the same element?"
    return "different result", "Predict the exact return value, then trace the first step that differs."


def submissions(store):
    """One observation per submitted draft. An open starter, Run or runtime failure is not an attempt."""
    task = store.task
    records = store.db.execute("""
        SELECT e.id,e.hash,e.attempt,e.revision,e.ended,e.assisted,e.retry,e.status,
               CASE WHEN e.status='failed' THEN e.results END AS failures
        FROM attempts a JOIN executions e ON a.id=e.attempt
        WHERE a.problem=? AND a.version=? AND a.variant=? AND e.fixture=? AND e.runtime=?
          AND e.action='submit' AND NOT e.stale AND e.status IN ('failed','passed')
        ORDER BY e.ended,e.rowid""", (*store.key, task.FIXTURE, task.RUNTIME))
    seen, attempts, retries = set(), set(), set()
    passes = {}
    observations = []
    for row in records:
        failure = None
        if row["status"] == "failed":
            failure = next((r for r in json.loads(row["failures"])
                            if not r["passed"] and "error" not in r), None)
            if failure is None:
                continue
        if row["retry"]:
            retries.add(row["attempt"])
        if row["hash"] in seen:
            continue
        seen.add(row["hash"])
        attempts.add(row["attempt"])
        event = dict(row)
        del event["failures"]
        if failure:
            event["case"] = failure["id"]
            event["difference"], event["prompt"] = mismatch(task, failure)
        else:
            # Help shown after a pass cannot change how that earlier draft was solved.
            passes.setdefault(row["attempt"], row["assisted"])
        observations.append(event)
    stats = dict(attempts=len(attempts), assisted=sum(passes.values()),
                 independent=len(passes) - sum(passes.values()), retries=len(retries))
    return observations, stats


def evidence(task, event):
    detail = "passed" if event["status"] == "passed" else event["case"] + " · " + event["difference"]
    help_used = "with help" if event["assisted"] else "without help"
    return (f'{task.SUMMARY["title"]} · {event["ended"]} · revision {event["revision"]} · {detail} · '
            f'{help_used} · {task.FIXTURE} · submit {event["id"]}')


def due_date(events):
    """Merge missed dates. A newer independent pass covers all milestones up to that date."""
    first = datetime.fromisoformat(events[0]["ended"])
    last = datetime.fromisoformat(events[-1]["ended"])
    for day in REVIEW_DAYS:
        due = first + timedelta(days=day)
        if due > last:
            return due


def recurring(events, withdrawn):
    """Repeated observations require different attempts and different submitted code."""
    if not events or events[-1]["status"] != "failed" or events[-1]["id"] in withdrawn:
        return []
    latest = events[-1]
    matches, checked = [], set()
    for event in reversed(events):
        if event["status"] == "passed":
            break
        if event["attempt"] in checked:
            continue
        checked.add(event["attempt"])
        if (event["id"] not in withdrawn and event["case"] == latest["case"]
                and event["difference"] == latest["difference"]):
            matches.append(event)
        if len(matches) == 2:
            break
    return matches


def coaching_evidence(db, task):
    """Just one outstanding observation on this exact contract, never past code, IDs or notes."""
    plan = Plan(db, focus=task)
    return plan.observation


class Plan:
    def __init__(self, db, focus=None):
        self.now = datetime.fromisoformat(stamp())
        self.dismissed = set()
        self.withdrawn = set()
        for decision in db.execute("SELECT id,support FROM review_decisions"):
            self.dismissed.add(decision["id"])
            self.withdrawn.update(json.loads(decision["support"]))
        self.stats = {}
        self.best = None
        self.support = []
        self.rank = None
        self.observation = None
        self.archived = {row[0] for row in db.execute(
            "SELECT DISTINCT problem FROM junli_records WHERE kind='attempt' AND status='added'")}
        for task in ([focus] if focus else installed(db)):
            if task.VARIANT != "discussion":
                self.consider(Study(db, task))

    def offer(self, priority, task, kind, action, reason, prompt, events=(), source=None, date="", refs=()):
        support = [e["id"] for e in events] + list(refs)
        key = digest(json.dumps([task.ID, task.VERSION, task.VARIANT, kind, support]))
        # Prefer the earliest outstanding date, then the most recent relevant work.
        recent = datetime.fromisoformat(events[0]["ended"]).timestamp() if events else 0
        rank = (priority, date, -recent)
        if key in self.dismissed or (self.rank is not None and self.rank <= rank):
            return
        self.best = dict(id=key, problemId=task.ID, title=task.SUMMARY["title"], reason=reason,
                         prompt=prompt, action=action, evidence=[evidence(source or task, e) for e in events])
        self.rank, self.support = rank, support

    def consider(self, store):
        task = store.task
        events, self.stats[task.ID] = submissions(store)
        prefs = store.one("SELECT flagged,rating FROM progress WHERE problem=?", (task.ID,))
        if prefs["flagged"] or prefs["rating"] in ("practice", "learn"):
            reason = "You flagged this for review." if prefs["flagged"] else "You marked this for more practice."
            self.offer(5, task, "preference", "practice", reason, "Choose a small input and predict the result.")
        elif not events:
            self.offer(7, task, "starter", "practice", "Try this as a starting point.",
                       "Describe the inputs and exact output before writing code.")
        if not events:
            if task.ID in self.archived:
                from backend.services.junli import mistakes
                for prior in mistakes(store.db, task.ID):
                    refs = [i for i in prior["refs"] if i not in self.withdrawn]
                    if len(refs) < 2:
                        continue
                    label = prior["tag"].replace("-", " ")
                    reason = f'Jun Li recorded “{label}” on {len(refs)} separate attempts.'
                    prompt = "Predict a tiny case to check if that still applies."
                    self.observation = dict(source="Jun Li", observation=label, attempts=len(refs))
                    self.offer(4, task, "imported-" + prior["tag"], "practice", reason, prompt, refs=refs)
                    if self.best and self.support == refs:
                        self.best["evidence"] = [f'Jun Li · {task.SUMMARY["group"]} · {task.VARIANT} · '
                                                 f'{label} · archived check {i}' for i in refs[:2]]
                    break
            return
        latest = events[-1]
        if latest["id"] in self.withdrawn:
            return
        if latest["status"] == "failed":
            matches = recurring(events, self.withdrawn)
            if len(matches) == 2:
                self.observation = dict(source="Practice", observation=latest["difference"],
                                        case=latest["case"], attempts=2)
            why = "Two separate attempts" if len(matches) == 2 else "One submission"
            self.offer(1 if len(matches) == 2 else 3, task, "result", "practice",
                       f'{why} missed {latest["case"]} ({latest["difference"]}).',
                       latest["prompt"], matches)
            return
        if latest["assisted"]:
            self.offer(2, task, "help", "retry", "You have a passing submission with help.",
                       "Try a fresh draft from memory with help turned off.", [latest])
            return
        excluded = {event["attempt"] for event in events if event["id"] in self.withdrawn}
        eligible = [event for event in events if event["attempt"] not in excluded or event is latest]
        due = due_date(eligible)
        if due and due <= self.now:
            anchors = [latest, eligible[0]] if len(eligible) > 1 else [latest]
            self.offer(0, task, "recall", "retry", f"Review due since {due.date().isoformat()}.",
                       "Try the same contract from memory before checking your earlier work.",
                       anchors, date=due.isoformat())
            return
        current = store.active()
        snapshot = (latest["attempt"], latest["revision"], latest["hash"])
        if snapshot == (current["attempt"], current["revision"], current["hash"]) and not store.one(
                "SELECT 1 FROM complexity_answers WHERE attempt=? AND revision=? AND hash=?", snapshot):
            self.offer(4, task, "complexity", "complexity", "Your draft passed. How do its time and space costs grow?",
                       QUESTION, [latest])
        twin = TASKS.get(task.SUMMARY["twinId"])
        if twin and task.VARIANT in ("classic", "real-world"):
            other = Study(store.db, twin)
            if not other.one("""SELECT 1 FROM attempts a JOIN executions e ON a.id=e.attempt
                                WHERE problem=? AND version=? AND variant=? AND action='submit'""", other.key):
                self.offer(6, twin, "contract", "practice", "Try the related version of this problem.",
                           "What does its caller expect you to return or change?", [latest], source=task)


class Learning:
    def __init__(self, store):
        self.store = store
        self.db = store.db

    def view(self):
        plan = Plan(self.db)
        copies = self.db.execute("""SELECT s.id,s.name,s.created,s.revision,s.assisted,s.passed_run
                    FROM saved_solutions s JOIN attempts a ON a.id=s.attempt
                    WHERE a.problem=? AND a.version=? AND a.variant=? ORDER BY s.created DESC,s.rowid DESC""", self.store.key)
        answers = self.db.execute("""SELECT c.attempt,c.revision,c.time,c.space,c.explanation,c.created
                    FROM complexity_answers c JOIN attempts a ON a.id=c.attempt
                    WHERE a.problem=? AND a.version=? AND a.variant=? ORDER BY c.created DESC,c.rowid DESC""", self.store.key)
        entries = [saved(s) for s in copies]
        entries.extend(dict(id="junli:" + row["id"], name=row["label"], createdAt=row["created"], origin="junli")
                       for row in saved_solutions(self.store))
        return dict(next=plan.best, saved=entries, reflections=[reflection(a) for a in answers],
                    question=QUESTION, stats=plan.stats[self.store.task.ID])

    def reflect(self, current, data):
        answer = tuple(data[field] for field in ("time", "space", "explanation"))
        if not any(value.strip() for value in answer):
            raise Refusal(422, "empty_answer", "Write an answer or say which part you are unsure about.")
        key = (current["attempt"], current["revision"])
        last = self.store.one("""SELECT * FROM complexity_answers WHERE attempt=? AND revision=?
                                 ORDER BY rowid DESC LIMIT 1""", key)
        if last and (last["time"], last["space"], last["explanation"]) == answer:
            return reflection(last)
        answer_id = uid()
        self.db.execute("""INSERT INTO complexity_answers(id,attempt,revision,hash,code,time,space,explanation,created)
                           VALUES(?,?,?,?,?,?,?,?,?)""",
                        (answer_id, *key, current["hash"], current["code"], *answer, stamp()))
        return reflection(self.store.one("SELECT * FROM complexity_answers WHERE id=?", (answer_id,)))

    def save(self, current, name, submission_id=None):
        if not name:
            raise Refusal(422, "empty_name", "Give this solution a name.")
        task = self.store.task
        if submission_id is not None:
            # The live draft guards the request, but History may point to an
            # earlier attempt. Study.find scopes the run to this exact version.
            source = self.store.find(submission_id)
            if not source:
                raise Refusal(404, "unknown_run", "This submission is unavailable for this exercise.")
            if (source["action"] != "submit" or source["status"] != "passed" or source["stale"]
                    or source["fixture"] != task.FIXTURE or source["runtime"] != task.RUNTIME):
                raise Refusal(409, "invalid_submission", "Choose a passing Submit from the current test suite.")
            run_id = source["id"]
        else:
            source = current
            passed = self.store.one("""SELECT id FROM executions WHERE attempt=? AND revision=? AND hash=?
                                  AND fixture=? AND runtime=? AND action='submit' AND status='passed' AND NOT stale
                                  ORDER BY rowid LIMIT 1""",
                                    (current["attempt"], current["revision"], current["hash"], task.FIXTURE, task.RUNTIME))
            run_id = passed["id"] if passed else None
        key = (source["attempt"], source["revision"])
        copy = self.store.one("""SELECT * FROM saved_solutions WHERE attempt=? AND revision=? AND name=?
                                 AND assisted=? AND passed_run IS ?""", (*key, name, source["assisted"], run_id))
        if copy:
            return saved(copy)
        copy_id = uid()
        self.db.execute("""INSERT INTO saved_solutions(id,attempt,revision,hash,code,name,assisted,passed_run,created)
                           VALUES(?,?,?,?,?,?,?,?,?)""",
                        (copy_id, *key, source["hash"], source["code"], name, source["assisted"], run_id, stamp()))
        return saved(self.store.one("SELECT * FROM saved_solutions WHERE id=?", (copy_id,)))

    def read(self, current, copy_id):
        if copy_id.startswith("junli:"):
            archive_id = copy_id[6:]
            row = next(saved_solutions(self.store, archive_id=archive_id), None)
            reason = "junli/" + archive_id
        else:
            row = self.store.one("""SELECT s.code FROM saved_solutions s JOIN attempts a ON a.id=s.attempt
                                    WHERE a.problem=? AND a.version=? AND a.variant=? AND s.id=?""",
                                 (*self.store.key, copy_id))
            reason = "saved/" + copy_id
        if not row:
            raise Refusal(404, "unknown_solution", "This solution is unavailable for this exercise.")
        self.store.assist(current, reason)
        return dict(code=row["code"])

    def review(self, data):
        plan = Plan(self.db)
        if not plan.best or data["id"] != plan.best["id"]:
            raise Refusal(409, "review_changed", "The next review changed. Open the latest suggestion.")
        self.db.execute("""INSERT INTO review_decisions(id,problem,action,note,recommendation,support,created)
                           VALUES(?,?,?,?,?,?,?)""",
                        (data["id"], plan.best["problemId"], data["action"], data["note"],
                         json.dumps(plan.best), json.dumps(plan.support), stamp()))
        return dict(ok=True)
