"""SQL for the single-learner practice store. Each request owns one transaction."""
import json
from datetime import datetime, timedelta, timezone

from problems.registry import ALL_TASKS as TASKS, ON_DEMAND, installed
from backend.repositories import retry
from backend.models.records import Refusal, digest, draft, execution, selection_length, stamp, uid


def starter_selection(task, starter):
    end = getattr(task, "CURSOR", selection_length(starter))
    if task.VARIANT in ("function", "method") and "raise NotImplementedError" in starter:
        # A first keystroke replaces just the placeholder, preserving the signature.
        return selection_length(starter[:starter.index("raise NotImplementedError")]), end
    return end, end


class Study:
    def __init__(self, db, task):
        self.db = db
        self.task = task
        self.key = (task.ID, task.VERSION, task.VARIANT)

    @classmethod
    def for_request(cls, db, operation, item, data):
        # Resolve indirect URLs through the stored association. A run cannot
        # select its own grader, including after a tab changes problems.
        query = {
            "patch": "SELECT a.* FROM attempts a JOIN drafts d ON d.attempt=a.id WHERE d.id=?",
            "finish": "SELECT a.* FROM attempts a JOIN executions e ON e.attempt=a.id WHERE e.id=?",
            "cancel": "SELECT a.* FROM attempts a JOIN executions e ON e.attempt=a.id WHERE e.id=?",
            "run": "SELECT * FROM attempts WHERE id=?",
            "submit": "SELECT * FROM attempts WHERE id=?",
        }.get(operation)
        if query:
            owner = db.execute(query, (data.get("attemptId", item),)).fetchone()
            if not owner:
                raise Refusal(404, "record", "Practice record unavailable.")
            task = TASKS.get(owner["problem"])
            if not task or (task.VERSION, task.VARIANT) != (owner["version"], owner["variant"]):
                raise Refusal(409, "version_changed", "This problem version is unavailable.")
        elif operation in ("list", "progress"):
            task = next(iter(TASKS.values()))
        else:
            task = TASKS.get(item)
            if not task:
                raise Refusal(404, "unknown_task", "This problem is unavailable.")
        store = cls(db, task)
        if task.ID.startswith('design1:') and not store.active():
            raise Refusal(404, "not_open", "Finish checking this new exercise first.")
        if task.ID in ON_DEMAND and not store.active():
            if operation != 'view':
                raise Refusal(404, "not_open", "Open this variation first.")
            store.initialize()
        return store

    def catalog(self):
        active = retry.current(self.db)
        tasks = [TASKS[active["problem"]]] if active else installed(self.db)
        return [Study(self.db, task).summary() for task in tasks]

    def one(self, sql, args=()):
        return self.db.execute(sql, args).fetchone()

    def initialize(self):
        self.db.execute("INSERT OR IGNORE INTO progress(problem) VALUES(?)", (self.task.ID,))
        if not self.active():
            self.new_attempt()

    def active(self):
        return self.one("""SELECT drafts.*, EXISTS(SELECT 1 FROM assistance h
                           WHERE h.attempt=a.id) AS assisted
                           FROM attempts a JOIN drafts ON drafts.attempt=a.id
                           WHERE problem=? AND version=? AND variant=? AND closed IS NULL""", self.key)

    def new_attempt(self):
        now, attempt, starter = stamp(), uid(), self.task.STARTER
        anchor, end = starter_selection(self.task, starter)
        self.db.execute("""INSERT INTO attempts(id,problem,version,variant,started,starter_hash)
                           VALUES(?,?,?,?,?,?)""", (attempt, *self.key, now, digest(starter)))
        self.db.execute("""INSERT INTO drafts(id,attempt,revision,hash,code,anchor,head,saved)
                           VALUES(?,?,0,?,?,?,?,?)""", (uid(), attempt, digest(starter), starter, anchor, end, now))

    def reset(self, current):
        self.snapshot(current, "reset")
        self.db.execute("UPDATE attempts SET closed=? WHERE id=?", (stamp(), current["attempt"]))
        self.new_attempt()

    def save(self, current, data):
        self.db.execute("""UPDATE drafts SET revision=revision+(code<>?), hash=?, code=?,
                           anchor=?, head=?, saved=? WHERE id=?""",
                        (data["code"], digest(data["code"]), data["code"],
                         data["anchor"], data["head"], stamp(), current["id"]))
        return draft(self.active())

    def assist(self, current, reason):
        self.db.execute("INSERT INTO assistance(attempt,revision,reason,created) VALUES(?,?,?,?)",
                        (current["attempt"], current["revision"], reason, stamp()))

    def preference(self, data):
        current = self.summary()
        rating = data.get("rating", current["rating"])
        self.db.execute("""UPDATE progress SET flagged=?, rating=?,
                          known_since=CASE WHEN ?='known' THEN COALESCE(known_since,?) END
                          WHERE problem=?""",
                        (data.get("flagged", current["flagged"]), rating, rating, stamp(), self.task.ID))

    def summary(self):
        prefs = self.one("SELECT flagged,rating FROM progress WHERE problem=?", (self.task.ID,))
        solved = self.one("""SELECT 1 FROM attempts a JOIN executions e ON a.id=e.attempt
                             WHERE problem=? AND version=? AND variant=? AND action='submit'
                             AND status='passed' AND NOT stale LIMIT 1""", self.key)
        return dict(self.task.SUMMARY, flagged=bool(prefs["flagged"]), rating=prefs["rating"],
                    solved=bool(solved))

    def history(self):
        rows = self.db.execute("""SELECT e.* FROM attempts a JOIN executions e ON a.id=e.attempt
                                  WHERE problem=? AND version=? AND variant=?
                                  ORDER BY COALESCE(e.ended,e.created) DESC,e.rowid DESC LIMIT 50""", self.key)
        return [execution(row) for row in rows]

    def find(self, run_id):
        return self.one("""SELECT e.* FROM attempts a JOIN executions e ON a.id=e.attempt
                           WHERE problem=? AND version=? AND variant=? AND e.id=?""", (*self.key, run_id))

    def snapshot(self, current, action):
        now, run_id = stamp(), uid()
        save = action == "reset"
        self.db.execute("""INSERT INTO executions(id,attempt,revision,hash,code,assisted,action,
                           fixture,runtime,status,created,ended,retry) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (run_id, current["attempt"], current["revision"], current["hash"], current["code"],
                         current["assisted"], action, self.task.FIXTURE, self.task.RUNTIME,
                         "saved" if save else "running", now, now if save else None,
                         retry.current(self.db) is not None))
        return run_id

    def pending(self):
        return self.one("SELECT id FROM executions WHERE status='running'")

    def expire(self):
        deadline = datetime.now(timezone.utc) - timedelta(seconds=60)
        self.db.execute("""UPDATE executions SET ended=?, status='timeout', message='Run interrupted.'
                           WHERE status='running' AND created < ?""",
                        (stamp(), deadline.isoformat(timespec="milliseconds")))

    def finish(self, run_id, status, stale, assisted, results, message):
        self.db.execute("""UPDATE executions SET status=?, stale=?, assisted=?, ended=?, results=?, message=?
                           WHERE id=? AND status='running'""",
                        (status, stale, assisted, stamp(), json.dumps(results), message, run_id))
        return execution(self.find(run_id))

    def receipt(self, request_id):
        return self.one("SELECT digest,response FROM receipts WHERE id=?", (request_id,))

    def remember(self, operation, request_id, fingerprint, response):
        # The caller has the original code on a draft retry. Completed execution
        # rows are immutable, so resets need only their IDs, never 50 copies.
        receipt = response.copy()
        if operation == "patch":
            del receipt["code"]
        elif operation in ("reset", "retry"):
            receipt["history"] = [item["id"] for item in receipt["history"]]
        elif operation in ("cancel", "finish"):
            receipt = {"id": receipt["id"]}
        self.db.execute("INSERT INTO receipts(id,digest,response) VALUES(?,?,?)",
                        (request_id, fingerprint, json.dumps(receipt, ensure_ascii=False)))

    def replay(self, operation, data, payload):
        value = json.loads(payload)
        if operation == "patch":
            value["code"] = data["code"]
        elif operation in ("reset", "retry"):
            value.setdefault("retry", False)  # Resets recorded before the retry migration.
            value["history"] = [execution(self.find(item)) for item in value["history"]]
        elif operation in ("cancel", "finish"):
            return execution(self.find(value["id"]))
        return value
