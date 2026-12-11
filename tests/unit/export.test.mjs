// Filling a copy of the official workbook: only allowed cells, nothing else disturbed.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../packages/core/src/index.mjs';
import { readEntry, readZip } from '../../packages/core/src/xlsx/zip.mjs';
import { SCOPE_OPTIONS, SCOPE_SHEET, STAR3_SHEET, STAR4_SHEET, buildFixtureWorkbook, codec, confirmed, fixtureSnapshot, user, AT } from '../helpers/fixture.mjs';

const { snapshot, bytes: template } = await fixtureSnapshot();

const ENTRIES = {
  header: { orgName: '架空株式会社', orgAddress: '東京都（架空）', unit: '法人全体', scope: '本社の IT 基盤' },
  scope: { S1: SCOPE_OPTIONS[0], S2: '本社の社内ネットワーク' },
  criteria: { '9-3-1-1': { excluded: true, reason: '復旧対象となるシステムを保有していないため' } },
  rows: {
    '9-1-1-1.1': { result: '適合', answer: '情報セキュリティ管理規程 第3条' },
    '9-1-1-1.2': { result: '不適合' },
    '9-2-1-1.1': { result: '適合', answer: '1行目\n2行目 <b>&amp;</b> "引用"' },
  },
};

test('round trip: the planned cells are written, and everything else is byte-for-byte or cell-for-cell the same', async () => {
  const { writes } = core.planWrites(snapshot, ENTRIES);
  assert.deepEqual(writes.map((w) => `${w.role}!${w.cell}`).sort(), ['scope!D3', 'scope!D5', 'star3!L24', 'star3!M24', 'star3!P19', 'star3!P2', 'star3!P20', 'star3!P22', 'star3!P3', 'star3!P4', 'star3!P5', 'star3!R19', 'star3!R22']);
  const { bytes, verification } = await core.fillWorkbook(template, snapshot, writes, codec);
  assert.equal(verification.officialContentUnchanged, true);
  assert.equal(verification.cellsWritten, 13);
  assert.deepEqual(verification.partsChanged, ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);

  const before = core.openWorkbook(template, codec);
  const after = core.openWorkbook(bytes, codec);
  assert.deepEqual(after.sheets.map((s) => [s.name, s.state]), before.sheets.map((s) => [s.name, s.state]), 'sheets, their order and visibility');
  assert.deepEqual(after.definedNames, before.definedNames, 'print area and print titles');

  // Parts that were not written are identical in content.
  const a = readZip(template);
  const b = readZip(bytes);
  for (const name of ['xl/styles.xml', 'xl/sharedStrings.xml', 'xl/workbook.xml', 'xl/worksheets/sheet3.xml', '[Content_Types].xml', 'xl/_rels/workbook.xml.rels']) {
    assert.deepEqual(readEntry(bytes, b.byName.get(name), codec), readEntry(template, a.byName.get(name), codec), name);
  }

  const s0 = before.sheet(STAR3_SHEET);
  const s1 = after.sheet(STAR3_SHEET);
  // What was written reads back exactly, as text.
  assert.equal(s1.valueAt('P19'), '適合');
  assert.equal(s1.valueAt('R22'), '1行目\n2行目 <b>&amp;</b> "引用"');
  assert.equal(s1.valueAt('L24'), '○');
  assert.equal(s1.valueAt('M24'), '復旧対象となるシステムを保有していないため');
  assert.equal(after.sheet(SCOPE_SHEET).valueAt('D3'), SCOPE_OPTIONS[0]);
  // Structure around the cells is as it was.
  assert.deepEqual(s1.merges, s0.merges);
  assert.deepEqual(s1.validations, s0.validations);
  assert.deepEqual(s1.protection, s0.protection);
  assert.deepEqual(s1.hiddenColumns, s0.hiddenColumns);
  assert.equal(s1.cell('A17').formula, s0.cell('A17').formula, 'formulas are kept as formulas');
  const tail = (xml) => xml.slice(xml.indexOf('</sheetData>'));
  assert.equal(tail(s1.xml), tail(s0.xml), 'protection, filter, merges, conditional formatting, validation, print setup');
  assert.equal(s1.xml.slice(0, s1.xml.indexOf('<sheetData>')), s0.xml.slice(0, s0.xml.indexOf('<sheetData>')), 'views, column widths, frozen panes');
  for (const [address, cell] of s0.cells) {
    if (writes.some((w) => w.role === 'star3' && w.cell === address)) continue;
    assert.deepEqual(s1.cells.get(address), cell, address);
  }
  assert.equal(s1.cell('P19').style, s0.cell('P19').style, 'the input cell keeps its format');
  // The ★4 sheet is not touched at all.
  assert.equal(after.sheet(STAR4_SHEET).xml, before.sheet(STAR4_SHEET).xml);

  // The result is still recognised as the official template, and reads back as the entries.
  const read = await core.readAssessmentWorkbook(after, snapshot);
  assert.equal(read.officialIntact, true);
  assert.equal(read.rows['9-1-1-1.2'].result.text, '不適合');
  assert.equal(read.rows['9-3-1-1.1'].excluded.text, '○');
  assert.equal(read.header.orgName.text, '架空株式会社');
});

