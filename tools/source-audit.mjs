// Maintainer tool. Verifies the official IPA files in sources/official/ against
// sources/manifest.json (and, by hash only, the registration procedure files in
// sources/official/procedures/), studies their real structure, and writes:
//
//   docs/source-audit.md                      what was found, counted and compared
//   packages/core/src/standard/known.mjs      the pinned facts the tool ships with:
//                                             document hashes, the verified template
//                                             mapping, and page locators into the PDFs
//
//   node tools/source-audit.mjs --scs410-text <dir> --scs620-text <dir>
//
// The two --*-text directories hold one UTF-8 text file per PDF page (p001.txt …).
// On macOS: swift tools/pdf-text.swift <file.pdf> <dir>. Elsewhere, any PDF text
// extractor that keeps pages apart will do. No official text is written to the
// outputs: only identifiers, counts, cell addresses and page numbers.
//
// Nothing here is used at run time by the skill.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { openWorkbook } from '../packages/core/src/xlsx/workbook.mjs';
import { parseCriteriaWorkbook } from '../packages/core/src/standard/criteria.mjs';
import { parseAssessmentTemplate, describeMapping, inputCells } from '../packages/core/src/standard/template.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const codec = { inflateRaw: (b) => new Uint8Array(zlib.inflateRawSync(b)) };
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'sources/manifest.json'), 'utf8'));
const today = new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- 1. files and hashes
const docs = {};
const fileRows = [];
for (const d of manifest.documents) {
  const file = path.join(ROOT, 'sources/official', d.fileName);
  if (!existsSync(file)) throw new Error(`${d.fileName} がありません。${d.url} からダウンロードし、sources/official/ に置いてください。`);
  const bytes = new Uint8Array(readFileSync(file));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== d.sha256) throw new Error(`${d.fileName}: SHA-256 が ${sha256} で、sources/manifest.json の ${d.sha256} と一致しません。IPA がファイルを差し替えた場合は、変更内容を確認して sources/manifest.json を更新してください。`);
  docs[d.id] = { ...d, bytes, file };
  fileRows.push(`| ${d.id} | ${d.version} | ${d.updated} | ${bytes.length} | \`${sha256}\` |`);
}
// Registration procedure documents: checked and listed, never parsed. The tool only points to them.
// They live in a subfolder so that tests and the demo, which import every file in sources/official/, do not pick them up.
const procedureRows = [];
for (const d of manifest.procedures) {
  const file = path.join(ROOT, 'sources/official/procedures', d.fileName);
  if (!existsSync(file)) throw new Error(`${d.fileName} がありません。${d.url} からダウンロードし、sources/official/procedures/ に置いてください。`);
  const bytes = readFileSync(file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== d.sha256) throw new Error(`${d.fileName}: SHA-256 が ${sha256} で、sources/manifest.json の ${d.sha256} と一致しません。IPA がファイルを差し替えた場合は、変更内容を確認して sources/manifest.json を更新してください。`);
  if (bytes.length !== d.bytes) throw new Error(`${d.fileName}: ${bytes.length} バイトで、sources/manifest.json の ${d.bytes} と一致しません`);
  // `label` is how IPA names the document (様式-1 has no number of its own); `id` is this tool's key.
  procedureRows.push(`| ${d.label ?? d.id} | ${d.title} | ${d.version ?? '-'} | ${d.updated} | ${bytes.length} | \`${sha256}\` |`);
}
const procedure = (id) => manifest.procedures.find((d) => d.id === id) ?? (() => { throw new Error(`sources/manifest.json の procedures に ${id} がありません`); })();
const guide = procedure('SCS-610');
const hashReport = procedure('SCS-610-F1');

// ---------------------------------------------------------------- 2. workbooks
const criteria = parseCriteriaWorkbook(openWorkbook(docs['SCS-400'].bytes, codec));
const templateWorkbook = openWorkbook(docs['SCS-410AP'].bytes, codec);
const template = await parseAssessmentTemplate(templateWorkbook);
const mapping = describeMapping(template);
const cells = [...inputCells(template).values()];
// SCS-610 p.18 names the sheets that go into the PDF; they must be the workbook's own sheet names.
const pdfSheetsExpected = [mapping.sheets.scope, mapping.sheets.star3];
if (JSON.stringify(guide.pdfSheets) !== JSON.stringify(pdfSheetsExpected)) throw new Error(`sources/manifest.json の SCS-610 pdfSheets ${JSON.stringify(guide.pdfSheets)} が、アセスメントシートのシート名 ${JSON.stringify(pdfSheetsExpected)} と一致しません`);

