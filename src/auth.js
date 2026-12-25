// Accounts: passwords (scrypt), session cookies (HMAC-signed, no server-side session store),
// API tokens (stored hashed), login throttling and admin bootstrap. No dependencies.

import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { getDb, dataDir } from './store.js';

export class AuthError extends Error {
  constructor(message, status = 401) { super(message); this.status = status; }
}

export const STATUSES = ['pending', 'approved', 'rejected', 'suspended'];
const SESSION_DAYS = () => Number(process.env.SESSION_DAYS || 14);
export const COOKIE = 'jc_session';

// ---------------------------------------------------------------- secret for signing sessions
let secret = null;
let secretFromFile = false;
function getSecret() {
  if (secret) return secret;
  if (process.env.SESSION_SECRET) return (secret = process.env.SESSION_SECRET);
  // No secret configured: make one and keep it in DATA_DIR so sessions survive restarts.
  const file = path.join(dataDir(), 'session-secret');
  secretFromFile = true;
  try {
    secret = readFileSync(file, 'utf8').trim();
  } catch {
    secret = randomBytes(32).toString('hex');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, secret, { mode: 0o600 });
  }
  return secret;
}
export function resetSecret() { secret = null; secretFromFile = false; }
/** The secret shared through Redis (store.js syncDb); SESSION_SECRET still wins when set. */
export function useSharedSecret(s) {
  if (s && !process.env.SESSION_SECRET) { secret = s; secretFromFile = false; }
}
/** Where the secret comes from: "env", "shared" (Redis) or "file". */
export const secretSource = () => (process.env.SESSION_SECRET ? 'env' : secret && !secretFromFile ? 'shared' : 'file');

// ---------------------------------------------------------------- passwords
export function hashPassword(pw) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored || '').split('$');
  if (!saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  const got = scryptSync(String(pw), Buffer.from(saltHex, 'hex'), want.length);
  return timingSafeEqual(got, want);
}

// A hash to compare against when the email is unknown, so timing doesn't reveal which emails exist.
const DUMMY_HASH = hashPassword(randomBytes(8).toString('hex'));

export function checkPasswordRules(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new AuthError('Password must be at least 10 characters.', 400);
  if (pw.length > 200) throw new AuthError('Password is too long.', 400);
}

export const normEmail = (e) => String(e || '').trim().toLowerCase();
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

// ---------------------------------------------------------------- sessions (signed cookie)
const sign = (data) => createHmac('sha256', getSecret()).update(data).digest('base64url');

/** Cookie value: userId.sessionVersion.expiry.signature */
export function createSession(user) {
  const exp = Date.now() + SESSION_DAYS() * 86400_000;
  const data = `${user.id}.${user.sessionVersion || 0}.${exp}`;
  return { value: `${data}.${sign(data)}`, maxAge: SESSION_DAYS() * 86400 };
}

export function readSession(value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 4) return null;
  const [id, ver, exp, sig] = parts;
  const want = Buffer.from(sign(`${id}.${ver}.${exp}`));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Date.now() > Number(exp)) return null;
  const user = getDb().users.get(id);
  if (!user || String(user.sessionVersion || 0) !== ver) return null; // logged out everywhere / password changed
  return user;
}

