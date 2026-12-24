// Tests against the real IPA files. Skipped when the files are not available (see CONTRIBUTING.md).
// Skipped when the files are not present: they are not redistributed with this repository.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { networkAttempts, scs, tempDir } from '../helpers/cli.mjs';
import { ROOT, official, officialFiles, skipReason } from '../helpers/official.mjs';
import { codec } from '../helpers/fixture.mjs';
import * as core from '../../packages/core/src/index.mjs';
import { readEntry, readEntryText, readZip, rewriteZip } from '../../packages/core/src/xlsx/zip.mjs';
import { analyzeSources } from '../../skills/scs-assessment/scripts/lib/store.mjs';

const skip = skipReason;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const TODAY = '2026-12-10';
const snapshot = skip ? null : (await analyzeSources(officialFiles())).snapshot;
const templateBytes = skip ? null : new Uint8Array(await readFile(official['SCS-410AP']));

async function workspace(t) {
  const dir = await tempDir(t, 'scs-accept-');
  const ws = path.join(dir, 'ws');
  assert.equal((await scs('init', ws, '--name', '架空株式会社（受け入れテスト）')).code, 0);
  const imported = await scs('sources', 'import', '-w', ws, ...officialFiles(), '--json');
  assert.equal(imported.code, 0, imported.text);
  // The one wording difference between SCS-400 and the sheet comes with how the tool handles it.
  assert.match(imported.json.crossCheck.note, /4-4-1-2.*SCS-410AP の文言を表示/);
  return { dir, ws, w: ['-w', ws], imported };
}

/** Enter and confirm everything through the CLI, as a person would at the end of an assessment. */
async function completeAssessment(w, { except = [] } = {}) {
  const ok = async (...args) => {
    const r = await scs(...args, ...w);
    assert.equal(r.code, 0, `${args.slice(0, 3).join(' ')}: ${r.text}`);
  };
  await ok('org', 'set', '--name', '架空株式会社', '--address', '東京都千代田区（架空）1-2-3', '--unit', '法人全体', '--scope', '本社の社内ネットワーク、業務用端末及び利用しているクラウドサービス', '--criteria-version', '1.1', '--guide-version', '1.0.1', '--confirmed', '--by', '総務 架空太郎');
  const confirm = [];
  for (const q of snapshot.scopeQuestions) {
    if (q.onlyIf) continue; // questions 1-1 to 1-3 apply only to other answers of question 1
    await ok('scope', 'answer', q.key, '--text', q.options ? q.options[0] : `質問No.${q.no} への架空の回答です。`);
    confirm.push(`scope:${q.key}`);
  }
  for (const r of snapshot.rows) {
    if (except.includes(r.rowKey)) continue;
    await ok('assess', 'result', r.rowKey, '--status', 'conform_candidate');
    confirm.push(`result:${r.rowKey}`);
    if (r.cells.answer) {
      await ok('assess', 'answer', r.rowKey, '--text', `架空の回答（${r.rowKey}）。情報セキュリティ管理規程に定めている。直近の実施日: 2026年10月1日`);
      confirm.push(`answer:${r.rowKey}`);
    }
  }
  await ok('assess', 'confirm', ...confirm, '--confirmed', '--by', '情報システム担当 架空 次郎');
}

