"""Local study transfers. A preview never grants access to the filesystem."""
from contextlib import closing
from datetime import datetime, timezone
import hmac
import json
import re
import sqlite3

from backend.models.records import digest, Refusal
from backend.repositories import retry

ROUTES = [
    ("GET", "/transfer", "transferStatus", None, "TransferStatus"),
    ("POST", "/transfer/export", "exportPractice", "TransferRequest", "PortableFile"),
    ("POST", "/transfer/preview", "previewTransfer", "PreviewRequest", "TransferReport"),
    ("POST", "/transfer/apply", "applyTransfer", "ApplyRequest", "TransferReport"),
    ("GET", "/transfer/archive", "junLiArchive", "ArchiveQuery", "ArchivePage"),
    ("POST", "/transfer/archive/{id}", "readArchive", "ArchiveRead", "ArchiveEntry"),
    ("POST", "/transfer/archive/{id}/restore", "restoreArchive", "ArchiveRead", "ReviewReceipt"),
]
OPERATIONS = {r[2] for r in ROUTES}
MAX_FILE = 128 * 1024 * 1024
TOKEN = re.compile(r"[0-9a-f]{32}")


def schemas():
    from backend.schemas.practice import ID, TEXT, COUNT, BOOL, CODE, obj, enum, array, write
    file = dict(TEXT, minLength=2, maxLength=MAX_FILE)
    source = dict(mode=enum("merge", "replace"), payload=file, checkpoint=ID)
    options = dict(optional=["payload", "checkpoint"], oneOf=[dict(required=["payload"]), dict(required=["checkpoint"])])
    record = dict(id=ID, problemId=TEXT, source=TEXT, kind=TEXT, label=TEXT, status=TEXT, createdAt=TEXT,
                  detail=TEXT, hasCode=BOOL)
    return {
        "TransferStatus": obj(dict(checkpoints=array(obj(dict(id=ID, createdAt=TEXT))),
                                   conflicts=array(obj(dict(table=TEXT, reason=TEXT, createdAt=TEXT))),
                                   records=COUNT)),
        "TransferRequest": write({}),
        "PortableFile": obj(dict(payload=file)),
        "PreviewRequest": write(source, **options),
        "ApplyRequest": write(dict(source, preview=ID), **options),
        "TransferReport": obj(dict(source=enum("practice", "junli", "checkpoint"), preview=ID,
                              added=COUNT, updated=COUNT, removed=COUNT, duplicates=COUNT, conflicts=COUNT,
                              unresolved=COUNT, skipped=COUNT, details=array(TEXT),
                              counts=dict(type="object", additionalProperties=COUNT), checkpoint=TEXT)),
        "ArchiveQuery": obj(dict(problemId=ID), optional=["problemId"]),
        "ArchivePage": obj(dict(items=array(obj(record)))),
        "ArchiveRead": write(dict(problemId=ID, attemptId=ID, revision=COUNT)),
        "ArchiveEntry": obj(dict(record, code=CODE)),
    }


def _file(database, token):
    if not TOKEN.fullmatch(token):
        raise Refusal(422, "invalid_checkpoint", "Choose a listed checkpoint.")
    file = database.path.parent / "Recovery" / ("transfer." + token + ".bak")
    if not file.is_file() or file.is_symlink():
        raise Refusal(404, "missing_checkpoint", "This restore point is unavailable.")
    return file


def _checkpoints(database):
    files = (database.path.parent / "Recovery").glob("transfer.*.bak")
    points = []
    for f in files:
        token = f.stem[9:]
        if TOKEN.fullmatch(token) and not f.is_symlink() and f.is_file():
            points.append(dict(id=token, createdAt=datetime.fromtimestamp(f.stat().st_mtime, timezone.utc).isoformat()))
    return sorted(points, key=lambda p: p["createdAt"], reverse=True)[:20]


def _unique(entries):
    d = {}
    for k, v in entries:
        if k in d:
            raise ValueError()
        d[k] = v
    return d


def _invalid(value):
    raise ValueError()


