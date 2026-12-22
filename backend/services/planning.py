"""Select qualified catalog entries. Planning never opens a task or writes a grade."""

from collections import defaultdict
import json
from random import SystemRandom
import re

from backend.models.records import Refusal
from backend.services import learning
from problems.catalog import TASKS
from problems.registry import ALL_TASKS

_DRAW = SystemRandom()
_COLLECTIONS = [f"W{i}" for i in range(1, 9)] + ["Originals", "Flagged"]
# Browse labels are selection hints only, never evidence of equivalent contracts.
_TOPICS = {
    "Arrays": r"array",
    "Backtracking": r"backtrack|permutation|subset",
    "Binary search": r"binary search|lower bound|binary partition",
    "Dynamic programming": r"\bdp\b|dynamic programming|memoiz",
    "Graphs": r"graph|topolog|adjacency|flood.fill|disjoint|union.find|dijkstra",
    "Greedy": r"greedy",
    "Hash maps & sets": r"hash|dictionar|\bmap\b|\bset\b",
    "Heaps": r"heap|priority queue",
    "Intervals": r"interval|sweep.line",
    "Linked lists": r"linked|tortoise",
    "Matrices": r"matrix|grid",
    "Prefix sums": r"prefix.sum|prefix dict|cumulative|prefix total",
    "Queues": r"queue|deque",
    "Sliding window": r"window|fixed.width frequency",
    "Sorting": r"\bsort",
    "Stacks": r"stack",
    "Strings": r"string|substring|character",
    "Trees & tries": r"tree|\btrie\b|\bbst\b",
    "Two pointers": r"two.point|two boundaries",
}
_TOPICS = {name: re.compile(pattern, re.I) for name, pattern in _TOPICS.items()}

# Group by the primary skill being exercised.
# For example, a graph flood fill and Two Sum may both use a hash set.
_UNITS = {
    "Arrays": "W1-03 W1-05",
    "Hash maps & sets": "W1-02 W1-04 W1-06 W1-20 W6-19 W7-17",
    "Sliding window": "W1-07 W1-12 W1-13 W1-14 W1-15 W1-16 W2-07 W7-14 W8-01",
    "Two pointers": "W1-01 W1-08 W1-09 W1-10 W1-11 W7-18 W8-03",
    "Recursion": "W7-12",
    "Prefix sums": "W1-17 W1-18 W7-13",
    "Stacks": "W2-01 W2-02 W2-03 W2-04 W2-05 W2-06 W8-10",
    "Linked lists": "W2-08 W2-09 W2-10 W2-11 W2-12 W2-13 W7-01 W7-03 W7-09",
    "Binary search": "W2-14 W2-15 W2-16 W2-17 W2-18 W7-05 W7-06 W8-02",
    "Intervals": "W2-19 W2-20 W6-17 W6-18 W8-09",
    "Trees & tries": "W3-19 W3-20 W7-11 W8-06 W3-01 W3-02 W3-03 W3-04 W3-05 W3-06 W3-07 W3-08 W3-09 W3-10 W3-11 W3-12",
    "Heaps": "W3-13 W3-14 W3-15 W3-16 W3-17 W3-18 W7-08 W8-07",
    "Graphs": "W7-10 W7-15 W8-04 W4-01 W4-02 W4-03 W4-04 W4-05 W4-06 W4-07 W4-08 W4-09 W4-10 W4-11 W4-12 W4-13 W4-14 W4-15 W4-16 W4-17 W4-18 W4-19 W4-20",
    "Backtracking": "W8-08 W5-01 W5-02 W5-03 W5-04 W5-05 W5-06 W5-07 W5-08 W5-09",
    "Dynamic programming": "W1-19 W7-16 W8-05 W5-10 W5-11 W5-12 W5-13 W5-14 W5-15 W5-16 W5-17 W5-18 W5-19 W5-20 W5-21 W5-22 W6-01 W6-02 W6-03 W6-04 W6-05 W6-06 W6-07 W6-08 W6-09 W6-10",
    "Greedy": "W6-11 W6-12 W6-13 W6-14 W6-15 W6-16",
    "Bit manipulation": "W6-20 W6-21 W6-22",
    "Matrices": "W7-02 W7-04 W7-07"
}
_SUBJECT = {group: name for name, groups in _UNITS.items() for group in groups.split()}


