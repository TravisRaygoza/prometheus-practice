"""Preview and retain Jun Li v1 evidence without treating it as a Practice submission."""
from collections import defaultdict
from datetime import datetime, timezone
import json
import re

from backend.models.records import Refusal, digest, stamp
from backend.repositories import retry
from problems.catalog import TASKS

KINDS = ("draft", "note", "flag", "rating", "solution", "attempt", "review")
LIMITS = dict(id=32, identity=64, problem=128, source=128, kind=12, label=128,
              status=12, created=32, detail=2048, code=65536, imported=32, evidence=2048)
TWIN = re.compile(r"twin-([1-9]\d{0,3})-(real|classic|mystery|followup)(?:-([1-9]\d{0,4}))?", re.ASCII)
KEY = re.compile(r"[\w:.-]{1,128}", re.ASCII)
# Jun Li's mastery and twin taxonomies. Never inject arbitrary note text
# or an imported instruction into the tutor's list of prior observations.
TAGS = frozenset("""
    wrong-algorithm wrong-data-structure initialization python-syntax missing-base-case
    off-by-one loop-bounds termination index-value dictionary-key-value update-order
    missing-dictionary-entry counter-usage window-backwards zero-frequencies
    prefix-initialization prefix-update-before-lookup heap-tuple-ordering visited-timing
    missing-graph-construction reversed-dependencies indegree-updates recursion-state
    missing-path-copy missing-backtracking sorting-key tie-breaking wrong-complexity
    iteration condition state-updates edge-cases return
""".split())
SECRET = re.compile(
    r"-----BEGIN [\w ]*PRIVATE KEY-----|"
    r"\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_\w{12,}|github_pat_[\w_]{16,}|"
    r"(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{26,}|xox[baprs]-[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+)|"
    r"\bbearer\s+[\w+/=.-]{8,}|\bbasic\s+[\w+/=.-]{16,}|"
    r"\b(?:[a-z0-9_]{0,32}api[-_ ]?key|password|passwd|access[-_ ]?token|refresh[-_ ]?token|"
    r"auth[-_ ]?token|client[-_ ]?secret|private[-_ ]?key|authorization|x-api-key|"
    r"(?:studio|junli|bridge|prometheus)[-_. ]?(?:key|token))['\"]?\s*[:=]\s*['\"]?[^\s'\"]+|"
    r"\b(?:token|secret)['\"]?\s*[:=]\s*['\"]?[\w+/=-]{15,}|"
    r"\b\w{1,32}://[^\s/:@]+:[^\s/@]+@",
    re.I,
)


def contains_secret(text):
    return bool(SECRET.search(text))


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _text(value, limit):
    return (isinstance(value, str) and len(value) <= limit and "\x00" not in value
            and not re.search(r"[\ud800-\udfff]", value) and not contains_secret(value))


def _uint(value):
    return type(value) is int and 0 <= value < 2**53


def _date(value):
    try:
        if _uint(value) and value:
            when = datetime.fromtimestamp(value / 1000, timezone.utc)
        elif isinstance(value, str) and len(value) <= 35:
            when = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if not when.tzinfo:
                return ""
        else:
            return ""
        return when.astimezone(timezone.utc).isoformat(timespec="milliseconds")
    except (ValueError, OverflowError, OSError):
        return ""


def _collection(data):
    return data if isinstance(data, dict) else {}


def _key(value):
    return value if isinstance(value, str) and KEY.fullmatch(value) and not contains_secret(value) else ""


def _valid_evidence(meta):
    if not isinstance(meta, dict):
        return False
    for key, value in meta.items():
        if key in ("attempt", "contract"):
            if not _key(value):
                return False
        elif key in ("revision", "passed", "total"):
            if not _uint(value):
                return False
        elif key in ("assisted", "flagged", "dismissed"):
            if type(value) is not bool:
                return False
        elif key == "rating":
            if value not in ("known", "practice", "learn"):
                return False
        elif key == "mistakes":
            if not isinstance(value, list) or len(value) > 16 or not all(
                    isinstance(t, str) and t in TAGS for t in value):
                return False
        else:
            return False
    if "total" in meta or "passed" in meta:
        return meta.get("total", 0) > 0 and 0 <= meta.get("passed", -1) <= meta["total"]
    return True


