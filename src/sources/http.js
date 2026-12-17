const UA = 'Mozilla/5.0 (X11; Linux x86_64) job-collector/1.0';

async function once(url, { timeoutMs, headers, method = 'GET', body, onHeaders }) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
      ...(body !== undefined && { body }),
      signal: ctrl.signal,
    });
    try { onHeaders?.(res.headers, res.status); } catch { /* usage tracking never breaks a request */ }
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } catch (e) {
    if (e.status) throw e;
    // Node's fetch says only "fetch failed"; the real reason (ECONNRESET, ENOTFOUND…) is in e.cause.
    const why = e.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : (e.cause?.code || e.cause?.message || e.message);
    const err = new Error(`${why} (${url.split('?')[0]})`);
    err.network = true;
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/**
 * GET (or POST with `body`) JSON. Network errors (not HTTP errors) are retried once.
 * `onHeaders(headers, status)` sees every response (quota headers such as RapidAPI's x-ratelimit-*).
 */
export async function getJson(url, { timeoutMs = 20000, headers = {}, retries = 1, method, body, onHeaders } = {}) {
  for (let i = 0; ; i++) {
    try {
      return await once(url, { timeoutMs, headers, method: method || (body !== undefined ? 'POST' : 'GET'), body, onHeaders });
    } catch (e) {
      if (!e.network || i >= retries) throw e;
      await sleep(1000 + i * 1000);
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