const norm = (s) => String(s ?? '').replace(/[\s　]+/g, '');
const loose = (s) => norm(s).replace(/[（(]/g, '(').replace(/[）)]/g, ')').replace(/[・•]/g, '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
/** The few characters around the first place two texts differ, for a person to classify. */
function fragment(a, b) {
  const x = loose(a);
  const y = loose(b);
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  const cut = (s) => { const part = s.slice(Math.max(0, i - 4), Math.max(i + 1, s.length - j + 4)); return part.length > 24 ? `${part.slice(0, 24)}…` : part; };
  return `「${cut(x)}」 / 「${cut(y)}」`;
}
const star3 = criteria.criteria.filter((c) => c.level === '★3');
const templateCriteria = new Map();
for (const r of template.star3.rows) if (!templateCriteria.has(r.criterionId)) templateCriteria.set(r.criterionId, r);

const crossCheck = { missingInTemplate: [], missingInCriteria: [], textDiffers: [], textDiffersLoose: [], requirementDiffers: [] };
for (const c of star3) {
  const row = templateCriteria.get(c.criterionId);
  if (!row) { crossCheck.missingInTemplate.push(c.criterionId); continue; }
  if (norm(row.criterionText) !== norm(c.text)) {
    if (loose(row.criterionText) === loose(c.text)) crossCheck.textDiffersLoose.push(c.criterionId);
    else crossCheck.textDiffers.push(`\`${c.criterionId}\` (SCS-400 ${fragment(c.text, row.criterionText)} SCS-410AP)`);
  }
  if (norm(row.requirementText) !== norm(c.requirementText) || row.requirementId !== c.requirementId) crossCheck.requirementDiffers.push(c.criterionId);
}
for (const id of templateCriteria.keys()) if (!star3.some((c) => c.criterionId === id)) crossCheck.missingInCriteria.push(id);

const byMajor = new Map();
for (const c of criteria.criteria) {
  const key = `${c.majorNo} ${c.major}`;
  const m = byMajor.get(key) ?? byMajor.set(key, { req3: new Set(), req4: new Set(), c3: 0, c4: 0 }).get(key);
  if (c.star3) { m.req3.add(c.requirementId); m.c3++; }
  m.req4.add(c.requirementId);
  m.c4++;
}
const rowsPerCriterion = new Map();
for (const r of template.star3.rows) rowsPerCriterion.set(r.criterionId, (rowsPerCriterion.get(r.criterionId) ?? 0) + 1);
const histogram = {};
for (const n of rowsPerCriterion.values()) histogram[n] = (histogram[n] ?? 0) + 1;
const repeated = template.star3.rows.filter((r, i, all) => all.some((o) => o !== r && o.criterionId === r.criterionId && o.conditionNo === r.conditionNo));
const noQuestion = template.star3.rows.filter((r) => !r.questionText);

// ---------------------------------------------------------------- 3. PDF text (appendix and handbook)
function loadPages(dir) {
  if (!dir || !existsSync(dir)) return null;
  return readdirSync(dir).filter((f) => /^p\d+\.txt$/.test(f)).sort().map((f) => readFileSync(path.join(dir, f), 'utf8'));
}
const pages410 = loadPages(opt('scs410-text'));
const pages620 = loadPages(opt('scs620-text'));
if (!pages410 || !pages620) throw new Error('--scs410-text <フォルダ> と --scs620-text <フォルダ> を指定してください（PDF の1ページにつき1つのテキストファイル。このファイルの冒頭を参照）。');

// SCS-410 appendix: one block per criterion.
let text410 = '';
pages410.forEach((p, i) => {
  const lines = p.split('\n').filter((l) => l.trim() !== 'SCS-410 ★3・★4 自己評価等ガイド');
  if (/^\d+$/.test(lines.at(-1)?.trim() ?? '')) lines.pop();
  text410 += `\u0001${i + 1}\u0002${lines.join('\n')}\n`;
});
const pageAt = (index) => Number([...text410.slice(0, index).matchAll(/\u0001(\d+)\u0002/g)].at(-1)?.[1] ?? 0);
const strip = (s) => String(s ?? '').replace(/\u0001\d+\u0002/g, '');
const heads = [...text410.matchAll(/\(\d+\)\s*No\.(\d+-\d+-\d+-\d+)\s*(★[34])/g)];
const appendix = new Map();
heads.forEach((h, i) => {
  const body = text410.slice(h.index, heads[i + 1]?.index ?? text410.length);
  const section = (name, next) => {
    const a = body.indexOf(`【${name}】`);
    if (a < 0) return null;
    const ends = next.map((n) => body.indexOf(n, a + 1)).filter((x) => x > 0);
    return strip(body.slice(a + name.length + 2, ends.length ? Math.min(...ends) : body.length));
  };
  // A method block ends where the next requirement heading ("4-1-2 管理者IDの管理手続" …) begins.
  const method = (section('自己評価方法', ['【要求事項】']) ?? '').replace(/(?:\n\d+(?:\.|(?:-\d+){1,2})\s+\S[^\n]*)+\n?$/, '');
  appendix.set(h[1], {
    level: h[2],
    page: pageAt(h.index),
    exclusion: norm(section('対象外となるための条件', ['【適合基準】'])),
    conditions: section('適合基準', ['【自己評価方法】']) ?? '',
    methods: method,
  });
});
const appendixStar3 = [...appendix].filter(([, a]) => a.level === '★3');
const pdfVsWorkbook = { conditionExact: 0, conditionLoose: [], conditionDiffers: [], methodExact: 0, methodLoose: [], methodDiffers: [], notInAppendix: [] };
for (const id of templateCriteria.keys()) {
  const a = appendix.get(id);
  if (!a) { pdfVsWorkbook.notInAppendix.push(id); continue; }
  const rows = template.star3.rows.filter((r) => r.criterionId === id);
  // The workbook repeats a condition on every row that shares it; the appendix states it once.
  const conditions = [...new Map(rows.map((r) => [r.conditionNo, r.conditionText])).values()].join('');
  const methods = rows.map((r) => r.methodText).join('');
  if (norm(conditions) === norm(a.conditions)) pdfVsWorkbook.conditionExact++;
  else if (loose(conditions) === loose(a.conditions)) pdfVsWorkbook.conditionLoose.push(id);
  else pdfVsWorkbook.conditionDiffers.push(`\`${id}\` (workbook ${fragment(conditions, a.conditions)} PDF)`);
  if (norm(methods) === norm(a.methods)) pdfVsWorkbook.methodExact++;
  else if (loose(methods) === loose(a.methods)) pdfVsWorkbook.methodLoose.push(id);
  else pdfVsWorkbook.methodDiffers.push(`\`${id}\` (workbook ${fragment(methods, a.methods)} PDF)`);
}

// SCS-620: where each criterion is listed and explained.
const handbook = {};
pages620.forEach((p, i) => {
  const page = i + 1;
  if (page < 27) return;
  for (const line of p.split('\n')) {
    const listed = /^(?:★[34]\s+)?(\d+-\d+-\d+-\d+)\s/.exec(line);
    if (listed) (handbook[listed[1]] ??= { listed: null, explained: [] }).listed ??= page;
    if (/評価基準\s*No\./.test(line) && /関連/.test(line)) {
      for (const m of line.matchAll(/\d+-\d+-\d+-\d+/g)) {
        const entry = (handbook[m[0]] ??= { listed: null, explained: [] });
        if (!entry.explained.includes(page)) entry.explained.push(page);
      }
    }
  }
});

// ---------------------------------------------------------------- 4. outputs
const locators = {
  scs410: {
    documentId: 'SCS-410',
    version: docs['SCS-410'].version,
    sha256: docs['SCS-410'].sha256,
    // Sections read and checked by a person on 2026-12-10 (page numbers as printed, which equal the PDF page index).
    sections: { unitAndScopeConfirmation: [4, 7], sheetStructure: [9, 10], howToFill: [10, 10], fillExample: [11, 11], evidenceRetention: [12, 13], confirmation: [14, 15], reviewViewpoints: [14, 14], appendixRules: [16, 17] },
    criteria: Object.fromEntries(appendixStar3.map(([id, a]) => [id, [a.page, a.exclusion === '該当なし' ? 0 : 1]])),
  },
  scs620: {
    documentId: 'SCS-620',
    version: docs['SCS-620'].version,
    sha256: docs['SCS-620'].sha256,
    sections: { unit: [7, 7], scope: [7, 9], included: [9, 10], notIncluded: [10, 11], devices: [11, 11], examples: [12, 20], boundaryProtection: [20, 21], cloudProviderChecks: [21, 22], classification: [25, 26] },
    criteria: Object.fromEntries([...templateCriteria.keys()].map((id) => [id, [handbook[id]?.listed ?? null, handbook[id]?.explained ?? []]])),
  },
};

const known = `// Generated by tools/source-audit.mjs on ${today}. Do not edit by hand.
//
// Facts about the official IPA documents this version of the tool was verified
// against: file hashes, the verified layout of the assessment workbook, and page
// numbers pointing into the guides. No text from the documents is included.

export const KNOWN_DOCUMENTS = ${JSON.stringify(manifest.documents.map(({ id, title, version, published, updated, fileName, url, kind, bytes, sha256, role, required }) => ({ id, title, version, published, updated, fileName, url, kind, bytes, sha256, role, required })), null, 2)};

export const LANDING_PAGE = ${JSON.stringify(manifest.landingPage)};
export const VERIFIED_ON = ${JSON.stringify(manifest.verifiedOn)};

// The registration guide and its hash report form. The tool does not read or fill them; it points to them.
export const REGISTRATION = ${JSON.stringify({
  page: guide.page,
  guide: { id: guide.id, title: guide.title, updated: guide.updated, url: guide.url },
  pdfSheets: guide.pdfSheets,
  hashReport: { id: hashReport.id, title: hashReport.title, version: hashReport.version, url: hashReport.url },
}, null, 2)};

export const KNOWN_TEMPLATES = ${JSON.stringify([{ documentId: 'SCS-410AP', version: docs['SCS-410AP'].version, sourceSha256: docs['SCS-410AP'].sha256, fingerprint: template.fingerprint, mapping }], null, 2)};

export const LOCATORS = ${JSON.stringify(locators)};
`;
writeFileSync(path.join(ROOT, 'packages/core/src/standard/known.mjs'), known);

const list = (ids) => (ids.length ? ids.map((id) => (id.startsWith('`') ? id : `\`${id}\``)).join('、') : 'なし');
const majorRows = [...byMajor].map(([name, m]) => `| ${name} | ${m.req3.size} | ${m.c3} | ${m.req4.size} | ${m.c4} |`);
const unexplained = [...templateCriteria.keys()].filter((id) => !(handbook[id]?.explained.length));
const exclusionIds = appendixStar3.filter(([, a]) => a.exclusion !== '該当なし').map(([id]) => id);
const audit = `# 公式文書との照合結果

\`tools/source-audit.mjs\` が ${today} に、\`sources/official/\` の公式文書（リポジトリには含まれません）から生成しました。
この文書に含まれるのは識別子、件数、セル番地、ページ番号だけで、IPA の文書の本文は含みません。

## 1. ファイル

公開ページ: ${manifest.landingPage}（ページの記載による最終更新日: ${manifest.landingPageUpdated}）。${manifest.verifiedOn} にダウンロードし、ハッシュ値を計算しました。

| 文書 | 版 | 更新日（IPA） | バイト数 | SHA-256 |
| --- | --- | --- | ---: | --- |
${fileRows.join('\n')}

IPA は過去に、版番号を変えずにファイルを差し替えたことがあります（SCS-400、2026-10-29）。そのため本ツールは、版番号ではなくハッシュ値でファイルを識別します。

登録申請の手続の文書（公開ページ: ${guide.page}）。本ツールはこれらを読み込まず、記入もしません。ハッシュ値は確認のために記録しています。

| 文書 | 名称 | 版 | 更新日（IPA） | バイト数 | SHA-256 |
| --- | --- | --- | --- | ---: | --- |
${procedureRows.join('\n')}

## 2. SCS-400（要求事項・評価基準）

- シート: \`${criteria.sheet}\`。見出し行 ${criteria.headerRow}。表題のセルにある版 ${criteria.version}、日付 ${criteria.date}。
- 評価基準: **${criteria.criteria.length}**（★3: **${star3.length}**、★4 のみ: ${criteria.criteria.length - star3.length}）。識別子はすべて一意です。
- 要求事項: 全 **${criteria.requirements.length}**、うち ★3 に該当するもの **${criteria.requirements.filter((r) => r.star3).length}**。
- ★3・★4 の列は評価基準の行ごとに印があります。★3 に該当する要求事項に、★4 のみの評価基準が含まれる場合があります。
- 解析時の確認（識別子の重複、要求事項に属さない評価基準、レベル列と ★3 の印の整合）: ${criteria.issues.length === 0 ? '問題なし' : JSON.stringify(criteria.issues)}

| 大分類 | ★3 要求事項 | ★3 評価基準 | ★4 要求事項 | ★4 評価基準 |
| --- | ---: | ---: | ---: | ---: |
${majorRows.join('\n')}

## 3. SCS-410AP（アセスメントシート）

- シート: \`${mapping.sheets.scope}\`、\`${mapping.sheets.star3}\`、\`${mapping.sheets.star4}\`。結合セル、ほかのブックへのリンク（${template.externalLinks.length}）、マクロはありません。
- 公式の記載のフィンガープリント（3つのシートのロックされたすべてのセルと入力規則）: \`${template.fingerprint}\`

### 適用範囲に関する質問

- 見出し行 ${mapping.scope.headerRow}。質問 **${template.counts.scopeQuestions}** 件。回答欄 ${mapping.scope.answerCells[0]}:${mapping.scope.answerCells.at(-1)}。
- キー: ${mapping.scope.keys.join('、')}
- 選択式: ${template.scope.questions.filter((q) => q.options).map((q) => `${q.key}（選択肢 ${q.options.length}）`).join('、')}
- 条件付きの質問: ${template.scope.questions.filter((q) => q.onlyIf).map((q) => `${q.key}（${q.onlyIf.question} が選択肢 ${q.onlyIf.option} の場合のみ）`).join('、')}

### ★3 のシート

- 見出し行 ${mapping.star3.headerRow}。行 ${mapping.star3.firstRow}〜${mapping.star3.lastRow}。
- 行 **${template.counts.rows}**、評価基準 **${template.counts.criteria}**、要求事項 **${template.counts.requirements}**、適合基準 **${template.counts.conditions}**（評価基準と適合基準番号の組み合わせ）、質問事項のある行 **${template.counts.questions}**。
- 評価基準あたりの行数: ${Object.entries(histogram).map(([n, k]) => `${n} 行の評価基準 ${k}`).join('、')}
- 1行は、適合基準と自己評価方法の1つの組み合わせです。そのため、1つの適合基準が複数の行にまたがる場合があります: ${repeated.length ? [...new Set(repeated.map((r) => `\`${r.criterionId}\` 適合基準 ${r.conditionNo}（行 ${repeated.filter((o) => o.criterionId === r.criterionId).map((o) => o.row).join('、')}）`))].join('、') : 'この版にはありません'}。各行に自己評価結果のセルがあり、本ツールはすべての行を保持します。
- 質問事項のない行（${noQuestion.length}）: ${noQuestion.map((r) => `${r.row}`).join('、')}。SCS-410 p.11 の記入例では、こうした行の質問事項と回答欄は灰色で示されています。自己評価結果のセルには記入が必要です。
- 列: ${Object.entries(mapping.star3.columns).map(([k, v]) => `${k}=${v}`).join('、')}
- 入力規則: 自己評価結果のセルは ${JSON.stringify(mapping.star3.resultValues)}、対象外のセルは ${JSON.stringify(mapping.star3.excludedValues)} を受け付けます。
- 解析時の確認（入力欄のロック解除、すべての自己評価結果のセルで同じ入力規則、適合基準番号の連続、見出し項目の検出）: ${template.issues.length === 0 ? '問題なし' : JSON.stringify(template.issues)}

