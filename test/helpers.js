// Shared test helpers: an HTTP client over node:http (global fetch is mocked) with a cookie jar.
import http from 'node:http';

export function client(base) {
  const jar = {};
  async function request(method, p, body, { headers = {}, cookies = true } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] ??= 'application/json';
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookies && cookie) h.Cookie = cookie;
    return new Promise((resolve, reject) => {
      const req = http.request(base + p, { method, headers: h }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          for (const sc of res.headers['set-cookie'] || []) {
            const [pair] = sc.split(';');
            const i = pair.indexOf('=');
            const name = pair.slice(0, i);
            const value = pair.slice(i + 1);
            if (value) jar[name] = value; else delete jar[name];
          }
          let json = null;
          try { json = JSON.parse(data); } catch { /* not JSON */ }
          resolve({ status: res.statusCode, headers: res.headers, body: data, json });
        });
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
    });
  }
  return {
    jar,
    request,
    get: (p, o) => request('GET', p, undefined, o),
    post: (p, b = {}, o) => request('POST', p, b, o),
    put: (p, b, o) => request('PUT', p, b, o),
    patch: (p, b, o) => request('PATCH', p, b, o),
    del: (p, o) => request('DELETE', p, undefined, o),
  };
}
