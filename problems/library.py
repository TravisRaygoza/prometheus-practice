"""Serve original contracts, compare JSON-shaped Python results on the server."""
import json
import re


def matches(test, actual):
    def equal(a, b):
        if type(a) in (int, float) and type(b) in (int, float):
            return a == b
        if type(a) is not type(b):
            return False
        if isinstance(b, list):
            return len(a) == len(b) and all(equal(x, y) for x, y in zip(a, b))
        if isinstance(b, dict):
            return a.keys() == b.keys() and all(equal(a[k], b[k]) for k in b)
        return a == b
    return equal(actual, test["expected"])


def _case(key, test, signature):
    args = [repr(arg) for arg in test["args"]]
    call = f"{test['fn']}({', '.join(args)})"
    expected = test["expected"]
    name = test["fn"].removesuffix("_wrapper")
    if isinstance(expected, list) and any(line.startswith(f"def {name}(") and "-> tuple" in line
                                          for line in signature.splitlines()):
        expected = tuple(expected)
    outcome = "Raises " + test["raises"] if test.get("raises") else repr(expected)
    return dict(id=key, inputs={"call": call}, expected=outcome, explanation=test["name"])


class LibraryTask:
    RUNNER = "practice"
    VERSION = "1"
    RUNTIME = "pyodide-0.29.3"

    def __init__(self, row):
        self.ID = row["id"]
        self.SUMMARY = row["summary"]
        self.VARIANT = self.SUMMARY["variant"]
        self.FIXTURE = row["fixture"]
        self.STARTER = row["starter"]
        self.SIGNATURE = row["signature"]
        self.SOLUTIONS = row["solutions"]
        self.FOLLOWUPS = row["followups"]
        self.HINTS = row.get("hints", [])
        self.tests = {f"{self.ID}:{i}": t for i, t in enumerate(row["tests"], 1)}
        self.SUITE = [_case(k, t, self.SIGNATURE) for k, t in self.tests.items()]
        self.EXAMPLES = self.SUITE[:3]
        self.CONTRACT = dict(description=row["description"], constraints=row["constraints"],
                             starter=self.STARTER, version=self.VERSION, variant=self.VARIANT,
                             examples=self.EXAMPLES, source=row["source"], runtime=self.RUNTIME)
        gap = re.search(r"(?m)^(?: +| +pass)$", self.STARTER)
        prefix = self.STARTER[:gap.end()] if gap else self.STARTER
        self.CURSOR = len(prefix.encode("utf-16-le")) // 2


STARTER_HASHES = {}


def fixture(task, case):
    test = task.tests[case["id"]]
    data = {k: test[k] for k in ("fn", "args", "preserveInput") if k in test}
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def evaluate(task, case, out):
    """Recompute a verdict from the immutable local case, ignoring client verdicts."""
    test = task.tests[case["id"]]
    stdout = out.get("stdout", "")
    if out.get("error"):
        return dict(passed=False, error=out["error"], stdout=stdout)
    try:
        if out.get("kind") != "str" or not isinstance(out["value"], str) or len(out["value"]) > 2048:
            raise ValueError
        result = json.loads(out["value"])
        if not isinstance(result, dict):
            raise ValueError
        # Reject NaN, overflowed floats and lone surrogate escapes.
        json.dumps(result, allow_nan=False, ensure_ascii=False).encode("utf-8")
        if set(result) == {"data"} or (set(result) == {"data", "tuple"} and
                                       result["tuple"] is True and isinstance(result["data"], list)):
            actual = result["data"]
            value = repr(tuple(actual) if result.get("tuple") else actual)[:2048]
            # A transport serializes both tuples and lists as arrays. Check the original
            # Python container when the public callable explicitly specifies the type.
            shape = re.search(r"(?m)^def " + re.escape(test['fn']) +
                              r"\([^\n]*\)\s*->\s*(list|tuple)\b", task.SIGNATURE)
            correct_type = not shape or (shape[1] == 'tuple') == bool(result.get('tuple'))
            passed = not test.get("raises") and correct_type and matches(test, actual)
        elif result == {"raised": "ValueError"}:
            value = "Raises ValueError"
            passed = test.get("raises") == "ValueError"
        else:
            raise ValueError
        return dict(passed=passed, kind="str", value=value, stdout=stdout)
    except (TypeError, ValueError, KeyError, IndexError, RecursionError, OverflowError):
        return dict(passed=False, error="Invalid result for this exercise.", stdout=stdout)
