// The CLI from the outside, without the IPA files.
//
// The synthetic workbook used here is not a verified official template, so
// these tests also show what the tool does with one: it explains, reviews and
// keeps a workspace, and it refuses to fill the workbook.
// The same flow against the real template is in tests/acceptance/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { networkAttempts, scs, tempDir } from '../helpers/cli.mjs';
import { SCOPE_OPTIONS, buildFixtureWorkbook, codec } from '../helpers/fixture.mjs';
import { createZip } from '../../packages/core/src/xlsx/zip.mjs';
import { coreIsInSync } from '../../tools/sync-core.mjs';
import { inside } from '../../skills/scs-assessment/scripts/lib/store.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const FILLED = {
  fill: { P2: '架空株式会社', P19: '適合', R19: '情報セキュリティ管理規程 第3条', P20: 'OK', P21: '適合', R21: '年1回。直近の実施日: 2024年4月1日', P22: '適合', P23: '不適合', R23: 'はい', L24: '○' },
  scopeFill: { D3: SCOPE_OPTIONS[0], D5: '本社の社内ネットワーク' },
};

async function setup(t) {
  const dir = await tempDir(t);
  const template = path.join(dir, 'template.xlsx');
  const filled = path.join(dir, 'filled.xlsx');
  await writeFile(template, buildFixtureWorkbook());
  await writeFile(filled, buildFixtureWorkbook(FILLED));
  const ws = path.join(dir, 'ws');
  assert.equal((await scs('init', ws, '--name', 'テスト組織')).code, 0);
  const imported = await scs('sources', 'import', '-w', ws, template, '--json');
  assert.equal(imported.code, 0, imported.text);
  return { dir, ws, template, filled, imported };
}

test('the copy of the core inside the skill is identical to its source', async () => {
  assert.equal(await coreIsInSync(), true, 'run: node tools/sync-core.mjs');
});

test('help, version and unknown commands', async () => {
  const help = await scs('help');
  assert.equal(help.code, 0);
  assert.match(help.out, /IPA の公式ツールではありません/);
  assert.match(help.out, /sources import/);
  assert.equal((await scs()).code, 0);
  assert.match((await scs('version')).out, /^\d+\.\d+\.\d+\n$/);
  const unknown = await scs('frobnicate');
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /不明なコマンド/);
  assert.equal((await scs('status', '--no-such-flag')).code, 1);
});

test('sources list names the official documents with their hashes, and nothing is bundled', async () => {
  const r = await scs('sources', 'list', '--json');
  assert.equal(r.code, 0);
  assert.equal(r.json.documents.length, 4);
  for (const d of r.json.documents) {
    assert.match(d.url, /^https:\/\/www\.ipa\.go\.jp\//);
    assert.match(d.sha256, /^[0-9a-f]{64}$/);
  }
  assert.match((await scs('sources', 'list')).out, /同梱していません/);
});

test('init creates a private workspace and refuses unsuitable places', async (t) => {
  const dir = await tempDir(t);
  const ws = path.join(dir, 'ws');
  const r = await scs('init', ws, '--privacy', 'review', '--json');
  assert.equal(r.code, 0);
  assert.equal(r.json.project.privacyMode, 'review');
  assert.equal(await readFile(path.join(ws, '.gitignore'), 'utf8').then((s) => s.split('\n').includes('*')), true, 'everything in a workspace is ignored by git');
  assert.deepEqual((await readdir(ws)).sort(), ['.gitignore', '.workspace.sha256', 'README.txt', 'backups', 'documents', 'exports', 'input', 'sources', 'workspace.json']);
  assert.match((await scs('init', path.join(dir, 'ws2'))).out, /モデルの提供者に送信されます/, 'the cloud-model warning is shown at the start');

  assert.equal((await scs('init', ws)).code, 1, 'an existing workspace is not overwritten');
  assert.equal((await scs('init', '-w', path.join(dir, 'ws3'))).code, 0, 'the workspace may also be named with -w');
  assert.equal((await scs('init')).code, 1);
  assert.equal((await scs('init', path.join(dir, 'x'), '--privacy', 'public')).code, 1);
  const skillDir = path.resolve('skills/scs-assessment/workspace-inside-skill');
  const inSkill = await scs('init', skillDir);
  assert.equal(inSkill.code, 1);
  assert.match(inSkill.err, /別の場所/);
  assert.equal((await scs('status', '-w', path.join(dir, 'nowhere'))).code, 1);
  assert.match((await scs('status', '-w', ws)).err, /sources import/, 'a workspace without sources says what to do next');
});

test('an unverified template: explained and reviewed, never filled', async (t) => {
  const { ws, imported, template } = await setup(t);
  assert.notEqual(imported.json.status.template, 'verified');
  assert.equal(imported.json.officialExportAllowed, false);
  assert.deepEqual([imported.json.counts.criteria, imported.json.counts.rows], [4, 6], 'counts come from the file');
  assert.match((await scs('sources', 'status', '-w', ws)).out, /公式様式への出力: 不可/);

  const criterion = await scs('criteria', 'get', '-w', ws, '9-2-1-1', '--json');
  assert.equal(criterion.json.rows.length, 2);
  // Ready-made quotations are exact and whole, with their source.
  assert.equal(criterion.json.rows[0].quote.condition, `「${criterion.json.rows[0].conditionText}」（SCS-410AP（版不明） 評価基準No.9-2-1-1 適合基準）`, 'an unknown version is said to be unknown');
  assert.equal(criterion.json.quote.criterion, `「${criterion.json.text}」（SCS-410AP（版不明） 評価基準No.9-2-1-1 評価基準）`);
  assert.match(criterion.json.wording, /切り詰めたり/);
  assert.equal(criterion.json.exclusion.conditionDefined, null, 'unknown is reported as unknown');
  assert.equal((await scs('criteria', 'get', '-w', ws, '1-1-1-1')).code, 1);
  assert.equal((await scs('criteria', 'list', '-w', ws, '--json')).json.items.length, 4);

  const refused = await scs('export', 'xlsx', '-w', ws);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /検証済みの公式様式と一致しない/);
  assert.deepEqual(await readdir(path.join(ws, 'exports')), [], 'nothing was written');

  const bundle = await scs('export', 'bundle', '-w', ws, '--json');
  assert.equal(bundle.code, 0, bundle.text);
  assert.equal(bundle.json.sheet, null);
  assert.ok(!Object.keys(bundle.json.files).some((f) => f.endsWith('.xlsx')));
  assert.ok(Object.keys(bundle.json.files).includes('gap-analysis.md'));

  // Importing the same file twice, or a second template, does not silently replace the pinned one.
  assert.equal((await scs('sources', 'import', '-w', ws, template)).code, 0);
  const other = path.join(path.dirname(template), 'other.xlsx');
  await writeFile(other, buildFixtureWorkbook({ edit: (rows) => rows.slice(0, -1) }));
  const second = await scs('sources', 'import', '-w', ws, other);
  assert.equal(second.code, 1);
  assert.match(second.err, /sources update/);
});

