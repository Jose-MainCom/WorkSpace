// Replies to applications read from Gmail: kind, sender check, which job, status moves (src/gmail-replies.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyReply, replySender, readReply, findJobForReply, nextStatus, replyPatch, unlinkPatch, replyStats, htmlToText,
} from '../src/gmail-replies.js';

const PASS = (d) => `mx.google.com; dkim=pass header.i=@${d}; spf=pass smtp.mailfrom=${d}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${d}`;
const msg = (id, { from, subject, auth, body = '', snippet = '', at = '2026-12-10T10:00:00Z' }) => ({
  id, snippet, internalDate: String(Date.parse(at)),
  payload: { headers: [{ name: 'Authentication-Results', value: auth ?? PASS(from.match(/@([\w.-]+)/)[1]) }, { name: 'From', value: from }, { name: 'Subject', value: subject }] },
  body,
});
const reply = (m) => readReply(m, m.body);
const job = (id, company, title, status = 'applied', extra = {}) => ({ id, profileId: 'p1', status, job: { company, title }, ...extra });

test('what kind of reply: offer, rejection, interview, assessment, received, viewed, other', () => {
  const k = (subject, text = '') => classifyReply({ subject, text });
  assert.equal(k('Thank you for applying to Acme!'), 'received');
  assert.equal(k('Your application to Senior Engineer at Acme', 'We have received your application and will review it.'), 'received');
  assert.equal(k('Acme application update', 'Unfortunately, we have decided to move forward with other candidates whose experience more closely matches.'), 'rejected');
  assert.equal(k('Update on your application', 'After careful consideration we will not be moving forward with your application.'), 'rejected');
  assert.equal(k('Next steps with Acme', 'We would love to chat! Please pick a time for a phone screen: https://calendly.com/acme/30min'), 'interview');
  assert.equal(k('Interview invitation – Backend Engineer'), 'interview');
  assert.equal(k('Acme coding challenge', 'Please complete this HackerRank assessment within 5 days.'), 'assessment');
  assert.equal(k('Offer letter', 'We are pleased to extend an offer of employment.'), 'offer');
  assert.equal(k('Your application was viewed by Acme'), 'viewed');
  assert.equal(k('Acme newsletter: our December product update'), 'other');
  // a rejection mentioning interviews is still a rejection; an invitation after "thanks for applying" is an interview
  assert.equal(k('Your interview with Acme', 'Thank you for interviewing. Unfortunately we will not be proceeding.'), 'rejected');
  assert.equal(k('Thank you for applying', 'Thank you for applying! We would like to schedule a call with the hiring manager.'), 'interview');
  // the quoted email it answers doesn't count
  assert.equal(k('Re: question', 'Sure, Tuesday works.\n\nOn Mon, Dec 8, 2026 at 9:00 AM Recruiter <r@acme.com> wrote:\n> Unfortunately we filled the role'), 'other');
});

test('the sender counts only when Gmail checked it (DMARC pass for the From domain)', () => {
  const ok = replySender(msg('a', { from: 'Acme Recruiting <no-reply@us.greenhouse-mail.io>', subject: 'x' }));
  assert.deepEqual(ok, { name: 'Acme Recruiting', address: 'no-reply@us.greenhouse-mail.io', domain: 'us.greenhouse-mail.io', verified: true });
  assert.equal(replySender(msg('b', { from: 'Acme <jobs@acme.com>', subject: 'x', auth: 'mx.google.com; dmarc=fail header.from=acme.com' })).verified, false);
  assert.equal(replySender(msg('c', { from: 'Acme <jobs@acme.com>', subject: 'x', auth: 'evil.example; dmarc=pass header.from=acme.com' })).verified, false);
  assert.equal(replySender(msg('d', { from: 'Acme <jobs@acme.com>', subject: 'x', auth: PASS('other.com') })).verified, false);
});

test('readReply keeps the short preview, not the body; HTML becomes text for matching', () => {
  const r = reply(msg('m1', { from: 'Acme <jobs@acme.com>', subject: 'Thanks for applying', snippet: 'We got it &amp; will be in touch', body: '<p>Hi Ann,</p><p>Thank you for your application to <b>Acme</b>.</p>', at: '2026-12-11T08:00:00Z' }));
  assert.deepEqual([r.id, r.kind, r.verified, r.snippet, r.at], ['m1', 'received', true, 'We got it & will be in touch', '2026-12-11T08:00:00.000Z']);
  assert.match(r.text, /Thank you for your application to Acme/);
  assert.equal(htmlToText('<style>p{}</style><div>a</div><div>b&nbsp;c</div>'), 'a\nb c');
});

