"""Local practice UI and JSON adapter. Student Python never runs here."""
import argparse
import errno
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import webbrowser
import sys

from backend.api.practice import Practice
from backend.middleware.session import Sessions, issue
from backend.models.records import Refusal
from backend.schemas.practice import SCHEMAS, validate

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'dist'
DATA = Path.home() / '.prometheus-practice-community'
PORT = 18789
APP_CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
           "img-src 'self' data:; frame-src 'self'; connect-src 'self'; "
           "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
RUNNER_CSP = ("default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; "
              "worker-src blob:; connect-src 'none'; frame-ancestors 'self'; "
              "base-uri 'none'; form-action 'none'")


def assets():
    runtime = ROOT / 'node_modules/pyodide'
    files = {
        '/practice/': (ROOT / 'frontend/pages/workspace.html', 'text/html'),
        '/practice/workspace.js': (CACHE / 'workspace.js', 'text/javascript'),
        '/practice/workspace.css': (CACHE / 'workspace.css', 'text/css'),
        '/practice/runner.html': (CACHE / 'runner.html', 'text/html'),
    }
    for name in ('pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'pyodide-lock.json', 'python_stdlib.zip'):
        files['/practice/runtime/' + name] = (runtime / name, 'application/octet-stream')
    return files


def reject_constant(value):
    raise ValueError('Non-finite JSON')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # exclude session data, task IDs and learner code from logs

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def reply(self, status, payload, content_type='application/json', cookie=None):
        if not isinstance(payload, bytes):
            payload = json.dumps(payload, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Permissions-Policy', 'camera=(),microphone=(),geolocation=()')
        frame = self.path == '/practice/runner.html'
        self.send_header('Content-Security-Policy', RUNNER_CSP if frame else APP_CSP)
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(payload)

    def error(self, status, code, message):
        return self.reply(status, dict(code=code, message=message, requestId=self.request_id))

    def handle_request(self):
        self.request_id = secrets.token_hex(12)
        try:
            self.route()
        except (ConnectionError, TimeoutError):
            return
        except Exception as exc:
            print('Practice request failed', self.request_id, type(exc).__name__, file=sys.stderr)
            self.error(500, 'storage', 'Practice could not complete this request. Keep a copy of your draft and retry.')

    def route(self):
        app = self.server
        if self.headers.get_all('Host') != [app.host]:
            return self.error(403, 'host', 'Local address required.')
        if self.command == 'GET' and self.path in app.static:
            file, mime = app.static[self.path]
            return self.reply(200, file.read_bytes(), mime)
        if self.command == 'GET' and self.path == '/practice/instance':
            return self.reply(200, dict(instance=app.instance))
        if self.headers.get('X-Practice-Request') != '1' or self.headers.get('Origin', app.origin) != app.origin:
            return self.error(403, 'origin', 'Open Practice from the launcher.')
        if self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin':
            return self.error(403, 'origin', 'Same-origin session required.')
        body = {}
        if self.command != 'GET':
            if self.headers.get('Origin') != app.origin or self.headers.get_content_type() != 'application/json':
                return self.error(403, 'origin', 'A local JSON request is required.')
            size = self.headers.get('Content-Length', '')
            limit = 900000
            if self.path in ('/api/practice/transfer/preview', '/api/practice/transfer/apply'):
                if not app.sessions.allowed(self.headers.get('Cookie', '')):
                    return self.error(401, 'session', 'Run npm start in a new terminal to reconnect.')
                limit = 160 * 1024**2
            if self.headers.get_all('Content-Length') != [size] or not re.fullmatch('[0-9]{1,9}', size) or int(size) > limit or 'Transfer-Encoding' in self.headers:
                return self.error(413, 'size', 'Request exceeds the practice input limit.')
            try:
                body = json.loads(self.rfile.read(int(size)).decode(), parse_constant=reject_constant)
                if not isinstance(body, dict):
                    raise ValueError()
                if isinstance(body.get('requestId'), str):
                    self.request_id = body['requestId'][:100]
            except (ValueError, RecursionError):
                return self.error(400, 'json', 'Invalid JSON object.')
        if self.command == 'POST' and self.path == '/api/practice/session':
            try:
                validate(SCHEMAS['SessionTicket'], body)
            except (Refusal, UnicodeError):
                return self.error(401, 'ticket', 'Invalid launch link. Run npm start in a new terminal.')
            cookie = app.sessions.exchange(body['ticket'])
            if cookie:
                return self.reply(200, {'connected': True}, cookie=cookie)
            return self.error(401, 'ticket', 'Launch link expired. Run npm start in a new terminal.')
        if not app.sessions.allowed(self.headers.get('Cookie', '')):
            return self.error(401, 'session', 'Run npm start in a new terminal to reconnect.')
        if not self.path.startswith('/api/practice/'):
            return self.error(404, 'path', 'Unknown Practice path.')
        self.reply(*app.api.dispatch(self.command, self.path, body))

    do_GET = do_POST = do_PATCH = handle_request


class LocalApp(ThreadingHTTPServer):
    def __init__(self, directory, port):
        super().__init__(('127.0.0.1', port), Handler)
        self.host = 'localhost:' + str(self.server_port)
        self.origin = 'http://' + self.host
        self.instance = secrets.token_hex(24)
        self.sessions = Sessions(directory / 'tickets')
        self.static = assets()
        self.api = Practice(directory / 'study.sqlite3')
        from backend.api.chat import Chat
        self.api.chat = Chat(self.api.db)


def launch(directory, port):
    ticket = issue(directory / 'tickets')
    if not webbrowser.open(f'http://localhost:{port}/practice/#ticket={ticket}'):
        raise SystemExit('Set your default browser and start Practice again.')


def already_open(directory, port):
    client = HTTPConnection('localhost', port, timeout=2)
    try:
        client.request('GET', '/practice/instance')
        return json.loads(client.getresponse().read(512))['instance'] == (directory / 'instance').read_text()
    except (OSError, ValueError, KeyError):
        return False
    finally:
        client.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--open', action='store_true')
    args = parser.parse_args()
    os.umask(0o077)
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        app = LocalApp(DATA, PORT)
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE and args.open and already_open(DATA, PORT):
            return launch(DATA, PORT)
        raise
    with app:
        (DATA / 'instance').write_text(app.instance)
        print('Prometheus Practice is on this computer. Leave this window open while practicing.')
        print('Press Control-C to stop. Your saved work stays on this computer.')
        if args.open:
            launch(DATA, PORT)
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