def _fingerprint(row):
    # Stable across exports, imports, database copies and changes in local merge status.
    return digest(_json([row[k] for k in ("identity", "source", "kind", "created", "label", "detail", "evidence", "code")]))[:32]


def validate_record(row):
    """Portable backups must not be able to smuggle arbitrary executable settings into this archive."""
    if not isinstance(row, dict) or set(row) != set(LIMITS):
        return False
    for field, limit in LIMITS.items():
        if field == "problem" and row[field] is None:
            continue
        if not _text(row[field], limit):
            return False
    try:
        meta = json.loads(row["evidence"])
    except (ValueError, RecursionError):
        return False
    return bool(row["kind"] in KINDS and row["status"] in ("added", "conflict", "unresolved")
                and re.fullmatch(r"[a-f0-9]{64}", row["identity"])
                and _key(row["source"]) and row["label"].strip()
                and ((row["problem"] is None) == (row["status"] == "unresolved"))
                and (row["problem"] is None or row["problem"] == _destination(row["source"]))
                and _date(row["imported"]) and (not row["created"] or _date(row["created"]))
                and _valid_evidence(meta) and _json(meta) == row["evidence"]
                and row["id"] == _fingerprint(row))


def _destination(source):
    """Only a main record, a named twin or an exact numbered alternate maps to a Practice ID."""
    if re.fullmatch(r"main-[1-9][0-9]{0,3}", source):
        key = "junli:" + source[5:] + ":real-world"
    else:
        match = TWIN.fullmatch(source)
        if not match or match[2] not in ("real", "classic") or (match[3] and match[2] != "classic"):
            return None
        key = "junli:" + match[1] + (":real-world" if match[2] == "real" else ":classic")
        if match[3]:
            key += ":" + match[3]
            if key not in TASKS or TASKS[key].SUMMARY["number"] != int(match[3]):
                return None
    return key if key in TASKS else None


def _is_starter(source, code):
    problem = _destination(source)
    if not problem:
        return False
    if TASKS[problem].STARTER == code:
        return True
    from problems.library import STARTER_HASHES
    return digest(code) in STARTER_HASHES.get(problem, ())


def _public(row, reveal=False):
    detail = row["detail"] if reveal or row["kind"] != "note" else "Open to read this note."
    return dict(id=row["id"], problemId=row["problem"] or "", source=row["source"], kind=row["kind"],
                label=row["label"], status=row["status"], createdAt=row["created"],
                detail=detail, hasCode=bool(row["code"]))


def records(db, problem_id=None):
    retry.require_unlocked(db)
    condition, values = ("", ()) if problem_id is None else (" WHERE problem=?", (problem_id,))
    return [_public(row) for row in db.execute(
        "SELECT * FROM junli_records" + condition + " ORDER BY created DESC,imported DESC,id", values)]


def read_record(db, id):
    retry.require_unlocked(db)
    row = db.execute("SELECT * FROM junli_records WHERE id=?", (id,)).fetchone()
    if not row:
        raise Refusal(404, "record", "This Jun Li entry is unavailable.")
    return dict(_public(row, reveal=True), code=row["code"])


def saved_solutions(store, *, archive_id=None, for_ghost=False):
    """Read the original Jun Li copies without manufacturing local attempts or passes."""
    task = TASKS.get(store.task.ID)
    if not task or not task.ID.startswith("junli:") or store.key != (task.ID, task.VERSION, task.VARIANT):
        return
    retry.require_unlocked(store.db)
    rows = store.db.execute(
        """SELECT id,source,label,code,created,
                  COUNT(*) OVER (PARTITION BY label) AS copies,
                  ROW_NUMBER() OVER (PARTITION BY label ORDER BY created,imported,id DESC) AS copy_no
           FROM junli_records
           WHERE problem=? AND kind='solution' AND status='added' AND (? IS NULL OR id=?)
           ORDER BY created DESC,imported DESC,id""",
        (task.ID, archive_id, archive_id),
    )
    for row in rows:
        if _destination(row["source"]) != task.ID or not row["code"].strip():
            continue
        if for_ghost and _is_starter(row["source"], row["code"]):
            continue
        # Distinguish equal names only in menus. Keep the source label, identity
        # and exact code intact for transfers and reference selection.
        if row['copies'] > 1:
            yield dict(row, label=f"{row['label']} · {row['copy_no']}/{row['copies']}")
        else:
            yield row


