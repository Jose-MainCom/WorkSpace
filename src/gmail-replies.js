// Replies to applications, from the user's Gmail (read by gmail.js syncGmail): what kind of email it is, which queued
// job it is about, and how that job's status moves.
//
//   kind      offer | rejected | interview | assessment | received | viewed | other
//   status    received / viewed -> applied, assessment / interview -> interview, offer -> offer, rejected -> rejected;
//             never backwards (an "application received" doesn't undo an interview) and never past an offer.
//   trust     a status changes only when Gmail's own check says the sender's domain is real (DMARC pass, as for job
//             alerts); other emails are listed on the job, marked unverified, and change nothing.
//   privacy   only the sender, subject, date, kind and Gmail's short preview are kept; never the email's body. And
//             (2026-12-24 user request: "see the invite and interview link") the email's links to meeting,
//             scheduling and assessment services only (`replyLinks`: a fixed list of hosts) + a calendar invite's time.
// Pure functions: tested in test/gmail-replies.test.js without Gmail.

const ATS_SENDERS = [
  'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'hire.lever.co', 'ashbyhq.com', 'workable.com', 'workablemail.com',
  'smartrecruiters.com', 'myworkday.com', 'myworkdaysite.com', 'icims.com', 'jobvite.com', 'bamboohr.com', 'breezy.hr',
  'recruitee.com', 'teamtailor.com', 'teamtailor-mail.com', 'rippling.com', 'pinpointhq.com', 'applytojob.com',
  'jazzhr.com', 'successfactors.com', 'taleo.net', 'oraclecloud.com', 'paylocity.com', 'paycomonline.net', 'ultipro.com',
  'adp.com', 'dover.com', 'gem.com', 'wellfound.com', 'otta.com', 'welcometothejungle.com',
];
// The Gmail search for replies (dates are added by gmail.js). Job alerts are read separately.
export const REPLY_QUERY = `(subject:(application OR applying OR applied OR interview OR candidacy OR candidate OR "next steps" OR offer OR assessment OR "your interest" OR "thank you for applying") OR from:(${ATS_SENDERS.join(' OR ')}) OR (filename:ics (interview OR screening OR "intro call"))) -in:sent -in:drafts -in:chats`;