def _unit(task):
    if task.ID.startswith("original:"):
        return task.SUMMARY["tags"][0]
    return _SUBJECT.get(task.SUMMARY["group"])


def _skills(task):
    tags = " ".join(task.SUMMARY["tags"])
    skills = {name for name, pattern in _TOPICS.items() if pattern.search(tags)}
    unit = _unit(task)
    if unit not in (None, "Backend"):
        skills.add(unit)
    return skills


_SKILLS = {k: _skills(t) for k, t in TASKS.items()}
_UNIT = {k: _unit(t) for k, t in TASKS.items()}
# A short progression is an instructional relationship, never an alias. Only
# offer the earlier task if it independently passes all requested filters.
_PREP = {
    "W1-01": "W1-09",
    "W1-09": "W1-08",
    "W1-11": "W1-10",
    "W1-14": "W1-13",
    "W1-15": "W1-12",
    "W1-16": "W1-15",
    "W1-18": "W1-17",
    "W2-06": "W2-04",
    "W2-07": "W2-04",
    "W2-09": "W2-08",
    "W2-10": "W2-11",
    "W2-15": "W2-14",
    "W2-16": "W2-14",
    "W2-17": "W2-18",
    "W2-20": "W2-19",
    "W3-01": "W3-04",
    "W3-05": "W3-04",
    "W3-07": "W3-06",
    "W3-08": "W3-06",
    "W3-09": "W3-08",
    "W3-11": "W3-02",
    "W3-12": "W3-04",
    "W3-16": "W3-14",
    "W3-18": "W3-14",
    "W3-20": "W3-19",
    "W4-02": "W4-01",
    "W4-03": "W4-01",
    "W4-04": "W4-02",
    "W4-05": "W4-01",
    "W4-06": "W4-01",
    "W4-07": "W4-06",
    "W4-09": "W4-08",
    "W4-10": "W4-11",
    "W4-12": "W4-07",
    "W4-13": "W4-12",
    "W4-14": "W4-07",
    "W4-15": "W4-12",
    "W4-17": "W4-10",
    "W4-18": "W4-01",
    "W4-19": "W4-11",
    "W4-20": "W4-11",
    "W5-02": "W5-01",
    "W5-03": "W5-01",
    "W5-05": "W5-04",
    "W5-08": "W5-03",
    "W5-13": "W5-12",
    "W5-15": "W5-14",
    "W5-22": "W5-21",
    "W6-04": "W5-17",
    "W6-05": "W6-02",
    "W6-06": "W6-02",
    "W6-08": "W6-02",
    "W6-12": "W6-11",
    "W6-17": "W2-19",
    "W7-03": "W2-09",
    "W7-10": "W4-09",
    "W7-11": "W4-18",
    "W7-13": "W1-17",
    "W7-14": "W1-15",
    "W7-16": "W5-21",
    "W8-01": "W1-14",
    "W8-04": "W4-07",
    "W8-06": "W3-04",
    "W8-09": "W2-19",
}
_TIMES = {20: (3, 14, 3), 35: (5, 12, 13, 5), 60: (6, 16, 16, 16, 6)}
_COMPANY = ("discussion", "function", "method")


def options(db):
    return dict(topics=sorted(_TOPICS.keys() | _UNITS.keys()), collections=list(_COLLECTIONS))


def _group(key):
    t = ALL_TASKS[key]
    return t.SUMMARY["group"] if t.SUMMARY["twinId"] else key


def _contract(key):
    t = ALL_TASKS[key]
    if t.VARIANT == "classic":
        return ("classic", t.SUMMARY["number"], t.SUMMARY["title"])
    return key


def same_family(id_a, id_b):
    """One representation per pair, and no duplicate Classic from another set."""
    return _group(id_a) == _group(id_b) or _contract(id_a) == _contract(id_b)


