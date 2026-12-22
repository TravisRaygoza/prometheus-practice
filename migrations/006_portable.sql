BEGIN IMMEDIATE;
-- Preserve incoming versions that couldn't replace a local record. The original
-- row is exported as data and never evaluated or automatically applied.
CREATE TABLE portable_conflicts (
    id TEXT PRIMARY KEY NOT NULL,
    origin TEXT NOT NULL,
    reason TEXT NOT NULL,
    incoming TEXT NOT NULL,
    created TEXT NOT NULL
);
PRAGMA user_version=6;
COMMIT;
