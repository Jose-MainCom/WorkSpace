// Kit the fox is drawn twice: desktop/fox/foxart.py (the desktop fox, cairo) and public/foxart.js (the Bots page,
// canvas). Both draw through a cairo-like `cr`; here both draw the same frames into a recorder and every step must
// match, so the web avatar and the desktop fox stay the same fox. Also: the same act / game for the same status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));

const FRAMES = [
  [1.0, 'sit', 2.0], [1.3, 'search', 1.3], [1.1, 'dig', 1.1], [0.3, 'happy', 0.1], [2.0, 'sleep', 2.0],
  [1, 'confused', 1], [1, 'sad', 1], [2.0, 'ball', 0.05], [2.0, 'ball', 0.6], [2, 'butterfly', 2.0],
  [2, 'butterfly', 5], [1, 'chase', 0.3], [1, 'chase', 5], [1, 'stretch', 0.7], [1, 'stretch', 2.5],
  [1, 'read', 0.2], [1, 'read', 1.0], [1, 'wash', 1.0], [1, 'wash', 3.5], [4.5, 'sit', 1], [7.9, 'happy', 3.3], [1.2, 'research', 2.9], [3, 'research', 0.4],
];
const NOW = 1_800_000_000;
const KITS = [
  [null, NOW], [{ state: 'off' }, NOW], [{ state: 'running', progress: { phase: 'dig', startedAt: (NOW - 12) * 1000 } }, NOW],
  [{ state: 'running', progress: { phase: 'search' } }, NOW], [{ state: 'idle', lastRun: { endMs: (NOW - 3) * 1000, kind: 'found' } }, NOW],
  [{ state: 'idle', lastRun: { endMs: (NOW - 3) * 1000, kind: 'error' } }, NOW], [{ state: 'idle', lastRun: { endMs: (NOW - 30) * 1000, kind: 'found' } }, NOW],
  [{ state: 'idle', lastRun: { endMs: (NOW - 3) * 1000, kind: 'none' } }, NOW + 0.5], [{ state: 'idle' }, NOW + 41.25], [{ state: 'idle' }, NOW + 97], [{ state: 'idle', chore: { kind: 'links', startedAt: (NOW - 4) * 1000 } }, NOW],
];

// The recorder: every call on `cr` (and gradient) as [name, ...args]; it tracks the current point like cairo.
const PY = String.raw`
import json, math, sys, types
log = []
fake = types.ModuleType('cairo')
fake.LINE_CAP_ROUND = 'round'; fake.LINE_JOIN_ROUND = 'round'; fake.FONT_SLANT_NORMAL = 'normal'; fake.FONT_WEIGHT_BOLD = 'bold'
class Grad:
    def __init__(self, kind, args):
        log.append([kind] + list(args))
    def add_color_stop_rgba(self, *a):
        log.append(['stop'] + list(a))
fake.LinearGradient = lambda *a: Grad('linear', a)
fake.RadialGradient = lambda *a: Grad('radial', a)
class Rec:
    def __init__(self):
        self.cur = None
    def get_current_point(self):
        return self.cur or (0, 0)
    def __getattr__(self, name):
        def call(*a):
            log.append([name] + [x if not isinstance(x, Grad) else 'grad' for x in a])
            if name in ('move_to', 'line_to'): self.cur = (a[0], a[1])
            elif name == 'curve_to': self.cur = (a[4], a[5])
            elif name == 'rectangle': self.cur = (a[0], a[1])
            elif name == 'arc': self.cur = (a[0] + a[2] * math.cos(a[4]), a[1] + a[2] * math.sin(a[4]))
            elif name in ('fill', 'stroke', 'clip', 'new_sub_path', 'show_text'): self.cur = None
        return call
sys.modules['cairo'] = fake
sys.path.insert(0, sys.argv[1])
import foxart
inp = json.loads(sys.stdin.read())
frames = []
for t, act, at in inp['frames']:
    del log[:]
    foxart.draw(Rec(), t, act, at)
    frames.append(list(log))
acts = [list(foxart.act_for(k, now)) for k, now in inp['kits']]
print(json.dumps({'frames': frames, 'acts': acts, 'playlist': foxart.PLAYLIST, 'mood': foxart.MOOD_SECONDS}))
`;

