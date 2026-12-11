// The workspace model: who may record what, and what follows from a change.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../packages/core/src/index.mjs';
import { AT, SCOPE_OPTIONS, confirmed, fixtureSnapshot, user } from '../helpers/fixture.mjs';

const ai = (extra = {}) => ({ at: AT, origin: 'ai', confirmed: false, ...extra });

async function fresh() {
  const { snapshot, bytes } = await fixtureSnapshot();
  const ws = core.createWorkspace({ id: 'test', name: 'テスト', at: AT });
  core.pinSnapshot(ws, snapshot, user());
  return { ws, snapshot, bytes };
}

/** Fill everything in and confirm it, so that single gaps can be tested against a complete state. */
function complete(ws, snapshot) {
  core.setOrganization(ws, { orgName: '架空株式会社', orgAddress: '東京都（架空）', unit: '法人全体', scope: '本社の IT 基盤' }, confirmed());
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[0], confirmed());
  core.setScopeAnswer(ws, snapshot, 'S2', '本社の社内ネットワークと業務用端末', confirmed());
  core.setScopeAnswer(ws, snapshot, 'S3', '該当するサーバはない（Web サイトは外部サービスを利用）', confirmed());
  for (const r of snapshot.rows) {
    core.setResult(ws, snapshot, r.rowKey, { status: 'conform_user_confirmed' }, confirmed());
    if (r.cells.answer) core.setAnswer(ws, snapshot, r.rowKey, { text: `${r.rowKey} の回答（架空）` }, confirmed());
  }
}

test('a new workspace is valid, pinned to one snapshot, and refuses another', async () => {
  const { ws, snapshot } = await fresh();
  assert.deepEqual(core.validateWorkspace(ws), []);
  assert.equal(ws.snapshot.id, snapshot.snapshotId);
  assert.doesNotThrow(() => core.assertPinned(ws, snapshot));
  const other = (await fixtureSnapshot({ edit: (rows) => rows.slice(0, -1) })).snapshot;
  assert.throws(() => core.assertPinned(ws, other), core.WorkspaceError);
  assert.throws(() => core.createWorkspace({ id: '../etc', at: AT }), core.WorkspaceError, 'ids cannot be paths');
});

test('an AI proposal can never become a confirmed result, answer, fact or exclusion', async () => {
  const { ws, snapshot } = await fresh();
  assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'nonconform_user_confirmed' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'excluded_confirmed', reason: '該当なし' }, ai({ confirmed: true })), /AI/);

  // The same holds for answers, facts, scope answers and organisation fields: proposing and confirming are two steps.
  assert.throws(() => core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '規程' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.addFact(ws, { name: 'MFA', value: '有効' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.setScopeAnswer(ws, snapshot, 'S2', '全社', ai({ confirmed: true })), /AI/);
  assert.throws(() => core.setOrganization(ws, { orgName: '架空' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.upsertAsset(ws, { type: 'cloud', name: 'SaaS', scope: 'in' }, ai({ confirmed: true })), /AI/);
  assert.throws(() => core.confirmItems(ws, snapshot, ['fact:F-1'], ai({ confirmed: true })), core.WorkspaceError);
  assert.equal(ws.facts.length, 0, 'nothing was recorded by the refused calls');
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '規程' }, ai());
  assert.equal(ws.rows['9-1-1-1.1'].answer.confirmed, null);
  assert.equal(ws.rows['9-1-1-1.1'].answer.origin, 'ai');

  // A candidate is accepted, and only a person's confirmation promotes it.
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_candidate', rationale: '規程あり' }, ai());
  assert.equal(ws.rows['9-1-1-1.1'].result.status, 'conform_candidate');
  assert.throws(() => core.confirmItems(ws, snapshot, ['result:9-1-1-1.1'], ai()), core.WorkspaceError, 'confirmation needs the confirmed flag');
  // A row without a question has no answer: the error says so, and row: confirms what is there.
  core.setResult(ws, snapshot, '9-1-1-1.2', { status: 'conform_candidate' }, ai());
  assert.throws(() => core.confirmItems(ws, snapshot, ['answer:9-1-1-1.2'], confirmed()), /質問事項がない/);
  assert.deepEqual(core.confirmItems(ws, snapshot, ['row:9-1-1-1.2'], confirmed()), ['result:9-1-1-1.2']);
  assert.throws(() => core.confirmItems(ws, snapshot, ['row:9-3-1-1.1'], confirmed()), /確認する記録/);
  core.confirmItems(ws, snapshot, ['row:9-1-1-1.1'], confirmed());
  assert.equal(ws.rows['9-1-1-1.1'].result.status, 'conform_user_confirmed');
  assert.equal(ws.rows['9-1-1-1.1'].result.confirmed.by, 'テスト担当');
  assert.ok(ws.rows['9-1-1-1.1'].answer.confirmed);
});

