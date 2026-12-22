"""Bounded tutoring requests. Model work never holds a database transaction."""
from collections import deque
import json
import re
import sqlite3
from threading import Event, Lock, Thread

from ai.prompts.practice import PRIVATE
from ai.prompts.companion import aside
from ai.prompts.personality import delivery, verdict, verdict_request
from ai.prompts.reactions import perform
from backend.models.records import Refusal, stamp, uid
from backend.repositories import chat as storage
from backend.repositories.practice import Study


def context_for(db, data, lang, history=()):
    context = {'language': lang}
    if not data['message'].strip():
        raise Refusal(422, 'empty', 'Enter a question first.')
    if 'interviewId' in data:
        if 'problemId' in data:
            raise Refusal(422, 'scope', 'Choose one question or one interview.')
        from backend.api.interviews import coach
        return coach(db,data,lang)
    if 'problemId' not in data:
        return context, 'General', None
    from problems.registry import ALL_TASKS as TASKS
    from problems.catalog import return_rules
    task = TASKS.get(data['problemId'])
    if not task:
        raise Refusal(404, 'problem', 'Unknown exercise.')
    current = Study(db, task).active()
    if not current or current['attempt'] != data['attemptId'] or current['revision'] != data['revision']:
        raise Refusal(409, 'stale', 'Your draft has changed. Ask again with the current code.')
    selection = data.get('selection', '')
    focus = data.get('caseId')
    if 'ghost' in data:
        if selection or task.VARIANT == 'discussion':
            raise Refusal(422, 'guide', 'Adapt a complete coding draft only.')
        from backend.services.guidance import selected as selected_guide
        context['ghost'] = selected_guide(db, task, current, data['ghost'])
        # A single trailing stub can be kept verbatim in the private preview.
        # Avoid asking a model to re-create class indentation and public helpers.
        header = task.STARTER.rstrip()
        if len(header)<=1100 and re.search(r'(?m)^ *(?:def )\w+\(.*\).*:\Z',header):
            import ast
            try:
                ast.parse(header+' pass')
            except (SyntaxError, ValueError):
                pass
            else:
                context['ghostHeader'] = header
    if task.VARIANT == 'discussion':
        if selection or focus:
            raise Refusal(422, 'selection', 'Select a coding exercise to send Python.')
        from problems.reviewer_interview import coaching
        context.update(title=task.TITLE, variant=task.VARIANT, group=task.SUMMARY['group'],
                       description=task.DESCRIPTION, interview=coaching(current['code']),
                       assisted=bool(current['assisted']))
        return context, 'Signal interview', current['hash']
    if selection and selection not in current['code']:
        raise Refusal(409, 'selection', 'Select the lines again in the current draft.')
    if 'ghost' not in data and aside(data['message'], history)[1]:
        # Still bind to this draft's revision and keep the existing assistance
        # policy. A social reply needs no exercise or draft, regardless of length.
        return context, task.SUMMARY['title'] + ' · ' + task.VARIANT.replace('-', ' ').title(), current['hash']
    code = '' if selection else current['code']
    if len(code) > 3500:
        raise Refusal(422, 'length', 'This draft is long. Select up to 2,600 characters for review.')
    def python_example(row):
        # JSON would turn a required tuple into a list and silently erase its type.
        item = dict(row)
        for name in ('expected', 'value'):
            if name not in item:
                continue
            value = item.pop(name)
            if name == 'expected' and task.VARIANT == 'real-world' and isinstance(value, list):
                value = tuple(value)
            if name == 'value' and item.get('kind') == 'tuple':
                value = tuple(value)
            item[name + '_python'] = value if task.RUNNER == 'practice' else repr(value)
        return item

    latest = db.execute("""SELECT results,action,status,assisted FROM executions
                             WHERE attempt=? AND revision=? AND hash=? AND stale=0
                             AND action IN ('run','submit') AND status IN ('passed','failed')
                             ORDER BY created DESC, rowid DESC LIMIT 1""",
                         (current['attempt'],current['revision'],current['hash'])).fetchone()
    result = selected = None
    example = next((e for e in task.EXAMPLES if e['id'] == focus), None)
    if latest:
        checks = json.loads(latest['results'])
        selected = next((r for r in checks if r['id'] == focus), None)
        fail = next((row for row in checks if not row['passed'] and
                     (not focus or row['id'] == focus)), None)
        if fail:
            if 'value' in fail:
                from backend.services.learning import mismatch
                observation, _ = mismatch(task, fail)
                if observation != 'different result':
                    fail = dict(fail, observation=observation)
            reason = next((case.get('explanation') for case in task.EXAMPLES if case['id']==fail['id']), None)
            fail = {k:v for k,v in fail.items() if k in
                    {'inputs','nums','target','expected','value','error','kind','observation'}}
            if reason:
                fail['explanation'] = reason
            if 'error' in fail:
                fail['error'] = fail['error'][:300]
        result = {'action':latest['action'], 'status':latest['status'],
                  'passed':sum(bool(r['passed']) for r in checks),'total':len(checks),'failure':python_example(fail) if fail else None}
        result['assisted'] = bool(latest['assisted'])
        if latest['status'] == 'passed' and latest['action'] == 'submit':
            # Celebrate once per successful revision, even if Submit is pressed again.
            result['freshPass'] = not db.execute("""
                SELECT 1 FROM turns WHERE attempt=? AND revision=? AND status='completed'
                AND created >= (SELECT MIN(ended) FROM executions WHERE attempt=? AND revision=?
                    AND action='submit' AND status='passed' AND stale=0) LIMIT 1""",
                (current['attempt'], current['revision']) * 2).fetchone()
        elif latest['status'] == 'failed':
            # Consecutive failed drafts, not retries of identical code or time spent typing.
            previous = db.execute("""SELECT status FROM executions WHERE attempt=? AND revision<?
                AND hash<>? AND action IN ('run','submit') AND status IN ('passed','failed') AND stale=0
                ORDER BY created DESC,rowid DESC LIMIT 1""",
                (current['attempt'], current['revision'], current['hash'])).fetchone()
            result['repeatedFailure'] = bool(previous and previous['status'] == 'failed')
        if selected and selected['passed']:
            result['selected_pass'] = python_example({k:v for k,v in selected.items() if k in
                                                      {'inputs','nums','target','expected','value','kind'}})
    if focus and not example and not selected:
        raise Refusal(409, 'case', 'That result belongs to an older run. Select a current example.')
    examples = [] if result and (result['failure'] or 'selected_pass' in result) else [python_example(example or task.EXAMPLES[0])]
    context.update(title=task.SUMMARY['title'], group=task.SUMMARY.get('group','Practice'),
                   variant=task.VARIANT, description=task.CONTRACT['description'],
                   constraints=task.CONTRACT['constraints'],examples=examples,
                   code=code,selection=selection,assisted=bool(current['assisted']),latest=result)
    from backend.services.learning import coaching_evidence
    prior = coaching_evidence(db, task)
    from backend.services.mentor import recent
    visit = recent(db,current['attempt'])
    if visit:
        prior = dict(prior or {}, lastDetour=visit)
    if prior and not (result and result['status'] == 'passed'):
        context['reviewEvidence'] = prior
    rules = return_rules(task)
    if rules:
        other = TASKS[task.SUMMARY["twinId"]]
        context['related'] = dict(rules[1], constraints=other.CONTRACT['constraints'],
                                  title=other.SUMMARY['title'])
        context['currentRule'] = rules[0]['rule']
    context['editRequest'] = bool(re.search(
        r'(?i)\b(?:(?:suggest|propose|show) (?:an? )?(?:code )?(?:edit|patch)|(?:fix|rewrite|correct|repair|patch|refactor|arregla|corrige|reescribe) (?:my |the |this |mi |el |este )?(?:code|draft|function|solution|código|función|solución))\b',
        data['message']))
    context['signature'] = getattr(task, 'SIGNATURE', task.STARTER.strip().split('raise NotImplementedError')[0].strip())[:450]
    label = context['title'] + ' · ' + task.VARIANT.replace('-', ' ').title()
    if 'ghost' in context:
        context['editRequest'] = True
        label = 'Ghost · ' + label
    if focus:
        idx = next((i for i, row in enumerate(task.SUITE, 1) if row['id']==focus), None)
        if idx:
            label += f' · Case {idx}'
    return context, label, current['hash']