### 本ツールが記入するセルと記入しないセル

| 種類 | セル数 | 本ツールによる記入 |
| --- | ---: | --- |
| 適用範囲に関する質問への回答 | ${cells.filter((c) => c.kind === 'scopeAnswer').length} | する |
| 登録組織の項目（${template.star3.headerFields.filter((f) => f.group === 'organization').map((f) => f.cell).join('、')}） | ${cells.filter((c) => c.group === 'organization').length} | する |
| 参照した文書の版（${template.star3.headerFields.filter((f) => f.group === 'reference').map((f) => f.cell).join('、')}） | ${cells.filter((c) => c.group === 'reference').length} | する |
| 対象外の印と理由 | ${cells.filter((c) => c.kind === 'excluded' || c.kind === 'exclusionReason').length} | する |
| 自己評価結果 | ${cells.filter((c) => c.kind === 'result').length} | する |
| 回答 | ${cells.filter((c) => c.kind === 'answer').length} | する |
| ★3確認責任者の欄（${template.star3.headerFields.filter((f) => f.group === 'expert').map((f) => f.cell).join('、')}） | ${cells.filter((c) => c.group === 'expert').length} | **しない** |
| 自己適合宣言の欄（${template.star3.headerFields.filter((f) => f.group === 'declaration').map((f) => f.cell).join('、')}） | ${cells.filter((c) => c.group === 'declaration').length} | **しない** |

