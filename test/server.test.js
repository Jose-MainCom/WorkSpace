import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installMockFetch } from '../dev/mock-fetch.js';

const realFetch = globalThis.fetch;
let server; let base;

before(async () => {
  installMockFetch();
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); globalThis.fetch = realFetch; });

// The mock replaced global fetch, so talk to our own server over node:http.
import http from 'node:http';
function get(path) {
  return new Promise((resolve, reject) => {
    http.get(base + path, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

test('serves the UI', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /Job Collector/);
  assert.equal((await get('/../package.json')).status, 404);
});

test('search: stack + work type + salary', async () => {
  const r = await get('/api/search?stack=react,node&work=remote,hybrid&salaryMin=100k');
  assert.equal(r.status, 200);
  const d = JSON.parse(r.body);
  assert.ok(d.count > 0);
  for (const j of d.jobs) {
    assert.ok(['remote', 'hybrid'].includes(j.workType));
    if (j.salaryMax != null) assert.ok(j.salaryMax >= 100000, `${j.title} salary`);
    assert.ok(j.matched.length > 0);
  }
  const titles = d.jobs.map((j) => j.title);
  assert.ok(!titles.includes('Python Data Engineer'));
  assert.ok(!titles.includes('Node.js Developer')); // onsite
  assert.ok(titles.includes('React Native Developer')); // 85k–105k overlaps 100k+
});

test('search: onsite only skips remote-only boards', async () => {
  const d = JSON.parse((await get('/api/search?stack=node&work=onsite')).body);
  assert.deepEqual(d.jobs.map((j) => j.title), ['Node.js Developer']);
  assert.ok(d.status.find((s) => s.source === 'remotive').skipped);
});

test('search: strict salary and second call is cached', async () => {
  const d = JSON.parse((await get('/api/search?stack=react&strict=1')).body);
  assert.ok(d.jobs.every((j) => j.salaryMin != null || j.salaryMax != null));
  const d2 = JSON.parse((await get('/api/search?stack=react&strict=1&days=30')).body);
  assert.ok(d2.status.filter((s) => s.ok).every((s) => s.cached));
});

test('csv export', async () => {
  const r = await get('/api/search.csv?stack=react');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.match(r.body.split('\n')[0], /^title,company,workType/);
});

test('validation errors are 400', async () => {
  assert.equal((await get('/api/search')).status, 400);
  assert.equal((await get('/api/search?stack=react&work=moon')).status, 400);
  assert.equal((await get('/api/search?stack=react&salaryMin=200k&salaryMax=100k')).status, 400);
  assert.equal((await get('/api/search?stack=react&salaryMin=lots')).status, 400);
});
