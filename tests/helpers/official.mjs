// Locate the official IPA files for the acceptance tests.
//
// They are not in this repository (see docs/sources.md). Put them in
// sources/official/, or point SCS_OFFICIAL_DIR at a folder that holds them.
// Files are recognised by SHA-256, so their names do not matter.

import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_DOCUMENTS } from '../../packages/core/src/standard/known.mjs';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OFFICIAL_DIR = process.env.SCS_OFFICIAL_DIR ? path.resolve(process.env.SCS_OFFICIAL_DIR) : path.join(ROOT, 'sources', 'official');

async function locate() {
  const found = {};
  for (const name of await readdir(OFFICIAL_DIR).catch(() => [])) {
    if (!/\.(xlsx|pdf)$/i.test(name)) continue;
    const file = path.join(OFFICIAL_DIR, name);
    const hash = createHash('sha256').update(await readFile(file)).digest('hex');
    const doc = KNOWN_DOCUMENTS.find((d) => d.sha256 === hash);
    if (doc) found[doc.id] = file;
  }
  return found;
}

/** { 'SCS-400': path, 'SCS-410AP': path, 'SCS-410': path, 'SCS-620': path } for the files that are present. */
export const official = await locate();
export const haveAll = KNOWN_DOCUMENTS.every((d) => official[d.id]);
export const skipReason = haveAll ? false : `official IPA files not found in ${OFFICIAL_DIR} (present: ${Object.keys(official).join(', ') || 'none'}); see docs/sources.md`;
export const officialFiles = () => KNOWN_DOCUMENTS.map((d) => official[d.id]);