これ以外のセル（★4 のシート全体と、SCS-410 p.10 で確認者に委ねられている回答欄より右の列を含む）には記入しません。

## 4. 照合

### SCS-400 と SCS-410AP（★3）

- SCS-400 の ★3 の評価基準のうち、アセスメントシートにないもの: ${list(crossCheck.missingInTemplate)}
- アセスメントシートの評価基準のうち、SCS-400 の ★3 にないもの: ${list(crossCheck.missingInCriteria)}
- 評価基準の文言が異なるもの: ${list(crossCheck.textDiffers)}
- 括弧・数字の全角半角や箇条書きの記号だけが異なるもの: ${crossCheck.textDiffersLoose.length} 件
- 要求事項の文言または番号が異なるもの: ${list(crossCheck.requirementDiffers)}

### SCS-410 別紙（PDF）とアセスメントシート

SCS-410 p.16 には、アセスメントシートの適合基準と自己評価方法は別紙と同一であると記載されています。PDF から抽出したテキストとアセスメントシートを、空白を除いて比較しました。

- 別紙の項目: ${appendix.size}（★3: ${appendixStar3.length}）。別紙にないアセスメントシートの評価基準: ${list(pdfVsWorkbook.notInAppendix)}
- 適合基準: 同一 ${pdfVsWorkbook.conditionExact}、括弧・数字の全角半角や箇条書きの記号だけが異なる ${pdfVsWorkbook.conditionLoose.length}、それ以外の違い ${pdfVsWorkbook.conditionDiffers.length}: ${list(pdfVsWorkbook.conditionDiffers)}
- 自己評価方法: 同一 ${pdfVsWorkbook.methodExact}、括弧・数字の全角半角や箇条書きの記号だけが異なる ${pdfVsWorkbook.methodLoose.length}、それ以外の違い ${pdfVsWorkbook.methodDiffers.length}: ${list(pdfVsWorkbook.methodDiffers)}

