#!/usr/bin/env python3
"""Kit the fox: Job Collector's job-seeking bot on your desktop, live.

A small see-through window that always stays above your other windows (and on every workspace). It shows what the
server's bot (src/bots.js) is doing right now, from a live stream (/api/bots/stream; asks /api/bots/status every few
seconds where there is no stream):

  working   searching: magnifying glass, sniffing      digging out apply links: digging, links pop up
            + a status line: what it searches, how far, how long
  waiting   plays: looks around, bats a ball of yarn, watches a butterfly, chases its tail, stretches and yawns,
            reads a little book, washes its face + "Next sniff in 12:34"
  found     hops with hearts, a speech bubble (click it to see the jobs) and a desktop notification
  off       sleeps in a nightcap (the bot is off, or the server isn't running)

  Click         what Kit is up to        Double-click  sniff now        Drag  move Kit (remembered)
  Right-click   menu: sniff now, open my jobs, Kit's settings, connect, start with my computer, hide, quit

Connecting: on the Bots page click "Connect Kit": the page makes a fox key and hands it to Kit through
http://127.0.0.1:47877 (only on this computer, only from a Job Collector page on this computer). Or paste a fox key
into Kit's "Connect" window. The key only opens the bot routes.

Needs: Python 3 with GTK 3 (python3-gi, gir1.2-gtk-3.0; already on Ubuntu desktops). No other packages.
Config: ~/.config/job-collector-fox/config.json (0600).

  python3 kit.py              start Kit
  python3 kit.py --install    start Kit with your computer (~/.config/autostart) and now
  python3 kit.py --uninstall  stop starting it with your computer
"""
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault('GDK_BACKEND', 'x11')  # "always on top" needs X11 (on Wayland GNOME it runs through XWayland)

import gi  # noqa: E402

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('PangoCairo', '1.0')
from gi.repository import Gdk, GLib, Gtk, Pango, PangoCairo  # noqa: E402
import cairo  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import foxart  # noqa: E402

APP = 'job-collector-fox'
CONFIG_HOME = os.environ.get('XDG_CONFIG_HOME') or os.path.expanduser('~/.config')
CONFIG_DIR = os.path.join(CONFIG_HOME, APP)
CONFIG = os.path.join(CONFIG_DIR, 'config.json')
AUTOSTART = os.path.join(CONFIG_HOME, 'autostart', f'{APP}.desktop')
HERE = os.path.dirname(os.path.abspath(__file__))
PAIR_PORT = 47877
TOKEN_RE = re.compile(r'^jcfox_[A-Za-z0-9_-]{20,}$')

S = 1.15                      # fox scale (drawn in a 120 x 120 box)
W, H = 310, 290               # window
BOX = int(120 * S)
FX, FY = W - BOX - 6, H - BOX - 2   # where the fox box sits
PILL_Y = FY - 20              # the live status line, just above Kit's ears



# ------------------------------------------------------------------ config
def load_config():
    try:
        with open(CONFIG) as f:
            c = json.load(f)
            return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def save_config(c):
    os.makedirs(CONFIG_DIR, exist_ok=True)
    tmp = CONFIG + '.tmp'
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(c, f, indent=2)
    os.replace(tmp, CONFIG)


def autostart_on():
    return os.path.exists(AUTOSTART)


def set_autostart(on):
    if not on:
        try:
            os.remove(AUTOSTART)
        except OSError:
            pass
        return
    os.makedirs(os.path.dirname(AUTOSTART), exist_ok=True)
    with open(AUTOSTART, 'w') as f:
        f.write('[Desktop Entry]\nType=Application\nName=Kit the job fox\nComment=Job Collector\'s job-seeking bot\n'
                f'Exec={sys.executable} "{os.path.abspath(__file__)}"\nIcon={os.path.join(HERE, "kit.svg")}\n'
                'X-GNOME-Autostart-enabled=true\nX-GNOME-Autostart-Delay=8\nTerminal=false\n')


def local_server(url):
    """A Job Collector address on this computer (the only kind a web page may pair Kit with)."""
    try:
        u = urllib.parse.urlsplit(url)
        return u.scheme in ('http', 'https') and u.hostname in ('localhost', '127.0.0.1', '::1') and not u.username
    except ValueError:
        return False


