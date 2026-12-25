// Gmail over IMAP with an app password (src/imap.js + src/mime.js), against a fake Gmail IMAP server on localhost:
// connect, the replies to applications move the jobs (Interview with its Calendly link and the invite's time,
// Rejected), read only (EXAMINE, BODY.PEEK), a wrong app password refused.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { gmailMessage, decodeWords } from '../src/mime.js';
import { replyLinks, inviteTime } from '../src/gmail-replies.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-imap-'));
const APP_PASSWORD = 'abcd efgh ijkl mnop';
let server; let alice; let imap; let imapPort;

// ---------------------------------------------------------------- fake Gmail IMAP
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
const MESSAGES = [
  {
    uid: 11, gmid: '1789000000000000011', date: '02-Jan-2027 09:15:00 +0000',
    raw: [
      'Authentication-Results: mx.google.com;',
      '       dkim=pass header.i=@greenhouse.io;',
      '       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=greenhouse.io',
      'Authentication-Results: other.example; dmarc=fail',
      'From: "Acme Recruiting" <no-reply@greenhouse.io>',
      `Subject: =?UTF-8?B?${Buffer.from('Interview invitation – Senior React Engineer at Acme').toString('base64')}?=`,
      'Date: Sat, 02 Jan 2027 09:15:00 +0000',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="mix"',
      '',
      '--mix',
      'Content-Type: multipart/alternative; boundary="alt"',
      '',
      '--alt',
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Hi Alice, thanks for applying to the Senior React Engineer role at Acme. We=E2=80=99d like to=',
      ' set up an interview. Pick a time: https://calendly.com/acme-recruiting/30min',
      '--alt',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: base64',
      '',
      b64('<p>Hi Alice, thanks for applying to the Senior React Engineer role at Acme.</p><p><a href="https://calendly.com/acme-recruiting/30min">Pick a time</a> · <a href="https://app.greenhouse.io/unsubscribe/123">Unsubscribe</a> · <a href="https://example.com/x">site</a></p>'),
      '--alt--',
      '--mix',
      'Content-Type: text/calendar; charset="utf-8"; method=REQUEST',
      'Content-Transfer-Encoding: 7bit',
      '',
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20270105T170000Z',
      'LOCATION:https://zoom.us/j/123456789',
      'END:VEVENT',
      'END:VCALENDAR',
      '--mix',
      'Content-Type: application/pdf; name="big.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      'JVBERi0xLjQK',
      '--mix--',
      '',
    ].join('\r\n'),
  },
  {
    uid: 12, gmid: '1789000000000000012', date: '03-Jan-2027 10:00:00 +0000',
    raw: [
      'Authentication-Results: mx.google.com; dmarc=pass (p=NONE) header.from=birch.example',
      'From: Birch Talent <talent@birch.example>',
      'Subject: Your application to Birch',
      'Date: Sun, 03 Jan 2027 10:00:00 +0000',
      'Content-Type: text/plain; charset=iso-8859-1',
      '',
      'Dear Alice, thank you for applying for the Platform Engineer role. Unfortunately, we have decided to move forward with other candidates.',
      'Book a chat anyway: https://calendly.com/birch/feedback',
      '',
    ].join('\r\n'),
  },
];
const seenByImap = { commands: [], queries: [] };
function fakeImap() {
  return net.createServer((sock) => {
    let buf = '';
    let cur = null;
    sock.write('* OK Gimap ready\r\n');
    const respond = (line) => {
      const [tag, ...rest] = line.split(' ');
      const cmd = rest.join(' ');
      seenByImap.commands.push(cmd.replace(/^(LOGIN \S+ )"[^"]*"/, '$1"…"'));
      const ok = (extra = '') => sock.write(`${extra}${tag} OK done\r\n`);
      if (/^LOGIN /i.test(cmd)) {
        if (cmd.includes(`"${APP_PASSWORD.replace(/\s/g, '')}"`)) return ok();
        return sock.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`);
      }
      if (/^LIST /i.test(cmd)) return ok('* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\All \\HasNoChildren) "/" "[Gmail]/All Mail"\r\n');
      if (/^(EXAMINE|SELECT) /i.test(cmd)) return ok('* 2 EXISTS\r\n');
      if (/^UID SEARCH X-GM-RAW /i.test(cmd)) {
        const q = cmd.replace(/^UID SEARCH X-GM-RAW /i, '');
        seenByImap.queries.push(q);
        return ok(q.startsWith('from:(linkedin.com') ? '* SEARCH\r\n' : `* SEARCH ${MESSAGES.map((m) => m.uid).join(' ')}\r\n`);
      }
      const f = cmd.match(/^UID FETCH ([\d,]+) \((.*)\)$/i);
      if (f) {
        const out = [];
        for (const m of MESSAGES.filter((x) => f[1].split(',').map(Number).includes(x.uid))) {
          if (/BODY\.PEEK\[\]/i.test(f[2])) {
            const len = Buffer.byteLength(m.raw);
            out.push(`* ${m.uid} FETCH (UID ${m.uid} X-GM-MSGID ${m.gmid} INTERNALDATE "${m.date}" BODY[]<0> {${len}}\r\n${m.raw})\r\n`);
          } else out.push(`* ${m.uid} FETCH (UID ${m.uid} X-GM-MSGID ${m.gmid})\r\n`);
        }
        return ok(out.join(''));
      }
      if (/^LOGOUT/i.test(cmd)) { sock.write(`* BYE\r\n${tag} OK\r\n`); return sock.end(); }
      return sock.write(`${tag} BAD unknown\r\n`);
    };
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      for (;;) {
        if (cur?.need != null) {
          if (buf.length < cur.need) return;
          cur.text += buf.slice(0, cur.need);
          buf = buf.slice(cur.need);
          cur.need = null;
        }
        const e = buf.indexOf('\r\n');
        if (e < 0) return;
        const line = buf.slice(0, e);
        buf = buf.slice(e + 2);
        const lit = line.match(/\{(\d+)\}$/);
        if (lit) { cur = { text: (cur?.text || '') + line.slice(0, -lit[0].length), need: Number(lit[1]) }; sock.write('+ go ahead\r\n'); continue; }
        const full = (cur?.text || '') + line;
        cur = null;
        respond(full);
      }
    });
    sock.on('error', () => {});
  });
}

before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0',
  });
  imap = fakeImap();
  await new Promise((r) => imap.listen(0, '127.0.0.1', r));
  imapPort = imap.address().port;
  const { connectGmailImap } = await import('../src/gmail.js');
  const { openGmail } = await import('../src/imap.js');
  connectGmailImap.open = (email, pass) => openGmail(email, pass, { connect: () => net.connect(imapPort, '127.0.0.1') });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
  alice = client(base);
  assert.equal((await alice.post('/api/auth/register', { name: 'alice', email: 'alice@example.com', password: 'alice-password-1', agree: true })).status, 201);
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' });
  assert.equal((await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'alice-password-1' })).status, 200);
});
after(() => { server.close(); imap.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('a raw email reads like a Gmail API message (encoded subject, quoted-printable, base64, charset)', () => {
  const msg = gmailMessage(Buffer.from(MESSAGES[0].raw, 'latin1'), { id: 'abc' });
  const subject = msg.payload.headers.find((h) => h.name === 'Subject').value;
  assert.equal(subject, 'Interview invitation – Senior React Engineer at Acme');
  assert.match(msg.payload.headers.find((h) => h.name === 'Authentication-Results').value, /^mx\.google\.com;.*dmarc=pass/, 'the first one, unfolded');
  assert.match(msg.snippet, /We’d like to set up an interview/);
  assert.equal(decodeWords('=?iso-8859-1?Q?Caf=E9_job?= =?UTF-8?B?IOKckw==?='), 'Café job ✓');
  const html = Buffer.from(msg.payload.parts[0].parts[1].body.data, 'base64url').toString('utf8');
  const links = replyLinks(html, 'LOCATION:https://zoom.us/j/123456789');
  assert.deepEqual(links.map((l) => [l.kind, l.host]), [['schedule', 'calendly.com'], ['meeting', 'zoom.us']], 'no unsubscribe / other sites');
  assert.equal(inviteTime('BEGIN:VEVENT\r\nDTSTART;TZID=UTC:20270105T170000Z\r\nEND:VEVENT'), '2027-01-05T17:00:00.000Z');
});

test('Gmail with an app password: replies move the applied jobs, with the interview link and time; read only', async () => {
  const p = (await alice.post('/api/profiles', { label: 'Me', fullName: 'Alice Example', email: 'alice.candidate@example.com', skills: 'react, node', workTypes: ['remote'], country: 'us' })).json.profile;
  const desc = 'We are hiring an engineer to build React and Node applications for our customers. '.repeat(6);
  const add = async (title, company, url) => (await alice.post(`/api/profiles/${p.id}/jobs`, { title, company, url, workType: 'remote', description: desc })).json.match;
  const acme = await add('Senior React Engineer', 'Acme', 'https://boards.greenhouse.io/acme/jobs/777');
  const birch = await add('Platform Engineer', 'Birch', 'https://jobs.lever.co/birch/abc');
  assert.ok(acme?.id && birch?.id);
  for (const m of [acme, birch]) assert.equal((await alice.patch(`/api/matches/${m.id}`, { status: 'applied' })).status, 200);

  // not the Google password / a wrong one: refused, nothing saved
  let r = await alice.post('/api/gmail/imap', { email: 'alice@gmail.com', appPassword: 'my-google-password' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /16 letters/);
  r = await alice.post('/api/gmail/imap', { email: 'alice@gmail.com', appPassword: 'zzzz zzzz zzzz zzzz' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /app password/);
  assert.equal((await alice.get('/api/gmail')).json.connected, false);

  r = await alice.post('/api/gmail/imap', { email: 'Alice@Gmail.com', appPassword: APP_PASSWORD });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.connected, r.json.mode, r.json.email, r.json.status], [true, 'imap', 'alice@gmail.com', 'ok']);
  assert.ok(!JSON.stringify(r.json).includes('abcdefghijklmnop'), 'the app password is never sent back');

  r = await alice.post('/api/gmail/sync', {});
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.sync.replies.matched, r.json.sync.replies.updated], [2, 2], JSON.stringify(r.json.sync));
  const list = (await alice.get(`/api/profiles/${p.id}/matches?status=`)).json.matches;
  const a = list.find((m) => m.id === acme.id);
  const b = list.find((m) => m.id === birch.id);
  assert.equal(a.status, 'interview');
  assert.equal(a.lastReply.kind, 'interview');
  assert.equal(a.lastReply.link.url, 'https://calendly.com/acme-recruiting/30min');
  assert.equal(a.lastReply.when, '2027-01-05T17:00:00.000Z');
  assert.ok(a.replies[0].links.every((l) => !/unsubscribe|example\.com/.test(l.url)));
  assert.equal(b.status, 'rejected');
  assert.equal(b.lastReply.kind, 'rejected');
  assert.ok(!b.lastReply.link, 'no link shown for a rejection');

  // read only: EXAMINE, never SELECT; BODY.PEEK, never a fetch that marks mail read; Gmail's own search
  assert.ok(seenByImap.commands.some((c) => /^EXAMINE "\[Gmail\]\/All Mail"/.test(c)));
  assert.ok(!seenByImap.commands.some((c) => /^SELECT|^STORE|^UID STORE|^EXPUNGE|^APPEND|^COPY|^MOVE/i.test(c)));
  assert.ok(!seenByImap.commands.some((c) => /FETCH .*BODY\[/i.test(c)), 'only BODY.PEEK');
  assert.ok(seenByImap.queries.some((q) => /-in:sent/.test(q) && /newer_than:\d+d/.test(q)));

  // a second import: nothing new (the same messages are seen)
  r = await alice.post('/api/gmail/sync', {});
  assert.equal(r.json.sync.replies.matched, 0);

  // disconnect: forgotten
  assert.equal((await alice.del('/api/gmail')).status, 200);
  assert.equal((await alice.get('/api/gmail')).json.connected, false);
});