test('confirmed states need an explicit confirmation even from a person', async () => {
  const { ws, snapshot } = await fresh();
  assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, user()), core.WorkspaceError);
  assert.throws(() => core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'excluded_confirmed', reason: '理由' }, user()), core.WorkspaceError);
  assert.throws(() => core.confirmScope(ws, user()), core.WorkspaceError);
  assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'pass' }, user()), core.WorkspaceError, 'only the defined states exist');
  // A confirmation names who confirmed.
  assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, user({ confirmed: true })), /確認した人/);
  assert.throws(() => core.confirmScope(ws, user({ confirmed: true, by: '  ' })), /確認した人/);
  assert.throws(() => core.setResult(ws, snapshot, 'no-such-row', { status: 'unknown' }, user()), core.WorkspaceError);
});

test('unknown is never written as 適合, and never counts as done', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  assert.equal(core.readiness(ws, snapshot).ready, true);

  core.setResult(ws, snapshot, '9-2-1-1.1', { status: 'unknown', rationale: '一般利用者の設定が未確認' }, user());
  assert.throws(() => core.confirmItems(ws, snapshot, ['result:9-2-1-1.1'], confirmed()), /unknown/, 'unknown cannot be confirmed into a result');
  const { entries, unresolved } = core.exportEntries(ws, snapshot);
  assert.equal(entries.rows['9-2-1-1.1'].result, undefined, 'no result is exported for the unknown row');
  assert.ok(unresolved.some((u) => u.ref === 'result:9-2-1-1.1' && u.reason === 'unknown'));
  const ready = core.readiness(ws, snapshot);
  assert.equal(ready.ready, false);
  assert.ok(ready.blockers.some((b) => b.code === 'unknown' && b.ref === 'row:9-2-1-1.1'));
  assert.equal(core.summarize(ws, snapshot).rows.unknown, 1);
});

test('only confirmed, current content is exported; candidates and unconfirmed answers are listed as unresolved', async () => {
  const { ws, snapshot } = await fresh();
  core.setOrganization(ws, { orgName: '架空株式会社' }, confirmed());
  core.setOrganization(ws, { orgAddress: '未確認の住所' }, user());
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[0], confirmed());
  core.setScopeAnswer(ws, snapshot, 'S2', 'AI の案', ai());
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, confirmed());
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '確認済みの回答' }, confirmed());
  core.setResult(ws, snapshot, '9-1-1-1.2', { status: 'conform_candidate' }, ai());
  core.setResult(ws, snapshot, '9-1-1-2.1', { status: 'nonconform_user_confirmed' }, confirmed());
  core.setAnswer(ws, snapshot, '9-1-1-2.1', { text: '未確認の回答' }, user());

  const { entries, unresolved } = core.exportEntries(ws, snapshot);
  assert.deepEqual(entries.header, { orgName: '架空株式会社' });
  assert.deepEqual(entries.scope, { S1: SCOPE_OPTIONS[0] });
  assert.deepEqual(entries.rows, { '9-1-1-1.1': { result: '適合', answer: '確認済みの回答' }, '9-1-1-2.1': { result: '不適合' } });
  const reason = Object.fromEntries(unresolved.map((u) => [u.ref, u.reason]));
  assert.equal(reason['organization:orgAddress'], 'not-confirmed');
  assert.equal(reason['scope:S2'], 'not-confirmed');
  assert.equal(reason['scope:S3'], 'missing');
  assert.equal(reason['result:9-1-1-1.2'], 'conform_candidate');
  assert.equal(reason['answer:9-1-1-2.1'], 'not-confirmed');
  assert.equal(reason['result:9-3-1-1.1'], 'unassessed');
  assert.equal(reason['scope:S1-1'], undefined, 'a conditional question that does not apply is not missing');
});

