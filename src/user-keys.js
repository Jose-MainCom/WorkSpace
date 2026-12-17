// Search API keys a customer adds in Settings → Gmail & account: their own free Serper key (Google results
// from LinkedIn, Indeed, ZipRecruiter and career sites, used by Wider/Deep searches) and Adzuna key.
// They are used for that customer's searches and their profiles' autopilot runs, before the server's own keys
// (so the customer's credits are spent, not the service's). Without one, the server's key (if any) is used.
//
// Stored on the user record, sealed (auth.js seal: AES-256-GCM, key from the session secret). The API never
// sends a key back: only whether it is set and its last 4 characters.
//
// Search options carry the keys under a Symbol (sources/keys.js), so they never end up in JSON (the search
// response echoes its options as `filters`) or in cache keys.

import { seal, unseal } from './auth.js';
import { getDb } from './store.js';
import { getJson } from './sources/http.js';
import { UserError } from './options.js';
import { KEYS } from './sources/keys.js';

export { KEYS, apiKey, isOwnKey, ownKeyNames, adzunaCreds } from './sources/keys.js';

/** What a customer can add: service -> the env names its fields stand in for. */
export const USER_KEY_SERVICES = {
  serper: { label: 'Serper', fields: { key: 'SERPER_API_KEY' } },
  adzuna: { label: 'Adzuna', fields: { appId: 'ADZUNA_APP_ID', appKey: 'ADZUNA_APP_KEY' } },
};
const ALL_FIELDS = Object.entries(USER_KEY_SERVICES)
  .flatMap(([service, s]) => Object.entries(s.fields).map(([field, env]) => ({ service, field, env })));

/** The customer's keys, readable: { SERPER_API_KEY: '...', ... } (unreadable ones left out). */
export function userKeys(user) {
  const out = {};
  for (const { env } of ALL_FIELDS) {
    const v = user?.apiKeys?.[env] ? unseal(user.apiKeys[env]) : null;
    if (v) out[env] = v;
  }
  return out;
}

/** Attach a user's keys to search options (returns the same object). */
export function withUserKeys(opts, user) {
  const keys = userKeys(user);
  if (Object.keys(keys).length) opts[KEYS] = keys;
  else delete opts[KEYS];
  return opts;
}

const last4 = (s) => (s.length > 8 ? s.slice(-4) : '');

/** What Settings shows: per service, whether it is set (and the last 4 characters), and whether the server has one. */
export function keysView(user) {
  const keys = userKeys(user);
  const view = {};
  for (const [service, s] of Object.entries(USER_KEY_SERVICES)) {
    const envs = Object.values(s.fields);
    const stored = envs.filter((e) => user?.apiKeys?.[e]);
    const readable = envs.filter((e) => keys[e]);
    view[service] = {
      set: readable.length === envs.length,
      // stored but can't be decrypted any more (the session secret changed): has to be entered again
      unreadable: stored.length > readable.length,
      hint: Object.fromEntries(Object.entries(s.fields).filter(([, e]) => keys[e]).map(([f, e]) => [f, last4(keys[e])])),
      server: envs.every((e) => process.env[e]),
      updatedAt: user?.apiKeys?.updatedAt?.[service] || null,
    };
  }
  return view;
}

// People paste "SERPER_API_KEY=abc", quotes, or a trailing space: keep just the key.
function clean(v) {
  let s = String(v ?? '').trim().replace(/^[A-Z][A-Z0-9_]*\s*[=:]\s*/, '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  if (s && !/^[\x21-\x7e]{4,200}$/.test(s)) throw new UserError('That doesn\'t look like an API key: paste just the key (letters and numbers, no spaces).');
  return s;
}

/**
 * Save keys from Settings. Body: { serper: { key }, adzuna: { appId, appKey } }. A field left out is kept,
 * an empty one is removed. Adzuna needs both or neither. Returns the updated user.
 */
export function saveKeys(user, body = {}) {
  if (!body || typeof body !== 'object') throw new UserError('Send the keys as JSON.');
  const next = { ...(user.apiKeys || {}) };
  const updated = { ...(next.updatedAt || {}) };
  for (const [service, s] of Object.entries(USER_KEY_SERVICES)) {
    const input = body[service];
    if (input == null) continue;
    if (typeof input !== 'object') throw new UserError(`Send ${s.label} as an object.`);
    let changed = false;
    for (const [field, env] of Object.entries(s.fields)) {
      if (input[field] === undefined) continue;
      const v = clean(input[field]);
      if (v) next[env] = seal(v); else delete next[env];
      changed = true;
    }
    if (changed) updated[service] = new Date().toISOString();
    const envs = Object.values(s.fields);
    const have = envs.filter((e) => next[e]).length;
    if (have && have < envs.length) throw new UserError(`Enter both the ${s.label} ${Object.keys(s.fields).map(label).join(' and the ')}.`);
  }
  next.updatedAt = updated;
  return getDb().users.update(user.id, { apiKeys: next });
}
const label = (field) => ({ appId: 'App ID', appKey: 'App Key', key: 'API key' }[field] || field);

/**
 * Check a saved key with one small request. Serper: one search (1 of the free credits); Adzuna: one job.
 * Returns { ok: true, note } or throws UserError with what went wrong.
 */
export async function testKey(user, service) {
  const keys = userKeys(user);
  const why = (e, site) => {
    if (e.status === 401 || e.status === 403) return `${site} refused this key (HTTP ${e.status}). Check that you copied all of it.`;
    if (e.status === 429) return `${site} says too many requests, or the free credits are used up (HTTP 429).`;
    return `${site} could not be reached: ${e.message}`;
  };
  if (service === 'serper') {
    if (!keys.SERPER_API_KEY) throw new UserError('Save a Serper API key first.');
    try {
      const d = await getJson('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': keys.SERPER_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: 'software engineer jobs', num: 10 }),
        timeoutMs: 15000,
      });
      return { ok: true, note: `Serper works (${(d.organic || []).length} results; this test used 1 search credit).` };
    } catch (e) { throw new UserError(why(e, 'Serper')); }
  }
  if (service === 'adzuna') {
    if (!keys.ADZUNA_APP_ID || !keys.ADZUNA_APP_KEY) throw new UserError('Save the Adzuna App ID and App Key first.');
    const qs = new URLSearchParams({ app_id: keys.ADZUNA_APP_ID, app_key: keys.ADZUNA_APP_KEY, what: 'developer', results_per_page: '1', 'content-type': 'application/json' });
    try {
      const d = await getJson(`https://api.adzuna.com/v1/api/jobs/us/search/1?${qs}`, { timeoutMs: 15000 });
      return { ok: true, note: `Adzuna works (${Number(d.count || 0).toLocaleString('en-US')} US developer jobs listed).` };
    } catch (e) { throw new UserError(why(e, 'Adzuna')); }
  }
  throw new UserError('Unknown service.');
}
