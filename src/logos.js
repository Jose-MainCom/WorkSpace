// Company icons for the job cards (2026-12-25 user request "show me the company icons if possible"). A listing's own
// logo (job.logo, from the job boards' APIs) is shown as it is; for the rest the page asks /api/logo?d=<the company's
// own domain> and this module fetches that site's icon from DuckDuckGo's icon service (the server asks, so members'
// browsers don't; only the company domain is sent). Kept in memory: icons 7 days, misses 1 day, at most MAX entries.
const MAX = 600;
const HIT_MS = 7 * 86400_000;
const MISS_MS = 86400_000;
const MAX_BYTES = 100_000;
const cache = new Map(); // domain -> { at, body?, type? }

/** A bare host name ("acme.com", "careers.acme.co.uk"), else ''. */
export function cleanDomain(d) {
  const s = String(d || '').trim().toLowerCase().replace(/^www\./, '');
  return /^(?=.{3,100}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(s) ? s : '';
}

/** { body, type } of the domain's icon, or null (none / not reachable). */
export async function companyIcon(domain, { fetchImpl = fetch } = {}) {
  const d = cleanDomain(domain);
  if (!d) return null;
  const hit = cache.get(d);
  if (hit && Date.now() - hit.at < (hit.body ? HIT_MS : MISS_MS)) return hit.body ? hit : null;
  let entry = { at: Date.now() };
  try {
    const r = await fetchImpl(`https://icons.duckduckgo.com/ip3/${d}.ico`, { signal: AbortSignal.timeout(6000) });
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim();
    if (r.ok && /^image\//.test(type)) {
      const body = Buffer.from(await r.arrayBuffer());
      if (body.length > 0 && body.length <= MAX_BYTES) entry = { at: Date.now(), body, type };
    }
  } catch { /* a miss for now */ }
  cache.delete(d);
  cache.set(d, entry);
  while (cache.size > MAX) cache.delete(cache.keys().next().value);
  return entry.body ? entry : null;
}
