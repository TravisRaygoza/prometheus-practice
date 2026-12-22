"""Read-only, paginated topic graph. It does not create attempts or award credit."""

from collections import defaultdict
from functools import lru_cache
import re

from backend.models.records import Refusal
from problems.catalog import TASKS


PAGE_SIZE = 20


def words(text):
    return re.findall(r"[a-z0-9]+", text.casefold())


@lru_cache(maxsize=1)
def _index():
    from backend.services.planning import _PREP, _SUBJECT
    rows, versions = {}, defaultdict(list)
    weekly = {t.SUMMARY["group"]: t for t in TASKS.values() if t.SUMMARY["group"].startswith("W")}
    for group, task in weekly.items():
        meta = task.SUMMARY
        number = meta["number"]
        pattern = _SUBJECT.get(group, meta["tags"][0])
        prev = weekly.get(_PREP.get(group))
        parts = [[prev.SUMMARY["number"], "Revisit this building block first."]] if prev else []
        related = [t.SUMMARY["number"] for g, t in weekly.items() if g != group and _SUBJECT.get(g) == pattern][:4]
        rows[number] = dict(title=meta["title"], topics=[pattern], difficulty=meta["difficulty"],
                            summary=f"{group} · {meta['tags'][0]}. Compare the input and return rules carefully.",
                            prompts=task.FOLLOWUPS[:1], parts=parts, related=related,
                            extra=f"Related to LeetCode #{number} by technique")
        versions[number].append(dict(problemId=task.ID, group=group))
    entries = {}
    onward = defaultdict(list)
    for n, row in rows.items():
        for k, why in row.get("parts", []):
            onward[k].append((n, why))
        entries[n] = dict(
            number=n,
            title=row["title"],
            difficulty=row["difficulty"],
            topics=row["topics"],
            runnable=n in versions,
        )
    topics = sorted({tag for row in rows.values() for tag in row["topics"]})
    terms = {n: " ".join(words(" ".join([row["title"], *row["topics"]]))) for n, row in rows.items()}
    return rows, entries, topics, terms, versions, onward


def search(data):
    rows, entries, topics, terms, _, _ = _index()
    page = data.get("page", "1")
    topic = data.get("topic")
    if not re.fullmatch("[1-9][0-9]{0,3}", page) or topic and topic not in topics:
        raise Refusal(422, "explore", "Choose an available topic and page.")
    q = data.get("q", "").strip().casefold()
    number = re.fullmatch(r"(?:(?:lc|leetcode)\s*)?#?\s*([0-9]+)", q)
    tokens = words(q)
    level, scope = data.get("difficulty"), data.get("scope")
    found = []
    for n, entry in entries.items():
        if number:
            if n != int(number.group(1)):
                continue
        elif q and (not tokens or not all(t in terms[n] for t in tokens)):
            continue
        if level and entry["difficulty"] != level or topic and topic not in entry["topics"]:
            continue
        if scope == "runnable" and not entry["runnable"] or scope == "index" and entry["runnable"]:
            continue
        if scope == "paths" and not rows[n].get("parts"):
            continue
        found.append(entry)
    if tokens and not number:
        match = " ".join(tokens)
        found.sort(
            key=lambda e: (
                terms[e["number"]].split()[: len(tokens)] != tokens,
                match not in terms[e["number"]],
            )
        )
    pages = max(1, (len(found) + PAGE_SIZE - 1) // PAGE_SIZE)
    page = min(int(page), pages)
    start = (page - 1) * PAGE_SIZE
    return dict(
        total=len(found),
        start=start,
        page=page,
        pages=pages,
        topics=topics,
        items=found[start : start + PAGE_SIZE],
    )


def card(identity):
    rows, entries, _, _, versions, onward = _index()
    n = int(identity) if re.fullmatch("[1-9][0-9]{0,4}", identity) else 0
    if n not in rows:
        raise Refusal(404, "explore", "This question is outside this offline snapshot.")
    row = rows[n]
    shown = {n}

    def links(pairs):
        result = []
        for key, reason in pairs:
            if key in entries and key not in shown:
                result.append(dict(entry=entries[key], reason=reason))
                shown.add(key)
        return result

    def common(key):
        return "Shared topics · " + ", ".join(t for t in row["topics"] if t in rows[key]["topics"])

    source = row.get("extra", "Prometheus Week map")
    return dict(
        entry=entries[n],
        source=source,
        summary=row.get("summary", ""),
        prompts=row.get("prompts", []),
        versions=versions.get(n, []),
        prerequisites=links(row.get("parts", [])),
        warmups=links(row.get("drills", [])),
        next=links(onward.get(n, [])),
        related=links((k, common(k)) for k in row["related"]),
    )
