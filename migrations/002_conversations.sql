BEGIN IMMEDIATE;

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    language TEXT NOT NULL CHECK(language IN ('auto','en','es')),
    updated TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1))
);
CREATE UNIQUE INDEX IF NOT EXISTS current_conversation ON conversations(active) WHERE active=1;

-- One question + optional completed answer per turn. Automatic code context is ephemeral.
CREATE TABLE IF NOT EXISTS turns (
    id TEXT PRIMARY KEY,
    thread TEXT NOT NULL REFERENCES conversations(id),
    label TEXT NOT NULL,
    problem TEXT,
    attempt TEXT REFERENCES attempts(id),
    revision INTEGER,
    hash TEXT,
    model TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT,
    status TEXT NOT NULL CHECK(status IN ('running','failed','cancelled','stale','completed')),
    error TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    ended TEXT,
    CHECK ((status='completed')=(answer IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS thread_turns ON turns(thread,created);
CREATE UNIQUE INDEX IF NOT EXISTS one_question ON turns(status) WHERE status='running';
CREATE TABLE IF NOT EXISTS chat_writes (
    request_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    entity_id TEXT NOT NULL
);
PRAGMA user_version=2;
COMMIT;
