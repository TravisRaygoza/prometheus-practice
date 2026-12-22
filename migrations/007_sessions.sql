BEGIN IMMEDIATE;

CREATE TABLE study_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('today','test','weakness','company','surprise','challenge')),
    status TEXT NOT NULL CHECK(status IN ('active','paused','grading','completed','abandoned')),
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
    body TEXT NOT NULL
);
-- Pausing does not free a slot. A daily plan and one exam can coexist.
CREATE UNIQUE INDEX one_daily_plan ON study_sessions(mode)
    WHERE mode='today' AND status IN ('active','paused','grading');
CREATE UNIQUE INDEX one_exam ON study_sessions((1))
    WHERE mode<>'today' AND status IN ('active','paused','grading');

PRAGMA user_version=7;
COMMIT;