// ---------------------------------------------------------------- signed values and sealed secrets
/** A tamper-proof value for a cookie (e.g. Google sign-in state): base64url(JSON).signature */
export function signedValue(obj) {
  const data = Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${data}.${sign(`signed:${data}`)}`;
}
export function readSigned(value) {
  const [data, sig, extra] = String(value || '').split('.');
  if (!data || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(`signed:${data}`));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')); } catch { return null; }
}

// Secrets kept in the data files (Gmail refresh tokens) are encrypted with a key derived from the
// session secret: AES-256-GCM, "v1.iv.tag.ciphertext". Changing SESSION_SECRET makes them unreadable
// (the Gmail connection then has to be made again).
const sealKey = () => createHash('sha256').update(`${getSecret()}:sealed-secrets`).digest();
export function seal(text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealKey(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), enc].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}
export function unseal(value) {
  const [v, iv, tag, enc] = String(value || '').split('.');
  if (v !== 'v1' || !iv || !tag || !enc) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', sealKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(value, maxAge, secure) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

// ---------------------------------------------------------------- API tokens
const tokenHash = (t) => createHash('sha256').update(t).digest('hex');

/** New API token for a user; only the hash is stored. Returns the token (shown once). */
export function createApiToken(user) {
  const token = `jc_${randomBytes(24).toString('base64url')}`;
  getDb().users.update(user.id, { apiTokenHash: tokenHash(token), apiTokenCreatedAt: new Date().toISOString() });
  return token;
}

export function userFromToken(token) {
  const fox = /^jcfox_[A-Za-z0-9_-]{20,}$/.test(token || '');
  if (!fox && !/^jc_[A-Za-z0-9_-]{20,}$/.test(token || '')) return null;
  const h = tokenHash(token);
  const field = fox ? 'foxTokenHash' : 'apiTokenHash';
  return getDb().users.find((u) => u[field] && u[field].length === h.length
    && timingSafeEqual(Buffer.from(u[field]), Buffer.from(h))) || null;
}

/**
 * The desktop fox's own token (bots.js, desktop/fox): it only opens the bot routes (server.js `foxAllowed`), so the
 * extension's API token stays as it is and a leaked fox token can't read profiles or jobs. Shown once.
 */
export function createFoxToken(user) {
  const token = `jcfox_${randomBytes(24).toString('base64url')}`;
  getDb().users.update(user.id, { foxTokenHash: tokenHash(token), foxTokenCreatedAt: new Date().toISOString() });
  return token;
}
/** Is this request's Bearer token a fox token? */
export const isFoxToken = (authHeader) => /^Bearer jcfox_/.test(String(authHeader || ''));

// ---------------------------------------------------------------- login throttling
const fails = new Map(); // key -> [timestamps]
const WINDOW = 15 * 60_000;
const MAX_FAILS = 8;
function throttled(key) {
  const now = Date.now();
  const arr = (fails.get(key) || []).filter((t) => now - t < WINDOW);
  fails.set(key, arr);
  return arr.length >= MAX_FAILS;
}
function noteFail(key) {
  fails.set(key, [...(fails.get(key) || []), Date.now()]);
  if (fails.size > 10000) fails.clear();
}
export function resetThrottle() { fails.clear(); }

// ---------------------------------------------------------------- accounts
/** What the API shows about a user (never hashes). */
export function publicUser(u) {
  if (!u) return null;
  const { id, email, name, company, role, status, note, createdAt, approvedAt, maxProfiles, apiTokenCreatedAt, lastLoginAt } = u;
  return {
    id, email, name, company, role, status, note, createdAt, approvedAt, maxProfiles, hasApiToken: Boolean(u.apiTokenHash), apiTokenCreatedAt, hasFoxToken: Boolean(u.foxTokenHash), foxTokenCreatedAt: u.foxTokenCreatedAt || null, lastLoginAt,
    hasPassword: Boolean(u.passwordHash), google: u.googleSub ? { email: u.googleEmail || '' } : null,
    gmail: u.gmail ? { email: u.gmail.email, status: u.gmail.status } : null,
    blockedSites: u.blockedSites || [],
  };
}

export function register({ email, password, name, company = '', note = '', agree }) {
  const { users } = getDb();
  email = normEmail(email);
  if (!EMAIL_RE.test(email)) throw new AuthError('Enter a valid email address.', 400);
  name = String(name || '').trim().slice(0, 100);
  if (!name) throw new AuthError('Enter your name.', 400);
  if (!agree) throw new AuthError('Please accept the terms of use.', 400);
  checkPasswordRules(password);
  if (users.find((u) => u.email === email)) throw new AuthError('An account with this email already exists.', 409);
  return users.insert({
    email, name, company: String(company).trim().slice(0, 100), note: String(note).trim().slice(0, 1000),
    role: 'customer', status: 'pending', passwordHash: hashPassword(password), sessionVersion: 0,
  });
}

/** Throws the reason an account can't log in yet (pending / rejected / suspended). */
export function assertCanLogin(user) {
  if (user.status === 'pending') throw new AuthError('Your account is waiting for approval. You can log in once it is approved.', 403);
  if (user.status === 'rejected') throw new AuthError('Your account request was not approved.', 403);
  if (user.status === 'suspended') throw new AuthError('Your account is suspended. Contact the administrator.', 403);
}

/** Check email + password. Only approved accounts get in; others get a clear reason. */
export function login({ email, password }, ip = '') {
  email = normEmail(email);
  if (throttled(`ip:${ip}`) || throttled(`email:${email}`)) {
    throw new AuthError('Too many failed attempts. Try again in 15 minutes.', 429);
  }
  const user = getDb().users.find((u) => u.email === email);
  const ok = verifyPassword(password, user?.passwordHash || DUMMY_HASH) && Boolean(user);
  if (!ok) {
    noteFail(`ip:${ip}`);
    noteFail(`email:${email}`);
    throw new AuthError('Wrong email or password.');
  }
  assertCanLogin(user);
  getDb().users.update(user.id, { lastLoginAt: new Date().toISOString() });
  return user;
}

export function changePassword(user, current, next) {
  // Accounts made with "Sign in with Google" have no password until they set one here.
  if (user.passwordHash && !verifyPassword(current, user.passwordHash)) throw new AuthError('Current password is wrong.', 400);
  checkPasswordRules(next);
  // Bumping sessionVersion logs out every other session.
  return getDb().users.update(user.id, { passwordHash: hashPassword(next), sessionVersion: (user.sessionVersion || 0) + 1 });
}

export function logoutEverywhere(user) {
  return getDb().users.update(user.id, { sessionVersion: (user.sessionVersion || 0) + 1 });
}

export function setStatus(userId, status, by) {
  if (!STATUSES.includes(status)) throw new AuthError(`Status must be one of ${STATUSES.join(', ')}.`, 400);
  const { users } = getDb();
  const u = users.get(userId);
  if (!u) throw new AuthError('No such user.', 404);
  if (u.role === 'admin' && status !== 'approved') throw new AuthError("Admins can't be blocked here; use the CLI.", 400);
  const patch = { status, statusBy: by?.email || 'cli' };
  if (status === 'approved' && !u.approvedAt) patch.approvedAt = new Date().toISOString();
  if (status !== 'approved') patch.sessionVersion = (u.sessionVersion || 0) + 1; // end their sessions now
  return users.update(userId, patch);
}

/** Create the admin from ADMIN_EMAIL / ADMIN_PASSWORD if that account doesn't exist yet. */
export function ensureAdmin() {
  const email = normEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return null;
  const { users } = getDb();
  const u = users.find((x) => x.email === email);
  if (u) {
    if (u.role === 'admin' && u.status === 'approved') return u; // password may have been changed in the app since
    // Someone registered this email before it became the admin email (maybe not its owner): it only
    // becomes admin with ADMIN_PASSWORD, and every session opened with the old password ends.
    checkPasswordRules(password);
    return users.update(u.id, {
      role: 'admin', status: 'approved', approvedAt: new Date().toISOString(),
      passwordHash: hashPassword(password), sessionVersion: (u.sessionVersion || 0) + 1, apiTokenHash: null, foxTokenHash: null,
    });
  }
  checkPasswordRules(password);
  return users.insert({
    email, name: 'Administrator', company: '', note: '', role: 'admin', status: 'approved',
    approvedAt: new Date().toISOString(), passwordHash: hashPassword(password), sessionVersion: 0,
  });
}