def execute(database, db, operation, item, data):
    from backend.services import junli, portable
    from backend.repositories.practice import Study
    from backend.services.practice import PracticeService
    retry.require_unlocked(db)
    if operation == "transferStatus":
        return dict(conflicts=portable.conflicts(db), checkpoints=_checkpoints(database),
                    records=db.execute("SELECT count(*) FROM junli_records").fetchone()[0])
    if operation == "junLiArchive":
        return dict(items=junli.records(db, data.get("problemId")))
    if operation in ("readArchive", "restoreArchive"):
        # Revealing code always belongs to the current attempt, never a future retry.
        result = junli.read_record(db, item)
        if not result or (result["problemId"] and result["problemId"] != data["problemId"]):
            raise Refusal(409, "archive", "Open the matching problem first.")
        store = Study.for_request(db, "view", data["problemId"], {})
        current = PracticeService(store).current(data)
        if operation == "restoreArchive":
            if not result["hasCode"] or result["problemId"] != data["problemId"] or store.task.VARIANT == "discussion":
                raise Refusal(409, "scope", "Only matching coding drafts can be restored.")
            store.expire()
            PracticeService(store).ensure_idle()
            store.reset(current)
            current = store.active()
            store.assist(current, "junli/" + item)
            store.save(current, dict(code=result["code"], anchor=0, head=0))
            return dict(ok=True)
        if result["hasCode"] or result["kind"] == "note":
            store.assist(current, "junli/" + item)
        return result
    # Expire interrupted work before checking the transfer lock.
    from problems.registry import installed
    from problems.catalog import TASKS
    store = Study(db, next(iter(TASKS.values())))
    store.expire()
    if store.pending() or db.execute("SELECT 1 FROM turns WHERE status='running'").fetchone():
        raise Refusal(409, "busy", "Finish the current run or reply first.")
    if operation == "exportPractice":
        raw = json.dumps(portable.export(db), ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        if len(raw.encode()) > MAX_FILE:
            raise Refusal(413, "large_backup", "This backup exceeds the import limit. Keep the local snapshot.")
        return dict(payload=raw)
    replace = data["mode"] == "replace"
    if "checkpoint" in data:
        file = _file(database, data["checkpoint"])
        with closing(sqlite3.connect(file.resolve().as_uri() + "?mode=ro", uri=True)) as old:
            old.row_factory = sqlite3.Row
            payload = portable.export(old)
        source = "checkpoint"
    else:
        if len(data["payload"].encode()) > MAX_FILE:
            raise Refusal(413, "size", "Choose a file smaller than 128 MiB.")
        payload = json.loads(data["payload"], object_pairs_hook=_unique, parse_constant=_invalid)
        if not isinstance(payload, dict):
            raise ValueError()
        source = "practice" if payload.get("format") == "prometheus-practice" else "junli"
    if source == "junli" and replace:
        raise Refusal(422, "merge_only", "Jun Li backups can only be merged.")
    identity = payload["tables"] if source == "checkpoint" else data["payload"]
    token = digest(json.dumps([source, data["mode"], data.get("checkpoint"), identity,
                               portable.fingerprint(db)], ensure_ascii=False))
    apply = operation == "applyTransfer"
    if apply and not hmac.compare_digest(token.encode(), data["preview"].encode()):
        raise Refusal(409, "review_again", "Your data or selection changed. Preview it again before applying.")
    checkpoint = database.transfer_checkpoint() if apply else ""
    if source == "junli":
        result = junli.preview_or_merge(db, payload, apply=apply)
        details = [f'{r["status"]} · {r["problemId"] or "Unresolved"} · {r["kind"]} · {r["detail"]}'
                   for r in result["changes"]]
    else:
        result = portable.preview_or_merge(db, payload, apply=False, replace=replace)
        if apply:
            result = portable.preview_or_merge(db, payload, apply=True, replace=replace, expected=result["fingerprint"])
            for task in installed(db):
                Study(db, task).initialize()
        details = result["details"]
    fields = ("added", "updated", "duplicates", "removed", "conflicts", "skipped", "unresolved")
    return dict(source=source, checkpoint=checkpoint, details=details, preview=token, counts=result["counts"],
                **{field:result.get(field, 0) for field in fields})
