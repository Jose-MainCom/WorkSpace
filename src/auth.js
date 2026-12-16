// Accounts: passwords (scrypt), session cookies (HMAC-signed, no server-side session store),
// API tokens (stored hashed), login throttling and admin bootstrap. No dependencies.

import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash } from 'node:crypto';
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
function getSecret() {
  if (secret) return secret;
  if (process.env.SESSION_SECRET) return (secret = process.env.SESSION_SECRET);
  // No secret configured: make one and keep it in DATA_DIR so sessions survive restarts.
  const file = path.join(dataDir(), 'session-secret');
  try {
    secret = readFileSync(file, 'utf8').trim();
  } catch {
    secret = randomBytes(32).toString('hex');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, secret, { mode: 0o600 });
  }
  return secret;
}
export function resetSecret() { secret = null; }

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
  if (!/^jc_[A-Za-z0-9_-]{20,}$/.test(token || '')) return null;
  const h = tokenHash(token);
  return getDb().users.find((u) => u.apiTokenHash && u.apiTokenHash.length === h.length
    && timingSafeEqual(Buffer.from(u.apiTokenHash), Buffer.from(h))) || null;
}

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
  return { id, email, name, company, role, status, note, createdAt, approvedAt, maxProfiles, hasApiToken: Boolean(u.apiTokenHash), apiTokenCreatedAt, lastLoginAt };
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
  if (user.status === 'pending') throw new AuthError('Your account is waiting for approval. You can log in once it is approved.', 403);
  if (user.status === 'rejected') throw new AuthError('Your account request was not approved.', 403);
  if (user.status === 'suspended') throw new AuthError('Your account is suspended. Contact the administrator.', 403);
  getDb().users.update(user.id, { lastLoginAt: new Date().toISOString() });
  return user;
}

export function changePassword(user, current, next) {
  if (!verifyPassword(current, user.passwordHash)) throw new AuthError('Current password is wrong.', 400);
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
      passwordHash: hashPassword(password), sessionVersion: (u.sessionVersion || 0) + 1, apiTokenHash: null,
    });
  }
  checkPasswordRules(password);
  return users.insert({
    email, name: 'Administrator', company: '', note: '', role: 'admin', status: 'approved',
    approvedAt: new Date().toISOString(), passwordHash: hashPassword(password), sessionVersion: 0,
  });
}