# ------------------------------------------------------------------ the server
class Server:
    def __init__(self, base, token):
        self.base = (base or 'http://localhost:3000').rstrip('/')
        self.token = token or ''

    def request(self, method, path, body=None, accept='application/json'):
        data = json.dumps(body).encode() if body is not None else None
        return urllib.request.Request(self.base + path, data=data, method=method, headers={
            'Authorization': f'Bearer {self.token}', 'Accept': accept, 'User-Agent': 'job-collector-fox/2.0',
            **({'Content-Type': 'application/json'} if data is not None else {})})

    def call(self, method, path, body=None, timeout=15):
        with urllib.request.urlopen(self.request(method, path, body), timeout=timeout) as r:
            return json.loads(r.read().decode() or '{}')


def in_thread(fn, done):
    """Run fn() off the UI thread; done(result, error) back on it."""
    def run():
        try:
            r, e = fn(), None
        except Exception as ex:  # noqa: BLE001 (shown as Kit's mood)
            r, e = None, ex
        GLib.idle_add(lambda: (done(r, e), False)[1])
    threading.Thread(target=run, daemon=True).start()


def clock(secs):
    secs = max(0, int(secs))
    h, m, s = secs // 3600, secs % 3600 // 60, secs % 60
    return f'{h}:{m:02d}:{s:02d}' if h else f'{m}:{s:02d}'


def text_layout(text, size=10, bold=False, width=None):
    layout = PangoCairo.create_layout(cairo.Context(cairo.ImageSurface(cairo.FORMAT_ARGB32, 1, 1)))
    layout.set_font_description(Pango.FontDescription(f'Sans {"Bold " if bold else ""}{size}'))
    if width:
        layout.set_width(int(width * Pango.SCALE))
        layout.set_wrap(Pango.WrapMode.WORD_CHAR)
    layout.set_text(text, -1)
    return layout


# ------------------------------------------------------------------ pairing (the Bots page hands Kit its key)
class PairHandler(BaseHTTPRequestHandler):
    kit = None

    def log_message(self, *a):
        pass

    def cors(self):
        origin = self.headers.get('Origin', '')
        if origin and local_server(origin):
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Private-Network', 'true')

    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.cors()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        if self.path.split('?')[0] != '/kit':
            return self.reply(404, {'error': 'not here'})
        k = self.kit
        self.reply(200, {'kit': True, 'version': 2, 'server': k.cfg.get('server') or '', 'connected': bool(k.status) and not k.problem})

    def do_POST(self):
        if self.path.split('?')[0] != '/pair':
            return self.reply(404, {'error': 'not here'})
        # JSON only: a page elsewhere can't send it without asking first (and only pages on this computer are allowed)
        if not self.headers.get('Content-Type', '').startswith('application/json'):
            return self.reply(415, {'error': 'JSON only'})
        if not local_server(self.headers.get('Origin', 'http://localhost')):
            return self.reply(403, {'error': 'Only a Job Collector page on this computer can connect Kit.'})
        try:
            n = min(int(self.headers.get('Content-Length') or 0), 4096)
            body = json.loads(self.rfile.read(n) or b'{}')
        except (ValueError, OSError):
            return self.reply(400, {'error': 'bad request'})
        token = str(body.get('token') or '')
        server = str(body.get('server') or '').rstrip('/')
        if not TOKEN_RE.match(token):
            return self.reply(400, {'error': 'That is not a fox key.'})
        if not (local_server(server) or server == (self.kit.cfg.get('server') or '').rstrip('/')):
            return self.reply(403, {'error': 'Kit only connects to a Job Collector server on this computer from here.'})
        try:
            st = Server(server, token).call('GET', '/api/bots/status', timeout=10)
        except Exception as e:  # noqa: BLE001
            return self.reply(400, {'error': f'The key did not work on {server}: {e}'})
        GLib.idle_add(lambda: (self.kit.paired(server, token, st), False)[1])
        bots = st.get('bots') or []
        self.reply(200, {'ok': True, 'name': bots[0].get('name', 'Kit') if bots else 'Kit'})


def start_pairing(kit):
    PairHandler.kit = kit
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', PAIR_PORT), PairHandler)
    except OSError:
        return None  # the port is taken (another Kit?)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


