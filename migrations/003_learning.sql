BEGIN IMMEDIATE;

-- Each independent retry starts on its own attempt. Its outcome survives
-- subsequent edits, coaching, resets and new independent retries.
CREATE TABLE retries (
    attempt TEXT PRIMARY KEY NOT NULL REFERENCES attempts(id),
    started TEXT NOT NULL,
    ended TEXT,
    outcome TEXT CHECK (outcome IN ('passed', 'exit')),
    CHECK ((ended IS NULL) = (outcome IS NULL))
);
CREATE UNIQUE INDEX one_open_retry ON retries((1)) WHERE ended IS NULL;
-- A later coached run can belong to the same attempt as an earlier retry.
ALTER TABLE executions ADD COLUMN retry INTEGER NOT NULL DEFAULT 0 CHECK (retry IN (0,1));

PRAGMA user_version=3;
COMMIT;
