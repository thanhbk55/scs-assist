// Reading the standard from the workbook: structure is taken from the file, never from constants.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAssessmentTemplate } from '../../packages/core/src/standard/template.mjs';
import { buildSnapshot, citeCriterion, diffSnapshots, identifyDocument, verifyTemplate } from '../../packages/core/src/standard/snapshot.mjs';
import { KNOWN_DOCUMENTS, KNOWN_TEMPLATES, LOCATORS, REGISTRATION } from '../../packages/core/src/standard/known.mjs';
import { openWorkbook } from '../../packages/core/src/xlsx/workbook.mjs';
import { StandardError } from '../../packages/core/src/standard/criteria.mjs';
import { ROWS, SCOPE_OPTIONS, buildFixtureWorkbook, codec, fixtureSnapshot } from '../helpers/fixture.mjs';

const parse = (options) => parseAssessmentTemplate(openWorkbook(buildFixtureWorkbook(options), codec));

test('template: rows, conditions, methods and questions are kept one by one', async () => {
  const t = await parse();
  assert.deepEqual([...t.issues, ...t.star3.issues], []);
  const { rows } = t.star3;
  assert.equal(rows.length, ROWS.length);
  assert.deepEqual(rows.map((r) => r.rowKey), ['9-1-1-1.1', '9-1-1-1.2', '9-1-1-2.1', '9-2-1-1.1', '9-2-1-1.2', '9-3-1-1.1']);
  // One criterion with two conditions; one condition spread over two rows with different methods.
  assert.deepEqual(rows.filter((r) => r.criterionId === '9-1-1-1').map((r) => r.conditionNo), [1, 2]);
  const repeated = rows.filter((r) => r.criterionId === '9-2-1-1');
  assert.deepEqual(repeated.map((r) => [r.conditionNo, r.methodNo]), [[1, 1], [1, 2]]);
  assert.equal(repeated[0].conditionText, repeated[1].conditionText, 'the repeated condition text is kept on both rows');
  assert.notEqual(repeated[0].questionText, repeated[1].questionText);
  assert.notEqual(repeated[0].cells.answer, repeated[1].cells.answer, 'each row keeps its own answer cell');
  assert.equal(t.counts.criteria, 4);
  assert.equal(t.counts.conditions, 5, 'distinct conditions, not rows');
  assert.equal(t.counts.questions, 5);
});

test('template: a row without a question has no answer cell, but still needs a result', async () => {
  const t = await parse();
  const row = t.star3.rows.find((r) => r.rowKey === '9-1-1-1.2');
  assert.equal(row.questionText, null);
  assert.equal(row.cells.answer, null);
  assert.equal(row.cells.result, 'P20');
});

test('template: scope questions, their options and their conditions come from the sheet', async () => {
  const t = await parse();
  assert.deepEqual(t.scope.questions.map((q) => q.key), ['S1', 'S1-1', 'S2', 'S3']);
  assert.deepEqual(t.scope.questions[0].options, SCOPE_OPTIONS);
  assert.deepEqual(t.scope.questions[1].onlyIf, { question: 'S1', option: 'b' });
  assert.equal(t.scope.questions[2].onlyIf, null);
  assert.equal(t.scope.questions[2].answerCell, 'D5');
});

test('template: signature and declaration fields are identified and set apart', async () => {
  const t = await parse();
  const group = (g) => t.star3.headerFields.filter((f) => f.group === g).map((f) => f.key);
  assert.deepEqual(group('organization'), ['orgName', 'orgAddress', 'unit', 'scope']);
  assert.deepEqual(group('expert'), ['expertStatement', 'expertName', 'expertId', 'confirmedOn']);
  assert.deepEqual(group('declaration'), ['declarationStatement', 'declarantName', 'declaredOn']);
  assert.deepEqual(group('reference'), ['criteriaVersion', 'guideVersion']);
});

test('fingerprint: unchanged by what a user fills in, changed by any edit of the official content', async () => {
  const blank = await parse();
  const filled = await parse({ fill: { P19: '適合', R19: '情報セキュリティ規程', P2: '架空株式会社', L24: '○', M24: '理由' }, scopeFill: { D3: SCOPE_OPTIONS[0], D5: '全社' } });
  assert.equal(filled.fingerprint, blank.fingerprint, 'a filled-in copy is recognised as the same template');

  const reworded = await parse({ edit: (rows) => rows.map((r, i) => (i === 0 ? [...r.slice(0, 4), '①責任者を決め、周知していること。', ...r.slice(5)] : r)) });
  assert.notEqual(reworded.fingerprint, blank.fingerprint, 'a changed 適合基準');
  const extraText = await parse({ extraOfficialText: '追記された文言' });
  assert.notEqual(extraText.fingerprint, blank.fingerprint, 'text added to a locked cell');
  const fewer = await parse({ edit: (rows) => rows.slice(0, -1) });
  assert.notEqual(fewer.fingerprint, blank.fingerprint, 'a removed row');
});

test('a workbook that is not the assessment sheet is refused with an explanation', async () => {
  const { createZip } = await import('../../packages/core/src/xlsx/zip.mjs');
  const other = createZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'xl/workbook.xml', data: '<workbook xmlns:r="r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>売上</t></is></c></row></sheetData></worksheet>' },
  ], codec);
  await assert.rejects(() => parseAssessmentTemplate(openWorkbook(other, codec)), StandardError);
});

