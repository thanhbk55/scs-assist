// File-system side of the tool: the workspace directory, the official source
// files, and safe reading and writing.
//
// Safety rules kept here:
//   - only regular files the user named are read (no directory scans, no symlinks);
//   - size limits before reading;
//   - every write is atomic, and the previous workspace file is kept as a backup;
//   - nothing is written outside the workspace directory, and input files are never modified;
//   - no network access except in fetchSources(), which the user must start explicitly.

import { createHash, randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  KNOWN_DOCUMENTS, StandardError, WorkbookError, WorkspaceError, buildSnapshot, guessDocumentId, identifyDocument,
  openWorkbook, parseAssessmentTemplate, parseCriteriaWorkbook, validateWorkspace,
} from '../core/index.mjs';

export class UserError extends Error {}

export const codec = {
  inflateRaw: (bytes, size) => new Uint8Array(zlib.inflateRawSync(bytes, size ? { maxOutputLength: size + 1 } : undefined)),
  deflateRaw: (bytes) => new Uint8Array(zlib.deflateRawSync(bytes, { level: 9 })),
};

const LIMITS = { xlsx: 20 * 1024 * 1024, pdf: 60 * 1024 * 1024, json: 20 * 1024 * 1024, any: 200 * 1024 * 1024 };
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BACKUPS_KEPT = 30;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const nowIso = () => new Date().toISOString();
const stampForFile = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

/** Read a file the user named. Refuses anything that is not a regular file, and anything too large. */
export async function readUserFile(file, kind = 'any') {
  const full = path.resolve(file);
  let info;
  try {
    info = await lstat(full);
  } catch {
    throw new UserError(`ファイルが見つかりません: ${file}`);
  }
  if (info.isSymbolicLink()) throw new UserError(`シンボリックリンクは読み込みません: ${file}（リンク先のファイルを指定してください）`);
  if (!info.isFile()) throw new UserError(`通常のファイルではありません: ${file}`);
  if (info.size > LIMITS[kind]) throw new UserError(`ファイルが大きすぎます（${info.size} バイト、上限 ${LIMITS[kind]} バイト）: ${file}`);
  return { path: full, name: path.basename(full), bytes: new Uint8Array(await readFile(full)) };
}

export async function openWorkbookFile(file) {
  const f = await readUserFile(file, 'xlsx');
  try {
    return { ...f, workbook: openWorkbook(f.bytes, codec) };
  } catch (err) {
    if (err instanceof WorkbookError) throw new UserError(`${f.name}: ${err.message}`);
    throw err;
  }
}

/** Write a file by writing a temporary file next to it and renaming: a crash never leaves a half-written file. */
export async function writeAtomic(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
  await rename(temp, file);
}

/** A path inside a directory, refusing names that would leave it. */
export function inside(dir, ...parts) {
  const full = path.resolve(dir, ...parts);
  const base = path.resolve(dir);
  if (full !== base && !full.startsWith(base + path.sep)) throw new UserError(`ワークスペースの外には書き込みません: ${parts.join('/')}`);
  return full;
}

// ---------------------------------------------------------------- workspace directory

const WORKSPACE_FILE = 'workspace.json';
const SEAL_FILE = '.workspace.sha256';
const SUBDIRS = ['sources', 'input', 'documents', 'exports', 'backups'];
const README = `このフォルダは SCS Assist のワークスペースです。

  workspace.json   自己評価の内容（回答、評価結果、証跡の一覧など）
  sources/         取り込んだ IPA の公式文書とその解析結果（再配布しないでください）
  input/           レビュー対象として読み込みを許可したファイルの置き場（任意）
  documents/       作成した文書の下書き
  exports/         出力したアセスメントシート（下書き）やレポート
  backups/         workspace.json の自動バックアップ

機密情報を含む場合があります。Git やクラウドストレージで共有する前に、内容と共有範囲を確認してください。
すべてのファイルを Git の対象外にする .gitignore を置いています。
`;

export function workspacePaths(dir) {
  const root = path.resolve(dir);
  return { root, file: path.join(root, WORKSPACE_FILE), sources: path.join(root, 'sources'), snapshot: path.join(root, 'sources', 'snapshot.json'), sourceList: path.join(root, 'sources', 'sources.json'), documents: path.join(root, 'documents'), exports: path.join(root, 'exports'), backups: path.join(root, 'backups'), input: path.join(root, 'input') };
}

export async function createWorkspaceDir(dir) {
  const p = workspacePaths(dir);
  if (p.root === SKILL_DIR || p.root.startsWith(SKILL_DIR + path.sep)) throw new UserError('ワークスペースは、スキルのインストール先とは別の場所に作成してください。');
  const existing = await readdir(p.root).catch(() => null);
  if (existing && existing.length > 0) throw new UserError(`フォルダが空ではありません: ${p.root}（新しいフォルダを指定してください）`);
  await mkdir(p.root, { recursive: true });
  for (const sub of SUBDIRS) await mkdir(path.join(p.root, sub), { recursive: true });
  await writeFile(path.join(p.root, '.gitignore'), '# 自己評価の内容や公式文書を誤って公開しないための設定です。\n*\n', { flag: 'wx' });
  await writeFile(path.join(p.root, 'README.txt'), README, { flag: 'wx' });
  return p;
}