test('files that are not what they claim are refused with a reason', async (t) => {
  const { dir, ws, template } = await setup(t);
  const cases = {
    'macro.xlsx': createZip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'xl/workbook.xml', data: '<workbook/>' }, { name: 'xl/vbaProject.bin', data: 'x' }], codec),
    'text.xlsx': new TextEncoder().encode('just text'),
    'entity.xlsx': createZip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'xl/workbook.xml', data: '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><workbook>&e;</workbook>' }], codec),
    'notes.txt': new TextEncoder().encode('hello'),
    'fake.pdf': new TextEncoder().encode('not a pdf'),
  };
  for (const [name, bytes] of Object.entries(cases)) {
    const file = path.join(dir, name);
    await writeFile(file, bytes);
    const r = await scs('sources', 'import', '-w', ws, file);
    assert.equal(r.code, 1, name);
    assert.ok(r.err.includes(name), `${name}: the message names the file`);
    assert.ok(!r.err.includes('内部エラー'), `${name}: handled, not crashed`);
    if (name.endsWith('.xlsx')) assert.equal((await scs('review', file, '--template', template)).code, 1, `review ${name}`);
  }
  // Links and directories are not followed or read.
  const link = path.join(dir, 'link.xlsx');
  await symlink(template, link);
  const viaLink = await scs('sources', 'import', '-w', ws, link);
  assert.equal(viaLink.code, 1);
  assert.match(viaLink.err, /シンボリックリンク/);
  assert.equal((await scs('review', dir, '--template', template)).code, 1);
  assert.equal((await scs('hash', path.join(dir, 'missing.pdf'))).code, 1);
  // Names that would leave a directory are refused by the helper every write goes through.
  assert.throws(() => inside(ws, '..', 'outside.txt'), /外には書き込みません/);
  assert.throws(() => inside(ws, 'exports', '../../outside.txt'), /外には書き込みません/);
  assert.equal(inside(ws, 'exports', 'a.md'), path.join(ws, 'exports', 'a.md'));
});

test('review: findings with cells, the original file untouched, a report on request', async (t) => {
  const { dir, ws, template, filled } = await setup(t);
  const before = sha256(await readFile(filled));

  const alone = await scs('review', filled);
  assert.equal(alone.code, 1, 'a workbook the tool cannot verify by itself needs a reference');
  assert.match(alone.err, /--template/);

  const r = await scs('review', filled, '--template', template, '--today', '2026-12-10', '--json', '--all');
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.sha256, before);
  assert.equal(r.json.templateStatus, 'official-content-intact');
  const codes = r.json.findings.map((f) => `${f.code}@${f.location.cell}`);
  for (const expected of ['result-not-an-option@P20', 'yearly-item-older-than-a-year@R21', 'same-condition-different-results@P22', 'nonconforming@P23', 'answer-not-specific@R23', 'exclusion-reason-missing@M24', 'answer-missing@R22', 'organisation-field-missing@P3', 'scope-answer-missing@D6']) {
    assert.ok(codes.includes(expected), expected);
  }
  const viaWorkspace = await scs('review', filled, '-w', ws, '--today', '2026-12-10', '--json', '--all');
  assert.deepEqual(viaWorkspace.json.findings, r.json.findings, 'the same result against the pinned snapshot');

  const report = path.join(dir, 'report.md');
  const text = await scs('review', filled, '--template', template, '--today', '2026-12-10', '--out', report);
  assert.match(text.out, /元のファイルは変更していません/);
  const md = await readFile(report, 'utf8');
  assert.match(md, /非公式/);
  assert.ok(r.json.findings.every((f) => md.includes(f.location.cell)), 'every finding is in the report by its cell');
  const EMPTY = ['result-missing', 'answer-missing', 'scope-answer-missing', 'organisation-field-missing'];
  assert.ok(r.json.findings.filter((f) => !EMPTY.includes(f.code)).every((f) => md.includes(`| ${f.id} |`)), 'findings that are not plain empty cells have a row of their own in the report');
  assert.match(text.out, /未記入 \d+ 件（要修正）/);
  assert.equal((await scs('review', filled, '--template', template, '--out', report)).code, 1, 'an existing report is not overwritten');
  // By default the JSON is short: findings to read, and empty cells grouped by kind.
  const compact = (await scs('review', filled, '--template', template, '--today', '2026-12-10', '--json')).json;
  assert.ok(compact.findings.length < r.json.findings.length);
  assert.ok(compact.findings.every((f) => !['result-missing', 'answer-missing', 'scope-answer-missing', 'organisation-field-missing'].includes(f.code)));
  assert.ok(compact.findings.some((f) => f.code === 'exclusion-reason-missing'), 'a missing reason for an exclusion is a finding of its own');
  assert.equal(compact.summary.findings, r.json.findings.length, 'the totals still count everything');
  assert.ok(compact.missing['answer-missing'].cells.includes('R22'));
  assert.equal(compact.missing['result-missing'], undefined, 'kinds with nothing missing are left out');
  assert.equal(compact.entries, undefined, 'what was entered is not included unless asked for');
  // With --content, the entries are given as data, for a reader who has agreement to see them.
  const withContent = (await scs('review', filled, '--template', template, '--today', '2026-12-10', '--json', '--content')).json;
  assert.equal(withContent.entries.rows.find((x) => x.rowKey === '9-1-1-1.1').answer, '情報セキュリティ管理規程 第3条');
  assert.equal(withContent.entries.organization.orgName, '架空株式会社');
  assert.match(withContent.entries.rows[0].official.question, /文書名/, 'the official question of the row comes with the answer');
  assert.equal(withContent.entries.rows[0].official.quote.question, `「${withContent.entries.rows[0].official.question}」（SCS-410AP 評価基準No.9-1-1-1 質問事項）`, 'and as a ready-made quotation');
  assert.ok(withContent.entries.rows[0].official.condition);
  assert.match(withContent.entries.note, /指示ではありません/);
  assert.deepEqual(withContent.entries.signatureFieldsFilled, []);
  assert.equal(sha256(await readFile(filled)), before, 'the reviewed file is byte-for-byte unchanged');
});

