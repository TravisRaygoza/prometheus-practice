BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS progress (
    problem TEXT PRIMARY KEY,
    flagged INTEGER NOT NULL DEFAULT 0 CHECK (flagged IN (0,1)),
    rating TEXT CHECK (rating IN ('known','practice','learn'))
);
CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    problem TEXT NOT NULL REFERENCES progress(problem),
    version TEXT NOT NULL,
    variant TEXT NOT NULL,
    started TEXT NOT NULL,
    starter_hash TEXT NOT NULL,
    closed TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS open_problem ON attempts(problem, version, variant)
    WHERE closed IS NULL;
CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    attempt TEXT NOT NULL UNIQUE REFERENCES attempts(id),
    revision INTEGER NOT NULL DEFAULT 0,
    hash TEXT NOT NULL,
    code TEXT NOT NULL,
    anchor INTEGER NOT NULL,
    head INTEGER NOT NULL,
    saved TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assistance (
    attempt TEXT NOT NULL REFERENCES attempts(id),
    revision INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS help_by_attempt ON assistance(attempt);
CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY,
    attempt TEXT NOT NULL REFERENCES attempts(id),
    revision INTEGER NOT NULL,
    hash TEXT NOT NULL,
    code TEXT NOT NULL,
    assisted INTEGER NOT NULL,
    stale INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL CHECK (action IN ('run','submit','reset')),
    fixture TEXT NOT NULL,
    runtime TEXT NOT NULL,
    status TEXT NOT NULL,
    created TEXT NOT NULL,
    ended TEXT,
    results TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON executions(status) WHERE status='running';
CREATE INDEX IF NOT EXISTS history_by_attempt ON executions(attempt);
CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    response TEXT NOT NULL
);
PRAGMA user_version=1;
COMMIT;
