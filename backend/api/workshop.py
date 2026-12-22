"""On-demand AI exercises. Only trusted rules, fixtures and renderers reach the runner."""

from collections import OrderedDict
from threading import Event, Thread
from time import monotonic

from backend.models.records import digest, Refusal
from backend.repositories import retry
from backend.repositories.practice import Study
from backend.schemas.practice import ID, TEXT, SHORT, COUNT, obj, ref, write, array, enum
from backend.services.junli import contains_secret
from backend.services.practice import grade, runner_receipt
from problems.designed import parse, resolve, decode, GOALS

ROUTES = [
    ('POST', '/variations/create', 'generateExercise', 'ExerciseRequest', 'ExerciseJob'),
    ('GET', '/variations/jobs/{id}', 'readExercise', None, 'ExerciseJob'),
    ('POST', '/variations/jobs/{id}', 'checkExercise', 'ExerciseCheck', 'ExerciseJob'),
]
OPERATIONS = {route[2] for route in ROUTES}
SCHEMAS = {
    'ExerciseRequest': write(
        dict(family=enum('any', 'window', 'pair'), goal=enum('any', *GOALS), topic=dict(TEXT, maxLength=180))
    ),
    'ExerciseCheck': write(
        dict(
            action=enum('stop', 'qualify', 'open'),
            runs=array(array(ref('CaseOutput'), minItems=1, maxItems=20), minItems=2, maxItems=2),
        ),
        optional=['runs'],
    ),
    'ExerciseJob': obj(
        dict(
            id=ID,
            status=enum('writing', 'checking', 'ready', 'opened', 'failed', 'stopped'),
            message=SHORT,
            model=ID,
            problemId=ID,
            title=SHORT,
            brief=SHORT,
            cases=COUNT,
            runner=ref('RunReceipt'),
            programs=array(SHORT, minItems=2, maxItems=2),
        ),
        optional=['problemId', 'title', 'brief', 'cases', 'runner', 'programs'],
    ),
}


def refuse():
    raise Refusal(409, 'design', 'Reopen Custom practice to try a new exercise.')


def seen(db):
    return {
        decode(row[0]).rule: row[0]
        for row in db.execute("SELECT problem FROM progress WHERE problem LIKE 'design1:%'")
        if resolve(row[0])
    }


class Workshop:
    """Ephemeral previews. The request, cancellation and verification never award learning credit."""

    def __init__(self):
        self.jobs = OrderedDict()

    def interrupt(self, chat):
        if chat is None:
            return
        with chat.lane.lock:
            for job in self.jobs.values():
                if job.status in ('writing', 'checking', 'ready'):
                    job.stop()

    def execute(self, app, operation, identity, data):
        if not app.chat:
            raise Refusal(503, 'offline', 'Connect a local model to generate. Custom practice also works offline.')
        lane = app.chat.lane
        with lane.lock, app.db.transaction() as db:
            retry.require_unlocked(db)
            for key, old in list(self.jobs.items()):
                if monotonic() - old.created > 900:
                    old.stop()
                    del self.jobs[key]
            if operation == 'generateExercise':
                identity = digest('design/' + data['requestId'])[:32]
                existing = self.jobs.get(identity)
                if existing:
                    if existing.fingerprint != digest(str(sorted(data.items()))):
                        refuse()
                    return existing.public()
                if lane.active:
                    raise Refusal(409, 'busy', 'Wait for the current tutor reply or stop it.')
                if contains_secret(data['topic']):
                    raise Refusal(422, 'secret', 'Remove possible credentials first.')
                history = seen(db)
                known = [
                    '|'.join(map(str, x))
                    for x in history
                    if data['family'] in ('any', x[0]) and data['goal'] in ('any', x[3])
                ]
                job = Design(identity, data, lane)
                self.jobs[identity] = job
                while len(self.jobs) > 12:
                    self.jobs.popitem(last=False)[1].stop()
                options = dict(
                    family=data['family'], goal=data['goal'], topic=data['topic'], avoid=known[-10:]
                )
                lane.active = (identity, job.cancel)
                Thread(
                    target=job.compose, args=(lane, options), daemon=True, name='Practice exercise'
                ).start()
                return job.public()
            job = self.jobs.get(identity)
            if not job:
                refuse()
            if operation == 'readExercise':
                return job.public()
            if ('runs' in data) != (data['action'] == 'qualify'):
                raise Refusal(422, 'results', 'Check the two reference implementations.')
            if data['action'] == 'stop':
                job.stop()
            elif data['action'] == 'qualify':
                if job.status == 'ready':
                    return job.public()
                if job.status != 'checking':
                    refuse()
                if all(
                    all(case['passed'] for case in grade(job.task, 'submit', outputs))
                    for outputs in data['runs']
                ):
                    job.update('ready', 'Both reference solutions passed the independent checks.')
                else:
                    job.update('failed', 'Reference checks failed. Nothing was added. Try a different rule.')
            else:
                if job.status not in ('ready', 'opened'):
                    refuse()
                # A restyled copy is never a fresh independent exercise.
                old = seen(db).get(decode(job.task.ID).rule)
                if old:
                    job.task = resolve(old)
                else:
                    Study(db, job.task).initialize()
                job.update(
                    'opened', 'Resuming your existing version of this rule.' if old else 'Ready for practice.'
                )
            return job.public()


class Design:
    def __init__(self, identity, data, lane):
        self.id = identity
        self.model = lane.engine.MODEL
        self.created = monotonic()
        self.fingerprint = digest(str(sorted(data.items())))
        self.cancel = Event()
        self.task = None
        self.update('writing', 'Prometheus is designing a new exercise.')

    def stop(self):
        if self.status != 'opened':
            self.cancel.set()
            self.update('stopped', 'Stopped. Nothing was added.')

    def update(self, status, message):
        self.status = status
        self.message = message

    def public(self):
        result = dict(id=self.id, status=self.status, message=self.message, model=self.model)
        if self.status in ('checking', 'ready', 'opened'):
            task = self.task
            result.update(
                title=task.SUMMARY['title'], brief=task.CONTRACT['description'], cases=len(task.SUITE)
            )
            if self.status == 'checking':
                result.update(
                    runner=runner_receipt(task, 'submit', self.id),
                    programs=[r['code'] for r in task.SOLUTIONS],
                )
            if self.status == 'opened':
                result['problemId'] = task.ID
        return result

    def compose(self, lane, options):
        task = None
        try:
            record = lane.engine.design(options, self.cancel)
            spec = parse(record)
            if (
                options['family'] not in ('any', spec.family)
                or options['goal'] not in ('any', spec.goal)
                or contains_secret(spec.theme)
            ):
                raise ValueError
            task = resolve(spec.key)
            if not task:
                raise ValueError
        except lane.engine.TutorError as e:
            failure = str(e)[:300] or 'Prometheus is unavailable. Use an offline exercise or retry.'
        except Exception:
            failure = 'Prometheus did not produce a valid rule for those choices. Try a shorter topic or use the offline set.'
        finally:
            with lane.lock:
                if lane.active and lane.active[0] == self.id:
                    lane.active = None
                if not self.cancel.is_set():
                    try:
                        with lane.db.transaction() as db:
                            retry.require_unlocked(db)
                            if task and decode(task.ID).rule in seen(db):
                                self.update(
                                    'failed',
                                    'That rule is already in your library. Change the goal or ask for a different rule.',
                                )
                            elif task:
                                self.task = task
                                self.update('checking', 'Running both reference solutions in local Python.')
                            else:
                                self.update('failed', failure)
                    except Exception:
                        self.stop()
