BEGIN IMMEDIATE;

-- Personal copies are immutable. Only a matching, completed Submit can supply a pass.
CREATE TABLE IF NOT EXISTS saved_solutions (
    id TEXT PRIMARY KEY,
    attempt TEXT NOT NULL REFERENCES attempts(id),
    revision INTEGER NOT NULL,
    hash TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    assisted INTEGER NOT NULL CHECK (assisted IN (0,1)),
    passed_run TEXT REFERENCES executions(id),
    created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS saved_by_attempt ON saved_solutions(attempt,revision,name);

CREATE TABLE IF NOT EXISTS complexity_answers (
    id TEXT PRIMARY KEY,
    attempt TEXT NOT NULL REFERENCES attempts(id),
    revision INTEGER NOT NULL,
    hash TEXT NOT NULL,
    code TEXT NOT NULL,
    time TEXT NOT NULL,
    space TEXT NOT NULL,
    explanation TEXT NOT NULL,
    created TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS answers_by_attempt ON complexity_answers(attempt,revision);

-- A decision records the original recommendation and its supporting execution IDs.
-- Neither the underlying results nor the learner's flags and ratings are edited.
CREATE TABLE IF NOT EXISTS review_decisions (
    id TEXT PRIMARY KEY,
    problem TEXT NOT NULL REFERENCES progress(problem),
    action TEXT NOT NULL CHECK (action IN ('dismiss','correct')),
    note TEXT NOT NULL,
    recommendation TEXT NOT NULL,
    support TEXT NOT NULL,
    created TEXT NOT NULL
);
PRAGMA user_version=4;
COMMIT;