test('conditional scope questions follow the answer they depend on', async () => {
  const { ws, snapshot } = await fresh();
  const q = snapshot.scopeQuestions.find((x) => x.key === 'S1-1');
  assert.equal(core.scopeQuestionApplies(ws, q), null, 'undecided while question 1 is unanswered');
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[0], confirmed());
  assert.equal(core.scopeQuestionApplies(ws, q), false);
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[1], confirmed());
  assert.equal(core.scopeQuestionApplies(ws, q), true);
  assert.ok(core.readiness(ws, snapshot).blockers.some((b) => b.ref === 'scope:S1-1' && b.code === 'scope-answer-missing'));
  assert.throws(() => core.setScopeAnswer(ws, snapshot, 'S1', '全部', user()), core.WorkspaceError, 'a list question takes only its options');
  // The option may be given by its letter or with different spacing; the form's own wording is what is stored.
  for (const typed of ['b', 'B.', 'b. 一部', ' ｂ.一部'.replace('ｂ', 'b')]) {
    core.setScopeAnswer(ws, snapshot, 'S1', typed, user());
    assert.equal(ws.scope.answers.S1.text, SCOPE_OPTIONS[1], typed);
  }
  assert.throws(() => core.setScopeAnswer(ws, snapshot, 'S1', 'd', user()), core.WorkspaceError);
});

test('exclusion: needs a reason and a person; without an official condition it is flagged for the confirmer', async () => {
  const { ws, snapshot } = await fresh();
  assert.throws(() => core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'exclusion_candidate' }, user()), /理由/);
  assert.throws(() => core.setApplicability(ws, snapshot, '9-9-9-9', { applicability: 'exclusion_candidate', reason: 'x' }, user()), core.WorkspaceError);

  core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'exclusion_candidate', reason: '復旧対象のシステムがない' }, ai());
  let out = core.exportEntries(ws, snapshot);
  assert.equal(out.entries.criteria['9-3-1-1'], undefined, 'a candidate exclusion is not exported');
  assert.ok(out.unresolved.some((u) => u.ref === 'exclusion:9-3-1-1'));
  assert.ok(core.gapList(ws, snapshot).find((g) => g.rowKey === '9-3-1-1.1').issues.some((i) => i.code === 'exclusion-not-confirmed'));

  core.confirmItems(ws, snapshot, ['exclusion:9-3-1-1'], confirmed());
  out = core.exportEntries(ws, snapshot);
  assert.deepEqual(out.entries.criteria['9-3-1-1'], { excluded: true, reason: '復旧対象のシステムがない' });
  assert.equal(out.entries.rows['9-3-1-1.1'], undefined, 'no result is exported for an excluded criterion');

  // Undoing it brings the row back as work to do.
  core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'applicable' }, user());
  assert.ok(core.gapList(ws, snapshot).some((g) => g.rowKey === '9-3-1-1.1'));
});

test('exclusion of a criterion whose official condition is 「該当なし」 is an advisory for the confirmer', async () => {
  const { ws, snapshot } = await fresh();
  // The fixture knows nothing about exclusion conditions; simulate the flag the real snapshot carries.
  const local = structuredClone(snapshot);
  local.criteria.find((c) => c.criterionId === '9-3-1-1').exclusionConditionDefined = false;
  complete(ws, local);
  const a = core.setApplicability(ws, local, '9-3-1-1', { applicability: 'excluded_confirmed', reason: '小規模のため' }, confirmed());
  assert.equal(a.needsExpertJudgement, true);
  const ready = core.readiness(ws, local);
  assert.ok(ready.advisories.some((x) => x.code === 'exclusion-needs-expert-judgement' && x.ref === 'criterion:9-3-1-1'));

  const withCondition = structuredClone(snapshot);
  withCondition.criteria.find((c) => c.criterionId === '9-3-1-1').exclusionConditionDefined = true;
  const { ws: ws2 } = await fresh();
  const b = core.setApplicability(ws2, withCondition, '9-3-1-1', { applicability: 'excluded_confirmed', reason: '条件に該当' }, confirmed());
  assert.equal(Boolean(b.needsExpertJudgement), false);
});

