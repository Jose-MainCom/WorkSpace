// What a deployment still needs, shown to the administrator (Admin page / overview) and logged at start.
import { storageMode } from './store.js';
import { redisConfigured } from './redis.js';

export function setupWarnings() {
  const w = [];
  const vercel = Boolean(process.env.VERCEL);
  if (storageMode() === 'temporary') {
    w.push('Accounts, profiles and apply queues are NOT kept: this host deletes files. In Vercel open Storage, add '
      + '"Upstash for Redis" (free) and connect it to this project (it sets KV_REST_API_URL and KV_REST_API_TOKEN), then redeploy.');
  }
  if (vercel && !redisConfigured() && !process.env.SESSION_SECRET) {
    w.push('Logins may drop: set SESSION_SECRET (any long random text) in Vercel, or connect Redis (it then keeps one for you).');
  }
  if (vercel && !process.env.CRON_SECRET) {
    w.push('Autopilot is off: Vercel has no always-on server. Set CRON_SECRET in Vercel and redeploy; the daily '
      + 'Vercel Cron (vercel.json) or a free external cron service then calls /api/cron.');
  }
  return w;
}