# ------------------------------------------------------------------ the window
class Kit(Gtk.Window):
    def __init__(self):
        super().__init__(type=Gtk.WindowType.TOPLEVEL)
        self.cfg = load_config()
        self.set_title('Kit the job fox')
        self.set_default_size(W, H)
        self.set_size_request(W, H)
        self.set_resizable(False)
        self.set_decorated(False)
        self.set_app_paintable(True)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_accept_focus(False)
        self.set_type_hint(Gdk.WindowTypeHint.UTILITY)
        self.stick()
        screen = self.get_screen()
        visual = screen.get_rgba_visual()
        if visual and screen.is_composited():
            self.set_visual(visual)
        icon = os.path.join(HERE, 'kit.svg')
        if os.path.exists(icon):
            try:
                self.set_icon_from_file(icon)
            except GLib.Error:
                pass

        self.t0 = time.time()
        self.act, self.act_start = 'sleep', time.time()
        self.bubble, self.bubble_until, self.bubble_link = '', 0.0, ''
        self.status = None
        self.skew = 0.0               # server clock - this clock (s)
        self.problem = 'nokey'        # 'down' | 'key' | 'old' | 'nokey' | ''
        self.happy_until = 0.0            # a little joy of its own (poked, just connected); the rest is act_for
        self.last_news = None
        self.press = None
        self.click_pending = False
        self.gen = 0                  # a new connection (setup / pairing) ends the old stream
        self.streaming = False
        self.dialog = None
        self.hover = False

        self.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK | Gdk.EventMask.POINTER_MOTION_MASK
                        | Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK)
        self.connect('draw', self.on_draw)
        self.connect('button-press-event', self.on_press)
        self.connect('button-release-event', self.on_release)
        self.connect('motion-notify-event', self.on_motion)
        self.connect('enter-notify-event', lambda *_: setattr(self, 'hover', True))
        self.connect('leave-notify-event', lambda *_: setattr(self, 'hover', False))
        self.connect('configure-event', self.on_moved)
        self.connect('destroy', Gtk.main_quit)

        sw, sh = self.screen_size()
        x, y = self.cfg.get('x'), self.cfg.get('y')
        if not isinstance(x, int) or not isinstance(y, int) or not (-W // 2 <= x < sw - 60 and 0 <= y < sh - 60):
            x, y = sw - W - 20, sh - H - 56
        self.move(x, y)
        self.show_all()
        self.update_shape()
        self.pairing = start_pairing(self)
        GLib.timeout_add(33, self.tick)          # ~30 frames a second
        GLib.timeout_add(1200, self.first_connect)

    def screen_size(self):
        d = Gdk.Display.get_default()
        m = d.get_primary_monitor() or d.get_monitor(0)
        g = m.get_workarea() if m else None
        return (g.x + g.width, g.y + g.height) if g else (1920, 1080)

    @property
    def server(self):
        return Server(self.cfg.get('server'), self.cfg.get('token'))

    def url(self, path):
        return self.server.base + (path or '/app.html#queue')

    # -------------------------------------------------------------- connection: live stream, else asking
    def first_connect(self):
        if not self.cfg.get('token'):
            self.problem = 'nokey'
            self.say('Hi, I\'m Kit! 🦊 Open the Bots page and click "Connect Kit" (or right-click me → Connect…).', 90,
                     link=self.url('/app.html#bots'))
        else:
            self.connect_live()
        return False

    def connect_live(self):
        self.gen += 1
        threading.Thread(target=self.stream_loop, args=(self.gen,), daemon=True).start()

    def stream_loop(self, gen):
        """Read /api/bots/stream; fall back to asking /api/bots/status when the server has no stream."""
        wait = 2
        while gen == self.gen:
            srv = self.server
            if not srv.token:
                return
            try:
                with urllib.request.urlopen(srv.request('GET', '/api/bots/stream', accept='text/event-stream'), timeout=45) as r:
                    GLib.idle_add(self.set_streaming, gen, True)
                    wait = 2
                    data = []
                    while gen == self.gen:
                        raw = r.readline()
                        if not raw:
                            break
                        line = raw.decode('utf-8', 'replace').rstrip('\r\n')
                        if line == '':
                            if data:
                                st = json.loads('\n'.join(data))
                                GLib.idle_add(self.got_status, gen, st, None)
                            data = []
                        elif line.startswith('data:'):
                            data.append(line[5:].lstrip())
            except urllib.error.HTTPError as e:
                GLib.idle_add(self.set_streaming, gen, False)
                if e.code == 404:
                    # no stream here (an older server / Vercel): ask every few seconds
                    try:
                        GLib.idle_add(self.got_status, gen, srv.call('GET', '/api/bots/status'), None)
                    except Exception as e2:  # noqa: BLE001
                        GLib.idle_add(self.got_status, gen, None, e2)
                    time.sleep(4)
                    continue
                GLib.idle_add(self.got_status, gen, None, e)
                time.sleep(20 if e.code in (401, 403) else 8)
                continue
            except Exception as e:  # noqa: BLE001 (server not running, network)
                GLib.idle_add(self.set_streaming, gen, False)
                GLib.idle_add(self.got_status, gen, None, e)
            time.sleep(wait)
            wait = min(wait * 2, 15)

    def set_streaming(self, gen, on):
        if gen == self.gen:
            self.streaming = on
        return False

    def got_status(self, gen, st, err):
        if gen != self.gen:
            return False
        if err is not None:
            if isinstance(err, urllib.error.HTTPError) and err.code == 404:
                problem, msg = 'old', 'The job server doesn\'t know me yet: restart it (stop npm start and run it again).'
            elif isinstance(err, urllib.error.HTTPError) and err.code in (401, 403):
                problem, msg = 'key', 'My fox key doesn\'t open the door. Click "Connect Kit" on the Bots page again.'
            else:
                problem, msg = 'down', 'The job server is asleep, so I nap too. Start it with "npm start" and I\'ll wake up.'
            if self.problem != problem:
                self.say(msg, 25, link=self.url('/app.html#bots') if problem == 'key' else '')
            self.problem = problem
            self.status = None
            return False
        if self.problem:
            self.say('I\'m awake! 🦊', 4)
            self.happy_until = time.time() + 2
        self.problem = ''
        try:
            self.skew = datetime.fromisoformat(st.get('now', '').replace('Z', '+00:00')).timestamp() - time.time()
        except ValueError:
            self.skew = 0.0
        first = self.status is None
        self.status = st
        self.news(first)
        return False

    def news(self, first):
        kit = self.kit()
        st = self.status or {}
        if kit is None:
            if self.last_news != 'nobot':
                self.say('Adopt me on the Bots page and I\'ll start sniffing for jobs.', 30, link=self.url(st.get('settings')))
                self.last_news = 'nobot'
            return
        items = [n for n in kit.get('news') or [] if n.get('kind') in ('found', 'error', 'none', 'chore')]
        if not items:
            return
        n = items[-1]
        key = n.get('at', '') + n.get('text', '')
        if key == self.last_news:
            return
        self.last_news = key
        kind = n.get('kind')
        if kind == 'found':
            if not first:
                notify(f"{kit.get('name', 'Kit')} found jobs", n.get('text', ''))
            self.say(n.get('text', ''), 180, link=self.url(st.get('open')))
        elif kind == 'error':
            self.say(n.get('text', ''), 30, link=self.url(st.get('settings')))
        elif kind == 'chore':
            if not first:
                self.say(n.get('text', ''), 20, link=self.url(st.get('open')))
        elif not first:
            self.say(n.get('text', ''), 8)

    def kit(self):
        bots = (self.status or {}).get('bots') or []
        return next((b for b in bots if b.get('role') == 'seeker'), None)

    def paired(self, server, token, st):
        self.cfg.update({'server': server, 'token': token})
        save_config(self.cfg)
        if self.dialog:
            self.dialog.response(Gtk.ResponseType.CLOSE)
        self.problem = ''
        self.last_news = None
        self.status = None
        self.happy_until = time.time() + 4
        self.say('Yay, we\'re connected! I\'ll show you what I\'m doing right here. 🦊', 10)
        self.connect_live()

    # -------------------------------------------------------------- what Kit does
    def choose_act(self):
        """What Kit does now. Apart from its own problems and a poke, the same rule as the Bots page (foxart.act_for)
        on the server's clock: both foxes work, play the same game and cheer at the same moment."""
        now = time.time()
        want = None
        if self.problem in ('down', 'nokey') or (self.status is None and not self.problem):
            want = 'sleep'
        elif self.problem in ('key', 'old'):
            want = 'confused'
        elif now < self.happy_until:
            want = 'happy'
        if want:
            if want != self.act:
                self.act, self.act_start = want, now
            return
        act, at = foxart.act_for(self.kit(), now + self.skew)
        self.act, self.act_start = act, now - at

    def line(self):
        """The live status line: (text, progress 0..1 or None, busy)."""
        if self.problem == 'nokey':
            return '🔑 Connect me on the Bots page', None, False
        if self.problem == 'key':
            return '🔑 My key doesn\'t work', None, False
        if self.problem == 'old':
            return '♻ Restart the job server', None, False
        if self.problem == 'down' or self.status is None:
            return '😴 Job server asleep', None, False
        kit = self.kit()
        q = (self.status or {}).get('queue') or {}
        if kit is None:
            return '🦊 Adopt me on the Bots page', None, False
        if kit.get('state') == 'running':
            p = kit.get('progress') or {}
            took = clock(time.time() + self.skew - (p.get('startedAt') or 0) / 1000) if p.get('startedAt') else ''
            if p.get('phase') == 'dig':
                total = p.get('total') or 0
                done = p.get('done') or 0
                return f"⛏ Apply links {done}/{total} · {p.get('found', 0)} found · {took}", (done / total if total else None), True
            i, n = p.get('i') or 0, p.get('n') or 0
            new = f" · {p.get('added')} new" if p.get('added') else ''
            return f"🔎 {p.get('text') or 'Searching'}{f' ({i}/{n})' if n > 1 else ''}{new} · {took}", (max(0, i - 1) / n if n else None), True
        if kit.get('state') == 'off':
            return f"💤 {kit.get('name', 'Kit')} is off", None, False
        c = kit.get('chore')
        if c:  # spare time: older jobs in the list
            took = clock(time.time() + self.skew - (c.get('startedAt') or 0) / 1000) if c.get('startedAt') else ''
            total, done = c.get('total') or 0, c.get('done') or 0
            what = '📄 Descriptions' if c.get('kind') == 'desc' else '🔗 Company links'
            return f"{what} {done}/{total} · {c.get('found', 0)} found · {took}", (done / total if total else None), True
        nxt = kit.get('nextRunAt')
        jobs = f" · {q.get('new', 0)} jobs" if q.get('new') else ''
        if nxt:
            try:
                left = datetime.fromisoformat(nxt.replace('Z', '+00:00')).timestamp() - (time.time() + self.skew)
                return (f'⏳ Next sniff in {clock(left)}' if left > 0 else '⏳ Sniffing any second…') + jobs, None, False
            except ValueError:
                pass
        return f'🦊 Waiting{jobs}', None, False

    def status_text(self):
        kit = self.kit()
        q = (self.status or {}).get('queue') or {}
        if self.problem or kit is None:
            return self.line()[0]
        waiting = f"{q.get('new', 0)} new jobs waiting, {q.get('direct', 0)} with a direct apply link."
        if kit.get('state') == 'running':
            return 'Busy sniffing right now! ' + waiting
        if kit.get('chore'):
            return 'Using my spare time: looking up company apply links and descriptions of jobs already in your list. ' + waiting
        if kit.get('state') == 'off':
            return f"I'm off: turn me on on the Bots page. {waiting}"
        return f"{kit.get('schedule', '')}. {waiting} Double-click me to sniff now."

    def say(self, text, secs=10, link=''):
        self.bubble, self.bubble_until, self.bubble_link = text, time.time() + secs, link
        self.update_shape()

    # -------------------------------------------------------------- actions
    def sniff_now(self):
        kit = self.kit()
        if not kit:
            self.say('Adopt me on the Bots page first.', 8, link=self.url('/app.html#bots'))
            return
        if kit.get('state') == 'running':
            self.say('I\'m already sniffing! 🔎', 4)
            return
        self.say('Off I go! 🔎', 4)

        def done(r, e):
            if e is not None:
                self.say(f'I couldn\'t start: {e}', 10)
            elif r.get('busy'):
                self.say('I\'m already sniffing!', 4)
        in_thread(lambda: self.server.call('POST', f"/api/bots/{kit['id']}/run", {}, timeout=70), done)

    def open_jobs(self):
        self.mark_seen()
        webbrowser.open(self.url((self.status or {}).get('open')))

    def mark_seen(self):
        if self.cfg.get('token') and not self.problem:
            in_thread(lambda: self.server.call('POST', '/api/bots/seen', {}), lambda r, e: None)

    def setup(self):
        if self.dialog:
            self.dialog.present()
            return
        d = Gtk.Dialog(title='Connect Kit to Job Collector', modal=False)
        self.dialog = d
        d.add_buttons('Cancel', Gtk.ResponseType.CANCEL, 'Connect', Gtk.ResponseType.OK)
        d.set_default_response(Gtk.ResponseType.OK)
        d.set_keep_above(True)
        box = d.get_content_area()
        box.set_spacing(10)
        box.set_border_width(16)
        intro = Gtk.Label(xalign=0)
        intro.set_line_wrap(True)
        intro.set_max_width_chars(54)
        intro.set_markup('<b>Easiest:</b> open the <b>Bots</b> page in Job Collector and click <b>Connect Kit</b>. '
                         'This window closes by itself when it works.')
        box.add(intro)
        srv = Gtk.Entry(text=self.cfg.get('server') or 'http://localhost:3000', hexpand=True)
        open_btn = Gtk.Button(label='Open the Bots page')
        open_btn.connect('clicked', lambda *_: webbrowser.open(srv.get_text().strip().rstrip('/') + '/app.html#bots'))
        box.add(open_btn)
        or_label = Gtk.Label(xalign=0)
        or_label.set_markup('<small>Or paste a fox key (Bots → Put Kit on your desktop → "Paste a key instead"):</small>')
        box.add(or_label)
        grid = Gtk.Grid(column_spacing=10, row_spacing=8)
        key = Gtk.Entry(text=self.cfg.get('token') or '', visibility=False, hexpand=True, placeholder_text='jcfox_…')
        key.set_activates_default(True)
        grid.attach(Gtk.Label(label='Server address', xalign=0), 0, 0, 1, 1)
        grid.attach(srv, 1, 0, 1, 1)
        grid.attach(Gtk.Label(label='Fox key', xalign=0), 0, 1, 1, 1)
        grid.attach(key, 1, 1, 1, 1)
        box.add(grid)
        start = Gtk.CheckButton(label='Start Kit with my computer')
        start.set_active(autostart_on())
        box.add(start)

        def answered(dlg, r):
            if r == Gtk.ResponseType.OK:
                s = srv.get_text().strip().rstrip('/')
                k = key.get_text().strip()
                if not s.startswith(('http://', 'https://')):
                    s = 'http://' + s
                self.cfg.update({'server': s, 'token': k})
                save_config(self.cfg)
                self.problem, self.last_news, self.status = '', None, None
                self.say('Connecting… 🦊', 5)
                self.connect_live()
            if r != Gtk.ResponseType.CLOSE:
                set_autostart(start.get_active())
            self.dialog = None
            dlg.destroy()
        d.connect('response', answered)
        d.show_all()

    def menu(self, event):
        m = Gtk.Menu()

        def item(label, fn, sensitive=True):
            it = Gtk.MenuItem(label=label)
            it.connect('activate', lambda *_: fn())
            it.set_sensitive(sensitive)
            m.append(it)
        kit = self.kit()
        item('🔎  Sniff now', self.sniff_now, bool(kit) and kit.get('state') != 'running')
        item('📋  Open my jobs', self.open_jobs, not self.problem)
        item('⚙  Kit\'s settings', lambda: webbrowser.open(self.url('/app.html#bots')))
        m.append(Gtk.SeparatorMenuItem())
        item('🔑  Connect…', self.setup)
        auto = Gtk.CheckMenuItem(label='Start with my computer')
        auto.set_active(autostart_on())
        auto.connect('toggled', lambda w: set_autostart(w.get_active()))
        m.append(auto)
        item('😴  Hide for an hour', self.nap)
        m.append(Gtk.SeparatorMenuItem())
        item('Quit', Gtk.main_quit)
        m.show_all()
        m.popup_at_pointer(event)

    def nap(self):
        self.hide()
        GLib.timeout_add_seconds(3600, lambda: (self.show_all(), self.update_shape(), False)[2])

    # -------------------------------------------------------------- layout + events
    def pill_rect(self):
        text, progress, busy = self.line()
        layout = text_layout(text, 9, bold=True)
        _, log = layout.get_pixel_extents()
        w = min(W - 6, log.width + 22)
        return W - 4 - w, PILL_Y, w, 20, layout, progress, busy

    def bubble_rect(self):
        if not self.bubble or time.time() > self.bubble_until:
            return None
        layout = text_layout(self.bubble[:240], 10, width=W - 34)
        _, log = layout.get_pixel_extents()
        bw = min(W - 6, max(90, log.width + 22))
        bh = log.height + 16
        return W - 4 - bw, max(2, PILL_Y - 12 - bh), bw, bh, layout

    @staticmethod
    def in_rect(r, x, y):
        return bool(r) and r[0] <= x <= r[0] + r[2] and r[1] <= y <= r[1] + r[3]

    @staticmethod
    def in_fox(x, y):
        return FX + 10 <= x <= FX + BOX - 4 and FY <= y <= FY + BOX

    def on_press(self, w, e):
        if e.button == 3:
            self.menu(e)
            return True
        if e.button == 1:
            if e.type == Gdk.EventType._2BUTTON_PRESS:
                self.press = None
                self.click_pending = False
                if self.in_fox(e.x, e.y):
                    self.sniff_now()
                return True
            self.press = (e.x_root, e.y_root, e.x, e.y, e.time)
        return True

    def on_motion(self, w, e):
        if self.press and (abs(e.x_root - self.press[0]) > 4 or abs(e.y_root - self.press[1]) > 4):
            p = self.press
            self.press = None
            self.begin_move_drag(1, int(p[0]), int(p[1]), p[4])
        return True

    def on_release(self, w, e):
        if e.button != 1 or not self.press:
            return True
        _, _, x, y, _ = self.press
        self.press = None
        if self.in_rect(self.bubble_rect(), x, y):
            link = self.bubble_link
            self.bubble_until = 0
            self.update_shape()
            if link:
                self.mark_seen()
                webbrowser.open(link)
        elif self.in_rect(self.pill_rect(), x, y):
            webbrowser.open(self.url('/app.html#bots'))
        elif self.in_fox(x, y):
            self.click_pending = True
            GLib.timeout_add(280, self.single_click)  # a second click makes it a double-click (sniff now)
        return True

    def single_click(self):
        if not self.click_pending:
            return False
        self.click_pending = False
        if self.bubble and time.time() < self.bubble_until:
            self.bubble_until = 0
            self.update_shape()
        else:
            if self.act in foxart.PLAY:  # a little hop of joy when you poke it
                self.happy_until = time.time() + 1.4
            self.say(self.status_text(), 9, link=self.url((self.status or {}).get('open')) if self.status and not self.problem else '')
        return False

    def on_moved(self, w, e):
        if getattr(self, '_save_timer', None):
            GLib.source_remove(self._save_timer)

        def save():
            self._save_timer = None
            x, y = self.get_position()
            if self.cfg.get('x') != x or self.cfg.get('y') != y:
                self.cfg.update({'x': x, 'y': y})
                save_config(self.cfg)
            return False
        self._save_timer = GLib.timeout_add(600, save)
        return False

    def update_shape(self):
        """Clicks go through the see-through parts: only Kit, its status line and its bubble catch them."""
        try:
            region = cairo.Region(cairo.RectangleInt(FX + 6, FY, BOX - 6, BOX))
            p = self.pill_rect()
            region.union(cairo.RectangleInt(int(p[0]), int(p[1]), int(p[2]), int(p[3])))
            r = self.bubble_rect()
            if r:
                region.union(cairo.RectangleInt(int(r[0]), int(r[1]), int(r[2]), int(r[3]) + 12))
            self.input_shape_combine_region(region)
        except (TypeError, AttributeError):
            pass

    def tick(self):
        self.choose_act()
        if self.bubble and time.time() > self.bubble_until:
            self.bubble = ''
            self.update_shape()
        self._shape_n = (getattr(self, '_shape_n', 0) + 1) % 15
        if self._shape_n == 0:  # the status line changes width as it counts: keep its click area in step
            self.update_shape()
        self.queue_draw()
        return True

    @staticmethod
    def capsule(cr, x, y, w, h):
        r = h / 2
        cr.new_sub_path()
        cr.arc(x + w - r, y + r, r, -math.pi / 2, math.pi / 2)
        cr.arc(x + r, y + r, r, math.pi / 2, 3 * math.pi / 2)
        cr.close_path()

    def on_draw(self, w, cr):
        cr.set_operator(cairo.OPERATOR_SOURCE)
        cr.set_source_rgba(0, 0, 0, 0)
        cr.paint()
        cr.set_operator(cairo.OPERATOR_OVER)
        now = time.time()
        cr.save()
        cr.translate(FX, FY)
        cr.scale(S, S)
        foxart.draw(cr, (now + self.skew) % 3600, self.act, now - self.act_start)  # the server's clock, like the web page
        cr.restore()

        # unread news: a red dot by Kit's ear
        kit = self.kit()
        if kit and any(n.get('kind') == 'found' for n in kit.get('news') or []) and not (self.bubble and now < self.bubble_until):
            cr.arc(FX + 104 * S, FY + 20 * S, 7, 0, 2 * math.pi)
            cr.set_source_rgb(0.86, 0.15, 0.27)
            cr.fill()

        # the live status line
        px, py, pw, ph, layout, progress, busy = self.pill_rect()
        self.capsule(cr, px, py, pw, ph)
        cr.set_source_rgba(0.17, 0.13, 0.32, 0.92 if busy or self.hover else 0.74)
        cr.fill()
        if progress is not None:
            cr.save()
            self.capsule(cr, px, py, pw, ph)
            cr.clip()
            cr.rectangle(px, py + ph - 3, pw * max(0.0, min(1.0, progress)), 3)
            cr.set_source_rgb(1.0, 0.70, 0.30)
            cr.fill()
            cr.restore()
        cr.set_source_rgb(1, 1, 1)
        cr.move_to(px + 11, py + 2)
        PangoCairo.show_layout(cr, layout)

        # the speech bubble
        b = self.bubble_rect()
        if b:
            bx, by, bw, bh, layout = b
            rr = 12
            cr.new_sub_path()
            cr.arc(bx + bw - rr, by + rr, rr, -math.pi / 2, 0)
            cr.arc(bx + bw - rr, by + bh - rr, rr, 0, math.pi / 2)
            cr.arc(bx + rr, by + bh - rr, rr, math.pi / 2, math.pi)
            cr.arc(bx + rr, by + rr, rr, math.pi, 3 * math.pi / 2)
            cr.close_path()
            tip = min(bx + bw - 24, FX + 62 * S)
            cr.move_to(tip - 9, by + bh - 1)
            cr.line_to(tip + 2, by + bh + 10)
            cr.line_to(tip + 7, by + bh - 1)
            cr.close_path()
            cr.set_source_rgba(1, 1, 1, 0.97)
            cr.fill_preserve()
            cr.set_source_rgba(0.235, 0.165, 0.130, 0.30)
            cr.set_line_width(1.2)
            cr.stroke()
            cr.set_source_rgb(0.16, 0.13, 0.11)
            cr.move_to(bx + 11, by + 8)
            PangoCairo.show_layout(cr, layout)
        return False


def notify(title, body):
    """A desktop notification too (notify-send, when there is one)."""
    try:
        subprocess.Popen(['notify-send', '-a', 'Kit the job fox', '-i', os.path.join(HERE, 'kit.svg'), title, body],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        pass


def main():
    if '--help' in sys.argv or '-h' in sys.argv:
        print(__doc__)
        return
    if '--uninstall' in sys.argv:
        set_autostart(False)
        print('Kit will no longer start with your computer.')
        return
    if '--install' in sys.argv:
        set_autostart(True)
        print(f'Kit will start with your computer ({AUTOSTART}).')
    # one Kit at a time
    lock = os.path.join(CONFIG_DIR, 'kit.pid')
    os.makedirs(CONFIG_DIR, exist_ok=True)
    try:
        with open(lock) as f:
            pid = int(f.read().strip() or 0)
        if pid and pid != os.getpid():
            os.kill(pid, 0)
            with open(f'/proc/{pid}/cmdline', 'rb') as f:
                if b'kit.py' in f.read():
                    print('Kit is already on your desktop.')
                    return
    except (OSError, ValueError):
        pass
    with open(lock, 'w') as f:
        f.write(str(os.getpid()))
    Kit()
    try:
        Gtk.main()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
