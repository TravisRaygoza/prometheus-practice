"""JSON types for the scoped tutoring lane."""
from ai.prompts.reactions import LIMIT, SCENES
from backend.schemas.practice import BOOL, COUNT, ID, TEXT, array, enum, obj, ref, write

LANGUAGE = enum('auto', 'en', 'es')
STATUS = enum('running', 'failed', 'cancelled', 'stale', 'completed')
THREAD = dict(id=ID, title=TEXT, updatedAt=TEXT, language=LANGUAGE)
SCHEMAS = {
    'ChatThread': obj(THREAD),
    'ChatHome': obj(dict(available=BOOL, model=TEXT, threads=array(ref('ChatThread')), active=ID)),
    'ChatMessage': obj(dict(id=ID, role=enum('user', 'assistant'), content=TEXT, createdAt=TEXT,
                            status=STATUS, label=TEXT, problemId={'type':['string','null']},
                            revision={'type':['integer','null']})),
    'Conversation': obj(dict(THREAD, messages=array(ref('ChatMessage')))),
    'CreateThread': write({}),
    'ThreadPatch': write(dict(language=LANGUAGE, active=enum(True)),
                         optional=['language','active'], minProperties=2),
    'ChatRequest': write(dict(threadId=ID, message=dict(TEXT, minLength=1, maxLength=6000),
                              interviewId=ID,interviewRevision=COUNT,problemId=ID, attemptId=ID, revision=COUNT, caseId=ID,
                              ghost=obj(dict(level=enum('Full','Partial','Skeleton','Comments'),
                                             kind=enum('catalog','saved','proposal'),turnId=ID,archiveId=ID,
                                             fingerprint=dict(TEXT,minLength=64,maxLength=64)),
                                        optional=['turnId','archiveId']),
                              selection=dict(TEXT, minLength=1, maxLength=2600)),
                         optional=['problemId','attemptId','revision','selection','caseId','interviewId','interviewRevision','ghost']),
    'ChatJob': obj(dict(id=ID, threadId=ID, status=STATUS, text=TEXT, error=TEXT, model=TEXT,
                        reactions=array(obj(dict(scene=enum(*SCENES), paragraph=COUNT, requested=enum(True)),
                                            optional=['requested']),
                                        minItems=1, maxItems=LIMIT)), optional=['reactions']),
    'StopChat': write({}),
}
# General questions cannot attach a draft. A scoped question needs the complete reference.
SCHEMAS['ChatRequest']['dependentRequired'] = {'interviewId':['interviewRevision'],'interviewRevision':['interviewId']}
SCHEMAS['ChatRequest']['dependentRequired'].update({
    key: [other for other in ('problemId', 'attemptId', 'revision') if other != key]
    for key in ('problemId', 'attemptId', 'revision', 'selection', 'caseId', 'ghost')
})