test('facts: one fact serves several rows; changing it marks every dependant for re-check', async () => {
  const { ws, snapshot } = await fresh();
  const admin = core.addFact(ws, { name: '多要素認証', subject: '管理者アカウント', value: '有効' }, confirmed());
  const users = core.addFact(ws, { name: '多要素認証', subject: '一般利用者', value: '未設定' }, confirmed());
  assert.deepEqual(core.factConflicts(ws), [], 'different subjects are not a conflict');

  core.setResult(ws, snapshot, '9-2-1-1.1', { status: 'conform_user_confirmed', factRefs: [admin.id] }, confirmed());
  core.setAnswer(ws, snapshot, '9-2-1-1.2', { text: 'パスワード＋認証アプリ', factRefs: [admin.id, users.id] }, confirmed());
  assert.throws(() => core.setResult(ws, snapshot, '9-2-1-1.2', { status: 'unknown', factRefs: ['F-99'] }, user()), /F-99/);

  const { affected } = core.updateFact(ws, admin.id, { value: '一部のみ有効' }, user());
  assert.deepEqual(affected.sort(), ['9-2-1-1.1:result', '9-2-1-1.2:answer']);
  assert.equal(ws.rows['9-2-1-1.1'].result.stale.fact, admin.id);
  assert.equal(Boolean(ws.facts[0].confirmed), false, 'a changed fact is unconfirmed again');
  const out = core.exportEntries(ws, snapshot);
  assert.equal(out.entries.rows['9-2-1-1.1'], undefined, 'stale content is not exported');
  assert.ok(out.unresolved.some((u) => u.ref === 'result:9-2-1-1.1' && u.reason === 'stale'));
  assert.ok(core.gapList(ws, snapshot).find((g) => g.rowKey === '9-2-1-1.1').issues.some((i) => i.code === 'result-stale'));

  // Re-confirming clears the mark.
  core.confirmItems(ws, snapshot, ['result:9-2-1-1.1', `fact:${admin.id}`], confirmed());
  assert.equal(ws.rows['9-2-1-1.1'].result.stale, undefined);
});

test('conflicting facts about the same subject block readiness until resolved', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  const a = core.addFact(ws, { name: '多要素認証', subject: 'メール', value: '全員有効', source: '聞き取り' }, confirmed());
  const b = core.addFact(ws, { name: '多要素認証', subject: 'メール', value: '管理者のみ', source: '設定一覧' }, confirmed());
  const conflicts = core.factConflicts(ws);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].factIds, [a.id, b.id]);
  core.setResult(ws, snapshot, '9-2-1-1.1', { status: 'conform_user_confirmed', factRefs: [a.id] }, confirmed());
  assert.ok(core.gapList(ws, snapshot).find((g) => g.rowKey === '9-2-1-1.1').issues.some((i) => i.code === 'conflicting-facts'));
  // An unconfirmed fact behind a confirmed result is a note, not a blocker.
  const note = core.addFact(ws, { name: 'メモ', subject: '別件', value: '聞き取り' }, user());
  core.setResult(ws, snapshot, '9-3-1-1.1', { status: 'conform_user_confirmed', factRefs: [note.id] }, confirmed());
  assert.ok(!core.gapList(ws, snapshot).some((g) => g.rowKey === '9-3-1-1.1'));
  assert.ok(core.readiness(ws, snapshot).advisories.some((x) => x.code === 'confirmed-on-unconfirmed-facts'));
  core.setResult(ws, snapshot, '9-3-1-1.1', { status: 'conform_candidate', factRefs: [note.id] }, user());
  assert.ok(core.gapList(ws, snapshot).find((g) => g.rowKey === '9-3-1-1.1').issues.some((i) => i.code === 'unconfirmed-facts'), 'a proposal on unconfirmed facts is still flagged');
  assert.equal(core.readiness(ws, snapshot).ready, false);
  core.updateFact(ws, a.id, { value: '管理者のみ' }, confirmed());
  assert.deepEqual(core.factConflicts(ws), []);
});

test('a draft document is not evidence that a control is in place', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  const doc = core.registerDocument(ws, { type: 'backup-rule', title: 'バックアップ規程', status: 'draft', path: 'documents/backup-rule.draft.md', generated: true }, user());
  const evidence = core.addEvidence(ws, { title: 'バックアップ規程（下書き）', type: 'policy', documentId: doc.id }, user());
  core.setResult(ws, snapshot, '9-3-1-1.1', { status: 'conform_user_confirmed', evidenceRefs: [evidence.id] }, confirmed());
  const gap = core.gapList(ws, snapshot).find((g) => g.rowKey === '9-3-1-1.1');
  assert.ok(gap.issues.some((i) => i.code === 'draft-documents-only'));
  assert.equal(core.readiness(ws, snapshot).ready, false);

  // A record of operation alongside it removes the flag; the draft alone never does.
  const record = core.addEvidence(ws, { title: '復旧訓練の記録', type: 'operation_record', date: '2026-10-01' }, user());
  core.setResult(ws, snapshot, '9-3-1-1.1', { status: 'conform_user_confirmed', evidenceRefs: [evidence.id, record.id] }, confirmed());
  assert.equal(core.gapList(ws, snapshot).some((g) => g.rowKey === '9-3-1-1.1'), false);
});

