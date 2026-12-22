"""One bounded Python call in the isolated browser worker. Never run learner code on the server."""
import __future__
import builtins
import contextlib
import copy
import io
import json
import typing

_MODULES = frozenset("""
    array bisect collections collections.abc copy dataclasses decimal enum fractions
    functools heapq itertools math operator random re statistics string typing
""".split())


def _study_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level or name not in _MODULES:
        raise ImportError(f"{name} is unavailable for this exercise.")
    return builtins.__import__(name, globals, locals, fromlist, level)


class _Transcript(io.TextIOBase):
    def __init__(self):
        self.text = ""

    def write(self, data):
        self.text += data[:2048 - len(self.text)]
        return len(data)


def practice_run(code, fixture):
    """Run one case, returning bounded data, never a client-generated pass."""
    log = _Transcript()
    try:
        test = json.loads(fixture)
        allowed = vars(builtins).copy()
        for removed in ("open", "exec", "eval", "compile", "breakpoint", "input", "help"):
            allowed.pop(removed, None)
        allowed["__import__"] = _study_import
        namespace = {"__name__": "__main__", "__builtins__": allowed,
                     "List": typing.List, "Optional": typing.Optional}
        with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
            exec(compile(code, "solution.py", "exec", flags=__future__.annotations.compiler_flag,
                         dont_inherit=True), namespace)
            baseline = copy.deepcopy(test["args"]) if test.get("preserveInput") else None
            try:
                name = test["fn"]
                if not name.isidentifier() or name.startswith("_") or not callable(namespace.get(name)):
                    raise TypeError("Define " + name + " before running this test.")
                result = {"data": namespace[name](*test["args"])}
                if isinstance(result["data"], tuple):
                    result["tuple"] = True
            except ValueError:
                if not test.get("catchValueError"):
                    raise
                result = {"raised": "ValueError"}
            if baseline is not None and baseline != test["args"]:
                raise AssertionError("Leave the input unchanged.")
            value = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            if len(value) > 2048:
                raise ValueError("Result exceeds the exercise limit of 2,048 characters.")
            value.encode("utf8")
            row = {"value": value, "kind": "str"}
    except BaseException as exc:
        line = exc.lineno if isinstance(exc, SyntaxError) else None
        trace = exc.__traceback__
        while trace:
            if trace.tb_frame.f_code.co_filename == "solution.py":
                line = trace.tb_lineno
            trace = trace.tb_next
        try:
            detail = str(exc)
        except BaseException:
            detail = ""
        prefix = f"Line {line} · " if line else ""
        row = {"error": (prefix + type(exc).__name__ + ": " + detail)[:1024]}
    row["stdout"] = log.text
    return json.dumps(row)
