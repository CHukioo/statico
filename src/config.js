import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const num = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const bool = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
};

const isProduction = (process.env.NODE_ENV ?? 'development') === 'production';

let adminUsername = (process.env.ADMIN_USERNAME || '').trim();
let adminPasswordHash = (process.env.ADMIN_PASSWORD_HASH || '').trim();

if (!adminUsername || !adminPasswordHash) {
  if (isProduction) {
    console.error(
      '[statico] ADMIN_USERNAME and ADMIN_PASSWORD_HASH are required in production.\n' +
        '           Generate a hash with: npm run hash-password -- "your-password"'
    );
    process.exit(1);
  }
  const devPassword = crypto.randomBytes(9).toString('base64url');
  adminUsername = adminUsername || 'admin';
  adminPasswordHash = bcrypt.hashSync(devPassword, 10);
  console.warn(
    '[statico] ADMIN_USERNAME/ADMIN_PASSWORD_HASH not set — generated a temporary login for this run:\n' +
      `           username: ${adminUsername}\n` +
      `           password: ${devPassword}`
  );
}

const dataDir = path.resolve(process.env.DATA_DIR || './data');

export const config = {
  isProduction,
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  adminUsername,
  adminPasswordHash,
  sessionTtlMs: num(process.env.SESSION_TTL_HOURS, 168) * 60 * 60 * 1000,
  dataDir,
  sitesDir: path.join(dataDir, 'sites'),
  dbFile: path.join(dataDir, 'sites.json'),
  tmpDir: path.join(dataDir, 'tmp'),
  // Public base URL used when printing site links (e.g. https://statico.example.com).
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  // Path prefix the uploaded sites are served under.
  sitePrefix: `/${(process.env.SITE_PREFIX || 's').replace(/^\/+|\/+$/g, '')}`,
  maxUploadBytes: num(process.env.MAX_UPLOAD_MB, 50) * 1024 * 1024,
  maxExtractedBytes: num(process.env.MAX_EXTRACTED_MB, 200) * 1024 * 1024,
  maxFiles: num(process.env.MAX_FILES, 2000),
  // Serves uploaded pages inside a CSP sandbox so their JS cannot touch the
  // admin origin's storage or call the API. Disable only if you trust uploads.
  sandboxSites: bool(process.env.SANDBOX_SITES, true),
  // Serve index.html for unknown paths inside a site (SPA-style routing).
  spaFallback: bool(process.env.SPA_FALLBACK, false),
};