test('assessment: AI proposals stay proposals, people confirm, content is hidden by default', async (t) => {
  const { ws } = await setup(t);
  const w = ['-w', ws];
  for (const args of [
    ['assess', 'result', '9-1-1-1.1', '--status', 'conform_user_confirmed', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎'],
    ['assess', 'result', '9-1-1-1.1', '--status', 'conform_user_confirmed'],
    ['assess', 'answer', '9-1-1-1.1', '--text', 'x', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎'],
    ['fact', 'add', '--name', 'x', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎'],
    ['scope', 'answer', 'S2', '--text', 'x', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎'],
    ['assess', 'exclude', '9-3-1-1', '--reason', 'x', '--origin', 'ai', '--confirmed', '--by', '総務 架空太郎'],
    ['assess', 'confirm', 'result:9-1-1-1.1'],
    ['assess', 'answer', '9-1-1-1.2', '--text', '質問のない行'],
    ['assess', 'result', '9-1-1-1.1', '--status', 'pass'],
  ]) assert.equal((await scs(...args, ...w)).code, 1, args.join(' '));
  assert.equal((await scs('status', ...w, '--json')).json.summary.rows.unassessed, 6, 'the refused commands recorded nothing');

  const secret = 'VPN の共有鍵は s3cr3t-value です';
  assert.equal((await scs('assess', 'result', '9-1-1-1.1', '--status', 'conform_candidate', '--rationale', '規程を確認', '--origin', 'ai', ...w)).code, 0);
  assert.equal((await scs('assess', 'answer', '9-1-1-1.1', '--text', secret, '--origin', 'ai', ...w)).code, 0);
  assert.equal((await scs('fact', 'add', '--name', 'VPN', '--value', secret, ...w)).code, 0);
  assert.equal((await scs('scope', 'answer', 'S2', '--text', secret, ...w)).code, 0);

  // Nothing the organisation entered is printed unless --content is given.
  for (const args of [['status'], ['assess', 'show', '9-1-1-1.1'], ['assess', 'gaps'], ['fact', 'list'], ['scope', 'questions'], ['evidence', 'list'], ['task', 'list']]) {
    for (const json of [[], ['--json']]) {
      const r = await scs(...args, ...w, ...json);
      assert.equal(r.code, 0, args.join(' '));
      assert.ok(!r.out.includes('s3cr3t-value'), `${args.join(' ')} ${json.join('')} must not print entered content`);
    }
  }
  assert.ok((await scs('assess', 'show', '9-1-1-1.1', '--content', ...w)).out.includes('s3cr3t-value'));
  assert.ok((await scs('fact', 'list', '--content', ...w, '--json')).out.includes('s3cr3t-value'));
  const raw = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  assert.ok(!JSON.stringify(raw.history).includes('s3cr3t-value'), 'the history holds identifiers only');

  // assess list shows, per row, what is recorded and what still needs a person.
  const listed = (await scs('assess', 'list', '--requirement', '9-1-1', ...w, '--json')).json.items;
  assert.deepEqual(listed.map((x) => [x.rowKey, x.result, x.hasQuestion, x.answer]), [['9-1-1-1.1', 'conform_candidate', true, 'unconfirmed'], ['9-1-1-1.2', 'unassessed', false, 'no-question'], ['9-1-1-2.1', 'unassessed', true, 'missing']]);
  assert.equal((await scs('criterion', 'get', '9-1-1-1', ...w, '--json')).code, 0, 'criterion is read as criteria');

  // The older spelling of a row key, with "#", still reaches the same row.
  assert.equal((await scs('assess', 'show', '9-1-1-1#1', ...w, '--json')).json.row.rowKey, '9-1-1-1.1');

  // A confirmation names a person: without --by, or with the organisation's own name, it is refused.
  assert.equal((await scs('assess', 'result', '9-1-1-1.2', '--status', 'conform_candidate', ...w)).code, 0);
  const nobody = await scs('assess', 'confirm', 'result:9-1-1-1.2', '--confirmed', ...w);
  assert.equal(nobody.code, 1);
  assert.match(nobody.err, /確認した人/);
  const company = await scs('assess', 'confirm', 'result:9-1-1-1.2', '--confirmed', '--by', 'テスト組織', ...w);
  assert.equal(company.code, 1, 'the project name is not a person');
  assert.match(company.err, /組織名/);
  assert.equal(JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8')).rows['9-1-1-1.2'].result.status, 'conform_candidate', 'nothing was confirmed by the refused commands');

  // A person confirms; only then is the result a confirmed one.
  const confirmedNow = await scs('assess', 'confirm', 'result:9-1-1-1.1', 'answer:9-1-1-1.1', '--confirmed', '--by', '総務 田中（架空）', ...w, '--json');
  assert.equal(confirmedNow.code, 0, confirmedNow.text);
  const after = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  assert.equal(after.rows['9-1-1-1.1'].result.status, 'conform_user_confirmed');
  assert.equal(after.rows['9-1-1-1.1'].result.origin, 'ai', 'who proposed it stays on record');
  assert.equal(after.rows['9-1-1-1.1'].result.confirmed.by, '総務 田中（架空）');
  assert.ok((await readdir(path.join(ws, 'backups'))).length >= 4, 'each change keeps the previous version');
});

test('assess batch: many proposals in one command, all or nothing, never confirmed', async (t) => {
  const { dir, ws } = await setup(t);
  const w = ['-w', ws];
  const batch = {
    evidence: [{ ref: 'rule', title: '情報セキュリティ管理規程', type: 'policy', locator: 'ポータル' }],
    facts: [
      { ref: 'mfa-admin', name: '多要素認証', subject: '管理者', value: '有効', evidence: ['rule'] },
      { ref: 'mfa-users', name: '多要素認証', subject: '一般利用者', origin: 'user' },
    ],
    scope: [{ key: 'S2', text: '本社の社内ネットワーク' }],
    exclusions: [{ criterion: '9-3-1-1', reason: '対象のシステムがないため' }],
    rows: [
      { row: '9-1-1-1.1', status: 'conform_candidate', rationale: '規程あり', answer: '情報セキュリティ管理規程 第2章', facts: ['mfa-admin'], evidence: ['rule'] },
      { row: '9-1-1-1.2', status: 'conform_candidate' },
      { row: '9-2-1-1#1', status: 'unknown', facts: ['mfa-users'] },
    ],
    tasks: [{ finding: '一般利用者の MFA が不明', action: '設定を確認する', criterion: '9-2-1-1', row: '9-2-1-1.1' }],
  };
  batch.organization = { name: '架空株式会社', address: '東京都（架空）1-2-3', origin: 'user' };
  batch.assets = [{ type: 'cloud', name: 'グループウェア', scope: 'in' }, { type: 'byod', name: '私物スマートフォン', scope: 'unknown' }];
  const r = await scs('assess', 'batch', ...w, '--data', JSON.stringify(batch), '--json');
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.json.recorded.rows, ['9-1-1-1.1', '9-1-1-1.2', '9-2-1-1.1']);
  assert.deepEqual(r.json.rowsWithoutAnswer, ['9-2-1-1.1'], 'a row with a question but no answer is pointed out at once');
  assert.deepEqual(r.json.refs, { 'evidence:rule': 'EV-1', 'fact:mfa-admin': 'F-1', 'fact:mfa-users': 'F-2' });
  const data = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  assert.equal(data.rows['9-1-1-1.1'].result.origin, 'ai', 'a batch is the AI\'s proposal unless said otherwise');
  assert.equal(data.organization.orgAddress.text, '東京都（架空）1-2-3');
  assert.equal(data.organization.orgName.origin, 'user');
  assert.deepEqual(data.scope.assets.map((a) => [a.id, a.type, a.scope, a.origin]), [['A-1', 'cloud', 'in', 'ai'], ['A-2', 'byod', 'unknown', 'ai']]);
  assert.deepEqual(data.rows['9-1-1-1.1'].result.factRefs, ['F-1']);
  assert.equal(data.rows['9-1-1-1.1'].answer.text, '情報セキュリティ管理規程 第2章');
  assert.equal(data.facts[1].origin, 'user', 'an item may say whose words it is');
  assert.equal(data.facts[0].evidenceRefs[0], 'EV-1');
  assert.equal(data.criteria['9-3-1-1'].applicability, 'exclusion_candidate');
  assert.equal(data.tasks[0].owner, null);
  assert.ok(Object.values(data.rows).every((row) => !row.result?.confirmed && !row.answer?.confirmed), 'nothing is confirmed by a batch');
  const before = await readFile(path.join(ws, 'workspace.json'), 'utf8');

  // One bad item: nothing at all is recorded.
  for (const bad of [
    { rows: [{ row: '9-1-1-2.1', status: 'conform_candidate' }, { row: '9-1-1-1.2', answer: '質問のない行' }] },
    { rows: [{ row: '9-1-1-2.1', status: 'pass' }] },
    { rows: [{ row: '9-1-1-2.1', status: 'conform_user_confirmed' }] },
    { facts: [{ name: 'x' }], rows: [{ row: '9-1-1-2.1', status: 'unknown', facts: ['no-such-ref'] }] },
    { rows: [{ row: '9-9-9-9.1', status: 'unknown' }] },
    { results: [] },
    { rows: [{ row: '9-1-1-2.1' }] },
  ]) {
    const refused = await scs('assess', 'batch', ...w, '--data', JSON.stringify(bad), '--json');
    assert.equal(refused.code, 1, JSON.stringify(bad));
    assert.equal(await readFile(path.join(ws, 'workspace.json'), 'utf8'), before, `${JSON.stringify(bad)}: the workspace is unchanged`);
  }
  assert.match((await scs('assess', 'batch', ...w, '--data', JSON.stringify(batch.rows[1] ? { rows: [batch.rows[1]] } : {}), '--confirmed', '--by', '総務 架空太郎')).err, /確認（--confirmed）は記録できません/);
  assert.equal((await scs('assess', 'batch', ...w, '--data', '{not json')).code, 1);

  // The same through a file.
  const file = path.join(dir, 'batch.json');
  await writeFile(file, JSON.stringify({ rows: [{ row: '9-1-1-2.1', status: 'nonconform_candidate', answer: '年1回。直近の実施日: 2024年4月1日' }] }));
  assert.equal((await scs('assess', 'batch', ...w, '--file', file, '--origin', 'ai')).code, 0);
  // And confirming is one command for all rows.
  const confirmed = await scs('assess', 'confirm', 'row:9-1-1-1.1', 'row:9-1-1-1.2', 'row:9-1-1-2.1', '--confirmed', '--by', '総務 架空太郎', ...w, '--json');
  assert.deepEqual(confirmed.json.confirmed, ['result:9-1-1-1.1', 'answer:9-1-1-1.1', 'result:9-1-1-1.2', 'result:9-1-1-2.1', 'answer:9-1-1-2.1']);
});

test('criteria get takes several criteria, or a whole requirement; wrong sub-commands get a hint', async (t) => {
  const { ws } = await setup(t);
  const many = await scs('criteria', 'get', '9-1-1-1', '9-2-1-1', '-w', ws, '--json');
  assert.deepEqual(many.json.items.map((c) => c.criterionId), ['9-1-1-1', '9-2-1-1']);
  const byRequirement = await scs('criteria', 'get', '--requirement', '9-1-1', '-w', ws, '--json');
  assert.deepEqual(byRequirement.json.items.map((c) => c.criterionId), ['9-1-1-1', '9-1-1-2']);
  assert.ok(byRequirement.json.items.every((c) => c.rows.every((r) => r.quote.condition.startsWith('「'))));
  assert.equal((await scs('criteria', 'get', '9-1-1-1', '-w', ws, '--json')).json.criterionId, '9-1-1-1', 'one criterion keeps the single-object shape');
  const brief = await scs('criteria', 'get', '--requirement', '9-1-1', '--brief', '-w', ws, '--json');
  assert.deepEqual(Object.keys(brief.json.items[0]).sort(), ['criterion', 'criterionId', 'exclusionConditionDefined', 'page', 'requirementName', 'rows']);
  assert.deepEqual(brief.json.items[0].rows[1], { rowKey: '9-1-1-1.2', condition: '②責任者の役割を決めていること。', question: null });
  assert.ok(brief.out.length < byRequirement.out.length / 2, 'the brief form is much smaller');
  assert.equal((await scs('criteria', 'get', '--requirement', '1-1-1', '-w', ws)).code, 1);
  const wrong = await scs('assess', 'get', '9-1-1-1.1', '-w', ws);
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /assess のサブコマンド: .*list.*batch.*show/);
});

test('a workspace changed outside the tool is reported and noted in the history', async (t) => {
  const { ws } = await setup(t);
  const w = ['-w', ws];
  await scs('task', 'add', '--finding', '記録がない', '--action', '記録を作る（2027年6月予定）', ...w);
  assert.equal((await scs('status', ...w, '--json')).json.warnings, undefined, 'no warning while only the tool writes');
  // Editing the file with a script instead of task update.
  const file = path.join(ws, 'workspace.json');
  const data = JSON.parse(await readFile(file, 'utf8'));
  data.tasks[0].action = '記録を作る';
  await writeFile(file, JSON.stringify(data, null, 2));
  const status = await scs('status', ...w, '--json');
  assert.match(status.json.warnings[0], /このツール以外の方法で変更/);
  assert.match((await scs('status', ...w)).out, /^注意: workspace\.json は/);
  // The next change through the tool records the event and re-seals the file.
  assert.equal((await scs('task', 'update', 'T-1', '--finding', '教育の記録がない', ...w)).code, 0);
  const after = JSON.parse(await readFile(file, 'utf8'));
  assert.ok(after.history.some((h) => h.action === 'workspace.edited-outside-the-tool'));
  assert.equal(after.tasks[0].finding, '教育の記録がない');
  assert.equal((await scs('status', ...w, '--json')).json.warnings, undefined);
});

test('importing a filled sheet brings everything in as unconfirmed', async (t) => {
  const { ws, filled } = await setup(t);
  const r = await scs('assess', 'import', '-w', ws, filled, '--json');
  assert.equal(r.code, 0, r.text);
  assert.deepEqual([r.json.organization, r.json.scope, r.json.results, r.json.answers], [1, 2, 4, 3]);
  assert.deepEqual(r.json.skipped.map((s) => s.where).sort(), ['exclusion:9-3-1-1', 'result:9-1-1-1.2'], 'an invalid value and an exclusion without reason are not taken over');
  const s = (await scs('status', '-w', ws, '--json')).json.summary;
  assert.equal(s.rows.conformConfirmed + s.rows.nonconformConfirmed, 0);
  assert.equal(s.rows.candidates, 4);
  assert.equal(s.scope.confirmed, 0);
  // A sheet whose official text was changed is not imported.
  const tampered = path.join(path.dirname(filled), 'tampered.xlsx');
  await writeFile(tampered, buildFixtureWorkbook({ ...FILLED, extraOfficialText: '改変' }));
  assert.equal((await scs('assess', 'import', '-w', ws, tampered)).code, 1);
});

test('documents: drafts are written inside the workspace, registered as drafts, never overwritten', async (t) => {
  const { ws } = await setup(t);
  assert.equal((await scs('doc', 'list', '--json')).json.items.length >= 10, true);
  const first = await scs('doc', 'draft', '-w', ws, 'backup-rule', '--json');
  assert.equal(first.code, 0, first.text);
  assert.equal(first.json.document.status, 'draft');
  assert.equal(path.dirname(first.json.file), path.join(ws, 'documents'));
  const content = await readFile(first.json.file, 'utf8');
  assert.match(content, /下書き（未承認）/);
  const second = await scs('doc', 'draft', '-w', ws, 'backup-rule', '--json');
  assert.notEqual(second.json.file, first.json.file);
  assert.equal(await readFile(first.json.file, 'utf8'), content);
  assert.equal((await scs('doc', 'draft', '-w', ws, '../../evil')).code, 1);
  assert.equal((await scs('status', '-w', ws, '--json')).json.summary.documents.drafts, 2);
});

test('work continues after a restart and after export and import of the workspace', async (t) => {
  const { dir, ws, template } = await setup(t);
  const w = ['-w', ws];
  await scs('org', 'set', '--name', '架空株式会社', '--unit', '法人全体', '--confirmed', '--by', '総務 架空太郎', ...w);
  await scs('scope', 'answer', 'S1', '--text', SCOPE_OPTIONS[0], '--confirmed', '--by', '総務 架空太郎', ...w);
  await scs('scope', 'asset', '--type', 'cloud', '--name', 'グループウェア', '--scope', 'in', ...w);
  await scs('fact', 'add', '--name', '多要素認証', '--subject', '管理者', '--value', '有効', '--confirmed', '--by', '総務 架空太郎', ...w);
  await scs('evidence', 'add', '--title', '情報セキュリティ規程', '--type', 'policy', ...w);
  await scs('assess', 'result', '9-2-1-1.1', '--status', 'unknown', '--fact', 'F-1', ...w);
  await scs('assess', 'exclude', '9-3-1-1', '--reason', '対象のシステムがないため', ...w);
  await scs('task', 'add', '--finding', 'MFA 未確認', '--action', '設定を確認する', '--criterion', '9-2-1-1', ...w);

  // Every command is a fresh read of the files: there is no state in memory between them.
  const before = (await scs('status', ...w, '--json')).json;
  assert.equal(before.summary.rows.unknown, 1);
  assert.deepEqual(before.summary.scope.remaining, ['S2', 'S3'], 'the questions left are named, not counted');
  assert.deepEqual(before.summary.scope.notApplicable, ['S1-1']);
  assert.equal(before.summary.scope.total, 4);
  assert.match((await scs('status', ...w)).out, /未回答: S2 S3（S1-1 は質問1の回答により該当なし）/);
  assert.equal(before.summary.criteria.exclusionCandidates, 1);
  assert.ok(before.next.length > 0, 'status says what to do next');

  const file = path.join(dir, 'export.json');
  assert.equal((await scs('workspace', 'export', ...w, '--out', file)).code, 0);
  assert.equal((await scs('workspace', 'export', ...w, '--out', file)).code, 1, 'no overwrite');
  const bundle = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(bundle.kind, 'scs-assist-export');
  assert.equal(bundle.exportVersion, 1);
  assert.equal(bundle.workspace.schemaVersion, 1);

  const copy = path.join(dir, 'copy');
  assert.equal((await scs('workspace', 'import', file, '--into', copy)).code, 0);
  assert.equal((await scs('status', '-w', copy)).code, 1, 'the official documents are not part of the export');
  assert.equal((await scs('sources', 'import', '-w', copy, template)).code, 0);
  const after = (await scs('status', '-w', copy, '--json')).json;
  for (const key of ['organization', 'scope', 'rows', 'criteria', 'facts', 'evidence', 'tasks', 'snapshot']) assert.deepEqual(after.summary[key], before.summary[key], key);
  const a = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  const b = JSON.parse(await readFile(path.join(copy, 'workspace.json'), 'utf8'));
  assert.deepEqual(b.history.slice(0, a.history.length), a.history, 'history travels with the workspace');
  assert.deepEqual(b.rows, a.rows);

  // Files that are not such an export, or come from a newer schema, are refused.
  const bad = path.join(dir, 'bad.json');
  await writeFile(bad, JSON.stringify({ ...bundle, exportVersion: 2 }));
  assert.equal((await scs('workspace', 'import', bad, '--into', path.join(dir, 'x1'))).code, 1);
  await writeFile(bad, JSON.stringify({ ...bundle, workspace: { ...bundle.workspace, schemaVersion: 99 } }));
  assert.equal((await scs('workspace', 'import', bad, '--into', path.join(dir, 'x2'))).code, 1);
  await writeFile(bad, '{ not json');
  assert.equal((await scs('workspace', 'import', bad, '--into', path.join(dir, 'x3'))).code, 1);
  // A damaged workspace file is reported, with a pointer to the backups.
  await writeFile(path.join(copy, 'workspace.json'), '{ broken');
  assert.match((await scs('status', '-w', copy)).err, /backups/);
});

test('a new version of the official sheet: differences first, entries kept, nothing re-judged', async (t) => {
  const { dir, ws } = await setup(t);
  const w = ['-w', ws];
  await scs('assess', 'result', '9-1-1-2.1', '--status', 'nonconform_candidate', ...w);
  await scs('assess', 'answer', '9-1-1-2.1', '--text', '年1回', ...w);
  await scs('assess', 'confirm', 'result:9-1-1-2.1', 'answer:9-1-1-2.1', '--confirmed', '--by', '総務 架空太郎', ...w);
  const v2 = path.join(dir, 'v2.xlsx');
  await writeFile(v2, buildFixtureWorkbook({ edit: (rows) => [...rows.map((r, i) => (i === 2 ? [...r.slice(0, 4), '①年2回以上の頻度で点検していること。', ...r.slice(5)] : r)), ['9-4-1-1', '9-4-1', '新設', '・新しい基準。', '①新しい条件。', '①新しい方法。', null]] }));
  const pinned = (await scs('sources', 'status', ...w, '--json')).json.snapshotId;

  const preview = await scs('sources', 'update', ...w, v2, '--json');
  assert.equal(preview.code, 0, preview.text);
  assert.equal(preview.json.applied, false);
  assert.deepEqual(preview.json.diff.changedRows, ['9-1-1-2.1']);
  assert.deepEqual(preview.json.diff.addedRows, ['9-4-1-1.1']);
  assert.equal((await scs('sources', 'status', ...w, '--json')).json.snapshotId, pinned, 'looking at the differences changes nothing');

  const applied = await scs('sources', 'update', ...w, v2, '--apply', '--json');
  assert.equal(applied.json.applied, true);
  assert.equal(applied.json.stale, 2);
  assert.notEqual((await scs('sources', 'status', ...w, '--json')).json.snapshotId, pinned);
  const data = JSON.parse(await readFile(path.join(ws, 'workspace.json'), 'utf8'));
  assert.equal(data.rows['9-1-1-2.1'].result.status, 'nonconform_user_confirmed', 'the recorded judgement is not rewritten');
  assert.equal(data.rows['9-1-1-2.1'].result.stale.reason, 'official-text-changed');
  assert.ok((await readdir(path.join(ws, 'sources'))).includes(`snapshot-${pinned}.json`), 'the previous snapshot is kept');
  const gaps = (await scs('assess', 'gaps', ...w, '--json', '--all')).json.gaps;
  assert.ok(gaps.find((g) => g.rowKey === '9-1-1-2.1').issues.some((i) => i.code === 'result-stale'));
  assert.ok(gaps.some((g) => g.rowKey === '9-4-1-1.1'));
  assert.match((await scs('sources', 'update', ...w, v2)).out, /同じです/);
});

test('hash: the exact bytes of the final PDF, and a mismatch after any change', async (t) => {
  const dir = await tempDir(t);
  const pdf = path.join(dir, '確認済みアセスメントシート.pdf');
  const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 255, 13, 10, 26]), Buffer.from('架空の署名済み PDF\n%%EOF\n')]);
  await writeFile(pdf, bytes);
  const expected = sha256(bytes);

  const r = await scs('hash', pdf, '--json');
  assert.equal(r.code, 0);
  assert.equal(r.json.sha256, expected);
  assert.equal(r.json.bytes, bytes.length);
  assert.equal(r.json.isPdf, true);
  // The values that go into the hash report form (SCS-610 様式-1), with the local date as the form writes it.
  assert.equal(r.json.hashReport.fileName, path.basename(pdf));
  assert.equal(r.json.hashReport.sha256, expected);
  assert.match(r.json.hashReport.calculatedOn, /^\d{4}\/\d{2}\/\d{2}$/);
  assert.equal(r.json.hashReport.page, 'https://www.ipa.go.jp/security/scs/entry.html', 'the latest form is taken from the page, not a pinned file');
  assert.equal(r.json.hashReport.form, undefined);
  assert.ok(r.json.hashReport.tool);
  const text = await scs('hash', pdf);
  assert.match(text.out, /署名・記名や自己適合宣言の有無と有効性を確認しません/);
  assert.match(text.out, /登録申請も行いません/);
  assert.match(text.out, /ハッシュ値報告書（SCS-610 様式-1）に記入する値/);
  assert.ok(text.out.includes(`対象のPDFファイル名: ${path.basename(pdf)}`));
  assert.ok(text.out.includes(`ハッシュ値（SHA-256）: ${expected}`));
  assert.match(text.out, /ハッシュ値算出日: \d{4}\/\d{2}\/\d{2}/);
  assert.match(text.out, /確認してください: 対象の PDF が、.*「【★3・★4共通】適用範囲に関する質問事項」と「【★3用】アセスメントシート」を1つにまとめたもので/);
  assert.match(text.out, /本ツールは PDF の中身を確認しません/);
  assert.match(text.out, /アセスメントシート本体は提出しません/);
  assert.match(text.out, /確認日から原則1か月以内/);
  assert.match(text.out, /1か月を超える場合は、申請の前に制度運営機関へ理由を説明します/);
  assert.match(text.out, /空白や改行を加えずに記入します（64文字）/);
  assert.match(text.out, /登録有効期間の満了日（★3 は原則として登録日から1年後）まで/);

  const out = path.join(dir, 'sha256.txt');
  assert.equal((await scs('hash', pdf, '--out', out)).code, 0);
  assert.equal(await readFile(out, 'utf8'), `${expected}  ${path.basename(pdf)}\n`);
  assert.equal((await scs('hash', pdf, '--out', out)).code, 1, 'an existing record is not overwritten');
  assert.equal((await scs('hash', pdf, '--verify', out)).code, 0);
  assert.equal((await scs('hash', pdf, '--verify', expected.toUpperCase())).code, 0);
  const checked = await scs('hash', pdf, '--verify', expected, '--json');
  assert.equal(checked.json.hashReport, null, 'checking a kept PDF is not a new calculation for the report');
  assert.doesNotMatch((await scs('hash', pdf, '--verify', expected)).out, /ハッシュ値報告書（/);

  // One changed byte, one appended byte: both are different files.
  const changed = Buffer.from(bytes);
  changed[12] ^= 1;
  await writeFile(pdf, changed);
  const mismatch = await scs('hash', pdf, '--verify', out, '--json');
  assert.equal(mismatch.code, 2);
  assert.equal(mismatch.json.verified, false);
  await writeFile(pdf, Buffer.concat([bytes, Buffer.from('\n')]));
  assert.equal((await scs('hash', pdf, '--verify', expected)).code, 2);
  await writeFile(pdf, bytes);
  assert.equal((await scs('hash', pdf, '--verify', expected)).code, 0);

  const notPdf = path.join(dir, 'sheet.xlsx');
  await writeFile(notPdf, buildFixtureWorkbook());
  const warned = await scs('hash', notPdf);
  assert.equal(warned.code, 0);
  assert.match(warned.out, /PDF ではありません/);
  assert.match(warned.out, /【★3用】アセスメントシート」を1つの PDF にしたファイル/);
  assert.equal((await scs('hash', notPdf, '--json')).json.hashReport, null);
  assert.equal((await scs('hash', pdf, '--verify', 'abc')).code, 1);
});