test('the current official files are recognised, parsed completely and cross-checked', { skip }, async () => {
  assert.deepEqual(snapshot.status, { template: 'verified', templateReason: null, templateVersion: '1.0.1', criteria: 'verified', guide: 'verified', handbook: 'verified' });
  assert.equal(snapshot.officialExportAllowed, true);
  for (const s of snapshot.sources) assert.equal(s.status, 'verified', s.documentId);
  assert.deepEqual(snapshot.sources.map((s) => `${s.documentId} ${s.version}`).sort(), ['SCS-400 1.1', 'SCS-410 1.0.1', 'SCS-410AP 1.0.1', 'SCS-620 1.0']);

  // Counts of this pinned version, each derived by the parser from the file.
  assert.deepEqual(snapshot.counts, { requirements: 26, criteria: 81, rows: 108, conditions: 107, questions: 89, scopeQuestions: 15, headerFields: 13 });
  // SCS-400 (requirements and criteria) against SCS-410AP (the sheet): no criterion missing on either side.
  assert.equal(snapshot.crossCheck.performed, true);
  assert.deepEqual(snapshot.crossCheck.missingInTemplate, []);
  assert.deepEqual(snapshot.crossCheck.missingInCriteria, []);
  assert.deepEqual(snapshot.crossCheck.textDiffers, ['4-4-1-2'], 'the one known wording difference between the two official documents');

  // No orphan rows, no criterion without rows, no cell used twice.
  const ids = new Set(snapshot.criteria.map((c) => c.criterionId));
  assert.equal(ids.size, 81);
  for (const r of snapshot.rows) assert.ok(ids.has(r.criterionId), r.rowKey);
  for (const c of snapshot.criteria) {
    assert.ok(c.rowKeys.length >= 1, c.criterionId);
    assert.equal(c.level, '★3');
    assert.match(c.criterionId, /^\d+-\d+-\d+-\d+$/);
    assert.ok(c.requirementId && c.criterionId.startsWith(`${c.requirementId}-`));
    assert.equal(typeof c.guidePage, 'number', `${c.criterionId}: page in SCS-410 別紙`);
    assert.equal(typeof c.exclusionConditionDefined, 'boolean');
    assert.equal(typeof c.handbookPages.listed, 'number', `${c.criterionId}: listed in SCS-620`);
    assert.ok(Array.isArray(c.handbookPages.explained));
  }
  assert.equal(new Set(snapshot.rows.map((r) => r.rowKey)).size, 108);
  assert.equal(snapshot.criteria.reduce((n, c) => n + c.rowKeys.length, 0), 108);
  const cells = snapshot.inputCells.map((c) => `${c.sheet}!${c.cell}`);
  assert.equal(new Set(cells).size, cells.length);
  assert.equal(cells.length, 441);
  assert.equal(snapshot.inputCells.filter((c) => c.writable).length, 434, 'all but the seven signature and declaration cells');
  assert.equal(snapshot.criteria.filter((c) => c.exclusionConditionDefined).length, 15);
  assert.deepEqual(snapshot.values, { result: ['適合', '不適合'], excluded: ['○'] });
});

test('criteria with several rows keep every row, including a condition that spans two rows', { skip }, () => {
  const multi = snapshot.criteria.filter((c) => c.rowKeys.length > 1);
  assert.equal(multi.length, 24);
  assert.equal(Math.max(...snapshot.criteria.map((c) => c.rowKeys.length)), 4);
  const rows = snapshot.rows.filter((r) => r.criterionId === '4-1-3-2');
  assert.deepEqual(rows.map((r) => [r.conditionNo, r.methodNo]), [[1, 1], [1, 2]]);
  assert.equal(rows[0].conditionText, rows[1].conditionText);
  assert.notEqual(rows[0].cells.result, rows[1].cells.result);
  assert.notEqual(rows[0].cells.answer, rows[1].cells.answer);
  assert.equal(snapshot.rows.filter((r) => !r.cells.answer).length, 19, 'rows without a question still have a result cell');
  for (const r of snapshot.rows) assert.match(r.cells.result, /^P\d+$/);
});

