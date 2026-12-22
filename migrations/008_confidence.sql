BEGIN IMMEDIATE;

-- First *recorded* Know it date for delayed transfer, never an inferred solve.
ALTER TABLE progress ADD COLUMN known_since TEXT;
UPDATE progress SET known_since = strftime('%Y-%m-%dT%H:%M:%f+00:00','now')
WHERE rating = 'known';

PRAGMA user_version=8;
COMMIT;