test('which job: the company named in the sender or subject, its own domain, or the body; the title settles ties', () => {
  const queue = [
    job('j1', 'Acme Inc.', 'Senior Backend Engineer'),
    job('j2', 'Acme Inc.', 'Frontend Engineer', 'saved'),
    job('j3', 'Globex Corporation', 'Platform Engineer'),
    job('j4', 'Lumen Retail', 'React Developer', 'new'),
    job('j5', 'AI', 'Engineer'), // too short a name to find in text
  ];
  const find = (m) => findJobForReply(reply(m), queue)?.match.id ?? null;
  // ATS sender, company in the display name; the applied one beats the saved one
  assert.equal(find(msg('a', { from: 'Acme Hiring Team <no-reply@greenhouse.io>', subject: 'Thank you for applying' })), 'j1');
  // their own domain (globex.com for "Globex Corporation"), nothing in the subject
  assert.equal(find(msg('b', { from: 'Jane Smith <jane@globex.com>', subject: 'Quick chat?' })), 'j3');
  // named only in the body
  assert.equal(find(msg('c', { from: 'Recruiting <no-reply@lever.co>', subject: 'Your application', body: 'Thank you for applying to Lumen Retail.' })), 'j4');
  // two Acme jobs, both applied: the title in the email decides; without it nobody can tell
  const both = [job('x1', 'Acme', 'Senior Backend Engineer'), job('x2', 'Acme', 'Frontend Engineer')];
  assert.equal(findJobForReply(reply(msg('d', { from: 'Acme <jobs@acme.com>', subject: 'Your application for Frontend Engineer' })), both).match.id, 'x2');
  assert.equal(findJobForReply(reply(msg('e', { from: 'Acme <jobs@acme.com>', subject: 'Your application' })), both), null);
  // no company named: nothing
  assert.equal(find(msg('f', { from: 'Careers <no-reply@myworkday.com>', subject: 'Thank you for applying', body: 'We received your application.' })), null);
  // "Acme" inside another word is not Acme
  assert.equal(findJobForReply(reply(msg('g', { from: 'Acmeplex <hr@acmeplex.io>', subject: 'Interview' })), [job('y', 'Acme', 'Dev')]), null);
});

test('status moves forward only; an offer is never undone; a rejection closes any open application', () => {
  assert.equal(nextStatus('new', 'received'), 'applied');
  assert.equal(nextStatus('saved', 'viewed'), 'applied');
  assert.equal(nextStatus('applied', 'received'), '');
  assert.equal(nextStatus('interview', 'received'), '', 'never backwards');
  assert.equal(nextStatus('applied', 'assessment'), 'interview');
  assert.equal(nextStatus('interview', 'offer'), 'offer');
  assert.equal(nextStatus('interview', 'rejected'), 'rejected');
  assert.equal(nextStatus('offer', 'rejected'), '');
  assert.equal(nextStatus('rejected', 'interview'), 'interview', 'a new round');
  assert.equal(nextStatus('applied', 'other'), '');
});

test('replyPatch: kept on the job, status moved only when Gmail verified the sender; unlink puts it back', () => {
  const m = job('j1', 'Acme', 'Backend Engineer', 'saved');
  const r1 = reply(msg('r1', { from: 'Acme <jobs@acme.com>', subject: 'Thanks for applying', at: '2026-12-10T10:00:00Z' }));
  let p = replyPatch(m, r1);
  assert.deepEqual([p.status, p.appliedAt, p.replies.length, p.lastReply.kind, p.statusBy.from], ['applied', '2026-12-10T10:00:00.000Z', 1, 'received', 'saved']);
  assert.equal(p.replies[0].text, undefined, 'the body is never stored');
  const m2 = { ...m, ...p };
  assert.equal(replyPatch(m2, r1), null, 'the same email twice: nothing');

  const fake = reply(msg('r2', { from: 'Acme <jobs@acme.com>', subject: 'Interview invitation', auth: 'mx.google.com; dmarc=fail header.from=acme.com', at: '2026-12-12T10:00:00Z' }));
  p = replyPatch(m2, fake);
  assert.equal(p.status, undefined, 'unverified: listed, status unchanged');
  assert.equal(p.replies[0].verified, false);
  assert.equal(replyPatch(m2, fake, { trusted: true }).status, 'interview', 'the person linked it themselves');

  // an older email arriving late doesn't move the status
  const late = reply(msg('r0', { from: 'Acme <jobs@acme.com>', subject: 'Interview invitation', at: '2026-12-01T10:00:00Z' }));
  assert.equal(replyPatch(m2, late).status, undefined);

  const rej = reply(msg('r3', { from: 'Acme <jobs@acme.com>', subject: 'Update', body: 'Unfortunately we will not be moving forward.', at: '2026-12-13T10:00:00Z' }));
  const m3 = { ...m2, ...replyPatch(m2, rej) };
  assert.equal(m3.status, 'rejected');
  const u = unlinkPatch(m3, 'r3');
  assert.deepEqual([u.patch.status, u.patch.replies.map((x) => x.id), u.reply.id], ['applied', ['r1'], 'r3']);
  assert.equal(unlinkPatch(m3, 'nope'), null);
  // the person moved it by hand since: unlinking leaves the status alone
  assert.equal(unlinkPatch({ ...m3, status: 'interview', statusBy: null }, 'r3').patch.status, undefined);
});

test('replyStats: response rate counts answers, not automatic confirmations', () => {
  const s = replyStats([
    job('a', 'A', 't', 'applied', { replies: [{ kind: 'received' }] }),
    job('b', 'B', 't', 'interview', { replies: [{ kind: 'interview' }] }),
    job('c', 'C', 't', 'rejected', { replies: [{ kind: 'rejected' }] }),
    job('d', 'D', 't', 'applied'),
    job('e', 'E', 't', 'new'),
  ]);
  assert.deepEqual([s.applied, s.responded, s.responseRate, s.interviews, s.rejected], [4, 2, 50, 1, 1]);
});
