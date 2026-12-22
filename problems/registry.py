"""Keep custom exercises out of the default library until opened."""

from problems.catalog import TASKS
from problems.variations import TASKS as GENERATED

CUSTOM = {t.ID: t for t in GENERATED}
ON_DEMAND = CUSTOM.copy()


def designed(key):
    if isinstance(key, str) and key.startswith('design1:'):
        from problems.designed import resolve

        return resolve(key)
    return None


class Catalog(dict):
    """Versioned exercise recipes can be resolved without a mutable per-user global catalog."""

    def __missing__(self, key):
        task = designed(key)
        if task is None:
            raise KeyError(key)
        return task

    def get(self, key, default=None):
        return super().get(key) or designed(key) or default

    def __contains__(self, key):
        return super().__contains__(key) or designed(key) is not None


ALL_TASKS = Catalog({**TASKS, **ON_DEMAND})


def installed(db):
    yield from TASKS.values()
    for row in db.execute("SELECT problem FROM progress ORDER BY rowid"):
        task = ON_DEMAND.get(row['problem']) or designed(row['problem'])
        if task:
            yield task
