import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { config } from '../config.js';
import { getSite } from '../store.js';

const SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-popups-to-escape-sandbox';

function notFound(res, message) {
  res.status(404).type('html').send(`<!doctype html>
<meta charset="utf-8">
<title>404 — not found</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; display: grid; place-items: center;
         min-height: 100vh; margin: 0; background: #ffffff; color: #16202c; }
  div { text-align: center; }
  code { background: #f4f6f9; padding: 2px 6px; border-radius: 4px; }
  a { color: #2563eb; }
</style>
<div>
  <h1>404</h1>
  <p>${message}</p>
  <p><a href="/">Back to statico</a></p>
</div>`);
}

async function statFile(fullPath) {
  try {
    return await fs.stat(fullPath);
  } catch {
    return null;
  }
}

export const siteRouter = express.Router();

siteRouter.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  let decoded;
  try {
    decoded = decodeURIComponent(req.path);
  } catch {
    return notFound(res, 'Malformed URL.');
  }
  if (decoded.includes('\0')) return notFound(res, 'Malformed URL.');

  const segments = decoded.split('/').filter(Boolean);
  const slug = segments.shift();
  if (!slug) return res.redirect('/');

  const site = getSite(slug);
  if (!site) return notFound(res, `No site is published at <code>${config.sitePrefix}/${slug}</code>.`);

  // Bare /s/<slug> → /s/<slug>/ so relative asset paths resolve correctly.
  if (!decoded.endsWith('/') && segments.length === 0) {
    return res.redirect(301, `${config.sitePrefix}/${slug}/`);
  }

  const siteDir = path.join(config.sitesDir, slug);
  const relative = segments.join('/');

  const resolve = async (rel) => {
    const full = path.resolve(siteDir, rel);
    if (full !== siteDir && !full.startsWith(siteDir + path.sep)) return null;
    const stat = await statFile(full);
    if (!stat) return null;
    if (stat.isDirectory()) {
      const index = path.join(full, 'index.html');
      return (await statFile(index))?.isFile() ? index : null;
    }
    return full;
  };

  let filePath = relative === '' ? await resolve(site.entry) : await resolve(relative);
  if (!filePath && config.spaFallback) filePath = await resolve(site.entry);
  if (!filePath) return notFound(res, 'That page does not exist in this site.');

  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (config.sandboxSites) res.setHeader('Content-Security-Policy', SANDBOX_CSP);
  if (path.extname(filePath).toLowerCase() === '.html') {
    res.setHeader('Cache-Control', 'no-cache');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=300');
  }

  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) next(err);
  });
});
