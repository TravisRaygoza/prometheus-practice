BEGIN IMMEDIATE;

CREATE TABLE rehearsals (
 id TEXT PRIMARY KEY,
 card TEXT NOT NULL,
 stage TEXT NOT NULL CHECK(stage IN ('answer','followup','debrief')),
 answer TEXT NOT NULL DEFAULT '',
 followup TEXT NOT NULL DEFAULT '',
 rating TEXT NOT NULL DEFAULT '' CHECK(rating IN ('','practice','confident')),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
 assisted INTEGER NOT NULL DEFAULT 0 CHECK(assisted IN (0,1)),
 updated TEXT NOT NULL
);
CREATE INDEX rehearsal_cards ON rehearsals(card,updated);
CREATE TABLE rehearsal_turns (
 id TEXT PRIMARY KEY REFERENCES turns(id),
 rehearsal TEXT NOT NULL REFERENCES rehearsals(id),
 revision INTEGER NOT NULL
);
CREATE INDEX rehearsal_context ON rehearsal_turns(rehearsal);
CREATE TABLE mentor_visits (
 id TEXT PRIMARY KEY,
 attempt TEXT NOT NULL REFERENCES attempts(id),
 revision INTEGER NOT NULL,
 target TEXT NOT NULL,
 created TEXT NOT NULL,
 ended TEXT
);

PRAGMA user_version=9;
COMMIT;
