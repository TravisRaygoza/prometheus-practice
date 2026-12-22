"""One local account. A single-use launch grant creates a browser session."""
from hashlib import sha256
from http.cookies import SimpleCookie, CookieError
from pathlib import Path
import re
import secrets
from threading import Lock
from time import time

NONCE = re.compile(r'[A-Za-z0-9_-]{43}')


def digest(value):
    return sha256(value.encode('ascii')).hexdigest()


def issue(directory: Path):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    for old in directory.glob('*.launch'):
        try:
            if time() - old.stat().st_mtime > 90:
                old.unlink(missing_ok=True)
        except FileNotFoundError:
            pass
    token = secrets.token_urlsafe(32)
    (directory / (digest(token) + '.launch')).touch(mode=0o600, exist_ok=False)
    return token


class Sessions:
    def __init__(self, directory):
        self.directory = directory
        self.active = {}
        self.lock = Lock()

    def exchange(self, ticket):
        if not isinstance(ticket, str) or not NONCE.fullmatch(ticket):
            return None
        path = self.directory / (digest(ticket) + '.launch')
        # Serialize redemption across request threads, including the file check.
        with self.lock:
            try:
                stamp = path.stat().st_mtime
                path.unlink()
            except FileNotFoundError:
                return None
            if not 0 <= time() - stamp < 90:
                return None
            token = secrets.token_urlsafe(32)
            self.active[digest(token)] = time()
        return 'community_practice=' + token + '; HttpOnly; SameSite=Strict; Path=/api/practice/'

    def allowed(self, header):
        try:
            item = SimpleCookie(header).get('community_practice')
        except CookieError:
            return False
        if not item or not NONCE.fullmatch(item.value):
            return False
        key = digest(item.value)
        with self.lock:
            if time() - self.active.get(key, 0) >= 86400:
                self.active.pop(key, None)
                return False
            self.active[key] = time()
        return True