test('signature and declaration fields are never written', async () => {
  for (const key of ['expertStatement', 'expertName', 'expertId', 'confirmedOn', 'declarationStatement', 'declarantName', 'declaredOn']) {
    assert.throws(() => core.planWrites(snapshot, { header: { [key]: 'x' } }), core.ExportError, key);
  }
  const { writes } = core.planWrites(snapshot, ENTRIES);
  const { bytes } = await core.fillWorkbook(template, snapshot, writes, codec);
  const sheet = core.openWorkbook(bytes, codec).sheet(STAR3_SHEET);
  for (const cell of ['P7', 'P8', 'P9', 'P10', 'P12', 'P15', 'P16']) assert.equal(sheet.valueAt(cell), null, cell);
  // A hand-made write to such a cell is refused as well: it is not in the list of writable cells.
  const expert = snapshot.inputCells.find((c) => c.cell === 'P8');
  assert.equal(expert.writable, false);
});

test('writes are refused outside the allowed cells and values', () => {
  const bad = (entries, pattern) => assert.throws(() => core.planWrites(snapshot, entries), pattern ?? core.ExportError);
  bad({ rows: { '9-1-1-1.1': { result: 'OK' } } }, /適合/);
  bad({ rows: { '9-1-1-1.2': { answer: '質問のない行' } } }, /質問事項がない/);
  bad({ rows: { '9-9-9-9.1': { result: '適合' } } });
  bad({ scope: { S1: '全社' } }, /選択肢/);
  bad({ scope: { S99: 'x' } });
  bad({ header: { somethingElse: 'x' } });
  bad({ criteria: { '9-3-1-1': { excluded: true, reason: '   ' } } }, /理由/);
  bad({ criteria: { '9-3-1-1': { excluded: true, reason: '理由' } }, rows: { '9-3-1-1.1': { result: '適合' } } }, /対象外/);
  bad({ rows: { '9-1-1-1.1': { answer: 'x'.repeat(40000) } } }, /文字数/);
  bad({ rows: { '9-1-1-1.1': { answer: 123 } } });
  assert.deepEqual(core.planWrites(snapshot, {}).writes, []);
});

test('an exclusion marks every row of the criterion and writes the reason on each', () => {
  const { writes } = core.planWrites(snapshot, { criteria: { '9-2-1-1': { excluded: true, reason: '重要なサービスがないため' } } });
  assert.deepEqual(writes.map((w) => [w.cell, w.value]), [['L22', '○'], ['M22', '重要なサービスがないため'], ['L23', '○'], ['M23', '重要なサービスがないため']]);
});