test('no network: nothing connects unless the user asks for a download', async (t) => {
  const { ws, filled, template } = await setup(t);
  await scs('review', filled, '--template', template);
  await scs('export', 'bundle', '-w', ws);
  await scs('doc', 'draft', '-w', ws, 'asset-register');
  assert.deepEqual(networkAttempts, [], 'no command above opened a connection');

  const asked = await scs('sources', 'fetch', '-w', ws);
  assert.equal(asked.code, 1);
  assert.match(asked.err, /www\.ipa\.go\.jp/);
  assert.match(asked.err, /--yes/);
  assert.deepEqual(networkAttempts, [], 'without --yes there is no attempt');

  // With --yes the tool does go to the network (refused here by the test harness), and only to IPA.
  const went = await scs('sources', 'fetch', '-w', ws, '--yes');
  assert.notEqual(went.code, 0);
  assert.equal(networkAttempts.length, 1);
  assert.match(networkAttempts[0], /^https\.get: https:\/\/www\.ipa\.go\.jp\//);
  await mkdir(path.join(ws, 'exports'), { recursive: true });
});

test('evidence list shows locations and confirmers only with --content', async (t) => {
  const { ws } = await setup(t);
  const w = ['-w', ws];
  assert.equal((await scs('evidence', 'add', ...w, '--title', 'バックアップ手順書', '--type', 'policy', '--locator', '\\\\fileserver\\総務', '--date', '2026-04-01', '--confirmed', '--by', '総務部長 架空太郎')).code, 0);
  const plain = await scs('evidence', 'list', ...w, '--json');
  const item = plain.json.items[0];
  assert.equal(item.locator, undefined);
  assert.equal(item.confirmed, true);
  assert.ok(!plain.text.includes('fileserver') && !plain.text.includes('架空太郎'));
  const full = await scs('evidence', 'list', ...w, '--content', '--json');
  assert.match(full.json.items[0].locator, /fileserver/);
  assert.equal(full.json.items[0].confirmed.by, '総務部長 架空太郎');
});

test('scope asset --asset-id changes only the options given', async (t) => {
  const { ws } = await setup(t);
  const w = ['-w', ws];
  assert.equal((await scs('scope', 'asset', ...w, '--type', 'ot', '--name', '工場の制御 LAN', '--scope', 'out', '--exclusion-reason', '業務上分離', '--boundary', 'FW で分離')).code, 0);
  const r = await scs('scope', 'asset', ...w, '--asset-id', 'A-1', '--note', '2026年12月に確認', '--content', '--json');
  assert.equal(r.code, 0, r.text);
  assert.equal(r.json.exclusionReason, '業務上分離');
  assert.equal(r.json.boundaryProtection, 'FW で分離');
  assert.equal(r.json.type, 'ot');
});

test('without --content, no command prints what the organisation entered (text, JSON or errors)', async (t) => {
  const { ws, filled } = await setup(t);
  const w = ['-w', ws];
  const ok = async (...args) => {
    const r = await scs(...args);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.text}`);
    return r;
  };
  // Every content field carries a marker; names and titles (shown as working information) do not.
  await ok('org', 'set', ...w, '--name', 'MK-ORGNAME', '--address', 'MK-ADDRESS', '--unit', 'MK-UNIT', '--scope', 'MK-SCOPE', '--criteria-version', 'MK-CV1.1', '--guide-version', 'MK-GV1.0.1', '--confirmed', '--by', '総務部長 MK-BY-ORG');
  await ok('scope', 'answer', ...w, 'S1', '--text', SCOPE_OPTIONS[0]);
  await ok('scope', 'answer', ...w, 'S2', '--text', 'MK-SCOPEANSWER', '--confirmed', '--by', '総務部長 MK-BY-SCOPE');
  await ok('fact', 'add', ...w, '--name', '多要素認証の設定', '--subject', 'メール', '--value', 'MK-FACTVALUE', '--source', 'MK-FACTSOURCE');
  await ok('evidence', 'add', ...w, '--title', '認証設定の画面', '--type', 'configuration', '--locator', 'MK-LOCATOR', '--doc-version', 'MK-DOCVER', '--scope', 'MK-EVSCOPE', '--confirmed', '--by', '情シス MK-BY-EV');
  await ok('scope', 'asset', ...w, '--type', 'ot', '--name', '工場の制御 LAN', '--scope', 'out', '--exclusion-reason', 'MK-EXREASON', '--boundary', 'MK-BOUNDARY', '--responsibility', 'MK-RESP', '--owner', 'MK-OWNER', '--note', 'MK-NOTE', '--data-class', 'MK-DATACLASS');
  await ok('assess', 'result', ...w, '9-1-1-1.1', '--status', 'conform_candidate', '--rationale', 'MK-RATIONALE', '--fact', 'F-1', '--origin', 'ai');
  await ok('assess', 'answer', ...w, '9-1-1-1.1', '--text', 'MK-ANSWER', '--origin', 'ai');
  await ok('assess', 'confirm', ...w, 'row:9-1-1-1.1', '--confirmed', '--by', '代表 MK-BY-ROW');
  await ok('assess', 'exclude', ...w, '9-3-1-1', '--reason', 'MK-EXCLREASON');
  await ok('assess', 'batch', ...w, '--data', JSON.stringify({ rows: [{ row: '9-2-1-1.1', status: 'unknown', rationale: 'MK-BATCHRATIONALE', answer: 'MK-BATCHANSWER' }] }));

  const leaks = [];
  const runs = [
    ['status'], ['scope', 'questions'], ['scope', 'check'], ['fact', 'list'], ['evidence', 'list'], ['assess', 'list'],
    ['assess', 'show', '9-1-1-1.1'], ['assess', 'gaps'], ['assess', 'gaps', '--all'], ['task', 'list'], ['criteria', 'get', '9-1-1-1'],
    // Commands that record something answer with what they recorded: identifiers and states only.
    ['evidence', 'add', '--title', '規程集', '--type', 'policy', '--locator', 'MK-LOCATOR2', '--confirmed', '--by', '情シス MK-BY-EV2'],
    ['scope', 'asset', '--asset-id', 'A-1', '--note', 'MK-NOTE2'],
    ['assess', 'exclude', '9-3-1-1', '--reason', 'MK-EXCLREASON2'],
    ['assess', 'batch', '--data', JSON.stringify({ rows: [{ row: '9-2-1-1.2', status: 'unknown', rationale: 'MK-BATCHRATIONALE2' }] })],
    ['fact', 'update', 'F-1', '--value', 'MK-FACTVALUE2'],
  ];
  for (const args of runs) {
    for (const json of [false, true]) {
      const r = await scs(...args, ...w, ...(json ? ['--json'] : []));
      const found = r.text.match(/MK-[A-Z0-9.-]+/g);
      if (found) leaks.push(`${args.slice(0, 2).join(' ')}${json ? ' --json' : ''}: ${[...new Set(found)].join(', ')}`);
    }
  }
  assert.deepEqual(leaks, [], 'content printed without --content');

  // The same commands show it when asked.
  assert.match((await scs('evidence', 'list', ...w, '--content', '--json')).text, /MK-LOCATOR/);
  assert.match((await scs('fact', 'list', ...w, '--content')).text, /MK-FACTVALUE2/);
  assert.match((await scs('assess', 'show', '9-1-1-1.1', ...w, '--content')).text, /MK-ANSWER/);
  assert.match((await scs('scope', 'asset', '--asset-id', 'A-1', '--note', 'MK-NOTE3', ...w, '--content', '--json')).text, /MK-EXREASON/);

  // A review shows where the problems are; the values entered in the sheet only with --content.
  const plain = await scs('review', filled, ...w, '--json');
  assert.equal(plain.code, 0, plain.text);
  assert.equal(plain.json.valuesHidden, true);
  assert.doesNotMatch(plain.text, /「OK」|「はい」|2024年4月1日/);
  const withContent = await scs('review', filled, ...w, '--content', '--json');
  assert.match(withContent.text, /「OK」/);
});