def short_return_rule(question, context):
    """Answer an exact request for the required return from a short public contract."""
    rule = context.get('currentRule', '')
    if (context.get('language') == 'es' or context.get('selection') or context.get('editRequest')
            or not rule.startswith('Return ') or len(rule) > 380):
        return None
    if re.fullmatch(r"(?i)what (?:do i (?:need to |have to )?|should i |am i supposed to |"
                    r"should (?:this|my code|my function) )return(?: here)?[?.!]*", question.strip()):
        return '**Required return** · ' + rule


def return_check(question, context):
    """Answer narrow type-mismatch questions from the actual check, without model arithmetic."""
    failure = (context.get("latest") or {}).get("failure") or {}
    error = failure.get("error", "")
    if not error.startswith("TypeError: Return ") or context.get("selection"):
        return None
    q = question.casefold()
    if len(q) > 220 or not re.search(r"\b(return|returning|output|devolver|devuelvo|salida)\b", q):
        return None
    if not re.search(r"\b(fail\w*|error|type|wrong|mismatch|fall\w*|tipo)\b", q):
        return None
    if re.search(r"\b(algorithm|complexity|compare|trace|loop|implement\w*|review|fix|solution please|"
                 r"algoritmo|compara\w*|complejidad|bucle|corrige|hint|pista)\b", q):
        return None
    expected = failure.get("expected_python")
    if expected is None or not context.get('related'):
        return None
    got = error.partition(". Got ")[2]
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]{0,40}", got):
        return None
    spanish = context['language'] == 'es' or (context['language'] == 'auto' and
              bool(re.search(r"\b(devolver|devuelvo|salida|tipo)\b", q)))
    if spanish:
        return (f"**Prueba de Python** · El tipo recibido fue `{got}`. "
                f"Esta prueba esperaba `{expected}`.\n\n"
                "Revisa el tipo y el orden de los valores en la declaración de la función.")
    rule = context['description'].rsplit("\n\n", 1)[-1]
    reason = failure.get('explanation', '')
    return (f"**Python check** · Your function returned a value of type `{got}`. "
            f"This case expects `{expected}`. {reason}\n\n{rule}")


