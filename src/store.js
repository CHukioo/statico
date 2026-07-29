import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

/**
 * Tiny JSON-file backed store. Everything lives in memory; writes are atomic
 * (write temp + rename) and serialized through a promise chain.
 */
let sites = new Map();
let writeChain = Promise.resolve();

export async function initStore() {
  await fs.mkdir(config.sitesDir, { recursive: true });
  await fs.mkdir(config.tmpDir, { recursive: true });
  try {
    const raw = await fs.readFile(config.dbFile, 'utf8');
    const parsed = JSON.parse(raw);
    sites = new Map(Object.entries(parsed.sites ?? {}));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    await persist();
  }
}

function persist() {
  writeChain = writeChain.then(async () => {
    const payload = JSON.stringify(
      { version: 1, sites: Object.fromEntries(sites) },
      null,
      2
    );
    const tmp = path.join(config.tmpDir, `sites.${process.pid}.json`);
    await fs.writeFile(tmp, payload, 'utf8');
    await fs.rename(tmp, config.dbFile);
  });
  return writeChain;
}

export function getSite(slug) {
  return sites.get(slug);
}

export function hasSite(slug) {
  return sites.has(slug);
}

export function listSites() {
  return [...sites.values()].sort(
    (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)
  );
}

export async function saveSite(site) {
  sites.set(site.slug, site);
  await persist();
  return site;
}

export async function deleteSite(slug) {
  if (!sites.delete(slug)) return false;
  await persist();
  return true;
}
