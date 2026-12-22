import json
from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def uid():
    return uuid4().hex


def digest(text):
    return sha256(text.encode("utf-8")).hexdigest()


def selection_length(text):
    # CodeMirror offsets are UTF-16 code units, including inside a surrogate pair.
    return len(text.encode("utf-16-le")) // 2


def draft(row):
    return dict(id=row["id"], revision=row["revision"], anchor=row["anchor"], head=row["head"],
                hash=row["hash"], code=row["code"], savedAt=row["saved"])


def execution(row):
    return dict(id=row["id"], attemptId=row["attempt"], revision=row["revision"], hash=row["hash"],
                action=row["action"], status=row["status"], code=row["code"], stale=bool(row["stale"]),
                assisted=bool(row["assisted"]), retry=bool(row["retry"]), createdAt=row["created"], endedAt=row["ended"],
                fixture=row["fixture"], runtime=row["runtime"], results=json.loads(row["results"]),
                message=row["message"])


class Refusal(Exception):
    def __init__(self, status, code, message, **details):
        super().__init__(message)
        self.status = status
        self.details = dict(code=code, message=message, **details)