test('text that looks like a formula or markup is stored as plain text', async () => {
  const nasty = ['=cmd|\' /C calc\'!A0', '+SUM(1,2)', '-2+3', '@SUM(A1)', '=HYPERLINK("http://example.invalid","x")', '\t=1+1', '</t></is></c><c r="A1"><f>1+1</f></c>', '_x0041_ stays literal'];
  const rows = ['9-1-1-1.1', '9-1-1-2.1', '9-2-1-1.1', '9-2-1-1.2', '9-3-1-1.1'];
  for (let i = 0; i < nasty.length; i += rows.length) {
    const entries = { rows: Object.fromEntries(rows.map((key, j) => [key, { answer: nasty[i + j] }]).filter(([, v]) => v.answer !== undefined)) };
    const { writes } = core.planWrites(snapshot, entries);
    const { bytes } = await core.fillWorkbook(template, snapshot, writes, codec);
    const sheet = core.openWorkbook(bytes, codec).sheet(STAR3_SHEET);
    for (const w of writes) {
      const cell = sheet.cell(w.cell);
      assert.equal(cell.value, w.value, w.value);
      assert.equal(cell.formula, null, `${w.value} must not become a formula`);
      assert.equal(cell.type, 'inlineStr');
    }
    assert.equal(sheet.cell('A1') ?? null, null, 'injected markup creates no cell');
    assert.equal([...sheet.xml.matchAll(/<f[\s>]/g)].length, 1, 'the only formula is the one the template had');
  }
});

test('export is refused for an unverified template, a different template, or a template that is already filled in', async () => {
  const unverified = await core.buildSnapshot({ template: await core.parseAssessmentTemplate(core.openWorkbook(template, codec)), sources: snapshot.sources });
  assert.equal(unverified.officialExportAllowed, false);
  assert.throws(() => core.planWrites(unverified, ENTRIES), /検証済みの様式と一致しない/);

  const { writes } = core.planWrites(snapshot, ENTRIES);
  const otherVersion = buildFixtureWorkbook({ edit: (rows) => rows.slice(0, -1) });
  await assert.rejects(() => core.fillWorkbook(otherVersion, snapshot, writes, codec), /一致しません/);
  const alreadyFilled = buildFixtureWorkbook({ fill: { P19: '適合' } });
  await assert.rejects(() => core.fillWorkbook(alreadyFilled, snapshot, writes, codec), /すでに記入/);
  await assert.rejects(() => core.fillWorkbook(new Uint8Array([1, 2, 3]), snapshot, writes, codec));
});

test('from workspace to workbook: only what a person confirmed arrives in the file', async () => {
  const ws = core.createWorkspace({ id: 'export', at: AT });
  core.pinSnapshot(ws, snapshot, user());
  core.setOrganization(ws, { orgName: '架空株式会社' }, confirmed());
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, confirmed());
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '確認済みの回答' }, confirmed());
  core.setResult(ws, snapshot, '9-1-1-1.2', { status: 'conform_candidate' }, { at: AT, origin: 'ai' });
  core.setResult(ws, snapshot, '9-1-1-2.1', { status: 'unknown' }, user());
  core.setAnswer(ws, snapshot, '9-1-1-2.1', { text: 'AI の下書き' }, { at: AT, origin: 'ai' });
  core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'exclusion_candidate', reason: '候補' }, { at: AT, origin: 'ai' });

  const { entries, unresolved } = core.exportEntries(ws, snapshot);
  const { writes } = core.planWrites(snapshot, entries);
  const { bytes } = await core.fillWorkbook(template, snapshot, writes, codec);
  const sheet = core.openWorkbook(bytes, codec).sheet(STAR3_SHEET);
  assert.equal(sheet.valueAt('P2'), '架空株式会社');
  assert.equal(sheet.valueAt('P19'), '適合');
  assert.equal(sheet.valueAt('R19'), '確認済みの回答');
  for (const cell of ['P20', 'P21', 'R21', 'L24', 'M24', 'P24']) assert.equal(sheet.valueAt(cell), null, `${cell} stays empty`);
  assert.ok(unresolved.length >= 8);

  // The draft, reviewed as a file, shows the same gaps: nothing was papered over.
  const review = core.reviewAssessment(await core.readAssessmentWorkbook(core.openWorkbook(bytes, codec), snapshot), snapshot, { today: '2026-12-10' });
  const codes = review.findings.map((f) => `${f.code}@${f.location.cell}`);
  assert.ok(codes.includes('result-missing@P20'));
  assert.ok(codes.includes('result-missing@P21'));
  assert.ok(codes.includes('answer-missing@R21'));
});
