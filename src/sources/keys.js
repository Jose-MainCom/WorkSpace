// API keys for one search: a customer's own (Settings, src/user-keys.js), else the server's (env).
// The customer's keys ride on the search options under a Symbol, so they never end up in JSON or cache keys.
// So does a usage recorder: each request made with a customer's own key is counted on their account, with the
// quota the API reports in its headers (src/user-keys.js recordUse).

export const KEYS = Symbol('userApiKeys');
export const USAGE = Symbol('userKeyUsage');

/** One key for a search: the customer's own, else the server's. */
export const apiKey = (opts, name) => opts?.[KEYS]?.[name] || process.env[name] || '';

/** Is this key the customer's own (not the server's)? */
export const isOwnKey = (opts, name) => Boolean(opts?.[KEYS]?.[name]);

/** Names of the customer keys on these options, e.g. "ADZUNA_APP_ID,SERPER_API_KEY" ('' for none). */
export const ownKeyNames = (opts) => Object.keys(opts?.[KEYS] || {}).sort().join(',');

/** getJson options that report a request made with the customer's own key `name` (nothing for the server's). */
export function usage(opts, name) {
  const rec = opts?.[USAGE];
  if (!rec || !isOwnKey(opts, name)) return {};
  return { onHeaders: (headers, status) => rec(name, headers, status) };
}

/** Adzuna needs an id and a key from the same account: the customer's pair, else the server's, else null. */
export function adzunaCreds(opts) {
  const own = opts?.[KEYS];
  if (own?.ADZUNA_APP_ID && own?.ADZUNA_APP_KEY) return { id: own.ADZUNA_APP_ID, key: own.ADZUNA_APP_KEY, own: true };
  const { ADZUNA_APP_ID: id, ADZUNA_APP_KEY: key } = process.env;
  return id && key ? { id, key, own: false } : null;
}