export async function loadWorkspace(dir) {
  const p = workspacePaths(dir);
  let raw;
  try {
    raw = await readFile(p.file, 'utf8');
  } catch {
    throw new UserError(`ワークスペースが見つかりません: ${p.root}（init で作成するか、フォルダを確認してください）`);
  }
  let ws;
  try {
    ws = JSON.parse(raw);
  } catch {
    throw new UserError(`workspace.json を読み取れません（JSON として不正です）。backups/ に直前の版があります: ${p.backups}`);
  }
  const errors = validateWorkspace(ws);
  if (errors.length) throw new UserError(`workspace.json の内容に問題があります:\n- ${errors.slice(0, 10).join('\n- ')}`);
  // The tool seals what it saves. A different file means it was changed by something else.
  const seal = await readFile(path.join(p.root, SEAL_FILE), 'utf8').catch(() => null);
  Object.defineProperty(ws, 'editedOutside', { value: seal !== null && seal.trim() !== sha256(new TextEncoder().encode(raw)), enumerable: false });
  return ws;
}

export async function saveWorkspace(dir, ws) {
  const p = workspacePaths(dir);
  const errors = validateWorkspace(ws);
  if (errors.length) throw new WorkspaceError(`内部エラー: 不正なワークスペースは保存しません: ${errors[0]}`);
  const previous = await readFile(p.file).catch(() => null);
  if (previous) {
    await mkdir(p.backups, { recursive: true });
    await writeAtomic(path.join(p.backups, `workspace-${stampForFile(nowIso())}-${randomBytes(2).toString('hex')}.json`), previous);
    const old = (await readdir(p.backups)).filter((f) => /^workspace-.*\.json$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - BACKUPS_KEPT))) await rm(path.join(p.backups, f), { force: true });
  }
  const text = `${JSON.stringify(ws, null, 2)}\n`;
  await writeAtomic(p.file, text);
  await writeAtomic(path.join(p.root, SEAL_FILE), `${sha256(new TextEncoder().encode(text))}\n`);
}

export async function loadSnapshot(dir) {
  const p = workspacePaths(dir);
  try {
    return JSON.parse(await readFile(p.snapshot, 'utf8'));
  } catch {
    throw new UserError(`公式文書がまだ取り込まれていません。先に次を実行してください: scs sources import -w "${p.root}" <SCS-410AP の .xlsx> <SCS-400 の .xlsx> …\n入手先は「scs sources list」で確認できます。`);
  }
}

// ---------------------------------------------------------------- official sources

/** Work out which official document a file is, by hash first and by content second. */
async function classify(file) {
  const hash = sha256(file.bytes);
  const known = identifyDocument(hash);
  if (known) return { documentId: known.id, sha256: hash, known, parsed: null };
  const ext = path.extname(file.name).toLowerCase();
  if (ext === '.pdf') {
    if (!(file.bytes[0] === 0x25 && file.bytes[1] === 0x50 && file.bytes[2] === 0x44 && file.bytes[3] === 0x46)) throw new UserError(`${file.name}: PDF ファイルではありません`);
    const guess = guessDocumentId(file.name);
    if (guess !== 'SCS-410' && guess !== 'SCS-620') throw new UserError(`${file.name}: どの公式文書か判別できません。IPA が公開しているファイル名のまま指定してください（例: SCS-410-self-assess-guide-v1.0.1.pdf）。`);
    return { documentId: guess, sha256: hash, known: null, parsed: null };
  }
  if (ext !== '.xlsx') throw new UserError(`${file.name}: .xlsx または .pdf を指定してください`);
  let workbook;
  try {
    workbook = openWorkbook(file.bytes, codec);
  } catch (err) {
    if (err instanceof WorkbookError) throw new UserError(`${file.name}: ${err.message}`);
    throw err;
  }
  try {
    return { documentId: 'SCS-410AP', sha256: hash, known: null, parsed: await parseAssessmentTemplate(workbook) };
  } catch (err) {
    if (!(err instanceof StandardError)) throw err;
  }
  try {
    return { documentId: 'SCS-400', sha256: hash, known: null, parsed: parseCriteriaWorkbook(workbook) };
  } catch (err) {
    if (!(err instanceof StandardError)) throw err;
  }
  throw new UserError(`${file.name}: SCS-400（要求事項・評価基準）にも SCS-410AP（アセスメントシート）にも見えません。IPA の公式サイトから入手したファイルか確認してください。`);
}

