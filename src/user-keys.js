// Job-search API keys a customer adds in Settings → Gmail & account: their own SerpApi, Adzuna, Brave,
// Active Jobs DB, Jooble and Apify keys (sources/key-apis.js), plus keys for Tailor's AI services (tailor.js, ai-providers.js: Claude, Gemini,
// Groq, OpenRouter, ChatGPT, Grok, Mistral, DeepSeek) (the same ones the server can have in .env). Their searches and their
// profiles' autopilot runs use their own keys first (their credits, not the service's), then the server's.
//
// Stored on the user record, sealed (auth.js seal: AES-256-GCM, key from the session secret). The API never
// sends a key back: only whether it is set and its last 4 characters.
//
// Search options carry the keys (and a usage recorder) under Symbols (sources/keys.js), so they never end up
// in JSON (the search response echoes its options as `filters`) or in cache keys.
//
// Free credits left, per service:
//   SerpApi  its Account API (free, not counted): searches left this month. Read when Settings opens (cached 10 min).
//   Brave    X-RateLimit-Remaining / -Limit headers (2nd value = month), only on plans with a monthly quota.
//   Groq     x-ratelimit-remaining-requests / -limit-requests headers: requests left today.
//   OpenRouter its key API (free), checked by "Test": free-model requests left today when it says.
//   Active Jobs DB  x-api-jobs-remaining / -limit headers: jobs left (each job returned costs one).
//   Apify    its limits API (free): dollars of credit left this month. Read when Settings opens (cached 10 min).
//   Adzuna, Jooble don't report it: we show how many requests this service made with the key.

import { seal, unseal } from './auth.js';
import { getDb } from './store.js';
import { getJson } from './sources/http.js';
import { UserError } from './options.js';
import { KEYS, USAGE } from './sources/keys.js';
import { AI_PROVIDERS } from './ai-providers.js';
import { apifyActors } from './sources/key-apis.js';

export { KEYS, apiKey, isOwnKey, ownKeyNames, adzunaCreds } from './sources/keys.js';

/** The services a customer can add a key for, in the order Settings lists them. */
// `retired` (2026-12-22 user request: "remove SerpApi, Adzuna, Brave Search, Active Jobs, Jooble" from Settings →
// Gmail & account → Job search): no longer offered there. A key a customer saved earlier still works and its row still
// shows (so it can be removed); the server's own keys (.env) are untouched.
export const USER_KEY_SERVICES = {
  serpapi: {
    retired: true,
    label: 'SerpApi', fields: { key: 'SERPAPI_KEY' }, quota: 'account', url: 'https://serpapi.com',
    adds: 'Google for Jobs listings with Indeed and ZipRecruiter apply links, plus Google web results (Wider and Deep searches)',
    free: '250 free searches every month',
  },
  adzuna: {
    retired: true,
    label: 'Adzuna', fields: { appId: 'ADZUNA_APP_ID', appKey: 'ADZUNA_APP_KEY' }, quota: 'none', url: 'https://developer.adzuna.com/signup',
    adds: 'More jobs, including onsite and hybrid ones, often with salaries',
    free: 'free developer key (Dashboard → API Access Details)',
  },
  brave: {
    retired: true,
    label: 'Brave Search', fields: { key: 'BRAVE_API_KEY' }, quota: 'headers', url: 'https://brave.com/search/api/',
    adds: 'Google-like web results from LinkedIn, Indeed, ZipRecruiter and company career pages (Wider and Deep searches)',
    free: 'about $5 of free credit a month, ~1,000 searches (card required)',
  },
  fantastic: {
    retired: true,
    label: 'Active Jobs DB (Fantastic.jobs)', fields: { key: 'FANTASTIC_JOBS_API_KEY' }, quota: 'headers', url: 'https://fantastic.jobs/api',
    adds: 'New jobs from company career sites and hiring systems (Workday, Greenhouse, Lever and 70 more): many 🤖 forms to auto-apply',
    free: '14-day free trial, no card: 500 jobs, 100 requests (each search uses 1 request and up to 50 jobs); then from $45 a month',
  },
  jooble: {
    retired: true,
    label: 'Jooble', fields: { key: 'JOOBLE_API_KEY' }, quota: 'none', url: 'https://jooble.org/api/about',
    adds: 'US jobs Jooble gathers from thousands of job sites and company pages (links open on Jooble)',
    free: 'free key (request form, emailed): 100 requests a day',
  },
  apify: {
    label: 'Apify', fields: { key: 'APIFY_TOKEN' }, quota: 'account', url: 'https://console.apify.com/settings/integrations',
    adds: 'LinkedIn, Indeed and Glassdoor jobs through Apify actors (LinkedIn: fantastic-jobs, cheap_scraper, worldunboxer, johnvc, valig, curious_coder, bebity; outside LinkedIn: borderline (Indeed), valig (Glassdoor); pick them on "Search now"; the same job from several of them counts once), with the employer\'s own apply link when the listing has one (marked "LinkedIn → company link" / "Indeed → company link"); LinkedIn jobs without one get their job page read for it (johnvc, about $0.01 per 1,000), Glassdoor jobs are looked up on the company\'s board',
    free: 'free plan: $5 of credit every month, no card (each search runs every actor for up to 50 jobs: about $0.50, most of it the Indeed actor at $5 per 1,000)',
  },
  // Tailor (AI): one key per AI service, listed on the Tailor page (ai-providers.js)
  ...Object.fromEntries(Object.entries(AI_PROVIDERS).filter(([, p]) => !p.serverOnly).map(([id, p]) => [id, {
    label: p.label, fields: { key: p.env }, quota: id === 'groq' ? 'headers' : 'none', url: p.url, group: 'tailor',
    ...(p.listed && { listed: true }),
    adds: p.listed
      ? 'AI for Tailor (pick it in Settings → Tailor (AI)): reads job descriptions, writes cover letters, tailors resumes and answers form questions, with Claude, GPT, Gemini… models through one key'
      : `Tailor: reads job descriptions, fills in the job fields, writes a cover letter and tailors the resume for each job`,
    free: p.free,
  }])),
};
const ALL_FIELDS = Object.entries(USER_KEY_SERVICES)
  .flatMap(([service, s]) => Object.entries(s.fields).map(([field, env]) => ({ service, field, env })));
