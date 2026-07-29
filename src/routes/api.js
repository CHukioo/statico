import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { deleteSite, getSite, listSites, saveSite } from '../store.js';
import { extractSite, UploadError } from '../zip.js';
import {
  clearFailures,
  createSession,
  destroySession,
  isLocked,
  isValidSession,
  recordFailure,
} from '../sessions.js';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const RESERVED = new Set(['api', 'admin', 'assets', 'static', 'health', 'new']);
const ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/\.zip$/i.test(file.originalname)) {
      return cb(new UploadError('Only .zip archives are accepted.'));
    }
    cb(null, true);
  },
});

function randomSlug() {
  const bytes = crypto.randomBytes(8);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

function sessionToken(req) {
  const header = req.get('authorization') || '';
  return (
    req.get('x-session-token') ||
    (header.startsWith('Bearer ') ? header.slice(7) : '') ||
    ''
  );
}

export function requireAuth(req, res, next) {
  const token = sessionToken(req);
  if (!token || !isValidSession(token)) {
    return res.status(401).json({ error: 'Invalid or missing session. Please sign in again.' });
  }
  req.sessionToken = token;
  next();
}

function publicUrlFor(req, slug) {
  const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
  return `${base}${config.sitePrefix}/${slug}/`;
}

const withUrl = (req) => (site) => ({ ...site, url: publicUrlFor(req, site.slug) });

export const apiRouter = express.Router();

apiRouter.post('/login', express.json({ limit: '2kb' }), async (req, res) => {
  const ip = req.ip;
  if (isLocked(ip)) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
  }

  const username = String(req.body?.username ?? '');
  const password = String(req.body?.password ?? '');

  // Always run the (slow) hash comparison, even if the username is already
  // wrong, so response timing doesn't reveal whether the username was valid.
  const passwordOk = await bcrypt.compare(password, config.adminPasswordHash);
  const ok = username === config.adminUsername && passwordOk;

  if (!ok) {
    recordFailure(ip);
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  clearFailures(ip);
  res.json({ token: createSession(config.sessionTtlMs) });
});

apiRouter.post('/logout', requireAuth, (req, res) => {
  destroySession(req.sessionToken);
  res.json({ ok: true });
});

apiRouter.get('/session', requireAuth, (req, res) => {
  res.json({ ok: true, sitePrefix: config.sitePrefix });
});

apiRouter.get('/sites', requireAuth, (req, res) => {
  res.json({ sites: listSites().map(withUrl(req)) });
});

apiRouter.post('/sites', requireAuth, upload.single('archive'), async (req, res, next) => {
  const staging = path.join(config.tmpDir, `up-${crypto.randomUUID()}`);
  try {
    if (!req.file) throw new UploadError('No file was uploaded.');

    const requested = (req.body.slug || '').trim().toLowerCase();
    let slug;
    if (requested) {
      if (!SLUG_RE.test(requested)) {
        throw new UploadError(
          'Slug must be 2–40 characters: lowercase letters, numbers and dashes, starting with a letter or number.'
        );
      }
      if (RESERVED.has(requested)) throw new UploadError(`"${requested}" is reserved.`);
      slug = requested;
    } else {
      do {
        slug = randomSlug();
      } while (getSite(slug));
    }

    const existing = getSite(slug);
    if (existing && req.body.overwrite !== 'true') {
      throw new UploadError(`A site already exists at "${slug}". Enable overwrite to replace it.`, 409);
    }

    const result = await extractSite(req.file.buffer, staging);

    const target = path.join(config.sitesDir, slug);
    await fs.rm(target, { recursive: true, force: true });
    await fs.rename(staging, target);

    const now = new Date().toISOString();
    const site = await saveSite({
      slug,
      entry: result.entry,
      fileCount: result.fileCount,
      bytes: result.bytes,
      originalName: req.file.originalname,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });

    res.status(existing ? 200 : 201).json({ site: withUrl(req)(site), replaced: Boolean(existing) });
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    next(err);
  }
});

apiRouter.delete('/sites/:slug', requireAuth, async (req, res, next) => {
  try {
    const { slug } = req.params;
    if (!SLUG_RE.test(slug)) return res.status(400).json({ error: 'Invalid slug.' });
    if (!getSite(slug)) return res.status(404).json({ error: 'Site not found.' });

    await deleteSite(slug);
    await fs.rm(path.join(config.sitesDir, slug), { recursive: true, force: true });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
