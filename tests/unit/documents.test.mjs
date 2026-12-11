// Drafts and reports: nothing invented, everything marked for what it is.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../packages/core/src/index.mjs';
import { AT, confirmed, fixtureSnapshot, user } from '../helpers/fixture.mjs';

const { snapshot } = await fixtureSnapshot();
const DATE = '2026-12-10';
function workspace() {
  const ws = core.createWorkspace({ id: 'docs', at: AT });
  core.pinSnapshot(ws, snapshot, user());
  return ws;
}
// The fixture's requirement numbers are invented, so point a real document type at them.
const typeFor = (id, requirements) => ({ ...core.documentType(id), requirements });

test('the catalogue is a list of suggestions with unique ids, and says nothing about a required number of documents', () => {
  const ids = core.DOCUMENT_TYPES.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const d of core.DOCUMENT_TYPES) {
    assert.match(d.id, /^[a-z][a-z-]+$/);
    assert.ok(['md', 'csv'].includes(d.format));
    assert.ok(d.title && d.purpose && d.family);
    assert.ok(Array.isArray(d.requirements));
    if (d.format === 'csv') assert.ok(d.columns.length >= 5);
  }
  assert.equal(core.documentType('no-such-type'), null);
});

test('a draft says it is a draft, and leaves owner, approver and dates as placeholders', () => {
  const ws = workspace();
  const draft = core.draftDocument(typeFor('id-access-rule', ['9-1-1', '9-2-1']), snapshot, ws, DATE);
  assert.equal(draft.fileName, 'id-access-rule.draft.md');
  const md = draft.content;
  assert.match(md, /下書き（未承認）/);
  assert.match(md, /\| 承認者 \| 【要確認】 \|/);
  assert.match(md, /\| 施行日 \| 【要確認】/);
  assert.match(md, /\| 管理部署・責任者 \| 【要確認】 \|/);
  assert.match(md, /\| 文書番号 \| 【要確認】 \|/);
  assert.match(md, new RegExp(`\\| 下書き作成日 \\| ${DATE} \\|`));
  // The only date in the document is the day the draft was made; the only version is 0.1.
  assert.deepEqual([...new Set(md.match(/20\d\d-\d\d-\d\d/g))], [DATE]);
  // Nothing claims that something was approved, enforced or carried out (the notice at the top mentions existing approved rules).
  assert.ok(!/承認済み|施行済み|実施済み/.test(md.split('\n').slice(1).join('\n')));
  assert.match(md, /規程を定めるだけでは、実施していることにはなりません/);
  assert.match(md, /未承認 \|\n/, 'the revision history shows the draft as unapproved');
});

test('a draft quotes the conditions of the user\'s own official file, once each, with the source', () => {
  const ws = workspace();
  const draft = core.draftDocument(typeFor('authentication-rule', ['9-2-1', '9-1-1']), snapshot, ws, DATE);
  assert.deepEqual(draft.relatedCriteria.sort(), ['9-1-1-1', '9-1-1-2', '9-2-1-1']);
  const md = draft.content;
  assert.equal(md.split('「①多要素認証を使用していること。」').length - 1, 1, 'a condition that spans two rows is listed once');
  assert.match(md, /評価基準No\.9-1-1-1: 「①責任者を決めていること。」/);
  assert.match(md, /評価基準No\.9-1-1-1: 「②責任者の役割を決めていること。」/);
  assert.ok(md.indexOf('要求事項No.9-2-1') < md.indexOf('要求事項No.9-1-1'), 'sections follow the order of the document type');
  assert.match(md, /出典: .*情報処理推進機構（IPA）/);
  assert.equal(md.split('自組織の定め: 【要確認】').length - 1, 4, 'one placeholder per condition, no proposed content');
});

test('only what the organisation confirmed is carried into a draft', () => {
  const ws = workspace();
  core.setOrganization(ws, { scope: '未確認の適用範囲の案' }, user());
  let md = core.draftDocument(typeFor('backup-rule', []), snapshot, ws, DATE).content;
  assert.ok(!md.includes('未確認の適用範囲の案'));
  core.setOrganization(ws, { scope: '本社の IT 基盤', unit: '法人全体' }, confirmed());
  md = core.draftDocument(typeFor('backup-rule', []), snapshot, ws, DATE).content;
  assert.ok(md.includes('本社の IT 基盤'));

  core.upsertAsset(ws, { type: 'cloud', name: 'グループ|ウェア', scope: 'out' }, user());
  core.setScopeAnswer(ws, snapshot, 'S2', 'AI の案', { at: AT, origin: 'ai' });
  const scope = core.draftDocument(core.documentType('scope-statement'), snapshot, ws, DATE).content;
  assert.match(scope, /法人全体/);
  assert.match(scope, /グループ\\\|ウェア/, 'table cells are escaped');
  assert.match(scope, /質問No\.2 【要確認】（未確認の回答あり）/);
  assert.ok(!scope.includes('AI の案'));
});

