"""A single protected coding attempt shared by all windows of this study file."""
import json

from backend.models.records import Refusal, stamp


def current(db):
    return db.execute("""SELECT r.attempt, a.problem, d.id AS draft, d.revision
                         FROM retries r JOIN attempts a ON r.attempt=a.id
                         JOIN drafts d ON d.attempt=a.id WHERE r.ended IS NULL""").fetchone()


def locked():
    raise Refusal(409, "retry_locked",
                  "Finish the independent retry by passing all tests on Submit or returning to coaching.")


def exam(db):
    return db.execute("""SELECT * FROM study_sessions WHERE mode != 'today'
                         AND status IN ('active','paused','grading')""").fetchone()


def guard_exam(db):
    if exam(db):
        raise Refusal(409, 'exam_locked', 'Your exam is protected. Reopen Practice to resume it.')


def require_unlocked(db):
    guard_exam(db)
    if current(db):
        locked()


def authorize(db, active, operation, item, data, previous):
    """Check stored ownership before replaying any receipt or exposing a conflict draft."""
    if not active or operation in ("list", "progress"):
        return
    if operation == "view" and item == active["problem"]:
        return
    if operation == "retry" and item == active["problem"]:
        if data["action"] == "exit" and data["attemptId"] == active["attempt"]:
            return
        # A disconnected start may be resent with the previous attempt ID.
        if data["action"] == "start" and previous:
            first = json.loads(previous["response"])
            if first["attemptId"] == active["attempt"] and first["draft"]["revision"] == active["revision"]:
                return
    if operation == "patch" and item == active["draft"] and "restoredFrom" not in data:
        if not previous or json.loads(previous["response"])["revision"] == active["revision"]:
            return
    if operation in ("run", "submit") and data["attemptId"] == active["attempt"]:
        if not previous or data["revision"] == active["revision"]:
            return
    if operation in ("finish", "cancel"):
        run = db.execute("SELECT revision FROM executions WHERE id=? AND attempt=? AND retry=1",
                         (item, active["attempt"])).fetchone()
        # An in-flight stale run must be allowed to close, but cannot unlock.
        if run and (not previous or run["revision"] == active["revision"]):
            return
    locked()


def begin(db, attempt):
    now = stamp()
    db.execute("INSERT INTO retries(attempt, started) VALUES(?,?)", (attempt, now))
    # Retire even general turns. Their workers can finish after the learner
    # has already exited this retry, so the cancellation must be durable.
    return stop_chat(db)


def stop_chat(db, reason='Independent retry started.'):
    turn = db.execute("SELECT id FROM turns WHERE status='running'").fetchone()
    if turn:
        db.execute("""UPDATE turns SET status='cancelled', ended=?, error=?
                      WHERE id=?""", (stamp(), reason, turn["id"]))
        return turn["id"]


def end(db, attempt, outcome):
    changed = db.execute("""UPDATE retries SET ended=?, outcome=?
                            WHERE attempt=? AND ended IS NULL""", (stamp(), outcome, attempt))
    if not changed.rowcount:
        raise Refusal(409, "retry_closed", "There is no independent retry on this attempt.")