class _Queue(learning.Plan):
    """Collect Review's eligible offers per task, including correction handling."""

    def __init__(self, db):
        self.by_task = {}
        super().__init__(db)

    def offer(self, priority, task, kind, action, reason, prompt, *args, **kwargs):
        if kind in ("starter", "complexity"):
            return
        self.best = None
        self.rank = self.by_task.get(task.ID, {}).get("rank")
        super().offer(priority, task, kind, action, reason, prompt, *args, **kwargs)
        if self.best:
            self.by_task[task.ID] = dict(rank=self.rank, kind=kind, reason=reason, prompt=prompt)


def _exposure(db):
    # Every task receives a starter draft at installation. A starter alone is
    # never evidence that the learner saw the problem.
    seen = {
        r[0]
        for r in db.execute("""
        SELECT problem FROM progress WHERE flagged OR rating IS NOT NULL
        UNION SELECT problem FROM attempts a JOIN drafts d ON a.id=d.attempt
            WHERE d.revision>0 OR a.starter_hash<>d.hash
        UNION SELECT problem FROM attempts a JOIN executions e ON a.id=e.attempt
        UNION SELECT problem FROM attempts a JOIN assistance h ON a.id=h.attempt
        UNION SELECT problem FROM attempts a JOIN saved_solutions s ON a.id=s.attempt
        UNION SELECT problem FROM attempts a JOIN complexity_answers c ON a.id=c.attempt
        UNION SELECT problem FROM turns WHERE problem IS NOT NULL
        UNION SELECT problem FROM junli_records WHERE status='added'
    """)
    }
    for row in db.execute("SELECT body FROM study_sessions WHERE mode<>'today'"):
        seen.update(i["problemId"] for i in json.loads(row[0])["items"])
    return seen.intersection(TASKS)


def _pool(config, excluded, prefs):
    groups = {_group(i) for i in excluded if i in TASKS}
    aliases = {_contract(i) for i in excluded if i in TASKS}
    mode, collection = config["mode"], config.get("collection", "")
    for key, task in TASKS.items():
        data = task.SUMMARY
        if _group(key) in groups or _contract(key) in aliases:
            continue
        if mode == "company":
            if task.VARIANT != "discussion" and task.CONTRACT["source"]["catalog"] != "Operations":
                continue
        elif task.VARIANT == "discussion":
            continue
        if mode == "today" and config.get("goal") == "algorithms" and task.VARIANT in _COMPANY:
            continue
        if collection == "Flagged":
            if not prefs[key]["flagged"]:
                continue
        elif collection == "Originals":
            if not key.startswith("original:"):
                continue
        elif collection and not data["group"].startswith(collection + "-"):
            continue
        if config.get("difficulty") and data["difficulty"] != config["difficulty"]:
            continue
        if config.get("format") and task.VARIANT != config["format"]:
            continue
        if config.get("topic") and config["topic"] not in _SKILLS[key]:
            continue
        yield key


def _representatives(keys, mix=False):
    """Choose a maximal distinct set without counting a second Classic twice.

    Each slot is a source family. If two families would use the same Classic,
    find another allowed representation before removing a slot.
    """
    groups = defaultdict(list)
    for key in keys:
        groups[_group(key)].append(key)
    order = list(groups)
    if mix:
        _DRAW.shuffle(order)
        preferred = _DRAW.choice(["classic", "real-world"])
        for group in order:
            variants = groups[group]
            _DRAW.shuffle(variants)
            variants.sort(key=lambda i: TASKS[i].VARIANT != preferred)
            if TASKS[variants[0]].VARIANT == preferred:
                preferred = "classic" if preferred == "real-world" else "real-world"
    chosen, used = {}, {}

    def place(group, visited):
        if group in visited:
            return False
        visited.add(group)
        for key in groups[group]:
            alias = _contract(key)
            if alias not in used:
                break
        else:
            for key in groups[group]:
                alias = _contract(key)
                if place(used[alias], visited):
                    break
            else:
                return False
        chosen[group] = key
        used[alias] = group
        return True

    assigned = [group for group in order if place(group, set())]
    return [chosen[g] for g in assigned]