test('registers are empty tables: no example rows that could be mistaken for records', () => {
  const ws = workspace();
  for (const type of core.DOCUMENT_TYPES.filter((d) => d.format === 'csv')) {
    const draft = core.draftDocument(type, snapshot, ws, DATE);
    assert.match(draft.fileName, /\.draft\.csv$/);
    const lines = draft.content.replace(/^﻿/, '').trimEnd().split('\r\n');
    assert.equal(lines.length, 1, `${type.id}: header only`);
    assert.equal(lines[0].split(',').length, type.columns.length);
  }
});

test('every document type produces a draft from any snapshot', () => {
  const ws = workspace();
  for (const type of core.DOCUMENT_TYPES) {
    const draft = core.draftDocument(type, snapshot, ws, DATE);
    assert.ok(draft.content.length > 20, type.id);
    if (type.format === 'md') assert.match(draft.content, /【要確認】/);
  }
});

test('CSV output cannot be read as formulas by a spreadsheet', () => {
  const csv = core.toCsv([['名称', '内容'], ['=1+1', '+cmd'], ['-2', '@x'], ['a,b', 'say "hi"'], ['line\nbreak', '\t=tab']]);
  assert.ok(csv.startsWith('﻿'), 'UTF-8 BOM, so Excel reads Japanese correctly');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1], "'=1+1,'+cmd");
  assert.equal(lines[2], "'-2,'@x");
  assert.equal(lines[3], '"a,b","say ""hi"""');
  assert.ok(csv.includes("\"line\nbreak\",'\t=tab"));
});

test('reports state what they are, and separate candidates, unknowns and confirmed results', () => {
  const ws = workspace();
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, confirmed());
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '規程 第3条' }, confirmed());
  core.setResult(ws, snapshot, '9-1-1-1.2', { status: 'conform_candidate' }, { at: AT, origin: 'ai' });
  core.setResult(ws, snapshot, '9-2-1-1.1', { status: 'unknown' }, user());
  core.setResult(ws, snapshot, '9-3-1-1.1', { status: 'nonconform_user_confirmed' }, confirmed());
  const task = core.addTask(ws, snapshot, { finding: '=手順がない', action: '復旧手順を作成する', rowKeys: ['9-3-1-1.1'] }, user());
  const ev = core.addEvidence(ws, { title: '規程集', type: 'policy', locator: '@共有フォルダ' }, user());
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed', evidenceRefs: [ev.id] }, confirmed());

  const gap = core.gapAnalysis(ws, snapshot);
  assert.match(gap, /非公式/);
  assert.match(gap, /「不明」「未評価」は適合として扱いません/);
  assert.match(gap, /確認済み適合 1、確認済み不適合 1、候補（未確認） 1、不明 1/);
  assert.ok(!/\| 9-1-1-1 \| P19 \|/.test(gap), 'a confirmed, complete row is not a gap');
  assert.match(gap, /\| 9-1-1-1 \| P20 \|/);
  assert.match(gap, new RegExp(`${task.id}（未着手）`));
  assert.match(gap, /未完了（残り \d+ 件）/);

  const csv = core.gapAnalysisCsv(ws, snapshot).slice(1).trimEnd().split('\r\n');
  assert.equal(csv.length, 1 + 5, 'header plus the five rows that need work');
  const plan = core.remediationPlanCsv(ws);
  assert.match(plan, /'=手順がない/, 'formula-like text is neutralised');
  assert.match(plan, /未着手/);
  const index = core.evidenceIndexCsv(ws);
  assert.match(index, /'@共有フォルダ/);
  assert.match(index, /自己評価結果 9-1-1-1.1/);

  const scope = core.scopeSummary(ws, snapshot);
  assert.match(scope, /非公式/);
  assert.match(scope, /★3確認責任者が確認します/);
  assert.match(scope, /資産が未登録です/);
});