最後のグループの違いは、抽出時の誤差（改行、ヘッダ）か、2つの文書の間の軽微な表記の違いです。**本ツールは、適合基準・自己評価方法・質問事項を、利用者が用意したアセスメントシートから取得します。** PDF は、参照ページと「対象外となるための条件」の有無にだけ使います。

### 対象外となるための条件（SCS-410 別紙【対象外となるための条件】）

- 条件が記載されている ★3 の評価基準: **${exclusionIds.length}**（${list(exclusionIds)}）
- 「該当なし」とされている ★3 の評価基準: **${appendixStar3.length - exclusionIds.length}**。SCS-410 p.16 により、原則として対象外にできません。確認者が対象外を認める場合は、理由の記録が必要です。

### SCS-620（解説書）

- 要求事項の表に記載されている ★3 の評価基準: ${templateCriteria.size} 件中 ${[...templateCriteria.keys()].filter((id) => handbook[id]?.listed).length} 件
- 個別の解説の見出しがある ★3 の評価基準: ${templateCriteria.size - unexplained.length} 件。ないもの: ${list(unexplained)}

## 5. 本ツールの解釈

1. **対象外は評価基準ごとに記録します。** アセスメントシートでは各行に対象外のセルがあり、その見出しは評価基準を対象としています。評価基準を対象外とする場合、本ツールはその評価基準のすべての行に印と理由を記入し、同じ評価基準の行の間で食い違いがあれば指摘します。
2. **対象外の評価基準には自己評価結果を記入しません。** 対象外で、かつ自己評価結果のある行は、確認が必要な事項として指摘します。
3. **質問事項のない行には回答を求めません。** SCS-410 p.11 の記入例で灰色になっているセルに従います。こうしたセルに記入がある場合は、エラーではなく参考として示します。
4. **見出し項目の値は、ラベルの右のセル（P 列）に記入します。** 隣の Q 列・R 列のロックされていないセルには触れません。
5. **参照した文書の版（P13、P14）は組織の記入項目として扱います。** 宣言の一部としては扱わず、利用者が指定した場合にだけ記入します。
6. **不適合の行がある場合、「専門家確認用」として出力しません。** 確認者は、該当するすべての評価基準を満たしている場合にだけ署名するためです（SCS-410 p.14）。下書きは出力できます。
7. **対象外となるための条件の文言は持ちません。** 利用者の SCS-410 の該当ページを示します。