test('evidence shared by several rows is traced, and implies nothing by itself', async () => {
  const { ws, snapshot } = await fresh();
  const ev = core.addEvidence(ws, { title: '情報セキュリティ規程', type: 'policy', locator: '社内ポータル > 規程集', version: '3.0' }, user());
  core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_candidate', evidenceRefs: [ev.id] }, user());
  core.setAnswer(ws, snapshot, '9-3-1-1.1', { text: '情報セキュリティ規程 第8章', evidenceRefs: [ev.id] }, user());
  const index = core.evidenceIndex(ws);
  assert.deepEqual(index[0].usedBy.sort(), ['answer:9-3-1-1.1', 'result:9-1-1-1.1']);
  // Attaching evidence changed no status: one is a candidate, the other has no result at all.
  assert.equal(ws.rows['9-1-1-1.1'].result.status, 'conform_candidate');
  assert.equal(ws.rows['9-3-1-1.1'].result, undefined);
  assert.equal(core.summarize(ws, snapshot).rows.conformConfirmed, 0);
  assert.throws(() => core.addEvidence(ws, { title: 'x', type: 'screenshot' }, user()), core.WorkspaceError);
});

test('scope rules: nothing is excluded for convenience', async () => {
  const { ws, snapshot } = await fresh();
  const codes = () => core.scopeFindings(ws, snapshot).map((f) => `${f.assetId}:${f.code}`);
  const web = core.upsertAsset(ws, { type: 'internet_server', name: '会社 Web サイト', scope: 'out' }, user());
  const byod = core.upsertAsset(ws, { type: 'byod', name: '私物スマートフォン', scope: 'out', exclusionReason: '会社支給ではないため' }, user());
  const mfaOnly = core.upsertAsset(ws, { type: 'byod', name: '認証専用の私物端末', scope: 'out', exclusionReason: '多要素認証のみに使用', onlyCallsSmsMfa: true, connectedToScope: false }, user());
  const saas = core.upsertAsset(ws, { type: 'cloud', name: 'グループウェア', scope: 'in' }, user());
  const saasOut = core.upsertAsset(ws, { type: 'cloud', name: '会計 SaaS', scope: 'out', exclusionReason: '提供者が管理しているため', boundaryProtection: 'なし' }, user());
  const vendor = core.upsertAsset(ws, { type: 'vendor_device', name: '保守会社の端末', scope: 'in' }, user());
  const ot = core.upsertAsset(ws, { type: 'ot', name: '製造ラインの制御装置', scope: 'out', exclusionReason: '制御システムのため' }, user());
  const undecided = core.upsertAsset(ws, { type: 'endpoint', name: '在宅用 PC', scope: 'unknown' }, user());
  const product = core.upsertAsset(ws, { type: 'product', name: '顧客向け SaaS', scope: 'unknown' }, user());

  const found = codes();
  assert.ok(found.includes(`${web.id}:internet-server-excluded`));
  assert.ok(found.includes(`${web.id}:excluded-without-reason`));
  assert.ok(found.includes(`${byod.id}:byod-excluded`));
  assert.ok(!found.includes(`${mfaOnly.id}:byod-excluded`), 'a device used only for calls, SMS and MFA may be left out');
  assert.ok(!found.some((c) => c.startsWith(`${mfaOnly.id}:`)));
  assert.ok(found.includes(`${saas.id}:shared-responsibility-not-described`));
  assert.ok(found.includes(`${saasOut.id}:shared-responsibility-excluded`));
  assert.ok(found.includes(`${vendor.id}:vendor-device-included`));
  assert.ok(found.includes(`${ot.id}:ot-connected-without-boundary`));
  assert.ok(found.includes(`${undecided.id}:asset-scope-undecided`));
  assert.ok(found.includes(`${product.id}:product-scope-undecided`), 'a service provided to others is neither in nor out by default');
  assert.ok(!found.includes(`${product.id}:asset-scope-undecided`));
  const phones = core.upsertAsset(ws, { type: 'byod', name: '利用実態が不明な私物端末', scope: 'unknown' }, user());
  const phoneFinding = core.scopeFindings(ws, snapshot).find((f) => f.assetId === phones.id);
  assert.equal(phoneFinding.code, 'byod-scope-undecided', 'ownership does not decide; the rule for private devices is given');
  assert.match(phoneFinding.basis, /3\.2\.3/);
  for (const f of core.scopeFindings(ws, snapshot)) {
    assert.match(f.basis, /^SCS-620 v[\d.]+ .+p{1,2}\.\d+/, 'every finding cites the handbook with a page');
    assert.ok(f.suggestion);
  }

  // Documenting the boundary and the responsibility clears those points; the hard rule stays.
  core.upsertAsset(ws, { id: saas.id, type: 'cloud', name: 'グループウェア', scope: 'in', responsibility: '利用者: アカウント・設定／提供者: 基盤（ISMAP 登録を確認）' }, user());
  core.upsertAsset(ws, { id: ot.id, type: 'ot', name: '製造ラインの制御装置', scope: 'out', exclusionReason: '制御システムのため', boundaryProtection: 'FW で分離し、保守用の通信のみ許可' }, user());
  const after = codes();
  assert.ok(!after.includes(`${saas.id}:shared-responsibility-not-described`));
  assert.ok(!after.includes(`${ot.id}:ot-connected-without-boundary`));
  assert.ok(after.includes(`${web.id}:internet-server-excluded`));
  complete(ws, snapshot);
  assert.ok(core.readiness(ws, snapshot).blockers.some((b) => b.code === 'scope:internet-server-excluded'), 'a 要修正 scope finding blocks readiness');
  assert.throws(() => core.upsertAsset(ws, { type: 'spaceship', name: 'x', scope: 'in' }, user()), core.WorkspaceError);
});

