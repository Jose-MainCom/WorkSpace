// "Sign in with Google" and the Gmail connection (for importing job-alert emails). No dependencies.
//
// OpenID Connect authorization-code flow with PKCE, state and nonce:
//   GET /api/auth/google/start?mode=login|link|gmail&next=/path  -> redirect to Google
//   GET /api/auth/google/callback                                 -> back from Google
//   GET /api/auth/providers                                       -> { google: true|false } (sign-in offered)
// GOOGLE_SIGNIN=off: no "Sign in with Google" (login / link refused); connecting Gmail still works.
// mode=login: log in (or ask for an account: new accounts still wait for the admin's approval).
// mode=link:  a logged-in user adds Google sign-in to their account.
// mode=gmail: a logged-in user lets the service read their Gmail (read-only) to import job alerts.
//
// The ID token comes straight from Google's token endpoint over TLS, so (OpenID Connect Core 3.1.3.7)
// its claims are checked (issuer, audience, expiry, nonce) without fetching Google's signing keys.
//
// Setup (Google Cloud console): OAuth client of type "Web application" with the redirect URI
// <PUBLIC_URL>/api/auth/google/callback, then GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .env.

import { randomBytes, createHash } from 'node:crypto';
import { getDb } from './store.js';
import {
  AuthError, signedValue, readSigned, createSession, sessionCookie, normEmail, parseCookies, assertCanLogin,
} from './auth.js';
import { connectGmail } from './gmail.js';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const STATE_COOKIE = 'jc_google';
const STATE_MINUTES = 10;

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
/** "Sign in with Google" (modes login / link). GOOGLE_SIGNIN=off keeps only the Gmail connection. */
export const googleSignin = () => googleConfigured() && !/^(0|off|false|no)$/i.test(String(process.env.GOOGLE_SIGNIN || '').trim());

/** <PUBLIC_URL>/api/auth/google/callback — must be listed in the Google OAuth client exactly. */
export function redirectUri(req) {
  let base = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  if (!base) {
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    base = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  }
  return `${base}/api/auth/google/callback`;
}

