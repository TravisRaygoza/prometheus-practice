"""Optional loopback Ollama integration. The default never probes a model server."""
import ast
import http.client
import json
import os
import re
import socket
import threading

from ai.prompts.practice import messages, single_interview_question, visible_text, wants_edit, wants_one_sentence
from ai.prompts.personality import delivery
from ai.tutoring import adapter

MODEL = os.environ.get("PRACTICE_MODEL", "").strip() or "off"
OFFLINE = "Local AI is off or unavailable. See the optional tutor setup in README. You can keep practicing."
INCOMPLETE = "The local model returned an incomplete reply. Try a shorter question."
CANCELLED = "Cancelled."


class TutorError(RuntimeError):
    pass


def enabled():
    return (MODEL != "off" and "://" not in MODEL and bool(re.fullmatch(r'[A-Za-z0-9_./:+-]{1,128}', MODEL))
            and not re.search(r'cloud|remote', MODEL, re.I))


def connect(timeout):
    return http.client.HTTPConnection('127.0.0.1', 11434, timeout=timeout)


def available():
    if not enabled():
        return False
    if MODEL == adapter.PROFILE:
        return adapter.ready()
    conn = connect(1)
    try:
        conn.request('GET', '/api/tags')
        reply = conn.getresponse()
        if reply.status != 200:
            return False
        models = json.loads(reply.read(512 * 1024))['models']
        return any(isinstance(item, dict) and item.get('name') in (MODEL, MODEL + ':latest')
                   and not item.get('remote_host') and not item.get('remote_model') for item in models)
    except (OSError, http.client.HTTPException, KeyError, TypeError, ValueError, RecursionError):
        return False
    finally:
        conn.close()


def _post(turns, cancel, *, allow_question=True):
    if not available():
        raise TutorError(OFFLINE)
    if cancel.is_set():
        raise TutorError(CANCELLED)
    if MODEL == adapter.PROFILE:
        try:
            raw = adapter.ask(turns, cancel)
            return visible_text(raw, allow_question=allow_question)
        except (OSError, ValueError, RecursionError, TypeError):
            raise TutorError(CANCELLED if cancel.is_set() else INCOMPLETE) from None
    request = dict(model=MODEL, messages=turns, stream=False, format='json',
                   options=dict(num_predict=1024, temperature=0.3))
    conn = connect(90)
    done = threading.Event()

    def interrupt(sock):
        while not done.wait(0.2):
            if cancel.is_set():
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                break

    try:
        conn.connect()
        threading.Thread(target=interrupt, args=(conn.sock,), daemon=True).start()
        conn.request("POST", "/api/chat", json.dumps(request).encode(), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise TutorError("The local model could not finish. Check Ollama and try again.")
        raw = response.read(65537)
        if len(raw) > 65536:
            raise TutorError(INCOMPLETE)
        body = json.loads(raw)
        if body['done'] is not True or body.get('done_reason') != 'stop' or body['model'] not in (MODEL, MODEL + ':latest'):
            raise TutorError(INCOMPLETE)
        if cancel.is_set():
            raise TutorError(CANCELLED)
        return visible_text(body['message']['content'], allow_question=allow_question)
    except (OSError, http.client.HTTPException):
        raise TutorError(CANCELLED if cancel.is_set() else OFFLINE) from None
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
        raise TutorError(INCOMPLETE) from None
    finally:
        done.set()
        conn.close()


def _edit_block(text, draft, header=''):
    """Reconstruct a proposal. Preview, scope and entrypoint checks belong to Practice."""
    if text.startswith("FIX|"):
        parts = text.split('|')
        if len(parts) != 3 or not text.isprintable() or '```' in text or '```' in draft:
            raise TutorError(INCOMPLETE)
        old, new = (s.strip() for s in parts[1:])
        lines = draft.split('\n')
        hits = [i for i, line in enumerate(lines) if line.strip() == old]
        if not old or not new or old == new or len(hits) != 1:
            raise TutorError(INCOMPLETE)
        i = hits[0]
        lines[i] = lines[i].replace(old, new, 1)
    elif text.startswith("PY|"):
        lines = _depth_lines(text)
        if header:
            declaration = header.splitlines()[-1]
            indent = len(declaration) - len(declaration.lstrip()) + 4
            if any(line.strip() == declaration.strip() for line in lines):
                raise TutorError(INCOMPLETE)
            lines = [header] + [' ' * indent + line for line in lines]
    else:
        return text  # An explanation alone cannot launch the edit preview.
    source = "\n".join(lines)
    try:
        tree = ast.parse(source)
    except (SyntaxError, RecursionError, ValueError, OverflowError):
        raise TutorError(INCOMPLETE) from None
    if not any(isinstance(node, (ast.FunctionDef, ast.ClassDef)) for node in tree.body):
        raise TutorError(INCOMPLETE)
    return "```python\n" + source + "\n```"


def _depth_lines(text):
    lines = []
    for line in text[3:].split('|'):
        depth, sep, code = line.strip().partition(':')
        code = code.strip()
        if (not re.fullmatch(r'[0-9]', depth) or not sep or not code.isprintable()
                or not code or '```' in code):
            raise TutorError(INCOMPLETE)
        lines.append("    " * int(depth) + code)
    return lines


def design(options, cancel):
    from ai.prompts.exercise import messages as author
    return _post(author(options), cancel)


def answer(question, context, history, cancel, on_update):
    if cancel.is_set():
        raise TutorError(CANCELLED)
    try:
        turns = messages(question, context, history)
    except ValueError:
        raise TutorError("Shorten your question or select a smaller piece of code.") from None
    style = delivery(question, context, history)
    # A model sometimes fills its optional coaching question even when the
    # learner only asked for a short reply. Keep requested questions intact.
    invited = bool(re.search(r'(?i)\b(ask|quiz|question|preg[uú]ntame|pregunta|ponme a prueba)\b', question))
    allow_question = (invited or style.moment in ('coach', 'formal', 'debug', 'warm') or
                      (context.get('preferences') or {}).get('method') == 'question')
    text = _post(turns, cancel, allow_question=allow_question and not style.scene)
    if cancel.is_set():
        raise TutorError(CANCELLED)
    if wants_edit(context):
        text = _edit_block(text, context['code'], context.get('ghostHeader', ''))
    elif wants_one_sentence(question):
        # Stop before an unsolicited second sentence or pasted solution.
        first = re.match(r"^([^`\n]+?[?!.…])(?:\s|$)", text)
        if first and not re.search(r"\b(?:Mr|Mrs|Dr|e\.g|i\.e|Sr|etc)\.$", first[1]):
            text = first[1]
    elif single_interview_question(question, context) and text.count('?') > 1:
        if not any(token in text for token in ('`', '://', '[', ']', '*', '"')):
            text = text.partition('?')[0] + '?'
    if on_update:
        on_update(text)
    return text