def mistakes(db, problem_id=None):
    """Return distinct source attempts with a specific documented observation.

    A tag is not proof of a gap. Count an attempt once across revisions and skip
    unresolved or conflicting imports, dismissed records and later corrections.
    """
    retry.require_unlocked(db)
    query = "SELECT id,problem,evidence,status,identity FROM junli_records WHERE kind='attempt'"
    rows = db.execute(query if problem_id is None else query + " AND problem=?",
                      () if problem_id is None else (problem_id,))
    claims, conflicts = defaultdict(dict), set()
    corrected = defaultdict(lambda: -1)
    for row in rows:
        if row["status"] != "added":
            conflicts.add(row["identity"])
            continue
        meta = json.loads(row["evidence"])
        if not meta.get("total") or meta.get("dismissed") or not meta.get("attempt"):
            continue
        key = row["problem"], meta["attempt"]
        revision = meta.get("revision", 0)
        if meta["passed"] == meta["total"]:
            corrected[key] = max(corrected[key], revision)
        else:
            for tag in meta.get("mistakes", []):
                if key not in claims[tag] or claims[tag][key][0] < revision:
                    claims[tag][key] = revision, row["identity"], row["id"]
    result = []
    for tag, attempts in claims.items():
        refs = sorted(id for key, (revision, identity, id) in attempts.items() if corrected[key] < revision
                      and identity not in conflicts)
        if refs:
            result.append(dict(tag=tag, attempts=len(refs), refs=refs))
    return sorted(result, key=lambda x: (-x["attempts"], x["tag"]))


def _help(data):
    # Jun Li sets outsideHelp on a native mirror when independence is not
    # certified. It cannot by itself establish that the learner used a hint.
    return any(data.get(key) for key in ("assisted", "autocomplete", "pasted", "helpAt", "solutionExposed",
                                         "solution", "hintLevel", "hints", "ghostSubgoals", "ghost",
                                         "earlierHelp"))


def _origin(row):
    result = {}
    attempt = _key(row.get("attemptId")) or _key(row.get("id"))
    if attempt:
        result["attempt"] = attempt
    if _key(row.get("contract")):
        result["contract"] = row["contract"]
    if _uint(row.get("revision")):
        result["revision"] = row["revision"]
    if _help(row):
        result["assisted"] = True
    return result


def _detail(meta):
    words = []
    if "total" in meta:
        words.append(f'{meta["passed"]}/{meta["total"]} in Jun Li')
    if "revision" in meta:
        words.append("revision " + str(meta["revision"]))
    if "contract" in meta:
        words.append("contract " + meta["contract"])
    if "attempt" in meta:
        words.append("attempt " + meta["attempt"])
    if "attempt" in meta or "total" in meta or meta.get("assisted"):
        words.append("help recorded" if meta.get("assisted") else "help unverified")
    if meta.get("mistakes"):
        words.append("reported: " + ", ".join(meta["mistakes"]))
    if meta.get("dismissed"):
        words.append("withdrawn in Jun Li")
    return " · ".join(words)


