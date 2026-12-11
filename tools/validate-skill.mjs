// Validates the skill folder against the Agent Skills specification
// (https://agentskills.io/specification) and this repository's conventions.
// Exits with code 1 and a list of problems when something is wrong.
//
//   node tools/validate-skill.mjs

import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = path.join(ROOT, 'skills', 'scs-assessment');
const problems = [];
const check = (ok, message) => {
  if (!ok) problems.push(message);
};
const exists = (file) => stat(file).then(() => true, () => false);

/** Minimal parser for the flat frontmatter this skill uses (key: value, one nested map). */
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  const data = {};
  let parent = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const nested = /^\s{2,}([\w-]+):\s*(.*)$/.exec(line);
    const top = /^([\w-]+):\s*(.*)$/.exec(line);
    if (nested && parent) data[parent][nested[1]] = nested[2].replace(/^"(.*)"$/, '$1');
    else if (top) {
      if (top[2] === '') {
        parent = top[1];
        data[parent] = {};
      } else {
        parent = null;
        data[top[1]] = top[2].replace(/^"(.*)"$/, '$1');
      }
    } else return null;
  }
  return { data, body: match[2] };
}

const skillMd = await readFile(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
const parsed = parseFrontmatter(skillMd);
check(parsed, 'SKILL.md の先頭に YAML のフロントマターが必要です');
if (parsed) {
  const { data, body } = parsed;
  const allowed = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];
  for (const key of Object.keys(data)) check(allowed.includes(key), `フロントマターの項目「${key}」は仕様にありません`);

  check(typeof data.name === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.name) && data.name.length <= 64, 'name は 1〜64 文字の英小文字・数字・単独のハイフンで指定してください');
  check(data.name === path.basename(SKILL_DIR), `name「${data.name}」がディレクトリ名「${path.basename(SKILL_DIR)}」と一致しません`);
  check(typeof data.description === 'string' && data.description.length >= 1 && data.description.length <= 1024, `description は 1〜1024 文字にしてください（現在 ${data.description?.length ?? 0} 文字）`);
  check(!/[<>]/.test(data.description ?? ''), 'description に山括弧（< >）は使えません');
  check(data.compatibility === undefined || (data.compatibility.length >= 1 && data.compatibility.length <= 500), 'compatibility は 1〜500 文字にしてください');
  check(data.metadata === undefined || Object.values(data.metadata).every((v) => typeof v === 'string'), 'metadata の値は文字列にしてください');

  const lines = body.split('\n').length;
  check(lines < 500, `SKILL.md の本文は 500 行未満にしてください（現在 ${lines} 行）`);
  check(body.length < 25_000, `SKILL.md の本文が長すぎます（現在 ${body.length} 文字）`);

  // Relative links must resolve, and stay one level deep.
  for (const m of body.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    check(await exists(path.join(SKILL_DIR, m[1])), `SKILL.md のリンク先のファイルがありません: ${m[1]}`);
    check(m[1].split('/').length <= 2, `参照するファイルは1階層までにしてください: ${m[1]}`);
  }
  for (const m of body.matchAll(/<skill-dir>\/([\w./-]+)/g)) check(await exists(path.join(SKILL_DIR, m[1])), `SKILL.md が参照しているファイルがありません: ${m[1]}`);

  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  check(data.metadata?.version === pkg.version, `metadata.version（${data.metadata?.version}）が package.json の version（${pkg.version}）と一致しません`);
  check(!pkg.dependencies && !pkg.devDependencies, 'package.json に依存パッケージを宣言しないでください');
  const cli = await readFile(path.join(SKILL_DIR, 'scripts/lib/cli.mjs'), 'utf8');
  check(cli.includes(`VERSION = '${pkg.version}'`), 'scripts/lib/cli.mjs の VERSION が package.json の version と一致しません');
  const core = await readFile(path.join(SKILL_DIR, 'scripts/core/index.mjs'), 'utf8');
  check(core.includes(`CORE_VERSION = '${pkg.version}'`), 'コアの CORE_VERSION が package.json の version と一致しません');
  for (const manifest of ['.claude-plugin/plugin.json']) {
    const json = JSON.parse(await readFile(path.join(ROOT, manifest), 'utf8'));
    check(json.version === pkg.version, `${manifest} の version が package.json の version と一致しません`);
    check(json.name === data.name, `${manifest} の name がスキル名と一致しません`);
  }
}

// The skill folder must be self-contained: no imports that leave it, no dependencies.
async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}
for await (const file of walk(path.join(SKILL_DIR, 'scripts'))) {
  if (!file.endsWith('.mjs')) continue;
  const source = await readFile(file, 'utf8');
  // Static imports/re-exports (possibly multi-line) and dynamic import() with a literal.
  const IMPORTS = /^\s*(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;
  for (const m of source.matchAll(IMPORTS)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec.startsWith('node:')) continue;
    const rel = path.relative(ROOT, file);
    check(spec.startsWith('.'), `${rel} がパッケージ（${spec}）を読み込んでいます。スキルは依存パッケージなしで動作する必要があります`);
    if (spec.startsWith('.')) {
      const target = path.resolve(path.dirname(file), spec);
      check(target.startsWith(SKILL_DIR + path.sep), `${rel} がスキルのフォルダの外のファイルを読み込んでいます: ${spec}`);
      check(await exists(target), `${rel} が読み込むファイルがありません: ${spec}`);
    }
  }
}
for (const required of ['scripts/scs.mjs', 'scripts/core/index.mjs', 'references/workflows.md', 'references/scope.md', 'references/review.md', 'references/sources-and-privacy.md', 'references/cli.md', 'agents/openai.yaml']) {
  check(await exists(path.join(SKILL_DIR, required)), `${required} がありません`);
}
for (const required of ['README.md', 'README.en.md', 'LICENSE', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'docs/sources.md', 'docs/known-limitations.md', 'docs/architecture.md', 'docs/workspace-schema.md', '.claude-plugin/marketplace.json', '.github/workflows/ci.yml']) {
  check(await exists(path.join(ROOT, required)), `${required} がありません`);
}

// Links between the reference files must resolve as well.
for await (const file of walk(path.join(SKILL_DIR, 'references'))) {
  const text = await readFile(file, 'utf8');
  for (const m of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    check(await exists(path.resolve(path.dirname(file), m[1])), `${path.relative(ROOT, file)} のリンク先のファイルがありません: ${m[1]}`);
  }
}
// The bundle never carries official documents or anyone's workspace.
for await (const file of walk(SKILL_DIR)) {
  check(!/\.(xlsx|xlsm|pdf|docx)$/i.test(file), `スキルのフォルダに文書ファイルを含めないでください: ${path.relative(ROOT, file)}`);
  check(path.basename(file) !== 'workspace.json', `スキルのフォルダにワークスペースを含めないでください: ${path.relative(ROOT, file)}`);
}

if (problems.length) {
  console.error(`スキルの検証で問題が見つかりました:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('スキルの検証に成功しました（フロントマター、リンク、バージョン、単体での動作）。');
