// The demo scenarios (fictional companies A, B, C and a deliberately flawed sheet) run against the real IPA files.
// Skipped when the files are not present.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { networkAttempts, tempDir } from '../helpers/cli.mjs';
import { OFFICIAL_DIR, ROOT, skipReason as skip } from '../helpers/official.mjs';
import { runFlawedSheet, runScenario, sampleFiles } from '../../demo/run.mjs';

async function sampleIsCurrent(result) {
  for (const [name, content] of Object.entries(await sampleFiles(result))) {
    const committed = await readFile(path.join(ROOT, 'demo', 'output', result.id, name), 'utf8').catch(() => null);
    assert.equal(committed, content, `demo/output/${result.id}/${name} is out of date: node demo/run.mjs --sources sources/official --update-samples`);
  }
}
const workspaceOf = async (r) => JSON.parse(await readFile(path.join(r.workspace, 'workspace.json'), 'utf8'));

test('scenario A (office, 5 people): gaps are produced, nothing is assumed away', { skip }, async (t) => {
  const r = await runScenario('a-office', { sources: OFFICIAL_DIR, out: await tempDir(t, 'scs-demo-') });
  const ws = await workspaceOf(r);
  // Partial MFA and an unverified backup stay unknown; the server criterion is only a candidate for exclusion.
  assert.equal(ws.rows['4-1-3-2.1'].result.status, 'unknown');
  assert.equal(ws.rows['4-3-4-1.1'].result.status, 'conform_user_confirmed', 'the rule exists');
  assert.equal(ws.rows['4-3-4-1.2'].result.status, 'unknown', 'that it is followed is not shown by the rule');
  assert.equal(ws.criteria['3-1-1-2'].applicability, 'exclusion_candidate');
  assert.equal(Object.values(ws.criteria).filter((c) => c.applicability === 'excluded_confirmed').length, 0);
  assert.match(r.scopeCheck, /私物スマートフォン.*未定/);
  assert.match(r.gaps, /4-1-3-2.1\s+状況が不明です/);
  assert.match(r.gaps, /未着手（未評価）: \d+ 行/);
  assert.equal(r.readyRefused, true);
  // The bundle holds a draft of the official workbook with only the confirmed entries, and the list of what was left out.
  const bundle = (await readdir(path.join(r.workspace, 'exports'))).find((d) => d.startsWith('bundle-'));
  const files = await readdir(path.join(r.workspace, 'exports', bundle));
  for (const name of ['README.md', 'scope-summary.md', 'gap-analysis.md', 'gap-analysis.csv', 'remediation-plan.csv', 'evidence-index.csv', 'entries-for-review.md', 'review-report.md', 'unresolved.md']) assert.ok(files.includes(name), name);
  const entries = await readFile(path.join(r.workspace, 'exports', bundle, 'entries-for-review.md'), 'utf8');
  assert.match(entries, /伝えていない詳細/);
  assert.match(entries, /\| 4-1-3-2\.1 \| 不明 \|/, 'every row is listed with its state');
  const readme = await readFile(path.join(r.workspace, 'exports', bundle, 'README.md'), 'utf8');
  assert.match(readme, /経営層は自己適合宣言を行います/);
  assert.match(readme, /登録申請は組織が行います/);
  assert.match(readme, /確認日から原則1か月以内/);
  assert.ok(files.some((f) => /^assessment-sheet-DRAFT-.*\.xlsx$/.test(f)));
  await sampleIsCurrent(r);
});

test('scenario B (software company, 30 people): a customer-facing service is not decided automatically; conflicting facts block', { skip }, async (t) => {
  const r = await runScenario('b-software', { sources: OFFICIAL_DIR, out: await tempDir(t, 'scs-demo-') });
  const ws = await workspaceOf(r);
  assert.match(r.scopeCheck, /他者に提供する製品・サービス/);
  assert.match(r.scopeCheck, /SCS-620 v1\.0 3\.2\.2/);
  assert.equal(ws.scope.assets.find((a) => a.type === 'product').scope, 'unknown', 'left for the organisation and the confirmer');
  assert.match(r.gaps, /4-1-3-2.1.*互いに矛盾/);
  assert.match(r.status, /矛盾 1/);
  assert.equal(ws.rows['3-1-3-1.1'].result.status, 'nonconform_user_confirmed');
  assert.equal(r.readyRefused, true);
  await sampleIsCurrent(r);
});

test('scenario C (manufacturer, 80 people): IT/OT boundaries are checked against the handbook, drafts are not evidence', { skip }, async (t) => {
  const r = await runScenario('c-manufacturer', { sources: OFFICIAL_DIR, out: await tempDir(t, 'scs-demo-') });
  assert.match(r.scopeCheck, /\[要修正\] 「受発注 Web サーバ（社外公開）」.*インターネット公開サーバ/);
  assert.match(r.scopeCheck, /製造ライン制御ネットワーク（第一工場）.*制御システム/);
  assert.ok(!/検査装置セグメント/.test(r.scopeCheck), 'the OT segment with a documented boundary raises nothing');
  assert.match(r.scopeCheck, /保守ベンダーの持込端末.*委託先等が所有する端末/);
  assert.match(r.gaps, /6-1-1-1.1\s+根拠が下書き段階の文書のみ/);
  assert.equal(r.readyRefused, true);
  await sampleIsCurrent(r);
});

test('the flawed sheet: every planted fault is found', { skip }, async (t) => {
  const r = await runFlawedSheet({ sources: OFFICIAL_DIR, out: await tempDir(t, 'scs-demo-') });
  const md = await readFile(r.report, 'utf8');
  for (const expected of ['仮の記載', '選択肢（適合 / 不適合）ではありません', '「はい」だけ', '1年以上前', '日付が見当たりません', '「該当なし」', '行によって異なります', '理由が記入されていません', '1 行だけに記入', '対象外としていますが、自己評価結果', '「b.」を選択した場合のみ', '質問事項がありませんが', '読み手（AI を含む）への指示']) {
    assert.ok(md.includes(expected), expected);
  }
  assert.match(md, /未記入の項目（\d+ 件・すべて要修正）/);
  await sampleIsCurrent(r);
});

test('the demo used no network', { skip }, () => {
  assert.deepEqual(networkAttempts, []);
});