const SERVICE_OF = Object.fromEntries(ALL_FIELDS.map((f) => [f.env, f.service]));
const FIELD_LABEL = { appId: 'App ID', appKey: 'App Key', key: 'API key', email: 'Email the key was sent to' };

/** The customer's keys, readable: { SERPAPI_KEY: '...', ... } (unreadable ones left out). */
export function userKeys(user) {
  const out = {};
  for (const { env } of ALL_FIELDS) {
    const v = user?.apiKeys?.[env] ? unseal(user.apiKeys[env]) : null;
    if (v) out[env] = v;
  }
  return out;
}

/** Attach a user's keys (and the usage recorder) to search options; returns the same object. */
export function withUserKeys(opts, user) {
  const keys = userKeys(user);
  delete opts[KEYS];
  delete opts[USAGE];
  if (Object.keys(keys).length) {
    opts[KEYS] = keys;
    opts[USAGE] = (env, headers, status) => recordUse(user.id, SERVICE_OF[env], headers, status);
  }
  return opts;
}

// ---------------------------------------------------------------- usage and quota

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const listAt = (v, i) => num(String(v ?? '').split(',')[i]?.trim());

/** The quota a response's headers report, or null. */
export function quotaFromHeaders(service, headers) {
  const h = (k) => headers?.get?.(k) ?? null;
  if (service === 'fantastic') {
    // jobs left (each job returned costs one; requests run out much later)
    const remaining = num(h('x-api-jobs-remaining'));
    const limit = num(h('x-api-jobs-limit'));
    return remaining == null ? null : { remaining, limit, unit: 'jobs' };
  }
  if (service === 'groq') {
    const remaining = num(h('x-ratelimit-remaining-requests'));
    const limit = num(h('x-ratelimit-limit-requests'));
    return remaining == null ? null : { remaining, limit, period: 'day' };
  }
  if (service === 'brave') {
    // "per-second, per-month": a monthly limit of 0 means the plan has no monthly quota (pay as you go).
    const limit = listAt(h('x-ratelimit-limit'), 1);
    const remaining = listAt(h('x-ratelimit-remaining'), 1);
    return limit && remaining != null ? { remaining, limit, period: 'month' } : null;
  }
  return null;
}

