"""Private SQLite store. Only migrate forward through the registered revisions."""
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"
MIGRATION = MIGRATIONS / "001_practice.sql"
STEPS = (MIGRATION, MIGRATIONS / "002_conversations.sql", MIGRATIONS / "003_learning.sql",
         MIGRATIONS / "004_review.sql", MIGRATIONS / "005_junli.sql",
         MIGRATIONS / "006_portable.sql", MIGRATIONS / "007_sessions.sql",
         MIGRATIONS / "008_confidence.sql", MIGRATIONS / "009_mentoring.sql",
         MIGRATIONS / "010_memory.sql")


class Database:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.path.touch(mode=0o600, exist_ok=True)
        with closing(self.connect()) as db:
            version = db.execute("PRAGMA user_version").fetchone()[0]
            if version > len(STEPS):
                raise RuntimeError("This study file requires a newer version of Practice.")
            if 0 < version < len(STEPS):
                self._checkpoint(db, version)
            for step in STEPS[version:]:
                db.executescript(step.read_text(encoding='utf-8'))

    def _checkpoint(self, db, version):
        recovery = self.path.parent / 'Recovery'
        recovery.mkdir(mode=0o700, exist_ok=True)
        file = recovery / (self.path.name + f'.v{version}.{os.urandom(6).hex()}.bak')
        file.touch(mode=0o600, exist_ok=False)
        with closing(sqlite3.connect(file)) as snapshot:
            db.backup(snapshot)
            if snapshot.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise RuntimeError('Could not verify the pre-migration checkpoint.')

    def connect(self):
        db = sqlite3.connect(self.path, timeout=3)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    def transfer_checkpoint(self):
        """The caller holds BEGIN IMMEDIATE. Use a separate reader for the committed snapshot."""
        recovery = self.path.parent / "Recovery"
        recovery.mkdir(mode=0o700, exist_ok=True)
        token = os.urandom(16).hex()
        file = recovery / ("transfer." + token + ".bak")
        file.touch(mode=0o600, exist_ok=False)
        with closing(sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True)) as reader, \
                closing(sqlite3.connect(file)) as copy:
            reader.backup(copy)
            if copy.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise sqlite3.DatabaseError("Checkpoint verification failed")
        return token

    @contextmanager
    def transaction(self):
        with closing(self.connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            yield connection