def _ranked(db, config, pool, prefs, seen, count):
    """Choose a review target, then build a short path through its skill."""
    mode, goal = config["mode"], config.get("goal", "balanced")
    queue = _Queue(db)
    offers = queue.by_task
    dismissed = {r[0] for r in db.execute("SELECT DISTINCT problem FROM review_decisions")}
    # A dismissal retires the recommendation. A genuinely new observation
    # may still justify returning to the exercise. Explicit exams stay available.
    pool = [i for i in pool if i not in dismissed or i in offers]
    recent = set()
    if mode == "today":
        previous = db.execute("""SELECT body FROM study_sessions WHERE mode='today' AND status='completed'
                                 ORDER BY updated DESC,rowid DESC LIMIT 1""").fetchone()
        if previous:
            recent = {
                i["problemId"]
                for i in json.loads(previous[0])["items"]
                if i.get("stage") == "code" and i.get("outcome")
            }
    target = {i for i in pool if i in offers and offers[i]["kind"] != "contract"}
    if mode == "weakness" and target:
        # Fill spare slots only with a relevant prerequisite or a related
        # challenge. An unrelated task never becomes a weakness by default.
        units = {_UNIT[i] for i in target} - {None}
        anchors = {_group(i) for i in target}
        prep = {_PREP.get(g) for g in anchors}
        pool = [
            i
            for i in pool
            if i in target
            or _group(i) in prep
            or _PREP.get(_group(i)) in anchors
            or _UNIT[i] in units
            and _group(i) not in anchors
        ]

    def rank(i):
        task, pref = TASKS[i], prefs[i]
        hint = offers.get(i)
        tier, date, time = hint["rank"] if hint else (7, "", 0)
        if hint and hint["kind"] == "contract" and i not in seen:
            if mode == "challenge":
                tier = 1
            elif mode == "today" and goal != "review":
                tier = 4
        if mode == "today" and goal == "interview" and task.VARIANT in _COMPANY:
            tier = -1
        difficulty = {"Easy": 0, "Medium": 1, "Hard": 2}.get(task.SUMMARY["difficulty"], 1)
        return (
            tier,
            date,
            time,
            i in recent,
            pref["rating"] != "learn",
            not pref["flagged"],
            i in seen,
            difficulty,
            task.SUMMARY["group"] if mode == "today" else "",
        )

    if mode != "today":
        _DRAW.shuffle(pool)
    ordered = _representatives(sorted(pool, key=rank))
    if not ordered:
        return [], True, {}
    anchor, *rest = ordered
    group = _group(anchor)
    starter = anchor not in offers
    advice = {i: (hint["reason"], hint["prompt"]) for i, hint in offers.items()}
    first = [anchor]
    if (
        count > 1
        and mode != "challenge"
        and (
            mode == "weakness"
            or prefs[anchor]["rating"] == "learn"
            or offers.get(anchor, {}).get("kind") == "result"
        )
    ):
        prerequisite = next((i for i in rest if _group(i) == _PREP.get(group)), None)
        if prerequisite and not queue.stats[prerequisite]["independent"]:
            first.insert(0, prerequisite)
            rest.remove(prerequisite)
            advice[prerequisite] = (
                f"Warm up for {group} with a smaller step that uses a related skill.",
                "Predict the output, then explain which state changes on each step.",
            )

    def adjacent(i):
        if _PREP.get(_group(i)) == group:
            return 0
        if _UNIT[i] and _UNIT[i] == _UNIT[anchor]:
            return 1 if _group(i).split("-")[0] == group.split("-")[0] else 2
        return 3

    def remaining_rank(i):
        tier = rank(i)[0]
        if mode == "challenge":
            return (i in seen, adjacent(i), tier)
        if mode == "weakness" or goal != "review":
            return (tier > 3, adjacent(i), tier)
        return (tier, adjacent(i))

    rest.sort(key=remaining_rank)
    for i in rest:
        if i not in advice and adjacent(i) < 3:
            advice[i] = (
                "Try a related skill under another contract.",
                "What must change for this input or return value? Predict one edge case.",
            )
    if mode == "today" and goal == "interview":
        for i in first + rest:
            if i not in advice or rank(i)[0] == -1:
                advice[i] = (
                    "Rehearse your interview explanation.",
                    "Clarify one assumption, then implement your plan and defend a trade-off.",
                )
    return first + rest, starter, advice