/** One request made with a customer's own key: count it, and keep the quota its headers report. */
export function recordUse(userId, service, headers, status) {
  if (!service) return;
  const { users } = getDb();
  const u = users.get(userId);
  if (!u) return;
  const now = new Date().toISOString();
  const cur = { calls: 0, since: now, ...(u.apiUsage?.[service] || {}) };
  if (status < 400) { cur.calls += 1; cur.lastUsedAt = now; }
  const q = quotaFromHeaders(service, headers);
  if (q) cur.quota = { ...q, at: now, from: 'headers' };
  if (status === 429 || status === 402) cur.exhaustedAt = now; else if (status < 400) delete cur.exhaustedAt;
  if (status === 401 || status === 403) cur.refusedAt = now; else if (status < 400) delete cur.refusedAt;
  users.update(userId, { apiUsage: { ...(u.apiUsage || {}), [service]: cur } });
}

/** SerpApi's free Account API: searches left this month (doesn't use a search). */
async function serpapiAccount(key) {
  const d = await getJson(`https://serpapi.com/account.json?${new URLSearchParams({ api_key: key })}`, { timeoutMs: 8000, retries: 0 });
  const remaining = num(d.total_searches_left ?? d.plan_searches_left);
  return {
    remaining,
    limit: num(d.searches_per_month),
    used: num(d.this_month_usage),
    period: 'month',
  };
}

/** Apify's limits API (free): this month's usage and its cap, in US dollars. */
async function apifyLimits(token) {
  const d = (await getJson('https://api.apify.com/v2/users/me/limits', { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 8000, retries: 0 }))?.data || {};
  const limit = num(d.limits?.maxMonthlyUsageUsd);
  const used = num(d.current?.monthlyUsageUsd);
  return {
    remaining: limit == null || used == null ? null : Math.max(0, Math.round((limit - used) * 100) / 100),
    limit,
    used,
    unit: 'USD',
    period: 'month',
  };
}

const QUOTA_FRESH_MS = 10 * 60_000;
const ACCOUNT_QUOTAS = { serpapi: ['SERPAPI_KEY', serpapiAccount], apify: ['APIFY_TOKEN', apifyLimits] };
/** Settings opened: refresh the SerpApi / Apify counts when older than 10 minutes (free). Never throws. */
export async function refreshQuotas(user) {
  const keys = userKeys(user);
  for (const [service, [env, read]] of Object.entries(ACCOUNT_QUOTAS)) {
    const at = user.apiUsage?.[service]?.quota?.at;
    if (!keys[env] || (at && Date.now() - Date.parse(at) < QUOTA_FRESH_MS)) continue;
    try {
      const q = await read(keys[env]);
      if (q.remaining != null) user = setQuota(user.id, service, q);
    } catch { /* keep what was shown */ }
  }
  return user;
}
function setQuota(userId, service, q) {
  const { users } = getDb();
  const u = users.get(userId);
  const cur = { calls: 0, since: new Date().toISOString(), ...(u.apiUsage?.[service] || {}) };
  cur.quota = { ...q, at: new Date().toISOString(), from: 'account' };
  if (q.remaining > 0) delete cur.exhaustedAt;
  delete cur.refusedAt;
  return users.update(userId, { apiUsage: { ...(u.apiUsage || {}), [service]: cur } });
}

// ---------------------------------------------------------------- view and save

const last4 = (s) => (s.length > 8 ? s.slice(-4) : '');