## 6. 注意事項

- 登録申請の手続は ${guide.id}（${guide.published} 公開）に定められています。本ツールは ${guide.id} を読み込みません。★3 の手続のうち、hash コマンドと利用者向けの案内に関係する箇所を、本ツールの言葉で反映しています: PDF 化の対象とする2つのシート（p.18。\`${guide.pdfSheets.join('`、`')}\`。生成のたびに上記 3. のシート名と照合しています）、SHA-256 によるハッシュ値の算出（p.19）、様式-1（ハッシュ値報告書）への記入と PDF の保管（p.20）、申請期限（p.9）、提出しないもの（p.25）。
- 上記の解釈は、公開されている公式文書にもとづいて本ツールの開発者が行ったものです。IPA や★3確認責任者による確認は受けていません。
`;
mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
writeFileSync(path.join(ROOT, 'docs/source-audit.md'), audit);
console.log(`評価基準 ${criteria.criteria.length}（★3 ${star3.length}）、アセスメントシートの行 ${template.counts.rows}、適合基準 ${template.counts.conditions}、質問事項 ${template.counts.questions}`);
console.log(`SCS-400↔SCS-410AP: 欠落 ${crossCheck.missingInTemplate.length}/${crossCheck.missingInCriteria.length}、文言の違い ${crossCheck.textDiffers.length}（表記のみ +${crossCheck.textDiffersLoose.length}）、要求事項の違い ${crossCheck.requirementDiffers.length}`);
console.log(`別紙↔アセスメントシート: 適合基準 同一 ${pdfVsWorkbook.conditionExact} / 表記のみ ${pdfVsWorkbook.conditionLoose.length} / その他 ${pdfVsWorkbook.conditionDiffers.length}、自己評価方法 ${pdfVsWorkbook.methodExact} / ${pdfVsWorkbook.methodLoose.length} / ${pdfVsWorkbook.methodDiffers.length}`);
console.log(`対象外となるための条件あり: ${exclusionIds.length}、解説書に個別の解説がないもの: ${unexplained.length}`);
console.log('docs/source-audit.md と packages/core/src/standard/known.mjs を書き出しました');
