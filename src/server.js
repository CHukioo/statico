import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { config } from './config.js';
import { initStore, listSites } from './store.js';
import { apiRouter } from './routes/api.js';
import { siteRouter } from './routes/serve.js';
import { UploadError } from './zip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');

async function clearStagingDirs() {
  const entries = await fs.readdir(config.tmpDir, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('up-'))
      .map((entry) => fs.rm(path.join(config.tmpDir, entry.name), { recursive: true, force: true }))
  );
}

await initStore();
await clearStagingDirs();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true); // Coolify / Traefik terminate TLS in front of us.

app.get('/health', (req, res) => res.json({ ok: true, sites: listSites().length }));

app.get('/api/config', (req, res) => {
  res.json({
    sitePrefix: config.sitePrefix,
    maxUploadMb: Math.round(config.maxUploadBytes / 1024 / 1024),
    maxExtractedMb: Math.round(config.maxExtractedBytes / 1024 / 1024),
    maxFiles: config.maxFiles,
  });
});

app.use('/api', apiRouter);
app.use(config.sitePrefix, siteRouter);
app.use(express.static(publicDir, { index: 'index.html', maxAge: '5m' }));

app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity.
app.use((err, req, res, next) => {
  if (err instanceof UploadError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? `The archive is larger than the ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB limit.`
        : `Upload rejected: ${err.message}`;
    return res.status(413).json({ error: message });
  }
  console.error('[statico] unhandled error', err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`[statico] listening on http://${config.host}:${config.port}`);
  console.log(`[statico] data dir: ${config.dataDir}`);
  console.log(`[statico] sites served under ${config.sitePrefix}/<slug>/`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[statico] ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
