import crypto from 'node:crypto';

/**
 * In-memory session store. Sessions are opaque random tokens the client
 * holds instead of the actual username/password — the real credentials are
 * only ever sent once, on /api/login, and are never written to disk or
 * logged. Restarting the server invalidates all sessions.
 */
const sessions = new Map(); // token -> expiresAt (ms epoch)

export function createSession(ttlMs) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + ttlMs);
  return token;
}

export function isValidSession(token) {
  const expires = sessions.get(token);
  if (!expires) return false;
  if (Date.now() > expires) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function destroySession(token) {
  sessions.delete(token);
}

/**
 * Basic brute-force guard for /api/login, keyed by client IP.
 */
const failedAttempts = new Map(); // ip -> { count, first }
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

export function isLocked(ip) {
  const entry = failedAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) {
    failedAttempts.delete(ip);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

export function recordFailure(ip) {
  const entry = failedAttempts.get(ip);
  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    failedAttempts.set(ip, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

export function clearFailures(ip) {
  failedAttempts.delete(ip);
}
