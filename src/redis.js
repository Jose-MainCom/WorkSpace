// Upstash Redis over its REST API (plain fetch, no dependencies): where accounts, profiles and apply
// queues are kept on hosts without a lasting disk, such as Vercel.
//
// Set by Vercel when you add "Upstash for Redis" under Storage (Marketplace):
//   KV_REST_API_URL / KV_REST_API_TOKEN
// or, from the Upstash console: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.
// REDIS_PREFIX (default "jc:") keeps several deployments apart in one database.

const env = () => ({
  url: (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, ''),
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '',
});

export const redisConfigured = () => Boolean(env().url && env().token);
export const redisKey = (k) => `${process.env.REDIS_PREFIX ?? 'jc:'}${k}`;

/** Run commands in one round trip: redis([['GET', 'a'], ['INCR', 'b']]) -> [valueOfA, newB]. */
export async function redis(commands) {
  if (!commands.length) return [];
  const { url, token } = env();
  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  const out = await res.json();
  if (!Array.isArray(out)) throw new Error('Redis: unexpected answer');
  for (const r of out) if (r?.error) throw new Error(`Redis: ${r.error}`);
  return out.map((r) => r.result);
}
