// The skill folder works on its own, copied to a clean place, as an agent host would install it.
// Runs the real entry point in a separate process, from an unrelated working directory.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { tempDir } from '../helpers/cli.mjs';
import { ROOT, officialFiles, skipReason } from '../helpers/official.mjs';
import { buildFixtureWorkbook } from '../helpers/fixture.mjs';

const exec = promisify(execFile);

async function install(t) {
  const home = await tempDir(t, 'scs-install-');
  // The layouts used by the hosts: ~/.claude/skills/<name>/ (Claude Code) and ~/.agents/skills/<name>/ (Codex).
  const skill = path.join(home, '.claude', 'skills', 'scs-assessment');
  await cp(path.join(ROOT, 'skills', 'scs-assessment'), skill, { recursive: true });
  const cwd = path.join(home, 'somewhere-else');
  await cp(path.join(ROOT, 'skills', 'scs-assessment', 'agents'), cwd, { recursive: true }); // any directory that is not the repository
  const run = async (...args) => {
    try {
      const { stdout, stderr } = await exec(process.execPath, [path.join(skill, 'scripts', 'scs.mjs'), ...args], { cwd, env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR ?? '' } });
      return { code: 0, stdout, stderr };
    } catch (err) {
      return { code: err.code, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
  };
  return { home, skill, cwd, run };
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

test('the installed folder is complete: instructions, references, scripts, and nothing else', async (t) => {
  const { skill } = await install(t);
  const files = [];
  for await (const f of walk(skill)) files.push(path.relative(skill, f).split(path.sep).join('/'));
  assert.ok(files.includes('SKILL.md'));
  assert.ok(files.includes('scripts/scs.mjs'));
  assert.ok(files.includes('scripts/core/index.mjs'));
  assert.ok(files.includes('agents/openai.yaml'));
  for (const f of files) assert.match(f, /^(SKILL\.md|agents\/openai\.yaml|references\/[\w-]+\.md|scripts\/[\w/.-]+\.mjs)$/, `unexpected file in the bundle: ${f}`);

  // Front matter a host needs to discover the skill.
  // Normalised, so that the check also holds where the file was checked out with CRLF line endings.
  const skillMd = (await readFile(path.join(skill, 'SKILL.md'), 'utf8')).replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(skillMd)[1];
  assert.match(front, /^name: scs-assessment$/m);
  assert.match(front, /^description: .{50,1024}$/m);
  // Every file the instructions point to is in the folder.
  const docs = [skillMd, ...(await Promise.all(files.filter((f) => f.startsWith('references/')).map((f) => readFile(path.join(skill, f), 'utf8'))))];
  for (const [i, text] of docs.entries()) {
    const base = i === 0 ? skill : path.join(skill, 'references');
    for (const m of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(m[1])) continue;
      assert.ok(files.includes(path.relative(skill, path.resolve(base, m[1])).split(path.sep).join('/')), `linked file is missing from the bundle: ${m[1]}`);
    }
  }
  // Codex metadata.
  const yaml = await readFile(path.join(skill, 'agents', 'openai.yaml'), 'utf8');
  assert.match(yaml, /^interface:\n {2}display_name: ".+"\n {2}short_description: ".+"/);
});

test('it runs from the installed location with nothing from the repository', async (t) => {
  const { home, run } = await install(t);
  const version = await run('version');
  assert.equal(version.code, 0, version.stderr);
  assert.match(version.stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(JSON.parse((await run('sources', 'list', '--json')).stdout).documents.length, 4);
  assert.match((await run('help')).stdout, /sources import/);

  // Without the official documents, the next step is stated clearly.
  const ws = path.join(home, 'work', 'ws');
  assert.equal((await run('init', ws)).code, 0);
  const status = await run('status', '-w', ws);
  assert.equal(status.code, 1);
  assert.match(status.stderr, /sources import/);
  assert.match(status.stderr, /sources list/);

  // A workbook is read and reviewed from there too.
  const template = path.join(home, 'template.xlsx');
  const filled = path.join(home, 'filled.xlsx');
  await writeFile(template, buildFixtureWorkbook());
  await writeFile(filled, buildFixtureWorkbook({ fill: { P19: '適合' } }));
  assert.equal((await run('sources', 'import', '-w', ws, template)).code, 0);
  const review = await run('review', filled, '-w', ws, '--today', '2026-12-10', '--json', '--all');
  assert.equal(review.code, 0, review.stderr);
  assert.ok(JSON.parse(review.stdout).findings.length > 5);
  const refused = await run('export', 'xlsx', '-w', ws);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^エラー: /);
  // Exit codes and streams: errors go to stderr, JSON errors to stdout.
  const jsonError = await run('status', '-w', path.join(home, 'none'), '--json');
  assert.equal(jsonError.code, 1);
  assert.equal(JSON.parse(jsonError.stdout).ok, false);
});

test('with the official documents: import, assess, export and hash from the installed location', { skip: skipReason }, async (t) => {
  const { home, run } = await install(t);
  const ws = path.join(home, 'work', 'ws');
  await run('init', ws, '--name', '架空株式会社');
  const imported = await run('sources', 'import', '-w', ws, ...officialFiles(), '--json');
  assert.equal(imported.code, 0, imported.stderr);
  assert.equal(JSON.parse(imported.stdout).officialExportAllowed, true);
  assert.equal((await run('org', 'set', '-w', ws, '--name', '架空株式会社', '--confirmed', '--by', '総務 架空太郎')).code, 0);
  assert.equal((await run('assess', 'result', '1-2-1-1.1', '-w', ws, '--status', 'conform_candidate')).code, 0);
  assert.equal((await run('assess', 'confirm', 'result:1-2-1-1.1', '-w', ws, '--confirmed', '--by', '架空 太郎')).code, 0);
  const exported = await run('export', 'xlsx', '-w', ws, '--json');
  assert.equal(exported.code, 0, exported.stderr);
  const out = JSON.parse(exported.stdout);
  assert.equal(out.cellsWritten, 2);
  const hashed = await run('hash', out.file, '--json');
  assert.equal(JSON.parse(hashed.stdout).sha256, out.sha256);
  const review = await run('review', out.file, '--today', '2026-12-10', '--json', '--all');
  assert.equal(JSON.parse(review.stdout).templateStatus, 'official-content-intact');
});
