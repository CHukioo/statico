import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { config } from './config.js';

export class UploadError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const IGNORED = (name) =>
  name.startsWith('__MACOSX/') ||
  name.split('/').some((part) => part === '.DS_Store' || part === 'Thumbs.db');

/** Reject absolute paths, drive letters and any traversal outside the target. */
function safeEntryPath(targetDir, entryName) {
  const normalized = entryName.replace(/\\/g, '/');
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').includes('..')
  ) {
    throw new UploadError(`Unsafe path in archive: ${entryName}`);
  }
  const full = path.resolve(targetDir, normalized);
  const root = path.resolve(targetDir) + path.sep;
  if (!full.startsWith(root)) {
    throw new UploadError(`Unsafe path in archive: ${entryName}`);
  }
  return full;
}

/**
 * Zips exported from a folder usually wrap everything in one directory.
 * If every entry shares a single top-level folder, strip it.
 */
function commonPrefix(names) {
  const first = names[0].split('/')[0];
  if (!first) return '';
  const allShare = names.every((name) => name.startsWith(`${first}/`));
  return allShare ? `${first}/` : '';
}

/**
 * Extracts `buffer` into `targetDir` and returns { fileCount, bytes, entry }.
 * `entry` is the file served for the site root.
 */
export async function extractSite(buffer, targetDir) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new UploadError('That file is not a readable .zip archive.');
  }

  const entries = zip
    .getEntries()
    .filter((entry) => !entry.isDirectory && !IGNORED(entry.entryName));

  if (entries.length === 0) {
    throw new UploadError('The archive is empty.');
  }
  if (entries.length > config.maxFiles) {
    throw new UploadError(
      `Archive contains ${entries.length} files (limit is ${config.maxFiles}).`
    );
  }

  const totalBytes = entries.reduce(
    (sum, entry) => sum + (entry.header.size || 0),
    0
  );
  if (totalBytes > config.maxExtractedBytes) {
    throw new UploadError(
      `Uncompressed contents are ${(totalBytes / 1024 / 1024).toFixed(1)} MB (limit is ${Math.round(
        config.maxExtractedBytes / 1024 / 1024
      )} MB).`
    );
  }

  const prefix = commonPrefix(entries.map((e) => e.entryName.replace(/\\/g, '/')));
  const files = entries
    .map((entry) => ({
      entry,
      relPath: entry.entryName.replace(/\\/g, '/').slice(prefix.length),
    }))
    .filter((file) => file.relPath !== '');

  const rootFiles = files.filter((file) => !file.relPath.includes('/'));
  let entryFile = rootFiles.find((f) => f.relPath.toLowerCase() === 'index.html');
  if (!entryFile) {
    const htmlAtRoot = rootFiles.filter((f) => /\.html?$/i.test(f.relPath));
    if (htmlAtRoot.length === 1) {
      entryFile = htmlAtRoot[0];
    } else {
      throw new UploadError(
        'No index.html found at the top level of the archive. Zip the contents of your site folder, not the folder itself — or include an index.html.'
      );
    }
  }

  await fs.mkdir(targetDir, { recursive: true });
  let written = 0;
  for (const { entry, relPath } of files) {
    const full = safeEntryPath(targetDir, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, entry.getData());
    written += entry.header.size || 0;
  }

  return { fileCount: files.length, bytes: written, entry: entryFile.relPath };
}