function jsRecorder(log) {
  let cur = null;
  const grad = (kind, args) => { log.push([kind, ...args]); return { add_color_stop_rgba: (...a) => log.push(['stop', ...a]) }; };
  return new Proxy({}, {
    get(_, name) {
      if (name === 'get_current_point') return () => cur || [0, 0];
      if (name === 'linear_gradient') return (...a) => grad('linear', a);
      if (name === 'radial_gradient') return (...a) => grad('radial', a);
      return (...a) => {
        log.push([name, ...a.map((x) => (x && typeof x === 'object' ? 'grad' : x))]);
        if (name === 'move_to' || name === 'line_to' || name === 'rectangle') cur = [a[0], a[1]];
        else if (name === 'curve_to') cur = [a[4], a[5]];
        else if (name === 'arc') cur = [a[0] + a[2] * Math.cos(a[4]), a[1] + a[2] * Math.sin(a[4])];
        else if (['fill', 'stroke', 'clip', 'new_sub_path', 'show_text'].includes(name)) cur = null;
      };
    },
  });
}

const plain = (v) => JSON.parse(JSON.stringify(v)); // arrays from the sandbox have its own Array

function loadJs() {
  const box = {};
  vm.runInNewContext(readFileSync(`${root}public/foxart.js`, 'utf8'), { globalThis: box, Math, Object, Number, String, Array });
  return box.JCFox;
}

function same(a, b, where) {
  assert.equal(a.length, b.length, `${where}: ${a.length} steps in Python, ${b.length} in the browser`);
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i], b[i]];
    const label = `${where}, step ${i} (${JSON.stringify(x).slice(0, 80)} vs ${JSON.stringify(y).slice(0, 80)})`;
    assert.equal(x.length, y.length, label);
    for (let k = 0; k < x.length; k++) {
      if (typeof x[k] === 'number' && typeof y[k] === 'number') assert.ok(Math.abs(x[k] - y[k]) < 1e-6, label);
      else assert.equal(x[k], y[k], label);
    }
  }
}

test('the web fox draws exactly what the desktop fox draws, and picks the same act', (t) => {
  const py = spawnSync('python3', ['-c', PY, `${root}desktop/fox`], { input: JSON.stringify({ frames: FRAMES, kits: KITS }), encoding: 'utf8' });
  if (py.error || py.status !== 0) {
    if (py.error?.code === 'ENOENT') return t.skip('python3 is not installed');
    assert.fail(`python failed: ${py.stderr}`);
  }
  const want = JSON.parse(py.stdout);
  const fox = loadJs();
  FRAMES.forEach(([ft, act, at], i) => {
    const log = [];
    fox.draw(jsRecorder(log), ft, act, at);
    assert.ok(log.length > 100, `${act} draws something`);
    same(want.frames[i], log, `${act} t=${ft} at=${at}`);
  });
  KITS.forEach(([kit, now], i) => {
    const [act, at] = fox.actFor(kit, now);
    assert.equal(act, want.acts[i][0], `act for ${JSON.stringify(kit)}`);
    assert.ok(Math.abs(at - want.acts[i][1]) < 1e-6, `seconds into ${act}`);
  });
  assert.deepEqual(plain(fox.PLAYLIST), want.playlist);
  assert.equal(fox.MOOD_SECONDS, want.mood);
});

test('actFor: working, moods right after a sniff, then the clock-driven games', () => {
  const fox = loadJs();
  assert.deepEqual(plain(fox.actFor({ state: 'running', progress: { phase: 'dig', startedAt: (NOW - 5) * 1000 } }, NOW)), ['dig', 5]);
  assert.equal(fox.actFor({ state: 'running' }, NOW)[0], 'search');
  assert.equal(fox.actFor({ state: 'off' }, NOW)[0], 'sleep');
  assert.equal(fox.actFor({ state: 'idle', chore: { kind: 'desc', startedAt: NOW * 1000 } }, NOW)[0], 'research');
  assert.equal(fox.actFor({ state: 'idle', lastRun: { endMs: (NOW - 2) * 1000, kind: 'found' } }, NOW)[0], 'happy');
  assert.notEqual(fox.actFor({ state: 'idle', lastRun: { endMs: (NOW - 20) * 1000, kind: 'found' } }, NOW)[0], 'happy');
  const total = fox.PLAYLIST.reduce((n, [, d]) => n + d, 0);
  assert.deepEqual(plain(fox.playAt(0)), ['sit', 0]);
  assert.deepEqual(plain(fox.playAt(8.5)), ['ball', 0.5]);
  assert.deepEqual(plain(fox.playAt(total + 8.5)), ['ball', 0.5]);
  const seen = new Set(Array.from({ length: Math.ceil(total) }, (_, s) => fox.playAt(s)[0]));
  for (const a of fox.PLAY) assert.ok(seen.has(a), `${a} is in the playlist`);
});