def _item(key, stage, minutes, reason, prompt):
    return dict(problemId=key, stage=stage, minutes=minutes, reason=reason, prompt=prompt)


def _build(config, keys, advice, starter, minutes):
    if not keys:
        return []
    mode = config["mode"]
    today = mode == "today"
    items = []
    if today:
        items.append(
            _item(
                keys[0],
                "recall",
                minutes[0],
                "Recall before coding.",
                "Use the first example. Describe the inputs and predict the exact output, including its type.",
            )
        )
        budget = minutes[1:-1]
        # Smaller filtered pools get more time per eligible problem.
        if len(keys) < len(budget):
            budget = [*budget[: len(keys) - 1], sum(budget[len(keys) - 1 :])]
    else:
        total = config.get("minutes", 0)
        budget = [total // len(keys) + int(j < total % len(keys)) for j in range(len(keys))]
    for key, duration in zip(keys, budget):
        task = TASKS[key]
        stage = "interview" if task.VARIANT == "discussion" else "code"
        reason, prompt = advice.get(
            key,
            (
                "A starting point in your chosen scope."
                if starter
                else "Practice another requirement within your selection.",
                "Describe the inputs and exact output. Try a small example, then implement.",
            ),
        )
        if mode == "test":
            reason, prompt = "Random draw from your selection.", "Check the exact return contract."
        elif mode == "company":
            reason = f"{task.SUMMARY['group']} · Interview practice."
            prompt = (
                "Clarify the policy, give a small example and explain a trade-off."
                if stage == "interview"
                else "Clarify assumptions before coding. Defend how your solution handles a boundary case."
            )
        elif mode == "surprise":
            reason = "No prior work found for this family in your records."
            prompt = "Explain your plan before writing code."
        elif mode == "challenge":
            prompt = "State the deciding requirement. How would you test the boundary of your approach?"
        items.append(_item(key, stage, duration, reason, prompt))
    if today:
        items.append(
            _item(
                keys[-1],
                "reflect",
                minutes[-1],
                "Defend your last implementation.",
                "Define your input sizes. Explain time, peak extra space and one decision you would change.",
            )
        )
    return items


def select(db, config, exclude=()):
    """Return only eligible tasks. Starting, timing and grading are separate operations."""
    mode, duration = config["mode"], config.get("minutes", 0)
    if (
        mode not in ("today", "test", "weakness", "company", "surprise", "challenge")
        or mode == "today"
        and duration not in _TIMES
        or config.get("topic")
        and config["topic"] not in options(db)["topics"]
        or config.get("collection")
        and config["collection"] not in _COLLECTIONS
    ):
        raise Refusal(422, "scope", "Choose an available study mode, duration and filter.")
    minutes = _TIMES.get(duration, ())
    count = len(minutes) - 2 if mode == "today" else config["count"]
    prefs = {row["problem"]: row for row in db.execute("SELECT * FROM progress")}
    seen = _exposure(db) if mode in ("today", "surprise", "weakness", "challenge") else set()
    excluded = set(exclude)
    if mode == "surprise":
        excluded.update(seen)
    pool = list(_pool(config, excluded, prefs))
    advice, starter = {}, False
    if mode in ("today", "weakness", "challenge"):
        ordered, starter, advice = _ranked(db, config, pool, prefs, seen, count)
    else:
        ordered = _representatives(pool, mix=mode != "company")
        if mode == "company":
            ordered.sort(key=lambda k: TASKS[k].VARIANT != "discussion")
        elif count >= 2:
            # Single-format families can interrupt the alternating draw.
            # Prefer both forms when both fit the learner's sample.
            for variant in ("classic", "real-world"):
                if any(TASKS[i].VARIANT == variant for i in ordered[:count]):
                    continue
                new = next((n for n, i in enumerate(ordered) if TASKS[i].VARIANT == variant), None)
                if new is not None:
                    old = next(
                        (n for n, i in enumerate(ordered[:count]) if TASKS[i].VARIANT in _COMPANY), count - 1
                    )
                    ordered[old], ordered[new] = ordered[new], ordered[old]
    items = _build(config, ordered[:count], advice, starter, minutes)
    return dict(eligible=len(ordered), items=items, starter=starter)
