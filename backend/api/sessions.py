"""Public contracts for local study plans and protected batch assessments."""

from backend.schemas.practice import ID, TEXT, COUNT, CODE, BOOL, SHORT, obj, array, enum, ref, write

ROUTES = [
    ("GET", "/sessions", "studyHome", None, "StudyHome"),
    ("GET", "/sessions/{id}/review", "studyReview", None, "StudySession"),
    ("POST", "/sessions/preview", "studyPreview", "StudySetup", "StudyPreview"),
    ("POST", "/sessions/start", "studyStart", "StudySetup", "StudySession"),
    ("POST", "/sessions/{id}/today", "studyAdvance", "DailyAction", "DailyPlan"),
    ("POST", "/sessions/{id}/exam", "examAction", "ExamAction", "Exam"),
]
OPERATIONS = {r[2] for r in ROUTES}
MODES = ("today", "test", "weakness", "company", "surprise", "challenge")
STATUS = enum("active", "paused", "grading", "completed", "abandoned")
CONFIG = obj(
    dict(
        mode=enum(*MODES),
        minutes=enum(0, 20, 35, 60, 90),
        count=dict(COUNT, minimum=1, maximum=10),
        goal=enum("balanced", "review", "algorithms", "interview"),
        collection=dict(TEXT, maxLength=40),
        difficulty=enum("", "Easy", "Medium", "Hard"),
        format=enum("", "classic", "real-world"),
        topic=dict(TEXT, maxLength=80),
        complexity=BOOL,
    )
)
BASE = dict(id=ID, revision=COUNT, status=STATUS, mode=enum(*MODES), created=TEXT, config=CONFIG, index=COUNT)
STEP = obj(
    dict(
        problemId=ID,
        reason=SHORT,
        title=SHORT,
        prompt=SHORT,
        minutes=COUNT,
        stage=enum("recall", "code", "reflect", "interview"),
        outcome=SHORT,
        notes=SHORT,
    )
)
ANSWER = obj(
    dict(
        code=CODE,
        anchor=COUNT,
        head=COUNT,
        plan=dict(TEXT, maxLength=2000),
        time=dict(TEXT, maxLength=120),
        space=dict(TEXT, maxLength=120),
        explanation=dict(TEXT, maxLength=1200),
        flagged=BOOL,
        skipped=BOOL,
    )
)
OPTIONAL = ["problemId", "result", "feedback", "followups", "attempts"]
ITEM = obj(
    dict(
        title=TEXT,
        description=TEXT,
        constraints=array(TEXT),
        examples=array(ref("Example")),
        starter=CODE,
        cursor=COUNT,
        discussion=BOOL,
        answer=ANSWER,
        outcome=TEXT,
        problemId=ID,
        result=ref("Execution"),
        feedback=array(TEXT),
        followups=array(TEXT),
        attempts=COUNT,
    ),
    optional=OPTIONAL,
)
SCHEMAS = {
    "StudyConfig": CONFIG,
    "DailyStep": STEP,
    "ExamAnswer": ANSWER,
    "ExamItem": ITEM,
    "StudySetup": write(dict(config=ref("StudyConfig"))),
    "StudyPreview": obj(dict(eligible=COUNT, starter=BOOL, items=array(ref("DailyStep")))),
    "DailyPlan": obj(dict(BASE, starter=BOOL, quiet=BOOL, items=array(ref("DailyStep")))),
    "Exam": obj(
        dict(
            BASE,
            deadline=TEXT,
            items=array(ref("ExamItem")),
            work=obj(dict(index=COUNT, code=CODE, receipt=ref("RunReceipt"))),
        ),
        optional=["work"],
    ),
    "StudySession": {"oneOf": [ref("DailyPlan"), ref("Exam")]},
    "StudyHome": obj(
        dict(
            today=ref("DailyPlan"),
            exam=ref("Exam"),
            recent=array(obj(dict(id=ID, mode=enum(*MODES), created=TEXT, status=STATUS, count=COUNT, collection=SHORT))),
            options=obj(dict(topics=array(TEXT), collections=array(TEXT))),
        ),
        optional=["today", "exam", "options"],
    ),
    "DailyAction": write(
        dict(
            revision=COUNT,
            action=enum("note", "next", "skip", "replace", "pause", "resume", "end", "quiet", "jump"),
            notes=SHORT,
            next=COUNT,
            target=ID,
        ),
        optional=["notes", "next", "target"],
    ),
    "ExamAction": write(
        dict(
            revision=COUNT,
            action=enum(
                "save", "pause", "resume", "abandon", "submit", "retry", "release", "finish", "error"
            ),
            index=COUNT,
            answer=ref("ExamAnswer"),
            next=COUNT,
            runId=ID,
            outputs=array(ref("CaseOutput"), minItems=1, maxItems=20),
        ),
        optional=["index", "answer", "next", "runId", "outputs"],
    ),
}