/** What Settings shows, one entry per service in list order. */
export function keysView(user) {
  const keys = userKeys(user);
  const view = {};
  for (const [service, s] of Object.entries(USER_KEY_SERVICES)) {
    const envs = Object.values(s.fields);
    const stored = envs.filter((e) => user?.apiKeys?.[e]);
    const readable = envs.filter((e) => keys[e]);
    const set = readable.length === envs.length;
    const u = user?.apiUsage?.[service];
    view[service] = {
      label: s.label, adds: s.adds, free: s.free, url: s.url, reports: s.quota, group: s.group || 'search', ...(s.listed && { listed: true }), ...(s.retired && { retired: true }),
      fields: Object.fromEntries(Object.entries(s.fields).map(([f]) => [f, FIELD_LABEL[f] || f])),
      set,
      // stored but can't be decrypted any more (the session secret changed): has to be entered again
      unreadable: stored.length > readable.length,
      hint: Object.fromEntries(Object.entries(s.fields).filter(([, e]) => keys[e]).map(([f, e]) => [f, last4(keys[e])])),
      server: envs.every((e) => process.env[e]),
      updatedAt: user?.apiKeys?.updatedAt?.[service] || null,
      usage: set && u ? {
        calls: u.calls || 0, since: u.since, lastUsedAt: u.lastUsedAt || null,
        quota: u.quota || null, exhaustedAt: u.exhaustedAt || null, refusedAt: u.refusedAt || null,
      } : null,
    };
  }
  return view;
}

// People paste "SERPAPI_KEY=abc", quotes, or a trailing space: keep just the key.
function clean(v) {
  const s = String(v ?? '').trim().replace(/^[A-Z][A-Z0-9_]*\s*[=:]\s*/, '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  if (s && !/^[\x21-\x7e]{4,200}$/.test(s)) throw new UserError('That doesn\'t look like an API key: paste just the key (letters and numbers, no spaces).');
  return s;
}

/**
 * Save keys from Settings. Body: { serpapi: { key }, adzuna: { appId, appKey }, ... }. A field left out is kept,
 * an empty one is removed. Services with two fields need both or neither. A changed key starts its usage count
 * again. Returns the updated user.
 */