test('remediation tasks carry no invented owner or date, and closing one changes no result', async () => {
  const { ws, snapshot } = await fresh();
  core.setResult(ws, snapshot, '9-2-1-1.1', { status: 'nonconform_user_confirmed' }, confirmed());
  const task = core.addTask(ws, snapshot, { finding: '一般利用者に MFA がない', action: '全利用者に MFA を必須化する', rowKeys: ['9-2-1-1.1'], criterionIds: ['9-2-1-1'] }, ai());
  assert.equal(task.owner, null);
  assert.equal(task.due, null);
  assert.equal(task.status, 'open');
  core.updateTask(ws, task.id, { status: 'done_pending_recheck' }, user());
  assert.equal(ws.rows['9-2-1-1.1'].result.status, 'nonconform_user_confirmed', 'the row waits for a new judgement');
  assert.throws(() => core.addTask(ws, snapshot, { finding: 'x', action: 'y', rowKeys: ['nope'] }, user()), core.WorkspaceError);
  assert.throws(() => core.updateTask(ws, task.id, { status: 'finished' }, user()), core.WorkspaceError);
  assert.match(core.remediationPlanCsv(ws), /未設定|,,/);
});

test('the workspace survives a JSON round trip unchanged, and damage is detected', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  core.addFact(ws, { name: 'バックアップ', value: '日次', observedAt: '2026-11-01' }, confirmed());
  core.addTask(ws, snapshot, { finding: 'a', action: 'b' }, user());
  const copy = JSON.parse(JSON.stringify(ws));
  assert.deepEqual(copy, ws);
  assert.deepEqual(core.validateWorkspace(copy), []);
  assert.deepEqual(core.summarize(copy, snapshot), core.summarize(ws, snapshot));
  assert.deepEqual(core.exportEntries(copy, snapshot), core.exportEntries(ws, snapshot));
  assert.ok(copy.history.length > 10, 'history is kept');
  assert.ok(copy.history.every((h) => !JSON.stringify(h).includes('架空株式会社')), 'history records identifiers, not content');

  assert.notDeepEqual(core.validateWorkspace({ ...copy, schemaVersion: 99 }), [], 'a newer schema is not silently accepted');
  assert.notDeepEqual(core.validateWorkspace({ ...copy, kind: 'something-else' }), []);
  assert.notDeepEqual(core.validateWorkspace({ ...copy, facts: 'oops' }), []);
  assert.notDeepEqual(core.validateWorkspace(null), []);
});

