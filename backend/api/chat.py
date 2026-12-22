"""Local-only conversation routes with a closed set of inputs and no tool dispatch."""
import json
import re
import sqlite3

from backend.models.records import Refusal, digest, uid
from backend.repositories import chat as storage, retry
from backend.schemas.chat import SCHEMAS
from backend.schemas.practice import ID, ref, validate
from backend.services.chat import Lane

PREFIX = '/api/practice/chat'
ROUTES = [
    ('GET', '', 'chatHome', None, 'ChatHome'),
    ('POST', '/threads', 'newThread', 'CreateThread', 'ChatThread'),
    ('GET', '/threads/{id}', 'conversation', None, 'Conversation'),
    ('PATCH', '/threads/{id}', 'updateThread', 'ThreadPatch', 'ChatThread'),
    ('POST', '', 'ask', 'ChatRequest', 'ChatJob'),
    ('GET', '/jobs/{id}', 'chatResult', None, 'ChatJob'),
    ('POST', '/jobs/{id}/cancel', 'stopChat', 'StopChat', 'ChatJob'),
]


def extend_openapi(spec):
    spec['components']['schemas'].update(SCHEMAS)
    def content(name):
        return {'application/json':{'schema':ref(name)}}
    for verb, path, op, schema, response in ROUTES:
        params = [dict(name='X-Practice-Request',required=True,
                       **{'in':'header','schema':dict(type='string',const='1')})]
        if '{id}' in path:
            params.append({'name':'id','in':'path','required':True,'schema':ID})
        entry = dict(operationId=op, parameters=params, responses={
            '200':dict(description='Success',content=content(response)),
            'default':dict(description='Invalid request or unavailable resource',content=content('Error'))})
        if schema:
            entry['requestBody'] = dict(required=True,content=content(schema))
        spec['paths'].setdefault(PREFIX + path,{})[verb.lower()] = entry
    return spec


def resolve(method, path, body):
    for verb, route, op, schema, _ in ROUTES:
        match = re.fullmatch(PREFIX + route.replace('{id}', '([0-9a-f]{32})'), path)
        if method==verb and match:
            if schema:
                validate(SCHEMAS[schema], body)
            elif body:
                raise Refusal(400, 'unexpected', 'Unexpected request data.')
            return op, match[1] if match.groups() else None
    raise Refusal(404, 'route', 'Unknown conversation operation.')


class Chat:
    def __init__(self, db, engine=None):
        if engine is None:
            from ai.tutoring import prometheus as engine
        self.lane = Lane(db, engine)

    def dispatch(self, database, method, path, data):
        request_id = uid()
        try:
            op, entity = resolve(method,path,data)
            if method != 'GET':
                request_id = data['requestId']
            if op == 'chatHome':
                # Skip even the local health probe during a retry. Recheck after
                # this I/O in the transaction that would reveal the chat history.
                with database.transaction() as db:
                    retry.require_unlocked(db)
                online = self.lane.engine.available()
            work = None
            with self.lane.lock:
                with database.transaction() as db:
                    retry.require_unlocked(db)
                    if method != 'GET':
                        fingerprint = digest(json.dumps([method,path,data],sort_keys=True))
                        existing = db.execute("SELECT * FROM chat_writes WHERE request_id=?",
                                              (request_id,)).fetchone()
                        if existing:
                            if existing['digest'] != fingerprint:
                                raise Refusal(409, 'request', 'Request ID already used for another operation.')
                            entity = existing['entity_id']
                        else:
                            if op=='newThread':
                                entity = storage.new_thread(db)
                            elif op=='updateThread':
                                storage.change(db,entity,data)
                            elif op=='ask':
                                entity, work = self.lane.prepare(db,data)
                            elif op=='stopChat':
                                self.lane.check(db,entity,stop=True)
                            db.execute("INSERT INTO chat_writes VALUES(?,?,?)",(request_id,fingerprint,entity))
                    if op=='chatHome':
                        active = storage.active(db)
                        response = dict(active=active,threads=storage.threads(db),
                                        model=self.lane.engine.MODEL,available=online)
                    elif op=='conversation':
                        response = dict(storage.thread(db,entity), messages=storage.messages(db,entity))
                    elif op in ('newThread','updateThread'):
                        response = storage.thread(db,entity)
                    elif work:
                        response = dict(id=entity,threadId=data['threadId'],status='running',text='',error='',
                                        model=self.lane.engine.MODEL)
                    else:
                        response = self.lane.result(db,entity)
                if work:
                    self.lane.launch(work)
            return 200, response
        except Refusal as exc:
            return exc.status, dict(exc.details,requestId=request_id)
        except (UnicodeError,ValueError):
            return 400, dict(code='payload',message='Invalid question data.',requestId=request_id)
        except sqlite3.Error:
            return 503, dict(code='storage',message='Chat storage unavailable. Keep your question.',requestId=request_id)