/** Read the given official files and build a snapshot from them. Nothing is written. */
export async function analyzeSources(files) {
  const picked = new Map();
  for (const f of files) {
    const file = f.bytes ? f : await readUserFile(f, path.extname(String(f)).toLowerCase() === '.pdf' ? 'pdf' : 'xlsx');
    const c = await classify(file);
    if (picked.has(c.documentId)) throw new UserError(`${c.documentId} に当たるファイルが複数指定されています（${picked.get(c.documentId).file.name}、${file.name}）`);
    picked.set(c.documentId, { ...c, file });
  }
  const template = picked.get('SCS-410AP');
  if (!template) throw new UserError('アセスメントシート（SCS-410AP の .xlsx）が必要です。入手先は「scs sources list」で確認できます。');
  const parsedTemplate = template.parsed ?? (await parseAssessmentTemplate(openWorkbook(template.file.bytes, codec)));
  const criteriaSource = picked.get('SCS-400');
  const criteria = criteriaSource ? criteriaSource.parsed ?? parseCriteriaWorkbook(openWorkbook(criteriaSource.file.bytes, codec)) : null;
  const sources = [...picked.values()].map((s) => ({ documentId: s.documentId, fileName: s.file.name, sha256: s.sha256, bytes: s.file.bytes.length }));
  const snapshot = await buildSnapshot({ template: parsedTemplate, criteria, sources });
  return { snapshot, picked };
}

const storedName = (documentId, hash, fileName) => `${documentId}__${hash.slice(0, 12)}${path.extname(fileName).toLowerCase()}`;

/** Copy the official files into the workspace and store the snapshot built from them. */
export async function storeSources(dir, { snapshot, picked }) {
  const p = workspacePaths(dir);
  await mkdir(p.sources, { recursive: true });
  const list = [];
  for (const s of picked.values()) {
    const name = storedName(s.documentId, s.sha256, s.file.name);
    await writeAtomic(inside(p.sources, name), s.file.bytes);
    list.push({ documentId: s.documentId, originalName: s.file.name, storedAs: name, sha256: s.sha256, bytes: s.file.bytes.length, version: s.known?.version ?? null, status: s.known ? 'verified' : 'unknown-version', importedAt: nowIso() });
  }
  await writeAtomic(p.sourceList, `${JSON.stringify({ snapshotId: snapshot.snapshotId, files: list }, null, 2)}\n`);
  await writeAtomic(p.snapshot, `${JSON.stringify(snapshot)}\n`);
  return list;
}

/** Bytes of the stored, unmodified official assessment workbook. Verified against its recorded hash before use. */
export async function officialTemplateBytes(dir, snapshot) {
  const p = workspacePaths(dir);
  const source = snapshot.sources.find((s) => s.documentId === 'SCS-410AP');
  const file = inside(p.sources, storedName('SCS-410AP', source.sha256, source.fileName));
  const bytes = new Uint8Array(await readFile(file).catch(() => fail(`取り込み済みの公式様式が見つかりません: ${file}`)));
  if (sha256(bytes) !== source.sha256) throw new UserError('取り込み済みの公式様式が変更されています（ハッシュ値が一致しません）。sources import をやり直してください。');
  return bytes;
}
const fail = (message) => {
  throw new UserError(message);
};

/**
 * Download the registered official documents from IPA. The only network access in the tool,
 * and only when the user asks for it. HTTPS to www.ipa.go.jp only; redirects are not followed.
 */
export async function fetchSources(targetDir) {
  await mkdir(targetDir, { recursive: true });
  const out = [];
  for (const doc of KNOWN_DOCUMENTS) {
    const url = new URL(doc.url);
    if (url.protocol !== 'https:' || url.hostname !== 'www.ipa.go.jp') throw new UserError(`登録された URL が IPA の公式サイトではありません: ${doc.url}`);
    const bytes = await new Promise((resolve, reject) => {
      const request = https.get(url, { headers: { 'User-Agent': 'scs-assist (official document download)' }, timeout: 60000 }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new UserError(`${doc.fileName}: ダウンロードできませんでした（HTTP ${res.statusCode}）。IPA のサイトで公開場所が変わった可能性があります: ${doc.url}`));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > LIMITS.pdf) request.destroy(new UserError(`${doc.fileName}: 想定より大きいファイルです`));
          else chunks.push(chunk);
        });
        res.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
      });
      request.on('timeout', () => request.destroy(new UserError(`${doc.fileName}: タイムアウトしました`)));
      request.on('error', (err) => reject(err instanceof UserError ? err : new UserError(`${doc.fileName}: ダウンロードできませんでした（${err.code ?? err.message}）。ブラウザで ${doc.url} から入手し、sources import で取り込んでください。`)));
    });
    const hash = sha256(bytes);
    const file = inside(targetDir, doc.fileName);
    await writeAtomic(file, bytes);
    out.push({ documentId: doc.id, file, sha256: hash, matchesRegistered: hash === doc.sha256, version: doc.version });
  }
  return out;
}

export { copyFile, stat };