test('moving to a new version keeps every entry and marks only what changed', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  const next = (await fixtureSnapshot({
    edit: (rows) => [
      rows[0], rows[1],
      [...rows[2].slice(0, 4), '①年2回以上の頻度で点検していること。', ...rows[2].slice(5)],
      rows[3], rows[4], rows[5],
      ['9-4-1-1', '9-4-1', '新設', '・新しい基準。', '①新しい条件。', '①新しい方法。', '新しい質問に回答してください。'],
    ],
  })).snapshot;
  const before = JSON.parse(JSON.stringify(ws.rows));
  assert.throws(() => core.gapList(ws, next), core.WorkspaceError, 'the new version is not used until the update is applied');

  const diff = core.diffSnapshots(snapshot, next);
  const applied = core.applySnapshotUpdate(ws, next, diff, user());
  assert.equal(ws.snapshot.id, next.snapshotId);
  assert.equal(applied.newRows, 1);
  assert.ok(applied.stale >= 2, 'result and answer of the changed row');
  assert.equal(ws.rows['9-1-1-2.1'].result.status, 'conform_user_confirmed', 'the earlier judgement is kept as recorded');
  assert.equal(ws.rows['9-1-1-2.1'].result.stale.reason, 'official-text-changed');
  assert.equal(ws.rows['9-1-1-2.1'].answer.text, before['9-1-1-2.1'].answer.text);
  assert.equal(ws.rows['9-1-1-1.1'].result.stale, undefined, 'unchanged rows are untouched');
  assert.deepEqual(ws.rows['9-3-1-1.1'], before['9-3-1-1.1']);
  assert.ok(ws.history.some((h) => h.action === 'snapshot.update' && h.target === `${snapshot.snapshotId} -> ${next.snapshotId}`), 'the change of version is on record');
  assert.equal(ws.rows['9-1-1-2.1'].result.stale.previousSnapshot, snapshot.snapshotId);
  const ready = core.readiness(ws, next);
  assert.equal(ready.ready, false);
  assert.ok(ready.blockers.some((b) => b.ref === 'row:9-4-1-1.1'));
  assert.ok(ready.blockers.some((b) => b.ref === 'row:9-1-1-2.1' && b.code === 'result-stale'));
});

test('a placeholder left in a confirmed entry blocks the hand-over', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  assert.equal(core.readiness(ws, snapshot).ready, true);
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '【要確認】' }, confirmed());
  core.setOrganization(ws, { orgAddress: '東京都〇〇区' }, confirmed());
  const ready = core.readiness(ws, snapshot);
  assert.equal(ready.ready, false);
  assert.ok(ready.blockers.some((b) => b.code === 'placeholder-left' && b.ref === 'answer:9-1-1-1.1'));
  assert.ok(ready.blockers.some((b) => b.code === 'placeholder-left' && b.ref === 'organization:orgAddress'));
  // An ordinary sentence that mentions 要確認 is not a placeholder.
  core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '体制図（2026年4月版）。要確認事項は四半期ごとに見直す。' }, confirmed());
  core.setOrganization(ws, { orgAddress: '東京都千代田区（架空）' }, confirmed());
  assert.equal(core.readiness(ws, snapshot).ready, true);
});

test('changing the unit or scope after confirmation sends confirmed entries back for re-confirmation', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  const staleRows = () => Object.entries(ws.rows).filter(([, r]) => r.result?.stale?.reason === 'scope-changed').map(([k]) => k);

  // Changes that do not touch the unit or the scope leave confirmed entries alone.
  core.setOrganization(ws, { orgAddress: '大阪府（架空）' }, confirmed());
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[0], confirmed());
  core.upsertAsset(ws, { type: 'ot', name: '工場の制御 LAN', scope: 'out', exclusionReason: '業務上分離', boundaryProtection: 'FW で分離' }, confirmed());
  assert.deepEqual(staleRows(), []);
  assert.equal(core.readiness(ws, snapshot).ready, true);

  // A new in-scope asset changes what the assessment covers.
  core.upsertAsset(ws, { type: 'cloud', name: '会計 SaaS', scope: 'in' }, confirmed());
  assert.equal(staleRows().length, snapshot.rows.length);
  assert.equal(ws.rows['9-1-1-1.1'].answer.stale.reason, 'scope-changed');
  const ready = core.readiness(ws, snapshot);
  assert.equal(ready.ready, false);
  assert.ok(ready.blockers.some((b) => b.code === 'result-stale'));
  assert.ok(!core.exportEntries(ws, snapshot).entries.rows['9-1-1-1.1'], 'stale entries are not written');

  // Re-confirming a row clears it.
  core.confirmItems(ws, snapshot, ['row:9-1-1-1.1'], confirmed());
  assert.ok(!staleRows().includes('9-1-1-1.1'));

  // So do a changed scope answer and a changed scope field.
  const again = await fresh();
  complete(again.ws, again.snapshot);
  core.setScopeAnswer(again.ws, again.snapshot, 'S1', SCOPE_OPTIONS[1], confirmed());
  assert.equal(again.ws.rows['9-3-1-1.1'].result.stale.reason, 'scope-changed');
  const third = await fresh();
  complete(third.ws, third.snapshot);
  core.setOrganization(third.ws, { scope: '本社と工場の IT 基盤' }, confirmed());
  assert.equal(third.ws.rows['9-3-1-1.1'].result.stale.reason, 'scope-changed');
});