class Lane:
    """One active job. Abort on stop or changed draft. Only persist a finished reply."""
    def __init__(self, database, engine):
        self.db = database
        self.engine = engine
        # Short-lived delivery metadata only. Conversation storage and future
        # tutor requests get the clean text, even after a process restart.
        self.reactions = deque(maxlen=8)
        self.lock = Lock()
        self.active = None
        with database.transaction() as db:
            db.execute("""UPDATE turns SET status='cancelled', error='Practice restarted.', ended=?
                          WHERE status='running'""", (stamp(),))

    def prepare(self, db, data):
        tid = data['threadId']
        thread = storage.thread(db,tid)
        history = [] if 'ghost' in data else storage.history(db,tid,data.get('attemptId'),data.get('interviewId'))
        context, label, code_hash = context_for(db, data, thread['language'], history)
        if self.active:
            raise Refusal(409, 'busy', 'Prometheus is finishing another question. Try again in a moment.')
        job = uid()
        from ai.prompts import grounding
        checked = None
        if not context.get('editRequest') and 'interview' not in context and 'code' in context:
            checked = return_check(data['message'], context)
            if not checked:
                checked = grounding.origin_check(data['message'], context)
        if checked:
            storage.start(db,job,data,'python-check',label,code_hash)
            storage.finish(db,storage.turn(db,job),'completed',answer=checked)
            return job, None
        from backend.services.memory import recall
        recall(db, data, context)
        rule = short_return_rule(data['message'], context)
        if rule:
            storage.start(db,job,data,'problem-contract',label,code_hash)
            storage.finish(db,storage.turn(db,job),'completed',answer=rule)
            return job, None
        storage.start(db,job,data,self.engine.MODEL,label,code_hash)
        return job, (job,data['message'],context,history,Event())

    def launch(self, args):
        self.active = (args[0], args[-1])
        Thread(target=self._work, args=args, daemon=True, name='Practice tutor').start()

    def interrupt(self, job):
        # The retry transaction has already retired this exact turn.
        with self.lock:
            if self.active and self.active[0] == job:
                self.active[1].set()

    def check(self, db, job, stop=False):
        row = storage.turn(db,job)
        if row['status']=='running':
            outdated = not storage.matches(db,row)
            if stop or outdated:
                if self.active and self.active[0] == job:
                    self.active[1].set()
                storage.finish(db,row,'stale' if outdated else 'cancelled',
                               'The draft changed.' if outdated else 'Stopped.')
                row = storage.turn(db,job)
        return row

    def _work(self, job, question, context, history, cancel):
        try:
            with self.db.transaction() as db:
                if self.check(db,job)['status']!='running':
                    return
            try:
                # The local tutor only returns complete messages.
                answer = self.engine.answer(question,context,history,cancel,lambda _:None)
                if (not isinstance(answer,str) or not answer.strip() or len(answer)>32000
                        or PRIVATE.search(answer) or answer.count('```') % 2):
                    raise ValueError('Incomplete response')
                style = delivery(question, context, history)
                answer, plan = perform(answer, style)
                if not answer or PRIVATE.search(answer) or answer.count('```') % 2:
                    raise ValueError('Invalid visible reply')
                if verdict_request(question, context):
                    answer = verdict(answer, context, style)
                    plan = [dict(scene='cheer', paragraph=0)] if style.moment == 'win' else []
                answer.encode('utf-8','strict')
                error = ''
            except self.engine.TutorError as exc:
                error = str(exc)[:400] or 'Prometheus could not complete this reply.'
            except Exception:
                error = 'No usable answer from Prometheus. Your code is safe to keep editing.'
            with self.db.transaction() as db:
                row = self.check(db,job)
                if row['status']=='running' and not cancel.is_set():
                    if error:
                        storage.finish(db,row,'failed',error)
                    else:
                        storage.finish(db,row,'completed',answer=answer)
                        if plan and 'interview' not in context:
                            self.reactions.append((job, plan))
        except sqlite3.Error:
            # A subsequent poll can mark this interrupted job without duplicating it.
            pass
        finally:
            with self.lock:
                if self.active and self.active[0]==job:
                    self.active = None

    def result(self, db, job):
        row = self.check(db,job)
        if row['status']=='running' and (not self.active or self.active[0]!=job):
            storage.finish(db,row,'failed','The question was interrupted. Try again.')
            row = storage.turn(db,job)
        stale = row['status']=='completed' and not storage.matches(db,row)
        result = dict(id=job,threadId=row['thread'],model=row['model'],
                    status='stale' if stale else row['status'],
                    error='Your draft changed.' if stale else row['error'],
                    text='' if stale else row['answer'] or '')
        if result['status'] == 'completed':
            for key, plan in reversed(self.reactions):
                if job == key:
                    result['reactions'] = plan
                    break
        return result