/** POST a form to Google; returns the JSON answer. Google's error code (e.g. invalid_grant) is kept. */
export async function googlePost(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google: ${data.error_description || data.error || `HTTP ${res.status}`}`);
    err.code = data.error || `http_${res.status}`;
    throw err;
  }
  return data;
}

export function decodeJwt(token) {
  const part = String(token || '').split('.')[1];
  if (!part) throw new AuthError('Google sent no ID token.', 400);
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')); } catch { throw new AuthError('Unreadable ID token.', 400); }
}

/** Check the ID token's claims (see the note at the top on signatures). */
export function checkIdToken(claims, { nonce, now = Date.now() } = {}) {
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) throw new AuthError('ID token from the wrong issuer.', 400);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(process.env.GOOGLE_CLIENT_ID)) throw new AuthError('ID token for another app.', 400);
  if (!(Number(claims.exp) * 1000 > now - 60_000)) throw new AuthError('ID token expired. Try again.', 400);
  if (nonce && claims.nonce !== nonce) throw new AuthError('Sign-in check failed (nonce). Try again.', 400);
  if (!claims.sub) throw new AuthError('ID token without a user id.', 400);
  return claims;
}

const isGoogleManaged = (email, claims) => /@(gmail|googlemail)\.com$/.test(email) || Boolean(claims.hd);

/**
 * Find or create the account for a Google sign-in.
 * Returns { user, created }. Throws AuthError with a message for the login page.
 */
export function userForGoogle(claims) {
  const { users } = getDb();
  const email = normEmail(claims.email);
  let user = users.find((u) => u.googleSub === claims.sub);
  let created = false;
  if (!user) {
    if (!claims.email_verified || !email) throw new AuthError("Google hasn't verified this account's email address.", 403);
    const existing = users.find((u) => u.email === email);
    if (existing) {
      if (existing.googleSub) throw new AuthError('This account is connected to a different Google account.', 409);
      // Link automatically only when Google itself manages the address (Gmail or Google Workspace):
      // then this person provably owns the email. Others log in with their password and link in Account.
      if (!isGoogleManaged(email, claims)) {
        throw new AuthError('An account with this email already exists. Log in with your password, then connect Google under Account.', 409);
      }
      const patch = { googleSub: claims.sub, googleEmail: email };
      // Never approved: whoever set its password may not own this email, so that password stops working.
      if (existing.status === 'pending') Object.assign(patch, { passwordHash: null, sessionVersion: (existing.sessionVersion || 0) + 1 });
      user = users.update(existing.id, patch);
    } else {
      if (process.env.GOOGLE_SIGNUP === '0') throw new AuthError('No account with this email. Use "Request access" first.', 403);
      user = users.insert({
        email, name: String(claims.name || email.split('@')[0]).slice(0, 100), company: '', note: 'Signed up with Google',
        role: 'customer', status: 'pending', passwordHash: null, googleSub: claims.sub, googleEmail: email, sessionVersion: 0,
      });
      created = true;
    }
  }
  return { user, created };
}

function redirect(res, location, cookies = []) {
  res.writeHead(302, { Location: location, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' });
  res.end();
}
const stateCookie = (value, maxAge, secure) =>
  `${STATE_COOKIE}=${value}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const safeNext = (n) => (typeof n === 'string' && /^\/(?![/\\])/.test(n) && !n.includes('\\') ? n : '/app.html');
const loginPage = (params) => `/login.html?${new URLSearchParams(params)}`;
const accountPage = (params) => `/app.html?${new URLSearchParams(params)}#account`;

/** Google routes. Returns true when handled. ctx: { user, ip, secure, rateLimited } */
export async function handleGoogle(req, res, url, ctx) {
  const { pathname } = url;
  if (pathname === '/api/auth/providers' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ google: googleSignin() }));
    return true;
  }
  if (!pathname.startsWith('/api/auth/google/') || req.method !== 'GET') return false;

  if (pathname === '/api/auth/google/start') {
    const mode = ['login', 'link', 'gmail'].includes(url.searchParams.get('mode')) ? url.searchParams.get('mode') : 'login';
    if (!googleConfigured() || (mode !== 'gmail' && !googleSignin())) {
      redirect(res, mode === 'login' ? loginPage({ error: 'Google sign-in is not offered on this server.' }) : accountPage({ error: googleConfigured() ? 'Google sign-in is turned off on this server (GOOGLE_SIGNIN).' : 'Google is not set up on this server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).' }));
      return true;
    }
    // Google returns to PUBLIC_URL: start there too, or the browser won't send back this flow's cookie.
    const publicBase = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
    const here = req.headers['x-forwarded-host'] || req.headers.host;
    if (publicBase && here && new URL(publicBase).host !== here) {
      redirect(res, `${publicBase}${pathname}${url.search}`);
      return true;
    }
    if (mode !== 'login' && !ctx.user) { redirect(res, loginPage({ next: '/app.html#account' })); return true; }
    if (ctx.rateLimited(`google:${ctx.ip}`, 30)) { redirect(res, loginPage({ error: 'Too many attempts. Wait a minute.' })); return true; }

    const state = randomBytes(18).toString('base64url');
    const nonce = randomBytes(18).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const cookie = signedValue({
      s: state, n: nonce, v: verifier, m: mode, u: ctx.user?.id || null,
      x: safeNext(url.searchParams.get('next')), e: Date.now() + STATE_MINUTES * 60_000,
    });
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri(req),
      response_type: 'code',
      scope: mode === 'gmail' ? `openid email ${GMAIL_SCOPE}` : 'openid email profile',
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
    });
    if (mode === 'gmail') {
      q.set('access_type', 'offline'); // a refresh token, so imports can run later on their own
      q.set('prompt', 'consent');
      q.set('include_granted_scopes', 'true');
    } else {
      q.set('prompt', 'select_account');
    }
    redirect(res, `${GOOGLE_AUTH_URL}?${q}`, [stateCookie(cookie, STATE_MINUTES * 60, ctx.secure)]);
    return true;
  }

  if (pathname === '/api/auth/google/callback') {
    const saved = readSigned(parseCookies(req.headers.cookie)[STATE_COOKIE]);
    const clear = stateCookie('', 0, ctx.secure);
    const mode = saved?.m || 'login';
    const fail = (message) => redirect(res, mode === 'login' ? loginPage({ error: message }) : accountPage({ error: message }), [clear]);
    try {
      if (!saved || Date.now() > saved.e || saved.s !== url.searchParams.get('state')) {
        return fail('Google sign-in expired or was started elsewhere. Try again.'), true;
      }
      if (url.searchParams.get('error')) {
        return fail(url.searchParams.get('error') === 'access_denied' ? 'Google access was cancelled.' : `Google: ${url.searchParams.get('error')}`), true;
      }
      const tokens = await googlePost(GOOGLE_TOKEN_URL, {
        code: url.searchParams.get('code') || '',
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri(req),
        grant_type: 'authorization_code',
        code_verifier: saved.v,
      });
      const claims = checkIdToken(decodeJwt(tokens.id_token), { nonce: saved.n });
      if (mode !== 'gmail' && !googleSignin()) return fail('Google sign-in is turned off on this server.'), true;

      if (mode === 'login') {
        const { user, created } = userForGoogle(claims);
        if (created) {
          return redirect(res, loginPage({ notice: 'Thanks! Your account was created and is waiting for approval. You can sign in with Google once it is approved.' }), [clear]), true;
        }
        assertCanLogin(user);
        getDb().users.update(user.id, { lastLoginAt: new Date().toISOString() });
        const s = createSession(user);
        return redirect(res, saved.x, [clear, sessionCookie(s.value, s.maxAge, ctx.secure)]), true;
      }

      // link / gmail: only for the person who started it, still logged in
      if (!ctx.user || ctx.user.id !== saved.u) return fail('Log in again, then retry.'), true;
      if (mode === 'link') {
        const other = getDb().users.find((u) => u.googleSub === claims.sub && u.id !== ctx.user.id);
        if (other) return fail('That Google account is already connected to another account here.'), true;
        getDb().users.update(ctx.user.id, { googleSub: claims.sub, googleEmail: normEmail(claims.email) });
        return redirect(res, accountPage({ notice: `You can now sign in with Google (${normEmail(claims.email)}).` }), [clear]), true;
      }
      // gmail
      if (!String(tokens.scope || '').split(' ').includes(GMAIL_SCOPE)) {
        return fail('Gmail access was not granted. Connect again and tick "Read your email messages".'), true;
      }
      if (!tokens.refresh_token) return fail('Google sent no refresh token. Remove the app at myaccount.google.com/permissions, then connect again.'), true;
      connectGmail(ctx.user, tokens, claims);
      return redirect(res, accountPage({ notice: `Gmail connected (${normEmail(claims.email)}). Import your job alerts below.` }), [clear]), true;
    } catch (e) {
      if (e instanceof AuthError) return fail(e.message), true;
      console.error(`[google] ${e.message}`);
      return fail(e.code === 'invalid_grant' ? 'Google sign-in expired. Try again.' : 'Google sign-in failed. Try again.'), true;
    }
  }
  return false;
}