test('snapshot: a template is verified only when its fingerprint is a known one', async () => {
  const { template, snapshot, knownTemplates, bytes } = await fixtureSnapshot();
  assert.equal(snapshot.status.template, 'verified');
  assert.equal(snapshot.officialExportAllowed, true);

  // The same workbook checked against the real list of known templates is not verified.
  assert.equal(verifyTemplate(template).status === 'verified', false);
  const strict = await buildSnapshot({ template, sources: snapshot.sources });
  assert.notEqual(strict.status.template, 'verified');
  assert.equal(strict.officialExportAllowed, false);
  assert.ok(strict.status.templateReason, 'the reason is reported');

  // A changed copy of a known template is not verified either.
  const changed = await parse({ extraOfficialText: '改変' });
  assert.notEqual(verifyTemplate(changed, knownTemplates).status, 'verified');
  assert.ok(bytes.length > 0);
});

test('snapshot: counts are derived from the file, and the id depends on the content', async () => {
  const a = (await fixtureSnapshot()).snapshot;
  const b = (await fixtureSnapshot({ edit: (rows) => rows.slice(0, -1) })).snapshot;
  assert.deepEqual([a.counts.requirements, a.counts.criteria, a.counts.rows], [3, 4, 6]);
  assert.deepEqual([b.counts.requirements, b.counts.criteria, b.counts.rows], [2, 3, 5]);
  assert.notEqual(a.snapshotId, b.snapshotId);
  assert.equal(a.criteria.find((c) => c.criterionId === '9-2-1-1').rowKeys.length, 2);
  // Nothing is known about these invented criteria in the guide, and the snapshot says so instead of guessing.
  assert.equal(a.criteria[0].exclusionConditionDefined, null);
  assert.equal(a.criteria[0].guidePage, null);
  assert.match(citeCriterion(a, '9-1-1-1'), /9-1-1-1/);
});

test('snapshot diff: changed, added, removed and moved rows are reported', async () => {
  const before = (await fixtureSnapshot()).snapshot;
  const after = (await fixtureSnapshot({
    edit: (rows) => [
      rows[0],
      // row 2 removed
      [...rows[2].slice(0, 4), '①年2回以上の頻度で点検していること。', ...rows[2].slice(5)], // changed wording, and moved up one row
      rows[3], rows[4], rows[5],
      ['9-4-1-1', '9-4-1', '新設', '・新しい基準。', '①新しい条件。', '①新しい方法。', '新しい質問に回答してください。'],
    ],
  })).snapshot;
  const diff = diffSnapshots(before, after);
  assert.deepEqual(diff.changedRows, ['9-1-1-2.1']);
  assert.deepEqual(diff.removedRows, ['9-1-1-1.2']);
  assert.deepEqual(diff.addedRows, ['9-4-1-1.1']);
  assert.ok(diff.movedRows.includes('9-3-1-1.1'), 'a row whose text is the same but whose cells moved');
  assert.ok(!diff.changedRows.includes('9-3-1-1.1'));
});

test('known documents: the registry pins version, URL and SHA-256 for each official file', () => {
  assert.deepEqual(KNOWN_DOCUMENTS.map((d) => d.id).sort(), ['SCS-400', 'SCS-410', 'SCS-410AP', 'SCS-620']);
  for (const d of KNOWN_DOCUMENTS) {
    assert.match(d.sha256, /^[0-9a-f]{64}$/);
    assert.match(d.url, /^https:\/\/www\.ipa\.go\.jp\//);
    assert.ok(d.version && d.updated);
    assert.equal(identifyDocument(d.sha256).id, d.id);
  }
  assert.equal(identifyDocument('0'.repeat(64)), null, 'an unknown hash is not guessed from');
  assert.equal(KNOWN_TEMPLATES.length >= 1, true);
  assert.match(KNOWN_TEMPLATES[0].fingerprint, /^[0-9a-f]{64}$/);
  // Locators hold page numbers and flags only, no text of the documents.
  const entries = Object.values(LOCATORS.scs410.criteria);
  assert.ok(entries.length > 0);
  for (const [page, defined] of entries) {
    assert.equal(typeof page, 'number');
    assert.ok(defined === 0 || defined === 1);
  }
});

test('registration: the guide and its hash report form are pointed to, not read, and the PDF sheets are the workbook\'s own', () => {
  assert.equal(REGISTRATION.page, 'https://www.ipa.go.jp/security/scs/entry.html');
  assert.equal(REGISTRATION.guide.id, 'SCS-610');
  assert.equal(REGISTRATION.hashReport.id, 'SCS-610-F1');
  for (const url of [REGISTRATION.guide.url, REGISTRATION.hashReport.url]) assert.match(url, /^https:\/\/www\.ipa\.go\.jp\/security\/scs\//);
  // SCS-610 p.18 names two sheets of the official workbook; they must match the verified layout.
  const { sheets } = KNOWN_TEMPLATES[0].mapping;
  assert.deepEqual(REGISTRATION.pdfSheets, [sheets.scope, sheets.star3]);
  assert.ok(!KNOWN_DOCUMENTS.some((d) => d.id.startsWith('SCS-610')), 'the guide is not a document the tool imports');
});