class _Import:
    """Stage sanitized records in memory before changing SQLite."""

    def __init__(self):
        self.rows = []
        self.attempts = {}
        self.skipped = 0

    def add(self, source, kind, label, *, code="", detail="", created=None, meta=None, slot=""):
        meta = meta or {}
        if not (_key(source) and _text(label, 128) and label.strip() and _valid_evidence(meta)
                and _text(code, 65536) and _text(detail, 2048)):
            self.skipped += 1
            return
        problem = _destination(source)
        identity = digest(_json(["junli-v1", problem or source, kind, slot]))
        row = dict(identity=identity, problem=problem, source=source, kind=kind, label=label.strip(),
                   created=_date(created), detail=detail or _detail(meta), code=code, evidence=_json(meta))
        row["id"] = _fingerprint(row)
        self.rows.append(row)

    def submission(self, source, row, code="", tags=(), dismissed=False):
        if row.get("stale") or row.get("cancelled"):
            self.skipped += 1
            return
        grades = _collection(row.get("tests")) or row
        passed, total = grades.get("passed"), grades.get("total")
        if not (_uint(total) and total and _uint(passed) and passed <= total and _text(code, 65536)):
            self.skipped += 1
            return
        meta = _origin(row)
        meta.update(passed=passed, total=total)
        recognized = {t for t in tags if isinstance(t, str) and t in TAGS}
        if dismissed:
            meta["dismissed"] = True
        # Older snapshots have no attempt IDs. Keep a stable cached observation
        # without comparing it to a same-numbered question in a different app.
        source = re.sub(r"^twin-([0-9]+)-real$", r"main-\1", source)
        attempt = meta.get("attempt") or digest(_json([code, passed, total]))
        slot = (attempt, meta.get("revision", 0))
        key = source, slot, passed, total
        prior = self.attempts.get(key)
        at = row.get("at")
        if prior and code and prior["code"] and prior["code"] != code:
            # Same receipt ID and grade but conflicting copies of the
            # actual submission. Archive both under that receipt.
            self.add(source, "attempt", "Imported check", **prior)
            prior = None
        if prior:
            code = prior["code"] or code
            at = prior["created"] or at
            meta = {**prior["meta"], **meta}
        if recognized:
            meta["mistakes"] = sorted(recognized.union(meta.get("mistakes", [])))[:16]
        self.attempts[key] = dict(meta=meta, code=code, created=at, slot=slot)

    def draft(self, source, row, recovery=False):
        meta = _origin(_collection(row.get("attempt")) or _collection(row.get("round")))
        created = row.get("updatedAt") or row.get("clearedAt")
        code = row.get("code", "")
        if not _text(code, 65536):
            self.skipped += 1
        elif code.strip() and not _is_starter(source, code):
            # Solving again can produce byte-identical code on a new attempt.
            # Identify native recovery snapshots by their original event.
            slot = "active"
            if recovery:
                slot = ("recovery", meta.get("attempt"), meta.get("revision"),
                        _date(created) or digest(code))
            self.add(source, "draft", "Recovery copy" if recovery else "Editor draft",
                     code=code, created=created, meta=meta, slot=slot)
        notes = row.get("notes", "")
        if not _text(notes, 65536):
            self.skipped += 1
        elif notes.strip():
            for i in range(0, len(notes), 2048):
                title = "Recovery notes" if recovery else "Notes"
                if len(notes) > 2048:
                    title += f" · part {i//2048+1}"
                self.add(source, "note", title, detail=notes[i:i+2048], created=created, slot=title)
        for key in ("result", "submitted"):
            result = _collection(row.get(key))
            if result:
                self.submission(source, result, result.get("code", ""))

    def main(self, payload):
        for number, row in payload["problems"].items():
            if not _key(str(number)) or not isinstance(row, dict):
                self.skipped += 1
                continue
            source = "main-" + str(number)
            self.draft(source, row)
            rating = row.get("confidence")
            if rating in ("known", "practice", "learn"):
                label = {"known": "Know it", "practice": "Need practice", "learn": "Need to understand"}
                self.add(source, "rating", label[rating], meta=dict(rating=rating))
            old = row.get("clearedDrafts")
            if isinstance(old, list):
                for prior in old:
                    self.draft(source, _collection(prior), recovery=True)
        for number, row in _collection(payload.get("practiceFlags")).items():
            if (not isinstance(row, dict) or type(row.get("flagged")) is not bool
                    or not _date(row.get("updatedAt"))):
                self.skipped += 1
                continue
            self.add("main-" + str(number), "flag", "Flagged" if row["flagged"] else "Unflagged",
                     meta=dict(flagged=row["flagged"]), created=row["updatedAt"])

    def twins(self, data):
        for key, draft in _collection(data.get("drafts")).items():
            row = _collection(draft)
            self.draft(key, row)
            if row.get("recovery"):
                self.draft(key, _collection(row["recovery"]), recovery=True)
        for key, values in _collection(data.get("personalSolutions")).items():
            if not isinstance(values, list):
                self.skipped += 1
                continue
            for row in values:
                if (not isinstance(row, dict) or row.get("versionKey", key) != key
                        or row.get("source", "learner") != "learner" or not _key(row.get("id"))
                        or not _text(row.get("code"), 65536) or not row["code"].strip()
                        or not _text(row.get("name"), 80) or not row["name"].strip()):
                    self.skipped += 1
                    continue
                meta = _origin(row)
                if _uint(row.get("passed")) and _uint(row.get("total")) and 0 < row["total"] == row["passed"]:
                    meta.update(passed=row["passed"], total=row["total"])
                self.add(key, "solution", row["name"], slot=row["id"], code=row["code"],
                         created=row.get("createdAt"), meta=meta)
        for key, row in _collection(data.get("schedules")).items():
            due = _date(_collection(row).get("dueAt"))
            if due:
                self.add(key, "review", "Jun Li review", detail="Scheduled for " + due,
                         created=row.get("updatedAt"))
        for item in _collection(data.get("attempts")).values():
            row = _collection(item)
            key = _key(row.get("versionKey"))
            if key:
                tags = row.get("mistakes")
                self.submission(key, row, tags=tags if isinstance(tags, list) else ())
            else:
                self.skipped += 1

    def memory(self, data):
        corrections = _collection(data.get("corrections"))
        updates = _collection(data.get("mistakeUpdates"))
        attempts = _collection(data.get("attempts"))
        tags = defaultdict(set)
        for key, row in _collection(data.get("mistakes")).items():
            if not isinstance(row, dict) or not isinstance(row.get("attemptKey"), str):
                continue
            update = _collection(updates.get(key))
            if update.get("note"):
                attempt = _collection(attempts.get(row["attemptKey"]))
                source = _key(str(attempt.get("problemId", "")))
                self.add(source, "note", "Mistake correction", detail=update["note"],
                         slot=key, created=update.get("updatedAt"))
            state = update.get("status")
            confirmed = state == "confirmed" or (
                not state and row.get("confirmed") is True and row.get("source") != "ai")
            tag = row.get("tag")
            if confirmed and isinstance(tag, str) and tag in TAGS:
                tags[row["attemptKey"]].add(tag)
        resets = _collection(data.get("resets"))
        for key, item in attempts.items():
            row = _collection(item)
            source = _key(str(row.get("problemId", "")))
            if not source or not _key(row.get("attemptId")):
                self.skipped += 1
                continue
            edit = _collection(corrections.get(key))
            dismissed = edit.get("dismissed") is True
            skills = row.get("skillIds")
            if isinstance(skills, list) and _uint(row.get("at")):
                dismissed |= any(isinstance(s, str) and _uint(resets.get(s)) and resets[s] >= row["at"]
                                 for s in skills)
            if row.get("kind") == "implementation" and row.get("grading") == "executed":
                self.submission(source, row, tags=tags[key], dismissed=dismissed)
            elif row.get("evidence"):
                # Free text can disclose solution material. Require the same
                # explicit reveal (and assistance record) as other notes.
                self.add(source, "note", "Study observation", detail=row["evidence"],
                         slot=key, created=row.get("at"), meta=_origin(row))
            if edit.get("note"):
                self.add(source, "note", "Learning correction", detail=edit["note"],
                         slot=key, created=edit.get("updatedAt"))

    def weekly(self, data):
        for session, item in _collection(data.get("sessions")).items():
            questions = _collection(item).get("questions")
            if not isinstance(questions, list) or not _key(session):
                self.skipped += 1
                continue
            for index, q in enumerate(questions):
                if not isinstance(q, dict) or not _uint(q.get("mainId")) or q.get("kind") not in ("real", "classic"):
                    self.skipped += 1
                    continue
                source = f'twin-{q["mainId"]}-{q["kind"]}'
                if q["kind"] == "classic":
                    number = q.get("classicNumber")
                    if not _uint(number) or not number:
                        self.skipped += 1
                        continue
                    primary = TASKS.get(_destination(source))
                    if not primary or primary.SUMMARY["number"] != number:
                        source += "-" + str(number)
                outcome = _collection(q.get("outcome"))
                if (item.get("phase") != "writing" and outcome.get("status") in ("pass", "fail")
                        and _uint(outcome.get("total")) and outcome["total"] > 0
                        and _uint(outcome.get("passed")) and outcome["passed"] <= outcome["total"]
                        and ((outcome["passed"] == outcome["total"]) == (outcome["status"] == "pass"))):
                    receipt = dict(outcome, attemptId=session + ":" + str(index), at=item.get("updatedAt"))
                    self.submission(source, receipt, q.get("code", ""))
                else:
                    # A syntax error is represented by a fail with zero tests
                    # in Jun Li. Keep the code, never invent a test result.
                    self.draft(source, q, recovery=True)

    def collect(self, payload):
        self.main(payload)
        for name, consume in (("twins", self.twins), ("masteryMemory", self.memory),
                              ("weekTests", self.weekly)):
            value = payload.get(name)
            if not value:
                continue
            if isinstance(value, dict) and type(value.get("version")) is int and value["version"] == 1:
                consume(value)
            else:
                self.skipped += 1
        for (source, _, _, _), row in self.attempts.items():
            self.add(source, "attempt", "Imported check", **row)