export function saveKeys(user, body = {}) {
  if (!body || typeof body !== 'object') throw new UserError('Send the keys as JSON.');
  const next = { ...(user.apiKeys || {}) };
  const updated = { ...(next.updatedAt || {}) };
  const usage = { ...(user.apiUsage || {}) };
  for (const [service, s] of Object.entries(USER_KEY_SERVICES)) {
    const input = body[service];
    if (input == null) continue;
    if (typeof input !== 'object') throw new UserError(`Send ${s.label} as an object.`);
    let changed = false;
    for (const [field, env] of Object.entries(s.fields)) {
      if (input[field] === undefined) continue;
      const v = clean(input[field]);
      if (v && field === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new UserError(`Enter the email address your ${s.label} key was sent to.`);
      if (v) next[env] = seal(v); else delete next[env];
      changed = true;
    }
    const envs = Object.values(s.fields);
    const have = envs.filter((e) => next[e]).length;
    if (have && have < envs.length) throw new UserError(`Enter both the ${s.label} ${Object.keys(s.fields).map((f) => FIELD_LABEL[f]).join(' and the ')}.`);
    if (changed) {
      updated[service] = new Date().toISOString();
      delete usage[service];
    }
  }
  next.updatedAt = updated;
  return getDb().users.update(user.id, { apiKeys: next, apiUsage: usage });
}

/**
 * Check a saved key with one small request and refresh what's left where the service says.
 * SerpApi, Apify: their account APIs (free). Brave: one search (uses 1 credit). Adzuna: one job.
 * Returns { ok: true, note } or throws UserError with what went wrong.
 */
export async function testKey(user, service) {
  const s = USER_KEY_SERVICES[service];
  if (!s) throw new UserError('Unknown service.');
  const keys = userKeys(user);
  if (!Object.values(s.fields).every((e) => keys[e])) throw new UserError(`Save a ${s.label} key first.`);
  const key = keys[Object.values(s.fields)[0]];
  const http = { timeoutMs: 15000, retries: 0, onHeaders: (h, status) => recordUse(user.id, service, h, status) };
  const why = (e) => {
    if (e.status === 401 || e.status === 403) return `${s.label} refused this key (HTTP ${e.status}). Check that you copied all of it.`;
    if (e.status === 429 || e.status === 402) return `${s.label} says too many requests, or the free credits are used up (HTTP ${e.status}).`;
    return `${s.label} could not be reached: ${e.message}`;
  };
  try {
    if (service === 'serpapi') {
      const q = await serpapiAccount(key);
      setQuota(user.id, 'serpapi', q);
      return { ok: true, note: `SerpApi works: ${q.remaining ?? '?'} of ${q.limit ?? '?'} searches left this month (this check is free).` };
    }
    if (service === 'brave') {
      await getJson(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: 'software engineer jobs', count: '1' })}`, {
        headers: { 'X-Subscription-Token': key }, ...http,
      });
      return { ok: true, note: 'Brave Search works (this check used 1 search).' };
    }
    if (service === 'adzuna') {
      const qs = new URLSearchParams({ app_id: keys.ADZUNA_APP_ID, app_key: keys.ADZUNA_APP_KEY, what: 'developer', results_per_page: '1', 'content-type': 'application/json' });
      const d = await getJson(`https://api.adzuna.com/v1/api/jobs/us/search/1?${qs}`, http);
      return { ok: true, note: `Adzuna works (${Number(d.count || 0).toLocaleString('en-US')} US developer jobs listed).` };
    }
    if (service === 'fantastic') {
      // 1 request and at most 1 job credit
      await getJson(`https://data.fantastic.jobs/v1/active-ats?${new URLSearchParams({ time_frame: '24h', limit: '1', title: 'developer' })}`, {
        headers: { Authorization: `Bearer ${key}` }, ...http,
      });
      const q = getDb().users.get(user.id).apiUsage?.fantastic?.quota;
      return { ok: true, note: `Active Jobs DB works${q ? `: ${q.remaining.toLocaleString('en-US')} of ${q.limit != null ? q.limit.toLocaleString('en-US') : '?'} jobs left` : ''} (this check used 1 request and up to 1 job).` };
    }
    if (service === 'jooble') {
      const d = await getJson(`https://jooble.org/api/${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, hide: key,
        body: JSON.stringify({ keywords: 'developer', location: 'United States', page: 1, ResultOnPage: 1 }), ...http,
      });
      return { ok: true, note: `Jooble works (${Number(d.totalCount || 0).toLocaleString('en-US')} US "developer" jobs; this check used 1 of your 100 requests today).` };
    }
    if (service === 'apify') {
      // free: the account's limits, no actor run
      const q = await apifyLimits(key);
      if (q.remaining != null) setQuota(user.id, 'apify', q);
      const { error } = apifyActors();
      return { ok: true, note: `Apify works${q.remaining != null ? `: $${q.remaining.toFixed(2)} of $${q.limit.toFixed(2)} credit left this month` : ''} (this check is free; each search runs the LinkedIn and Indeed actors for up to 50 jobs each, about $0.50).${error ? ` Note: ${error}.` : ''}` };
    }
    if (service === 'anthropic') {
      // The Models API lists the models this key can use and costs nothing.
      const d = await getJson('https://api.anthropic.com/v1/models?limit=5', {
        headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' }, timeoutMs: 15000, retries: 0,
      });
      return { ok: true, note: `Claude works (${(d.data || []).length ? 'the key can use the API' : 'key accepted'}; this check is free).` };
    }
    if (service === 'openrouter') {
      // Its key API is free and says how much of the free daily allowance is left (when it reports it).
      const d = (await getJson('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` }, timeoutMs: 15000, retries: 0 }))?.data || {};
      const f = d.free_model_daily_requests || d.rate_limit_free || null;
      const remaining = num(f?.remaining);
      if (remaining != null) setQuota(user.id, 'openrouter', { remaining, limit: num(f.limit), used: num(f.used), period: 'day' });
      const tier = d.is_free_tier ? ' Free tier: about 50 requests a day to ":free" models (1,000 after buying $10 of credits).' : '';
      return { ok: true, note: `OpenRouter works${remaining != null ? `: ${remaining} free-model requests left today` : ''} (this check is free).${tier}` };
    }
    if (AI_PROVIDERS[service]) {
      // The others list their models with the key: free, and proves the key works.
      const d = await getJson(`${AI_PROVIDERS[service].base}/models`, { headers: { Authorization: `Bearer ${key}` }, timeoutMs: 15000, retries: 0 });
      const n = (d?.data || d?.models || []).length;
      return { ok: true, note: `${s.label} works (${n ? `${n} models available` : 'key accepted'}; this check is free).` };
    }
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(why(e));
  }
  throw new UserError('Unknown service.');
}
