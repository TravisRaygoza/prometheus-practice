BEGIN IMMEDIATE;

-- Empty note marks a forgotten record. Old exports must not resurrect it on merge.
CREATE TABLE mentor_memory (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK(category IN ('tone','length','language','method','pause','goal','coding','note','feedback')),
    scope TEXT NOT NULL,
    note TEXT NOT NULL CHECK(length(note) <= 240),
    source TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision >= 1),
    created TEXT NOT NULL,
    updated TEXT NOT NULL
);
CREATE INDEX mentor_memory_scope ON mentor_memory(scope,updated);
PRAGMA user_version=10;
COMMIT;