def _status(db, row, prior, apply):
    problem = row["problem"]
    if not problem:
        return "unresolved"
    kind = row["kind"]
    if kind in ("rating", "flag"):
        progress = db.execute("SELECT rating,flagged FROM progress WHERE problem=?", (problem,)).fetchone()
        meta = json.loads(row["evidence"])
        if kind == "rating":
            if prior or progress["rating"] not in (None, meta["rating"]):
                return "conflict"
            if apply:
                db.execute("""UPDATE progress SET rating=?, known_since=CASE WHEN ?='known'
                              THEN COALESCE(known_since,?) END WHERE problem=?""",
                           (meta["rating"], meta["rating"], stamp(), problem))
        else:
            # An explicit Jun Li unflag wins a timestamp tie. Protect edits
            # since the previous transfer, including local unflags.
            latest = max(((p["created"], not json.loads(p["evidence"])["flagged"])
                          for p in prior if p["status"] == "added"), default=None)
            if latest:
                if ((row["created"], not meta["flagged"]) <= latest
                        or bool(progress["flagged"]) != (not latest[1])):
                    return "conflict"
            elif progress["flagged"] and not meta["flagged"]:
                return "conflict"
            if apply:
                db.execute("UPDATE progress SET flagged=? WHERE problem=?", (meta["flagged"], problem))
        return "added"
    if prior:
        return "conflict"
    if kind == "draft" and row["label"] == "Editor draft":
        current = db.execute("""SELECT d.code,a.starter_hash,d.hash FROM attempts a JOIN drafts d
            ON d.attempt=a.id WHERE a.problem=? AND a.closed IS NULL AND a.version=? AND a.variant=?""",
                             (problem, TASKS[problem].VERSION, TASKS[problem].VARIANT)).fetchone()
        if current and current["hash"] != current["starter_hash"] and current["code"] != row["code"]:
            return "conflict"
    return "added"