test('a re-saved file with the same content is still the template; a changed text is not', { skip }, async (t) => {
  const { dir, ws, w } = await workspace(t);
  const zip = readZip(templateBytes);

  // Same official content, different bytes (as when IPA re-uploads a file): the hash is unknown, the form is the same.
  const sheetPath = 'xl/worksheets/sheet3.xml';
  const resaved = rewriteZip(templateBytes, new Map([[sheetPath, readEntry(templateBytes, zip.byName.get(sheetPath), codec)]]), { inflateRaw: codec.inflateRaw, deflateRaw: (b) => codec.deflateRaw(b) });
  const variant = rewriteZip(templateBytes, new Map([['docProps/app.xml', `${readEntryText(templateBytes, zip.byName.get('docProps/app.xml'), codec)}\n`]]), codec);
  assert.notEqual(sha256(variant), sha256(templateBytes));
  const variantFile = path.join(dir, 'resaved.xlsx');
  await writeFile(variantFile, variant);
  const a = await analyzeSources([variantFile]);
  assert.equal(a.snapshot.status.template, 'verified', 'recognised by its official content');
  assert.equal(a.snapshot.sources[0].status, 'unknown-version', 'and reported as a file the tool has not seen');
  assert.equal(a.snapshot.templateFingerprint, snapshot.templateFingerprint);
  assert.ok(resaved.length > 0);

  // One changed character in the official text.
  const shared = readEntryText(templateBytes, zip.byName.get('xl/sharedStrings.xml'), codec);
  const target = snapshot.rows.map((r) => r.conditionText.slice(1, 13)).find((frag) => !/[<>&"\n]/.test(frag) && shared.split(frag).length === 2);
  assert.ok(target, 'a fragment of official text to change');
  const changed = rewriteZip(templateBytes, new Map([['xl/sharedStrings.xml', shared.replace(target, `${target.slice(0, -1)}＊`)]]), codec);
  const changedFile = path.join(dir, 'changed.xlsx');
  await writeFile(changedFile, changed);
  const b = await analyzeSources([changedFile]);
  assert.notEqual(b.snapshot.status.template, 'verified');
  assert.equal(b.snapshot.officialExportAllowed, false);

  // In an ongoing workspace the change is shown as a difference first; the pinned version stays until applied.
  const preview = await scs('sources', 'update', ...w, changedFile, '--json');
  assert.equal(preview.code, 0, preview.text);
  assert.equal(preview.json.applied, false);
  assert.equal(preview.json.diff.changedRows.length, 1);
  assert.equal((await scs('sources', 'status', ...w, '--json')).json.snapshotId, snapshot.snapshotId);

  // A workspace started from the changed file explains and reviews, and refuses to fill it.
  const ws2 = path.join(dir, 'ws2');
  await scs('init', ws2);
  assert.equal((await scs('sources', 'import', '-w', ws2, changedFile)).code, 0);
  const refused = await scs('export', 'xlsx', '-w', ws2);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /検証済みの公式様式と一致しない/);
  // Reviewing a sheet based on the changed file against the real template points at the changed cell.
  const review = await scs('review', changedFile, ...w, '--today', TODAY, '--json', '--all');
  assert.equal(review.json.templateStatus, 'official-content-differs');
  assert.ok(review.json.findings.some((f) => f.code === 'official-text-changed' && /^N\d+$/.test(f.location.cell)));
  assert.ok(ws);
});

test('from an empty workspace to a verified export of the official workbook', { skip }, async (t) => {
  const { dir, ws, w } = await workspace(t);
  const sourceHashBefore = sha256(await readFile(official['SCS-410AP']));

  // Incomplete: the "ready" export is blocked and says why; a draft is possible and is marked as one.
  const blocked = await scs('export', 'xlsx', ...w, '--ready');
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /未完了の項目/);
  const held = '4-4-4-2.3';
  await completeAssessment(w, { except: [held] });
  await scs('assess', 'result', held, '--status', 'unknown', '--rationale', '適用記録を確認中', ...w);
  await scs('assess', 'answer', held, '--text', '脆弱性情報を確認し、適用要否を判断している（架空）。', '--confirmed', '--by', '総務 架空太郎', ...w);
  const stillBlocked = await scs('export', 'xlsx', ...w, '--ready');
  assert.equal(stillBlocked.code, 1, 'one unknown row is enough to block');
  assert.match(stillBlocked.err, /4-4-4-2.3/);

  const draft = await scs('export', 'xlsx', ...w, '--json');
  assert.equal(draft.code, 0, draft.text);
  assert.equal(draft.json.kind, 'draft');
  assert.match(path.basename(draft.json.file), /DRAFT/);
  assert.equal(draft.json.unresolved, 1);
  assert.match(await readFile(draft.json.unresolvedFile, 'utf8'), /自己評価結果 4-4-4-2.3 \| 不明/);
  const draftSheet = core.openWorkbook(new Uint8Array(await readFile(draft.json.file)), codec).sheet(snapshot.sheets.star3);
  assert.equal(draftSheet.valueAt(snapshot.rows.find((r) => r.rowKey === held).cells.result), null, 'unknown is left empty, not written as 適合');

  // Complete: the person decides the open row, then the export for expert review succeeds.
  await scs('assess', 'result', held, '--status', 'nonconform_user_confirmed', '--confirmed', '--by', '架空 次郎', ...w);
  const notYet = await scs('export', 'xlsx', ...w, '--ready');
  assert.equal(notYet.code, 1, 'a confirmed 不適合 still blocks "ready": it must be fixed or the confirmer cannot confirm');
  await scs('assess', 'result', held, '--status', 'conform_user_confirmed', '--confirmed', '--by', '架空 次郎', ...w);
  const ready = await scs('export', 'xlsx', ...w, '--ready', '--json');
  assert.equal(ready.code, 0, ready.text);
  assert.equal(ready.json.kind, 'for-expert-review');
  assert.equal(ready.json.unresolved, 0);
  // The written sheet was reviewed before it was saved, and nothing must be fixed.
  assert.equal(ready.json.review.bySeverity['要修正'], 0);
  assert.equal(ready.json.cellsWritten, 6 + 12 + 108 + 89);
  assert.deepEqual(ready.json.verification.partsChanged, ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);

  // Independent look at the result.
  const out = new Uint8Array(await readFile(ready.json.file));
  assert.equal(sha256(out), ready.json.sha256);
  const before = core.openWorkbook(templateBytes, codec);
  const after = core.openWorkbook(out, codec);
  assert.deepEqual(after.sheets, before.sheets);
  assert.deepEqual(after.definedNames, before.definedNames);
  assert.deepEqual(after.externalLinks, []);
  const a = readZip(templateBytes);
  const b = readZip(out);
  assert.deepEqual(b.entries.map((e) => e.name), a.entries.map((e) => e.name));
  for (const e of a.entries) {
    if (ready.json.verification.partsChanged.includes(e.name)) continue;
    const o = b.byName.get(e.name);
    assert.deepEqual(out.subarray(o.dataOffset, o.dataOffset + o.compressedSize), templateBytes.subarray(e.dataOffset, e.dataOffset + e.compressedSize), `${e.name}: stored bytes identical`);
  }
  for (const role of ['scope', 'star3']) {
    const s0 = before.sheet(snapshot.sheets[role]);
    const s1 = after.sheet(snapshot.sheets[role]);
    const tail = (xml) => xml.slice(xml.indexOf('</sheetData>'));
    assert.equal(tail(s1.xml), tail(s0.xml), `${role}: protection, validation, conditional formatting, print setup`);
    assert.equal(s1.xml.slice(0, s1.xml.indexOf('<sheetData')), s0.xml.slice(0, s0.xml.indexOf('<sheetData')), `${role}: views and column widths`);
    assert.deepEqual(s1.merges, s0.merges);
    assert.deepEqual(s1.validations, s0.validations);
    let official = 0;
    for (const [address, cell] of s0.cells) {
      if (s0.isLocked(address)) {
        official++;
        assert.deepEqual(s1.cells.get(address), cell, `${role}!${address}`);
      } else assert.equal(s1.cells.get(address).style, cell.style, `${role}!${address}: format of an input cell`);
    }
    assert.ok(official > 40, `${role}: ${official} official cells compared`);
  }
  const star3 = after.sheet(snapshot.sheets.star3);
  for (const f of snapshot.headerFields.filter((x) => x.group === 'expert' || x.group === 'declaration')) assert.equal(star3.valueAt(f.cell), null, `${f.key} is left for its signatory`);
  assert.equal(star3.valueAt('P2'), '架空株式会社');
  assert.equal(star3.valueAt('P19'), '適合');

  // The exported file is recognised on its own, and reads back complete.
  const review = await scs('review', ready.json.file, '--today', TODAY, '--json', '--all');
  assert.equal(review.code, 0, review.text);
  assert.equal(review.json.templateStatus, 'official-content-intact');
  assert.equal(review.json.summary.bySeverity['要修正'], 0, JSON.stringify(review.json.findings.filter((f) => f.severity === '要修正').slice(0, 3)));
  assert.deepEqual([review.json.summary.resultsFilled, review.json.summary.answersFilled, review.json.summary.scopeAnswered], [108, 89, 12]);
  assert.equal(review.json.summary.confirmationFieldsFilled + review.json.summary.declarationFieldsFilled, 0);

  // The imported official file and the user's own copy were not modified.
  assert.equal(sha256(await readFile(official['SCS-410AP'])), sourceHashBefore);
  const stored = (await readdir(path.join(ws, 'sources'))).find((f) => f.startsWith('SCS-410AP__'));
  assert.equal(sha256(await readFile(path.join(ws, 'sources', stored))), sourceHashBefore);
  // Exports are recorded with input and output hashes.
  const data = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  assert.equal(data.exports.length, 2);
  assert.equal(data.exports.at(-1).templateSha256, sourceHashBefore);
  assert.equal(data.exports.at(-1).outputSha256, ready.json.sha256);

  // The text output says what comes after the confirmation (SCS-610). Export file names carry the time to the
  // second and an existing file is never overwritten, so this second export waits for the next second.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const readyText = await scs('export', 'xlsx', ...w, '--ready');
  assert.equal(readyText.code, 0, readyText.text);
  assert.match(readyText.out, /このあと: .*「【★3・★4共通】適用範囲に関する質問事項」と「【★3用】アセスメントシート」を1つの PDF にし/);
  assert.match(readyText.out, /確認日から原則1か月以内/);
  assert.ok(dir);
});

