// Copies packages/core/src into the skill (skills/scs-assessment/scripts/core) so
// that the installed skill is self-contained. The copy is committed; a test checks
// that it is identical to the source.
//
//   node tools/sync-core.mjs           copy
//   node tools/sync-core.mjs --check   exit 1 if the copy is out of date

import { cp, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'packages/core/src');
const TARGET = path.join(ROOT, 'skills/scs-assessment/scripts/core');

async function list(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await list(full, base)));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

export async function coreIsInSync() {
  const a = await list(SOURCE);
  const b = await list(TARGET);
  if (JSON.stringify(a) !== JSON.stringify(b)) return false;
  for (const file of a) if (!(await readFile(path.join(SOURCE, file))).equals(await readFile(path.join(TARGET, file)))) return false;
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    if (!(await coreIsInSync())) {
      console.error('skills/scs-assessment/scripts/core が最新ではありません。node tools/sync-core.mjs を実行してください');
      process.exit(1);
    }
    console.log('コアのコピーは最新です');
  } else {
    await rm(TARGET, { recursive: true, force: true });
    await cp(SOURCE, TARGET, { recursive: true });
    console.log(`skills/scs-assessment/scripts/core に ${(await list(TARGET)).length} ファイルをコピーしました`);
  }
}
