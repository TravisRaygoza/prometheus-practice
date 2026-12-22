"""Self-guided rehearsal on event streams."""
from hashlib import sha256
import json

ID = "interview:signal"
VERSION = "1"
VARIANT = "discussion"
RUNTIME = "interview"
FIXTURE = "signal-v1"
TITLE = "A stronger signal"
SUMMARY = dict(id=ID, title=TITLE, variant=VARIANT, twinId=None, group="Interview",
               number=0, difficulty="Interview", tags=["Backend", "Streams", "Interviews", "Stack"])
STARTER = json.dumps(dict(step=0, clarification="", policy="", example="", tradeoffs="",
                          review=[], clarified=[]), separators=(",", ":"))
DESCRIPTION = ("A weather station records signal strengths. For each reading estimate how long "
               "it takes to receive a stronger signal. Clarify the rules before choosing a policy.")
SOURCE = dict(catalog="Practice interview", key=ID, file="reviewer_interview.py",
              sha256=sha256(DESCRIPTION.encode()).hexdigest())
CONTRACT = dict(description=DESCRIPTION, constraints=[], starter=STARTER, version=VERSION,
                variant=VARIANT, examples=[], source=SOURCE, runtime=RUNTIME)
ANSWERS = dict(tie="Strictly higher.", unknown="Zero when unresolved.",
               rename="One event per time unit.", ownership="Final chronological order.")
EXERCISE = "Signal strengths in arrival order are 8, 3, 8, 10, 4, 4."
STAGES = ("clarification", "policy", "example", "tradeoffs", "debrief")


def coaching(code):
    notes = json.loads(code)
    current = STAGES[notes["step"]]
    # Prefer the current answer. The debrief gets a balanced excerpt of all four.
    excerpt = {}
    shortened = []
    for field in STAGES[:4]:
        if notes[field]:
            limit = 850 if current == "debrief" else 2000 if current == field else 480
            excerpt[field] = notes[field][:limit]
            if len(notes[field]) > limit:
                shortened.append(field)
    result = dict(stage=current, responses=excerpt, excerpted=shortened,
                  clarifications={k: ANSWERS[k] for k in notes.get("clarified", [])})
    if notes["step"] >= 2:
        result["scenario"] = EXERCISE
    if current == "debrief":
        result["self_review"] = notes["review"]
    return result