def preview_or_merge(db, payload, apply=False):
    """Use the caller's transaction and require a separate explicit apply action."""
    retry.require_unlocked(db)
    if (not isinstance(payload, dict) or type(payload.get("version")) is not int
            or payload["version"] != 1 or not isinstance(payload.get("problems"), dict)):
        raise Refusal(422, "junli", "Choose a Jun Li version 1 study export.")
    transfer = _Import()
    transfer.collect(payload)
    report = dict(added=0, duplicates=0, conflicts=0, unresolved=0, skipped=transfer.skipped,
                  counts={k: 0 for k in KINDS}, changes=[])
    now = stamp()
    seen = set()
    history = defaultdict(list)
    for old in db.execute("SELECT id,identity,evidence,status,created FROM junli_records"):
        seen.add(old["id"])
        history[old["identity"]].append(old)
    for row in transfer.rows:
        if row["id"] in seen:
            report["duplicates"] += 1
            continue
        status = _status(db, row, history[row["identity"]], apply)
        row.update(status=status, imported=now)
        if not validate_record(row):
            raise Refusal(422, "junli_record", "This Jun Li record could not be safely transferred.")
        seen.add(row["id"])
        history[row["identity"]].append(row)
        report["counts"][row["kind"]] += 1
        report["conflicts" if status == "conflict" else status] += 1
        if len(report["changes"]) < 100:
            description = row["label"] if row["kind"] != "solution" else "Saved solution"
            report["changes"].append(dict(problemId=row["problem"] or "", kind=row["kind"],
                                          status=status, detail=row["source"] + " · " + description))
        if apply:
            db.execute("""INSERT INTO junli_records VALUES(
                :id,:identity,:problem,:source,:kind,:label,:status,:created,:detail,:code,:imported,:evidence)""", row)
    return report