test('formula-like and markup-like answers arrive in the real workbook as text', { skip }, async () => {
  const nasty = { '1-2-1-1.1': '=HYPERLINK("http://example.invalid/","規程")', '1-2-1-2.1': '+SUM(1,1)', '1-2-1-3.1': '@cmd', '1-2-3-2.1': '</t></is></c><c r="A1"><f>NOW()</f></c>' };
  const entries = { rows: Object.fromEntries(Object.entries(nasty).map(([k, v]) => [k, { answer: v }])) };
  const { writes } = core.planWrites(snapshot, entries);
  const { bytes } = await core.fillWorkbook(templateBytes, snapshot, writes, codec);
  const sheet = core.openWorkbook(bytes, codec).sheet(snapshot.sheets.star3);
  const formulasBefore = [...core.openWorkbook(templateBytes, codec).sheet(snapshot.sheets.star3).cells.values()].filter((c) => c.formula).length;
  assert.equal([...sheet.cells.values()].filter((c) => c.formula).length, formulasBefore, 'no formula was added');
  for (const w of writes) {
    assert.equal(sheet.cell(w.cell).value, w.value);
    assert.equal(sheet.cell(w.cell).formula, null);
  }
});

test('exclusion follows the official condition of each criterion', { skip }, async (t) => {
  const { w } = await workspace(t);
  // 7-1-1-1 has a condition in SCS-410 別紙: a candidate, with the page to check against.
  const withCondition = await scs('assess', 'exclude', '7-1-1-1', '--reason', '事業継続上重要なシステムを保有していないため', '--origin', 'ai', ...w);
  assert.equal(withCondition.code, 0);
  assert.match(withCondition.out, /対象外の候補/);
  assert.match(withCondition.out, /SCS-410 別紙 p\.109/);
  // 1-2-3-1 has none: recorded only with the user's confirmation, and flagged for the confirmer.
  assert.equal((await scs('assess', 'exclude', '1-2-3-1', '--reason', '小規模のため', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎', ...w)).code, 1);
  const without = await scs('assess', 'exclude', '1-2-3-1', '--reason', '小規模のため', '--confirmed', '--by', '総務 架空太郎', ...w);
  assert.match(without.out, /「該当なし」/);
  assert.match(without.out, /★3確認責任者が妥当と判断/);
  assert.equal((await scs('assess', 'exclude', '1-2-3-1', ...w)).code, 1, 'a reason is required');
  const gaps = (await scs('assess', 'gaps', ...w, '--json', '--all')).json;
  assert.deepEqual(gaps.readiness.advisories.filter((a) => a.ref?.startsWith('criterion:')).map((a) => a.ref), ['criterion:1-2-3-1']);
  assert.ok(gaps.gaps.find((g) => g.rowKey === '7-1-1-1.1').issues.some((i) => i.code === 'exclusion-not-confirmed'));

  // In the exported sheet only the confirmed exclusion appears, on every row of the criterion, and the review flags it.
  const draft = await scs('export', 'xlsx', ...w, '--json');
  const review = await scs('review', draft.json.file, '--today', TODAY, '--json', '--all');
  const flagged = review.json.findings.filter((f) => f.lens === '対象外');
  assert.deepEqual(flagged.map((f) => `${f.code}:${f.criterionId}`), ['exclusion-without-official-condition:1-2-3-1']);
  assert.match(flagged[0].basis, /SCS-410 v1\.0\.1 別紙 No\.1-2-3-1（p\.\d+）/);
  assert.equal(review.json.summary.excludedCriteria, 1);

  const info = (await scs('criteria', 'get', ...w, '4-1-3-2', '--json')).json;
  assert.equal(info.exclusion.conditionDefined, true);
  assert.equal(info.rows[1].quote.condition, `「${snapshot.rows.find((r) => r.rowKey === '4-1-3-2.2').conditionText}」（SCS-410AP v1.0.1 評価基準No.4-1-3-2 適合基準）`, 'the quotation is the whole official text with its version');
  assert.match(info.exclusion.where, /SCS-410 v1\.0\.1 別紙 p\.\d+/);
  const none = (await scs('criteria', 'get', ...w, '1-2-1-1', '--json')).json.exclusion;
  assert.equal(none.conditionDefined, false);
  assert.match(none.note, /該当なし/);
  assert.match(info.exclusion.note, /推測したり/);
});

test('the yearly check applies exactly to the rows whose official text sets that period', { skip }, async () => {
  const digits = (s) => String(s ?? '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/\s/g, '');
  const yearly = snapshot.rows.filter((r) => /年1回以上|1年以内/.test(digits(`${r.conditionText}${r.methodText}${r.questionText ?? ''}`)));
  assert.equal(yearly.length, 8);
  const other = snapshot.rows.find((r) => r.cells.answer && !yearly.includes(r));
  const entries = { rows: {} };
  for (const r of yearly.filter((x) => x.cells.answer)) entries.rows[r.rowKey] = { result: '適合', answer: '年1回実施。直近の実施日: 2025年6月1日' };
  entries.rows[other.rowKey] = { result: '適合', answer: '情報セキュリティ管理規程（2021年4月1日制定）' };
  const { writes } = core.planWrites(snapshot, entries);
  const { bytes } = await core.fillWorkbook(templateBytes, snapshot, writes, codec);
  const review = core.reviewAssessment(await core.readAssessmentWorkbook(core.openWorkbook(bytes, codec), snapshot), snapshot, { today: TODAY });
  const stale = review.findings.filter((f) => f.code === 'yearly-item-older-than-a-year');
  assert.deepEqual(stale.map((f) => f.rowKey).sort(), yearly.filter((x) => x.cells.answer).map((r) => r.rowKey).sort());
  assert.ok(!stale.some((f) => f.rowKey === other.rowKey), 'an old date elsewhere is not a finding');
  for (const f of stale) assert.match(f.basis, /SCS-410 v1\.0\.1 表3/);
});

test('the update criterion keeps its deadline and its alternative as separate rows; the tool judges neither', { skip }, async (t) => {
  const rows = snapshot.rows.filter((r) => r.criterionId === '4-4-4-2');
  assert.deepEqual(rows.map((r) => r.conditionNo), [1, 2, 3, 4]);
  assert.match(rows[2].conditionText, /14/, 'the period comes from the official text');
  assert.match(rows[3].conditionText, /14/);
  assert.equal(new Set(rows.map((r) => r.cells.result)).size, 4);

  // A delay recorded on ③ with the interim measure on ④: each row carries the organisation's own judgement, unchanged.
  const { w } = await workspace(t);
  await scs('fact', 'add', '--name', '重大な脆弱性の更新適用', '--subject', '基幹サーバ', '--value', '検証のため公開から30日後に適用。それまで該当機能を無効化', '--observed', '2026-11-20', '--confirmed', '--by', '総務 架空太郎', ...w);
  await scs('assess', 'result', '4-4-4-2.3', '--status', 'unknown', '--fact', 'F-1', '--origin', 'ai', '--rationale', '14日を超えた事例がある。④の代替措置の記録を確認する必要あり', ...w);
  await scs('assess', 'result', '4-4-4-2.4', '--status', 'conform_candidate', '--fact', 'F-1', '--origin', 'ai', ...w);
  const data = JSON.parse(await readFile(path.join(w[1], 'workspace.json'), 'utf8'));
  assert.equal(data.rows['4-4-4-2.3'].result.status, 'unknown', 'a delay alone is not turned into 不適合');
  assert.equal(data.rows['4-4-4-2.4'].result.status, 'conform_candidate', 'and a plan alone is not turned into 適合');
  const show = (await scs('assess', 'show', '4-4-4-2.4', ...w, '--json')).json;
  assert.match(show.citation, /SCS-410/);
  assert.ok(show.row.conditionText.length > 50, 'the full official condition is given to whoever judges');
});

test('rows about important confidential information are tied to the scope answers they must cover', { skip }, async (t) => {
  const { w } = await workspace(t);
  await scs('scope', 'answer', 'S8', '--text', '設計図面、従業員の個人情報', ...w);
  await scs('scope', 'answer', 'S11', '--text', 'Microsoft 365、勤怠・給与SaaS', ...w);
  const brief = (await scs('criteria', 'get', '4-3-4-2', '4-1-3-2', '4-4-5-1', '--brief', ...w, '--json')).json.items;
  assert.deepEqual(brief[0].rows[0].coversScopeAnswers, ['S8', 'S11']);
  assert.deepEqual(brief[1].rows[0].coversScopeAnswers, ['S8', 'S11']);
  assert.equal(brief[2].rows[0].coversScopeAnswers, undefined, 'a row about all PCs is not tied to these answers');
  // An answer that covers only one of the systems named in scope answer S11.
  const r = await scs('assess', 'batch', ...w, '--data', JSON.stringify({ rows: [{ row: '4-3-4-2.1', status: 'conform_candidate', answer: 'Microsoft 365 のデータを別クラウドにバックアップ' }] }), '--json');
  // Which scope answers to cover is always shown; what they say only with --content.
  assert.deepEqual(r.json.coverage.rows, [{ rowKey: '4-3-4-2.1', scope: [{ key: 'S8', answered: true }, { key: 'S11', answered: true }] }]);
  assert.doesNotMatch(r.text, /設計図面|勤怠・給与SaaS/);
  const withContent = await scs('assess', 'batch', ...w, '--content', '--data', JSON.stringify({ rows: [{ row: '4-3-4-2.1', status: 'conform_candidate' }] }), '--json');
  assert.deepEqual(withContent.json.coverage.rows, [{ rowKey: '4-3-4-2.1', scope: [{ key: 'S8', answered: true, answer: '設計図面、従業員の個人情報' }, { key: 'S11', answered: true, answer: 'Microsoft 365、勤怠・給与SaaS' }] }]);
});

test('real handbook pages: scope findings cite SCS-620 chapter 3', { skip }, async (t) => {
  const { w } = await workspace(t);
  await scs('scope', 'asset', '--type', 'internet_server', '--name', '公開 Web サーバ', '--scope', 'out', ...w);
  await scs('scope', 'asset', '--type', 'ot', '--name', '工場の制御系', '--scope', 'out', '--exclusion-reason', '制御システム', ...w);
  const r = (await scs('scope', 'check', ...w, '--json')).json.findings;
  const hard = r.find((f) => f.code === 'internet-server-excluded');
  assert.equal(hard.severity, '要修正');
  assert.match(hard.basis, /^SCS-620 v1\.0 3\.2\.1 .*pp?\.\d+/);
  assert.ok(r.some((f) => f.code === 'ot-connected-without-boundary' && /3\.2\.2/.test(f.basis)));
});

test('nothing in the repository reproduces the official text, and no official file is in it', { skip }, async () => {
  // Every piece of official wording of 25 characters or more, from the user's own copy.
  const pieces = new Set();
  const add = (text) => {
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const s = line.replace(/^[\s・\-－‐①-⑳※]+/, '').trim();
      if (s.length >= 25) pieces.add(s);
    }
  };
  for (const c of snapshot.criteria) [c.text, c.requirementText, c.requirementName].forEach(add);
  for (const r of snapshot.rows) [r.conditionText, r.methodText, r.questionText].forEach(add);
  for (const q of snapshot.scopeQuestions) [q.question, q.note].forEach(add);
  // …and every other locked cell of the three sheets (headings, notes, the ★4 sheet).
  for (const sheet of snapshot.official.sheets) for (const [, value] of sheet.cells) add(value);
  assert.ok(pieces.size > 300);

  const SKIP_DIRS = new Set(['.git', 'node_modules', 'workspaces', '_site']);
  const knownHashes = new Set(core.KNOWN_DOCUMENTS.map((d) => d.sha256));
  const hits = [];
  const binaries = [];
  const thirdParty = [];
  // Names of third-party viewers and write-ups consulted during research (spelled in pieces so this file does not match itself).
  const THIRD_PARTY = new RegExp([['zun', 'da'], ['hiro', 'sta']].map((x) => x.join('')).join('|'), 'i');
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(ROOT, full);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || rel === path.join('sources', 'official')) continue;
        await walk(full);
      } else if (entry.isFile()) {
        const bytes = await readFile(full);
        if (knownHashes.has(sha256(bytes)) || /\.(xlsx|xlsm|pdf|docx)$/i.test(entry.name)) binaries.push(rel);
        if (/\.(png|webp|jpg|gif|ico)$/i.test(entry.name)) continue;
        const text = bytes.toString('utf8');
        if (THIRD_PARTY.test(text)) thirdParty.push(rel);
        for (const p of pieces) if (text.includes(p)) hits.push(`${rel}: ${p.slice(0, 30)}…`);
      }
    }
  }
  await walk(ROOT);
  assert.deepEqual(binaries, [], 'no workbook or PDF outside sources/official');
  assert.deepEqual(thirdParty, [], 'no material or data taken from third-party viewers of the standard');
  assert.deepEqual(hits.slice(0, 10), [], 'official wording found in the repository');

  const ignore = await readFile(path.join(ROOT, '.gitignore'), 'utf8');
  for (const line of ['sources/official/']) assert.ok(ignore.split('\n').includes(line), `.gitignore must contain ${line}`);
});

test('none of the above used the network', { skip }, () => {
  assert.deepEqual(networkAttempts, []);
});