test('updating an asset changes only the fields given', async () => {
  const { ws } = await fresh();
  const a = core.upsertAsset(ws, { type: 'ot', name: '工場の制御 LAN', scope: 'out', exclusionReason: '業務上分離', boundaryProtection: 'FW で分離', dataClasses: ['図面'] }, user());
  const b = core.upsertAsset(ws, { id: a.id, note: '2026年12月に確認', type: undefined, name: undefined, scope: undefined, exclusionReason: undefined, dataClasses: undefined }, user());
  assert.equal(b.type, 'ot');
  assert.equal(b.scope, 'out');
  assert.equal(b.exclusionReason, '業務上分離');
  assert.equal(b.boundaryProtection, 'FW で分離');
  assert.deepEqual(b.dataClasses, ['図面']);
  assert.equal(b.note, '2026年12月に確認');
});

test('text made of spaces or invisible characters is empty, and an empty entry is never exported', async () => {
  const { ws, snapshot } = await fresh();
  assert.throws(() => core.setAnswer(ws, snapshot, '9-1-1-1.1', { text: '\u3000 \n' }, user()), /指定してください/);
  assert.throws(() => core.setOrganization(ws, { orgName: '\u200b' }, user()), /指定してください/);
  complete(ws, snapshot);
  ws.rows['9-1-1-1.1'].answer.text = '  '; // e.g. a workspace written by an earlier version
  const ready = core.readiness(ws, snapshot);
  assert.equal(ready.ready, false);
  assert.ok(ready.blockers.some((b) => b.ref === 'row:9-1-1-1.1' && b.code === 'answer-missing'));
  const { entries, unresolved } = core.exportEntries(ws, snapshot);
  assert.equal(entries.rows['9-1-1-1.1'].answer, undefined);
  assert.ok(unresolved.some((u) => u.ref === 'answer:9-1-1-1.1' && u.reason === 'missing'));
});

test('a changed scope also sends confirmed exclusions back for re-confirmation', async () => {
  const { ws, snapshot } = await fresh();
  complete(ws, snapshot);
  core.setApplicability(ws, snapshot, '9-3-1-1', { applicability: 'excluded_confirmed', reason: '該当するシステムがない' }, confirmed());
  assert.equal(core.readiness(ws, snapshot).ready, true);
  core.setScopeAnswer(ws, snapshot, 'S1', SCOPE_OPTIONS[1], confirmed());
  assert.equal(ws.criteria['9-3-1-1'].stale.reason, 'scope-changed');
  assert.ok(core.readiness(ws, snapshot).blockers.some((b) => b.code === 'exclusion-stale'));
  const { entries, unresolved } = core.exportEntries(ws, snapshot);
  assert.equal(entries.criteria['9-3-1-1'], undefined, 'a stale exclusion is not written');
  assert.ok(unresolved.some((u) => u.ref === 'exclusion:9-3-1-1' && u.reason === 'stale'));
  core.confirmItems(ws, snapshot, ['exclusion:9-3-1-1'], confirmed());
  assert.equal(ws.criteria['9-3-1-1'].stale, undefined);
  assert.equal(ws.criteria['9-3-1-1'].applicability, 'excluded_confirmed');
});

test('a confirmation names a person: not a generic role, a placeholder or the assistant', async () => {
  const { ws, snapshot } = await fresh();
  for (const by of ['利用者', 'ユーザー', '担当者', '確認者', 'Claude', 'AI アシスタント', 'assistant', '【要確認】', 'XX']) {
    assert.throws(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, confirmed({ by })), /特定の人/, by);
  }
  assert.doesNotThrow(() => core.setResult(ws, snapshot, '9-1-1-1.1', { status: 'conform_user_confirmed' }, confirmed({ by: '総務部長 架空花子' })));
});
