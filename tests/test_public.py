"""Release checks use disposable databases, no real model or network."""
from collections import Counter
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

from ai.tutoring import prometheus
from backend.api.practice import Practice, PREFIX
from backend.middleware.session import Sessions, issue
from backend.models.records import uid
from backend.schemas.practice import SCHEMAS, validate
from backend.services import explore
from backend.services.practice import runner_receipt
from problems import catalog, library
from problems.registry import ALL_TASKS


class Community(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.app = Practice(self.root / 'release.db')

    def call(self, path, payload=None, *, status=200):
        verb = 'GET' if payload is None else 'POST'
        if payload is not None:
            payload = dict(payload, requestId=uid())
        code, result = self.app.dispatch(verb, PREFIX + path, payload or {})
        self.assertEqual(code, status, (path, str(result)[:160]))
        return result

    def test_clean_start(self):
        items = self.call('/problems')['items']
        self.assertEqual(len(items), 228)
        self.assertTrue(all(not any(x[k] for k in ('flagged', 'solved', 'rating')) for x in items))
        task = self.call('/problems/original:P-01')
        self.assertEqual(task['draft']['code'], task['starter'])
        self.assertEqual(task['history'], [])
        self.assertFalse(task['assisted'])

    def test_weeks(self):
        weekly = [v for v in catalog.TASKS.values() if v.SUMMARY['group'].startswith('W')]
        counts = Counter(t.SUMMARY['group'][:2] for t in weekly)
        self.assertEqual([counts[f'W{i}'] for i in range(1, 9)], [20,20,20,20,22,22,18,10])
        for task in weekly:
            n = task.SUMMARY['number']
            card = explore.card(str(n))
            validate(SCHEMAS['ExploreCard'], card)
            self.assertEqual(card['versions'][0]['problemId'], task.ID)
            self.assertEqual(task.VARIANT, 'real-world')
            self.assertIsNone(task.SUMMARY['twinId'])
            self.assertGreaterEqual(len(task.SUITE), 4)

    def test_originals(self):
        items = [t for k,t in catalog.TASKS.items() if k.startswith('original:')]
        self.assertEqual(len({t.SUMMARY['title'] for t in items}), 75)
        for t in items:
            self.assertGreaterEqual(len(t.SUITE), 5)
            self.assertGreaterEqual(len(t.FOLLOWUPS), 1)
            self.assertGreaterEqual(len(t.HINTS), 2)
            self.assertEqual(len({s['code'] for s in t.SOLUTIONS}), 2)
            self.assertTrue(all(s['time'] and s['space'] for s in t.SOLUTIONS))
            self.assertEqual(t.SUMMARY['number'], 0)
        self.assertEqual(len(self.call('/interviews')['items']), 75)

    def test_all_contracts(self):
        for task in ALL_TASKS.values():
            if task.VARIANT == 'discussion':
                continue
            with self.subTest(id=task.ID):
                receipt = runner_receipt(task, 'submit', 'check')
                validate(SCHEMAS['RunReceipt'], receipt)
                for case in receipt['cases']:
                    self.assertFalse({'code','expected','solutions'} & set(json.loads(case['inputs']['fixture'])))
                if task.ID in catalog.TASKS:
                    detail = self.call('/problems/' + task.ID)
                    validate(SCHEMAS['ProblemView'], detail)
                    self.assertFalse({'hints','solutions'} & detail.keys())

    def test_plan(self):
        for mode, group in (('today', 'Originals'), ('company',''), ('test','W8'), ('test','Originals')):
            config = dict(mode=mode, minutes=35 if mode=='today' else 0, count=3,
                          goal='balanced', complexity=True, topic='', collection=group, difficulty='', format='')
            plan = self.call('/sessions/preview',dict(config=config))
            self.assertGreaterEqual(plan['eligible'], 3)
            if mode != 'today':
                self.assertEqual(plan['items'], [], 'Exam previews must not leak questions')
            else:
                self.assertTrue(plan['items'])
            from backend.services.sessions import selection
            with self.app.db.transaction() as db:
                chosen = selection(db, config)['items']
            self.assertEqual(len(chosen), 4 if mode == 'today' else 3)
            validate(SCHEMAS['StudyPreview'],plan)
            for entry in chosen:
                task = catalog.TASKS.get(entry.get('problemId'))
                if task and group:
                    self.assertTrue(task.SUMMARY['group'].startswith('W8-' if group=='W8' else 'P-'))

    def test_assistance_lock(self):
        route = '/problems/original:P-01'
        view = self.call(route)
        snapshot = dict(attemptId=view['attemptId'], revision=view['draft']['revision'])
        self.call(route + '/retry', dict(snapshot,action='start'))
        locked = self.call(route)
        self.assertTrue(locked['retry'])
        self.call(route + '/solutions',dict(attemptId=locked['attemptId']),status=409)
        self.call('/interviews',status=409)

    def test_named_pass_cannot_be_forged(self):
        route = '/problems/original:P-01'
        view = self.call(route)
        self.call(route + '/save-solution',dict(attemptId=view['attemptId'], revision=view['draft']['revision'],
                  name='copy',submissionId='nonexistent'),status=404)

    def test_tickets(self):
        sessions = Sessions(self.root)
        ticket = issue(self.root)
        cookie = sessions.exchange(ticket)
        self.assertIn('community_practice=',cookie)
        self.assertTrue(sessions.allowed(cookie))
        self.assertIsNone(sessions.exchange(ticket))
        self.assertFalse(sessions.allowed('practice=' + ticket))

    def test_containers(self):
        t = catalog.TASKS['original:P-01']
        case = t.EXAMPLES[0]
        output = t.tests[case['id']]['expected']
        raw = json.dumps(dict(data=output,tuple=True))
        self.assertFalse(library.evaluate(t, case, dict(kind='str',value=raw))['passed'])
        self.assertFalse(library.matches({'expected':[1]},[True]))

    def test_offline(self):
        with patch.object(prometheus,'connect',side_effect=AssertionError('Unexpected model connection')):
            for value in ('off','some-model:cloud','https://example.invalid'):
                with patch.object(prometheus,'MODEL',value):
                    self.assertFalse(prometheus.available())
                    with self.assertRaises(prometheus.TutorError):
                        prometheus._post([],Event())

    def test_loopback_chat(self):
        with patch.object(prometheus, 'MODEL', 'example:local'), patch.object(prometheus, 'connect') as connect:
            conn = connect.return_value
            response = conn.getresponse.return_value
            response.status = 200
            def exchange(remote=False, reason='stop'):
                tags = {"models": [{"name": "example:local", "remote_host": "remote" if remote else ""}]}
                reply = {"model": "example:local", "done": True, "done_reason": reason,
                         "message": {"content": json.dumps({"explanation": "Hello", "question": ""})}}
                response.read.side_effect = [json.dumps(v).encode() for v in (tags, reply)]
                return prometheus._post([{"role": "user", "content": "Hi"}], Event())
            self.assertEqual(exchange(), "Hello")
            self.assertEqual(conn.request.call_args.args[:2], ('POST', '/api/chat'))
            with self.assertRaises(prometheus.TutorError):
                exchange(reason='length')
            with self.assertRaises(prometheus.TutorError):
                exchange(remote=True)
            self.assertEqual(conn.request.call_args.args[:2], ('GET', '/api/tags'))

    def test_adapter_context(self):
        task = catalog.TASKS["original:P-01"]
        context = {"description": task.CONTRACT["description"], "signature": task.STARTER.strip(),
                   "code": task.STARTER, "examples": ["irrelevant sample"]}
        turns = prometheus.messages("Can I go past the limit?", context, [])
        self.assertTrue(prometheus.adapter.format_task(turns[-1]))
        prompt = turns[-1]["content"]
        self.assertIn(task.CONTRACT["description"], prompt)
        self.assertNotIn("irrelevant sample", prompt)
        self.assertTrue(prompt.endswith("Can I go past the limit?"))
        special = {"content": json.dumps({"request":"do it", "practice": {"description":"task", "ghost": {}}})}
        self.assertFalse(prometheus.adapter.format_task(special))

    def test_only_final_text_leaves_worker(self):
        final = prometheus.adapter.final_text
        self.assertEqual(final(" visible "), "visible")
        for invalid in (" ", "a</think>b", "<think>unfinished", "<think>a</think>b"):
            with self.assertRaises(ValueError):
                final(invalid)

    def test_fenced_tutor_json(self):
        message = '```json\n{"explanation":"Test","question":""}\n```'
        self.assertEqual(prometheus.visible_text(message), 'Test')
        for wrapped in ('extra ' + message, message + ' extra', message + '\n' + message):
            with self.assertRaises(ValueError):
                prometheus.visible_text(wrapped)

    def test_local_output(self):
        with patch.object(prometheus,'MODEL','prometheus-tutor-v1'), patch.object(prometheus.adapter,'ready',return_value=True):
            for reply in ('{}', '{"explanation":"incomplete"', '{"explanation":"ok","question":"","tool":"run"}'):
                with patch.object(prometheus.adapter,'ask',return_value=reply):
                    with self.assertRaises(prometheus.TutorError):
                        prometheus._post([],Event())