// ---------------------------------------------------------------- what kind of reply
const KIND_RULES = [
  ['offer', /\b(offer letter|job offer|pleased to (extend|offer)|(extend|extending|make|making) (you )?(an|a formal|a verbal) offer|offer of employment)\b/i],
  ['rejected', /\b(unfortunately|regret to (inform|let you know)|not (be )?(moving|move|proceed|proceeding) forward|decided (to|not to) (move|proceed|pursue|go) (forward )?(with )?(other|another|a different)|(decided|chosen) to pursue other|not (been )?selected|no longer (being )?(considered|under consideration)|position (has been|was) filled|will not be (moving|proceeding|progressing)|won'?t be (moving|proceeding)|other candidates (whose|who)|more closely (match|align)|not a (fit|match) at this time|unable to offer you|not to (proceed|progress|advance) with your)\b/i],
  ['assessment', /\b(assessment|coding (challenge|test|exercise|assignment)|take[- ]home|technical (test|exercise|challenge)|hackerrank|codility|codesignal|testgorilla|hirevue|karat|coderbyte|online test)\b/i],
  ['interview', /\b(interview|phone screen|screening call|intro(ductory)? call|schedule (a|some|your|the) (time|call|chat|conversation|meeting)|(set up|book|find) a (time|call|chat)|calendly\.com|goodtime\.io|cal\.com|your availability|available times|(would|we'd) (love|like) to (speak|chat|talk|meet|connect)|next (round|stage|step) (of|in) (the|our) (process|interview)|meet (with )?the (team|hiring manager))\b/i],
  ['received', /\b(thank(s| you) for (applying|your application|your interest|submitting)|application (has been |was |is )?(received|submitted|sent|complete)|we('ve| have) (received|got) your application|your application (to|for|with|at)|application confirmation|successfully (applied|submitted)|confirm(ing)? (receipt|that we received))\b/i],
  ['viewed', /\b(application was viewed|viewed your application|your application was seen)\b/i],
];
// "we'd like to interview" beats "thank you for applying" in the same email; a rejection beats a mention of interviews
const STATUS_FOR = { received: 'applied', viewed: 'applied', assessment: 'interview', interview: 'interview', offer: 'offer', rejected: 'rejected' };
export const REPLY_KINDS = ['offer', 'rejected', 'interview', 'assessment', 'received', 'viewed', 'other'];

/** The reply's text without the quoted email it answers ("On … wrote:", "Original Message"). */
function ownText(text) {
  const t = String(text || '');
  const cut = t.search(/\n\s*(on .{5,120} wrote:|-{2,}\s*original message|from:\s.+\n\s*sent:|>{1,})/i);
  return (cut > 0 ? t.slice(0, cut) : t).slice(0, 6000);
}

/** What kind of reply this is, from its subject and text. */
export function classifyReply({ subject = '', text = '' }) {
  const all = `${subject}\n${ownText(text)}`;
  for (const [kind, re] of KIND_RULES) if (re.test(all)) return kind;
  return 'other';
}

/** Plain text from an email's HTML (links and tags dropped, lines kept). */
export function htmlToText(html) {
  return String(html || '').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr|\/h\d)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- who sent it
const header = (msg, name) => (msg.payload?.headers || []).filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);
const inDomain = (host, d) => host === d || host.endsWith(`.${d}`);

/**
 * The sender: { name, address, domain, verified }. verified = Gmail's own Authentication-Results (the first one,
 * added by mx.google.com) says DMARC passed for the From domain.
 */
export function replySender(msg) {
  const from = header(msg, 'From')[0] || '';
  const address = (from.match(/<([^>]+)>/)?.[1] || from).trim().toLowerCase();
  const name = from.replace(/<[^>]*>/, '').replace(/^"|"$/g, '').trim() || address;
  const domain = address.split('@')[1] || '';
  const auth = header(msg, 'Authentication-Results')[0] || '';
  const m = /^\s*mx\.google\.com\s*;/i.test(auth) && auth.match(/\bdmarc=pass\b[^;]*?header\.from=([\w.-]+)/i);
  const verified = Boolean(m && domain && inDomain(domain, m[1].toLowerCase()));
  return { name: name.slice(0, 120), address: address.slice(0, 200), domain, verified };
}

// ---------------------------------------------------------------- the links worth keeping
// Where an interview happens, where to pick a time, where an assessment is taken: nothing else is kept from the body.
const LINK_HOSTS = [
  ['meeting', /(^|\.)(zoom\.us|zoomgov\.com|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|chime\.aws|bluejeans\.com)$/],
  ['schedule', /(^|\.)(calendly\.com|cal\.com|goodtime\.io|calendar\.app\.google|calendar\.google\.com|outlook\.office(365)?\.com|youcanbook\.me|savvycal\.com|chilipiper\.com|doodle\.com|prelude\.co|modernloop\.io|gem\.com|ashbyhq\.com|lever\.co|greenhouse\.io|myworkdayjobs\.com|myworkday\.com|icims\.com|smartrecruiters\.com|workable\.com)$/],
  ['assessment', /(^|\.)(hackerrank\.com|codility\.com|codesignal\.com|karat\.(com|io)|hirevue\.com|testgorilla\.com|coderbyte\.com|coderpad\.io|codinggame\.com|codingame\.com|qualified\.io|devskiller\.com|canditech\.io|vervoe\.com|criteriacorp\.com|harver\.com|pymetrics\.(ai|com)|mettl\.com|imocha\.io)$/],
];
// the hiring systems' own links only count when they point at scheduling / an interview / an assessment
const ATS_PATH = /schedul|interview|availability|calendar|book|assessment|test|invite|self[-_]?sched/i;
const ATS_HOST = /(^|\.)(ashbyhq\.com|lever\.co|greenhouse\.io|myworkdayjobs\.com|myworkday\.com|icims\.com|smartrecruiters\.com|workable\.com|gem\.com)$/;
const NOT_LINK = /unsubscribe|privacy|preferences|terms|support|help|\/download|app\.(apple|google)|play\.google|apps\.apple/i;

/** An email's meeting / scheduling / assessment links: [{ kind, url, host }] (≤ 3, https only, from LINK_HOSTS). */
export function replyLinks(html = '', calendar = '') {
  const out = [];
  const seen = new Set();
  const urls = [...String(html).matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1])
    .concat([...`${html} ${calendar}`.matchAll(/https:\/\/[^\s<>"')\]]+/g)].map((m) => m[0]));
  for (const raw of urls) {
    let u;
    try { u = new URL(raw.replace(/&amp;/g, '&')); } catch { continue; }
    if (u.protocol !== 'https:' || NOT_LINK.test(u.href)) continue;
    const host = u.hostname.toLowerCase();
    const hit = LINK_HOSTS.find(([, re]) => re.test(host));
    if (!hit || (ATS_HOST.test(host) && !ATS_PATH.test(u.pathname + u.search))) continue;
    const key = `${host}${u.pathname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: hit[0], url: u.href.slice(0, 500), host });
    if (out.length >= 3) break;
  }
  return out;
}

/** A calendar invite's start (text/calendar part's DTSTART) as an ISO time, or ''. */
export function inviteTime(ics = '') {
  const m = String(ics).replace(/\r?\n[ \t]/g, '').match(/^DTSTART(?:;[^:\n]*)?:(\d{8}T\d{6}Z?)/m);
  if (!m) return '';
  const d = m[1];
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}${d.endsWith('Z') ? 'Z' : ''}`;
  return Number.isNaN(Date.parse(iso)) ? '' : new Date(iso).toISOString();
}
const calendarOf = (payload) => {
  let ics = '';
  const walk = (p) => {
    if (!p || ics) return;
    if (/^(text\/calendar|application\/ics)/i.test(p.mimeType || '') && p.body?.data) ics = Buffer.from(p.body.data, 'base64url').toString('utf8');
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return ics;
};

/**
 * A Gmail API message as a reply: { id, at, kind, from, subject, snippet, verified, links, when, text } (text not to be
 * stored).
 */
export function readReply(msg, body = '') {
  const sender = replySender(msg);
  const subject = String(header(msg, 'Subject')[0] || '').slice(0, 300);
  const text = htmlToText(body);
  const ics = calendarOf(msg.payload);
  const links = replyLinks(body, ics);
  const when = inviteTime(ics);
  let kind = classifyReply({ subject, text });
  // a calendar invitation, or a link to book / join a call, with no other words for it: an interview
  if (kind === 'other' && (when || links.some((l) => l.kind !== 'assessment'))) kind = 'interview';
  else if (kind === 'other' && links.some((l) => l.kind === 'assessment')) kind = 'assessment';
  return {
    ...(links.length && { links }),
    ...(when && { when }),
    id: msg.id,
    at: msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : new Date().toISOString(),
    kind,
    from: sender.name, address: sender.address, domain: sender.domain, verified: sender.verified,
    subject,
    snippet: String(msg.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 300),
    text,
  };
}

// ---------------------------------------------------------------- which job it is about
const SUFFIX = /\b(inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|ag|sa|bv|technologies|technology|tech|labs|group|holdings|software|systems|solutions|the)\b\.?/g;
const normCo = (s) => String(s || '').toLowerCase().replace(/&amp;/g, '&').replace(/[’']/g, '').replace(SUFFIX, ' ').replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FILLER = new Set(['senior', 'sr', 'junior', 'jr', 'lead', 'staff', 'principal', 'remote', 'hybrid', 'the', 'and', 'for', 'with', 'of', 'to', 'in', 'at', 'us', 'usa', 'i', 'ii', 'iii', 'iv', 'level', 'full', 'time']);
const titleWords = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9#+.]+/g, ' ').split(' ').filter((w) => w.length > 1 && !FILLER.has(w));

const companies = new Map(); // company -> { company, re } (a run compares each reply with every queued job)
function companyOf(name) {
  let c = companies.get(name);
  if (!c) {
    const company = normCo(name);
    c = { company, re: company.length >= 2 ? new RegExp(`(^|[^a-z0-9])${esc(company)}([^a-z0-9]|$)`) : null };
    if (companies.size > 5000) companies.clear();
    companies.set(name, c);
  }
  return c;
}

/** How strongly a reply points at a job: 0 none; 3+ = the company is named where it counts. */
function score(reply, match, head, body) {
  const { company, re } = companyOf(String(match.job?.company || ''));
  if (!re) return 0;
  const ats = ATS_SENDERS.some((d) => inDomain(reply.domain || '', d));
  let s = 0;
  if (re.test(head)) s = 3;
  // in the text: enough when a hiring system sent it ("Thank you for applying to Acme" from Workday), else a hint
  else if (company.length >= 4 && re.test(body)) s = ats ? 3 : 2;
  // their own domain: careers@acme.com for "Acme"
  const slug = company.replace(/[^a-z0-9]/g, '');
  const base = (reply.domain || '').split('.').slice(-2, -1)[0] || '';
  if (slug.length >= 3 && !ats && (base === slug || (base.length >= 5 && slug.startsWith(base)))) s = Math.max(s, 3);
  if (!s) return 0;
  // the job's title named in the email
  const words = titleWords(match.job?.title);
  if (words.length && words.filter((w) => reply.hay.includes(` ${w} `)).length / words.length >= 0.75) s += 2;
  return s;
}

const ACTIVE = { applied: 3, interview: 3, offer: 2, rejected: 1, new: 0, skipped: 0 };
/** The queued job a reply is about: { match, score } or null (unsure: two different jobs score the same). */
export function findJobForReply(reply, matches) {
  const head = normCo(`${reply.from} ${reply.subject}`);
  const text = reply.text || reply.snippet || '';
  const body = normCo(text);
  const r = { ...reply, hay: ` ${`${reply.subject} ${text}`.toLowerCase().replace(/[^a-z0-9#+.]+/g, ' ')} ` };
  const ranked = matches.map((m) => ({ match: m, score: score(r, m, head, body) })).filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score || (ACTIVE[b.match.status] ?? 0) - (ACTIVE[a.match.status] ?? 0)
      || String(b.match.appliedAt || b.match.openedAt || b.match.createdAt || '').localeCompare(String(a.match.appliedAt || a.match.openedAt || a.match.createdAt || '')));
  if (!ranked.length) return null;
  const [best, second] = ranked;
  // the same company, two different jobs, nothing to tell them apart (no title in the email): ask the person
  if (second && second.score === best.score && best.score < 5 && (ACTIVE[second.match.status] ?? 0) === (ACTIVE[best.match.status] ?? 0)
    && second.match.job.title !== best.match.job.title) return null;
  return best;
}

// ---------------------------------------------------------------- what changes on the job
const ORDER = { new: 0, skipped: 1, applied: 2, interview: 3, offer: 4 };
/** The status after this reply ('' = unchanged). */
export function nextStatus(current, kind) {
  const target = STATUS_FOR[kind];
  if (!target || target === current || current === 'offer') return '';
  if (target === 'rejected') return ['new', 'applied', 'interview'].includes(current) ? 'rejected' : '';
  if (current === 'rejected') return ['interview', 'offer'].includes(target) ? target : ''; // a later stage of another round
  return (ORDER[target] ?? 0) > (ORDER[current] ?? 0) ? target : '';
}

export const MAX_REPLIES = 20;
/** The job's latest reply, for the lists: { at, kind, subject, verified, link?, when? } (link: the newest one any reply gave). */
function lastOf(replies) {
  const r = replies[0];
  const withLink = replies.find((x) => x.links?.length && x.kind !== 'rejected');
  const link = r.kind === 'rejected' ? null : (r.links?.[0] || withLink?.links?.[0] || null);
  const when = (r.when || withLink?.when) && r.kind !== 'rejected' ? r.when || withLink.when : '';
  return { at: r.at, kind: r.kind, subject: r.subject || '', verified: r.verified !== false, ...(link && { link }), ...(when && { when }) };
}
/**
 * The patch for a job after a reply: { replies, lastReply, status?, appliedAt?, statusBy? }, or null when this reply
 * is already on it. Only verified replies (or `trusted`: the person linked it themselves) change the status; older
 * replies than the last one don't either. `statusBy` remembers the status before, for unlinking.
 */
export function replyPatch(match, reply, { trusted = reply.verified } = {}) {
  const list = match.replies || [];
  if (list.some((r) => r.id === reply.id)) return null;
  const keep = {
    id: reply.id, at: reply.at, kind: reply.kind, from: reply.from, subject: reply.subject, snippet: reply.snippet, verified: reply.verified,
    ...(reply.links?.length && { links: reply.links }), ...(reply.when && { when: reply.when }),
  };
  const replies = [keep, ...list].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_REPLIES);
  const patch = { replies, lastReply: lastOf(replies) };
  const newest = replies[0].id === reply.id;
  const status = trusted && newest ? nextStatus(match.status, reply.kind) : '';
  if (status) {
    patch.status = status;
    patch.statusBy = { replyId: reply.id, kind: reply.kind, at: reply.at, from: match.status };
    if (!match.appliedAt && status !== 'rejected') patch.appliedAt = reply.at;
  }
  return patch;
}

/**
 * Take a reply off a job (a wrong match): { patch, reply }. The status goes back when this reply set it and nothing
 * changed it since.
 */
export function unlinkPatch(match, replyId) {
  const reply = (match.replies || []).find((r) => r.id === replyId);
  if (!reply) return null;
  const replies = match.replies.filter((r) => r.id !== replyId);
  const patch = { replies, lastReply: replies[0] ? lastOf(replies) : null };
  if (match.statusBy?.replyId === replyId && STATUS_FOR[reply.kind] === match.status) {
    patch.status = match.statusBy.from || 'applied';
    patch.statusBy = null;
  }
  return { patch, reply };
}

/** Numbers for the Track page: applications, responses (anything but an automatic "received"), interviews, offers. */
export function replyStats(matches) {
  const applied = matches.filter((m) => ['applied', 'interview', 'offer', 'rejected'].includes(m.status) || m.appliedAt);
  const answered = applied.filter((m) => (m.replies || []).some((r) => !['received', 'viewed', 'other'].includes(r.kind)));
  return {
    applied: applied.length,
    responded: answered.length,
    responseRate: applied.length ? Math.round((answered.length / applied.length) * 100) : null,
    interviews: matches.filter((m) => ['interview', 'offer'].includes(m.status)).length,
    offers: matches.filter((m) => m.status === 'offer').length,
    rejected: matches.filter((m) => m.status === 'rejected').length,
    withReplies: matches.filter((m) => m.replies?.length).length,
  };
}
