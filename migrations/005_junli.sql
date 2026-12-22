BEGIN IMMEDIATE;

-- This archive is deliberately outside the Practice execution/attempt tables.
-- An imported receipt is evidence about Jun Li, never a Practice grading event.
CREATE TABLE junli_records (
    id TEXT PRIMARY KEY NOT NULL,
    identity TEXT NOT NULL,
    problem TEXT REFERENCES progress(problem),
    source TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('draft','note','flag','rating','solution','attempt','review')),
    label TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('added','conflict','unresolved')),
    created TEXT NOT NULL,
    detail TEXT NOT NULL,
    code TEXT NOT NULL,
    imported TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '{}',
    CHECK ((status = 'unresolved') = (problem IS NULL))
);
CREATE INDEX junli_identity ON junli_records(identity);
CREATE INDEX junli_task ON junli_records(problem,kind,created);
PRAGMA user_version=5;
COMMIT;
