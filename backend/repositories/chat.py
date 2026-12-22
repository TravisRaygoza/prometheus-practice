"""Conversation queries. A completed exchange is the smallest unit of model history."""
from backend.models.records import Refusal, uid, stamp
from backend.repositories.practice import Study

THREAD = 'id, title, updated AS updatedAt, language'


def new_thread(db):
    tid = uid()
    db.execute("UPDATE conversations SET active=0 WHERE active=1")
    db.execute("INSERT INTO conversations VALUES(?,?,?,?,1)", (tid, 'New conversation', 'auto', stamp()))
    return tid


def active(db):
    row = db.execute("SELECT id FROM conversations WHERE active=1").fetchone()
    return row['id'] if row else new_thread(db)


def thread(db, tid):
    row = db.execute(f"SELECT {THREAD} FROM conversations WHERE id=?", (tid,)).fetchone()
    if not row:
        raise Refusal(404, 'thread', 'Conversation unavailable.')
    return dict(row)


def threads(db):
    return [dict(row) for row in db.execute(f"SELECT {THREAD} FROM conversations ORDER BY updated DESC")]


def turn(db, job_id):
    row = db.execute("SELECT * FROM turns WHERE id=?", (job_id,)).fetchone()
    if not row:
        raise Refusal(404, 'job', 'Question unavailable.')
    return row


def change(db, tid, data):
    current = thread(db, tid)
    if 'active' in data:
        if data['active'] is not True:
            raise Refusal(422, 'invalid', 'Select an active conversation.')
        db.execute("UPDATE conversations SET active=0 WHERE active=1")
        db.execute("UPDATE conversations SET active=1 WHERE id=?", (tid,))
    db.execute("UPDATE conversations SET language=? WHERE id=?", (data.get('language',current['language']),tid))


def messages(db, tid):
    rows = db.execute("SELECT * FROM turns WHERE thread=? ORDER BY created DESC, rowid DESC LIMIT 40", (tid,)).fetchall()
    result = []
    for row in reversed(rows):
        meta = dict(status=row['status'], label=row['label'], problemId=row['problem'], revision=row['revision'])
        result.append(dict(meta, id=row['id'] + '_q', role='user', content=row['question'], createdAt=row['created']))
        if row['answer']:
            result.append(dict(meta, id=row['id'] + '_a', role='assistant', content=row['answer'], createdAt=row['ended']))
    return result


def history(db, tid, attempt, rehearsal=None):
    rows = db.execute("""SELECT question, answer FROM turns
                         WHERE thread=? AND attempt IS ? AND status='completed'
                         AND (SELECT rehearsal FROM rehearsal_turns WHERE id=turns.id) IS ?
                         ORDER BY created DESC, rowid DESC LIMIT 4""", (tid, attempt,rehearsal)).fetchall()
    return [dict(role=role,content=text) for row in reversed(rows)
            for role,text in (('user',row['question']),('assistant',row['answer']))]


def start(db, job_id, data, model, label, code_hash):
    now = stamp()
    if not db.execute('SELECT 1 FROM turns WHERE thread=? LIMIT 1', (data['threadId'],)).fetchone():
        db.execute('UPDATE conversations SET title=? WHERE id=?',
                   (' '.join(data['message'].split())[:64], data['threadId']))
    db.execute('UPDATE conversations SET updated=? WHERE id=?', (now, data['threadId']))
    db.execute("""INSERT INTO turns(id,thread,label,problem,attempt,revision,hash,model,question,status,created)
                  VALUES(?,?,?,?,?,?,?,?,?,'running',?)""",
               (job_id,data['threadId'],label,data.get('problemId'),data.get('attemptId'),data.get('revision'),
                code_hash,model,data['message'],now))
    if 'interviewId' in data:
        db.execute("INSERT INTO rehearsal_turns VALUES(?,?,?)",
                   (job_id,data['interviewId'],data['interviewRevision']))


def matches(db, row):
    if row['problem'] is None:
        return not db.execute("""SELECT 1 FROM rehearsal_turns l JOIN rehearsals r ON r.id=l.rehearsal
            WHERE l.id=? AND l.revision!=r.revision""", (row['id'],)).fetchone()
    current = db.execute("""SELECT d.hash,d.revision FROM drafts d JOIN attempts a ON d.attempt=a.id
                            WHERE d.attempt=? AND a.closed IS NULL""",(row['attempt'],)).fetchone()
    return bool(current and current['hash']==row['hash'] and current['revision']==row['revision'])


def finish(db, row, status, error='', answer=None):
    if row['status'] != 'running':
        return
    if status=='completed' and row['problem'] is None:
        db.execute("UPDATE rehearsals SET assisted=1 WHERE id=(SELECT rehearsal FROM rehearsal_turns WHERE id=?)",
                   (row['id'],))
    if status == 'completed' and row['problem']:
        from problems.registry import ALL_TASKS as TASKS
        store = Study(db, TASKS[row['problem']])
        store.assist(store.active(), 'tutor/' + row['id'])
    db.execute("""UPDATE turns SET status=?,error=?,answer=?,ended=?
                  WHERE id=? AND status='running'""", (status,error,answer,stamp(),row['id']))
