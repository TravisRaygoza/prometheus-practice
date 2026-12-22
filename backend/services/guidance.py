"""Resolve exactly one already revealed reference. Never run, grade or edit a guide."""

from itertools import islice

from backend.models.records import Refusal, digest
from backend.repositories.practice import Study
from backend.services.junli import contains_secret, saved_solutions


def personal_references(store, *, for_ghost):
    """Keep eight slots per source. All copies remain available in Saved solutions."""
    copies = store.db.execute(
        """SELECT s.name,s.code FROM saved_solutions s JOIN attempts a ON a.id=s.attempt
        WHERE a.problem=? AND a.version=? AND a.variant=? AND s.code!=? AND TRIM(s.code)!=''
        ORDER BY s.created DESC,s.rowid DESC LIMIT 8""",
        (*store.key, store.task.STARTER),
    )
    for row in copies:
        yield dict(title=row['name'], code=row['code'])
    for row in islice(saved_solutions(store, for_ghost=for_ghost), 8):
        yield dict(title='Jun Li · ' + row['label'], code=row['code'], archiveId=row['id'])


def selected(db, task, current, info):
    """The browser supplies no executable instructions or source paths."""
    kind = info['kind']
    turn = info.get('turnId')
    archive = info.get('archiveId')
    if (kind == 'proposal') != bool(turn) or (archive and kind != 'saved'):
        raise Refusal(422, 'guide', 'Choose a current Ghost reference.')
    if not current['assisted']:
        raise Refusal(409, 'hidden', 'Open Ghost Code before adapting a guide.')
    if kind == 'catalog':
        sources = ((s['title'], s['code']) for s in task.SOLUTIONS)
    elif kind == 'saved':
        sources = ((s['title'], s['code']) for s in personal_references(Study(db, task), for_ghost=True)
                   if s.get('archiveId') == archive)
    else:
        from backend.services.mentor import proposed

        row = db.execute(
            """SELECT answer FROM turns WHERE id=? AND status='completed' AND attempt=? AND problem=?""",
            (turn, current['attempt'], task.ID),
        ).fetchone()
        sources = [('Earlier untested proposal', proposed(task, row['answer']))] if row else []
    for title, code in sources:
        if digest(code) == info['fingerprint']:
            if kind != 'catalog' and (contains_secret(title) or contains_secret(code)):
                raise Refusal(422, 'sensitive', 'Choose a guide without possible credentials.')
            return dict(
                kind=kind,
                title=title[:140],
                level=info['level'],
                reference=code[:1200],
                excerpt=len(code) > 1200,
            )
    raise Refusal(409, 'guide', 'The reference has changed. Reopen Ghost Code and choose it again.')
