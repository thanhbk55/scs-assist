// Read-only views of a workspace: where things stand, what is missing, what
// blocks a hand-over to the ★3確認責任者, and what may be written to the
// official workbook.

import { assertPinned, isBlankText } from './model.mjs';
import { STALE_REASON_LABELS, label } from '../labels.mjs';
import { hasPlaceholder } from '../review/review.mjs';

const RESULT_VALUE = { conform_user_confirmed: 0, nonconform_user_confirmed: 1 }; // index into the workbook's own result options

/** Facts that say different things about the same subject. Both are kept; a person has to resolve them. */
export function factConflicts(ws) {
  const groups = new Map();
  for (const f of ws.facts) {
    if (f.value === null) continue;
    const key = `${f.subject ?? ''}\u0000${f.name}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(f);
  }
  return [...groups.values()].filter((list) => new Set(list.map((f) => f.value)).size > 1).map((list) => ({ subject: list[0].subject, name: list[0].name, factIds: list.map((f) => f.id) }));
}

/**
 * Rule-based checks of the scope draft against SCS-620 chapter 3.
 * They flag what the handbook says must or may be so; the decision stays with the organisation and the confirmer.
 */
export function scopeFindings(ws, snapshot) {
  const handbook = snapshot.locatorVersions['SCS-620'];
  const ref = (section, label) => {
    const [a, b] = handbook.sections[section];
    return `SCS-620 v${handbook.version} ${label}（${a === b ? `p.${a}` : `pp.${a}–${b}`}）`;
  };
  const out = [];
  const add = (severity, code, asset, message, basis, suggestion) => out.push({ severity, lens: '適用範囲', origin: 'rule', code, assetId: asset?.id ?? null, message, basis, suggestion });
  for (const a of ws.scope.assets) {
    const name = `「${a.name}」（${a.id}）`;
    if (a.scope !== 'out' && a.type === 'product') {
      add('要確認', a.scope === 'in' ? 'product-included' : 'product-scope-undecided', a, `${name} は他者に提供する製品・サービスです。${a.scope === 'in' ? '適用範囲に含められています。' : '適用範囲に含めるかどうかが未定です。'}`, ref('notIncluded', '3.2.2 適用範囲に含めないもの'), '解説書の該当ページで、他者に提供する製品・サービスの扱いを確認してください。自動的に範囲内とも範囲外とも決まりません。範囲外とする場合は、除外理由の記録と、社内の IT 基盤との境界の保護が必要です。判断に迷う場合は★3確認責任者に相談してください。');
    } else if (a.scope === 'unknown' && a.type === 'byod') {
      // "It is not the company's device" does not settle it: what the device is used for does.
      add('要確認', 'byod-scope-undecided', a, `${name} は個人所有の端末で、適用範囲に含めるかどうかが未定です。`, ref('devices', '3.2.3 端末の所有形態及び利用場所に応じた適用範囲の考え方'), '所有者が会社か個人かでは決まりません。業務に利用している個人所有端末は適用範囲に含めます。含めなくてよいのは、業務上の通話・SMS・多要素認証のためだけに利用する機器です。まず利用実態（誰が、何に使っているか）を確認してください。');
    } else if (a.scope === 'unknown') add('要確認', 'asset-scope-undecided', a, `${name} を適用範囲に含めるかどうかが未定です。`, ref('scope', '3.2 適用範囲の考え方'), 'インターネットからの通信を受け付けるか、インターネットを利用して外部と通信するか、それらの通信を制御する機器かを確認し、区分を決めてください。');
    if (a.scope === 'out') {
      if (a.type === 'internet_server' || a.internetFacing === true) add('要修正', 'internet-server-excluded', a, `${name} はインターネット公開サーバですが、適用範囲外とされています。`, ref('included', '3.2.1 適用範囲に含むもの（脚注）'), '解説書は、外部に公開しているサーバを適用範囲から外すことを認めていません。適用範囲内に変更してください（該当ページを確認）。');
      if (!a.exclusionReason) add('要修正', 'excluded-without-reason', a, `${name} を適用範囲から除外していますが、除外理由がありません。`, ref('scope', '3.2 適用範囲の考え方'), '除外対象と除外理由を一覧等で整理し、その概要を適用範囲の説明に記載する必要があります。');
      if (!a.boundaryProtection && a.connectedToScope !== false) add('要確認', 'excluded-without-boundary-protection', a, `${name} と適用範囲との境界でどのような保護策を講じているかが記録されていません。`, ref('boundaryProtection', '3.3.3 適用範囲の境界部分にて講じる必要のある保護施策の考え方'), '範囲の内と外をネットワーク上でどう分けているか（機器・設定）と、範囲外から届く通信をどこまで許可しているかを記録してください。ID・パスワードによる制限だけでは境界の保護として扱われません（該当ページを確認）。「適用範囲に関する質問事項」No.5・No.6 の回答にも反映してください。');
      if (a.type === 'byod' && a.onlyCallsSmsMfa !== true) add('要確認', 'byod-excluded', a, `${name} は個人所有の端末ですが、適用範囲外とされています。`, ref('devices', '3.2.3 端末の所有形態及び利用場所に応じた適用範囲の考え方'), '業務に利用する個人所有端末は適用範囲に含めます。除外できるのは、業務上の通話・SMS・多要素認証のためだけに利用する機器です。利用実態を確認してください。');
      if (a.type === 'cloud' || a.type === 'shared_network') add('要確認', 'shared-responsibility-excluded', a, `${name} は他組織と対策の責任を共有するものですが、適用範囲外とされています。`, ref('included', '3.2.1 適用範囲に含むもの'), '他組織と責任を分け合うサービスや共用ネットワークも、適用範囲に入ることがあります（該当ページを確認）。自社が利用者として行う対策と、提供者側の対策を何で確かめるかを整理したうえで、含めるかどうかを決めてください。');
      if (a.type === 'ot' && a.connectedToScope !== false && !a.boundaryProtection) add('要確認', 'ot-connected-without-boundary', a, `${name}（制御システム）が適用範囲内の IT 基盤と接続しているか、境界でどのような保護策を講じているかが記録されていません。`, ref('notIncluded', '3.2.2 適用範囲に含めないもの'), '適用範囲内の IT 基盤とネットワークで接続している場合は、境界の保護策が必要です。保護策を講じていない場合は、適用範囲に含める必要があります（該当ページを確認）。');
    }
    if (a.scope === 'in') {
      if (a.type === 'vendor_device') add('要確認', 'vendor-device-included', a, `${name} は委託先等が所有する端末ですが、適用範囲に含められています。`, ref('devices', '3.2.3 端末の所有形態及び利用場所に応じた適用範囲の考え方'), '委託先等が所有する端末は適用範囲に含めません。ただし、当該端末が自社の機密情報や業務システムを取り扱う際の条件を定め、遵守状況を確認する必要があります。');
      if ((a.type === 'cloud' || a.type === 'shared_network') && !a.responsibility) add('要確認', 'shared-responsibility-not-described', a, `${name} について、提供者との責任分界が記録されていません。`, ref('cloudProviderChecks', '3.3.4 登録希望組織からクラウドサービス事業者等に確認すべき事項（例）'), '利用者として自ら実施する対策と、提供者側で実施される対策（サービス仕様、認証取得状況、SOC2 報告書等で確認）を分けて整理してください。');
    }
  }
  if (ws.scope.assets.length === 0) add('要確認', 'no-assets-recorded', null, '適用範囲を検討するための資産（サーバ、端末、ネットワーク機器、クラウドサービス等）がまだ記録されていません。', ref('scope', '3.2 適用範囲の考え方'), '取得単位で利用している IT 基盤を洗い出してください。');
  return out;
}

function rowState(ws, snapshot, r, conflictFacts) {
  const row = ws.rows[r.rowKey] ?? {};
  const applicability = ws.criteria[r.criterionId]?.applicability ?? 'unknown';
  const issues = [];
  if (applicability === 'excluded_confirmed') {
    if (ws.criteria[r.criterionId].stale) issues.push({ code: 'exclusion-stale', message: `対象外の判断について、前提が変わったため再確認が必要です（${label(STALE_REASON_LABELS, ws.criteria[r.criterionId].stale.reason)}）。exclusion:${r.criterionId} を確認し直すか、評価してください` });
    return { rowKey: r.rowKey, criterionId: r.criterionId, excluded: true, issues };
  }
  if (applicability === 'exclusion_candidate') issues.push({ code: 'exclusion-not-confirmed', message: '対象外の候補です。アセスメントシートには「対象外（理由付き）」か自己評価結果のどちらかが必要です。対象外とする場合は、組織として確認してください（exclusion:評価基準No.）。妥当かどうかは★3確認責任者が判断します' });
  const status = row.result?.status ?? 'unassessed';
  if (status === 'unassessed') issues.push({ code: 'unassessed', message: '未評価です' });
  else if (status === 'unknown') issues.push({ code: 'unknown', message: '状況が不明です（確認が必要）' });
  else if (status.endsWith('_candidate')) issues.push({ code: 'result-not-confirmed', message: `${status === 'conform_candidate' ? '適合' : '不適合'}の候補です（利用者の確認が必要）` });
  else if (status === 'nonconform_user_confirmed') issues.push({ code: 'nonconforming', message: '不適合です（対策の実施後に再評価が必要）' });
  if (row.result?.stale) issues.push({ code: 'result-stale', message: `前提が変わったため再確認が必要です（${label(STALE_REASON_LABELS, row.result.stale.reason)}）` });
  if (r.cells.answer) {
    if (!row.answer || isBlankText(row.answer.text)) issues.push({ code: 'answer-missing', message: '質問事項への回答がありません' });
    else {
      if (!row.answer.confirmed) issues.push({ code: 'answer-not-confirmed', message: '回答が未確認です（利用者の確認が必要）' });
      if (row.answer.stale) issues.push({ code: 'answer-stale', message: `前提が変わったため回答の再確認が必要です（${label(STALE_REASON_LABELS, row.answer.stale.reason)}）` });
    }
  }
  const usedFacts = [...(row.result?.factRefs ?? []), ...(row.answer?.factRefs ?? [])];
  if (usedFacts.some((id) => conflictFacts.has(id))) issues.push({ code: 'conflicting-facts', message: '根拠とした事実に、互いに矛盾するものがあります' });
  // Once a person has confirmed the result, that confirmation is what counts; facts are the working notes behind it.
  if (!status.endsWith('_user_confirmed') && usedFacts.some((id) => !ws.facts.find((f) => f.id === id)?.confirmed)) issues.push({ code: 'unconfirmed-facts', message: '根拠とした事実に、未確認のものがあります' });
  if (status === 'conform_user_confirmed') {
    const evidence = (row.result.evidenceRefs ?? []).map((id) => ws.evidence.find((e) => e.id === id));
    const draftOnly = evidence.length > 0 && evidence.every((e) => e?.documentId && ws.documents.find((d) => d.id === e.documentId)?.status === 'draft');
    // A draft is not an approved rule, and a rule is not a record that it is followed.
    if (draftOnly) issues.push({ code: 'draft-documents-only', message: '根拠が下書き段階の文書のみです（承認・運用の証跡ではありません）' });
  }
  return { rowKey: r.rowKey, criterionId: r.criterionId, excluded: false, status, issues };
}

/** Every row that still needs work, with the reasons. */
export function gapList(ws, snapshot) {
  assertPinned(ws, snapshot);
  const conflictFacts = new Set(factConflicts(ws).flatMap((c) => c.factIds));
  return snapshot.rows.map((r) => rowState(ws, snapshot, r, conflictFacts)).filter((s) => s.issues.length > 0);
}

/** Where the assessment stands. Used to resume in a later session. */
export function summarize(ws, snapshot) {
  assertPinned(ws, snapshot);
  const conflictFacts = new Set(factConflicts(ws).flatMap((c) => c.factIds));
  const states = snapshot.rows.map((r) => rowState(ws, snapshot, r, conflictFacts));
  const count = (fn) => states.filter(fn).length;
  const applicable = snapshot.scopeQuestions.filter((q) => scopeQuestionApplies(ws, q) !== false);
  const openTasks = ws.tasks.filter((t) => t.status !== 'closed');
  return {
    project: ws.project,
    snapshot: ws.snapshot,
    organization: Object.fromEntries(['orgName', 'orgAddress', 'unit', 'scope'].map((k) => [k, ws.organization[k] ? (ws.organization[k].confirmed ? 'confirmed' : 'unconfirmed') : 'missing'])),
    scope: {
      status: ws.scope.status,
      total: snapshot.scopeQuestions.length,
      questions: applicable.length,
      answered: applicable.filter((q) => ws.scope.answers[q.key]).length,
      // Keys, so that nobody has to work out which questions are left.
      remaining: applicable.filter((q) => !ws.scope.answers[q.key]).map((q) => q.key),
      notApplicable: snapshot.scopeQuestions.filter((q) => scopeQuestionApplies(ws, q) === false).map((q) => q.key),
      confirmed: applicable.filter((q) => ws.scope.answers[q.key]?.confirmed).length,
      assets: { total: ws.scope.assets.length, in: ws.scope.assets.filter((a) => a.scope === 'in').length, out: ws.scope.assets.filter((a) => a.scope === 'out').length, unknown: ws.scope.assets.filter((a) => a.scope === 'unknown').length },
    },
    rows: {
      total: states.length,
      excluded: count((s) => s.excluded),
      conformConfirmed: count((s) => s.status === 'conform_user_confirmed'),
      nonconformConfirmed: count((s) => s.status === 'nonconform_user_confirmed'),
      candidates: count((s) => s.status?.endsWith('_candidate')),
      unknown: count((s) => s.status === 'unknown'),
      unassessed: count((s) => s.status === 'unassessed'),
      needingWork: count((s) => s.issues.length > 0),
    },
    criteria: { total: snapshot.criteria.length, excludedConfirmed: Object.values(ws.criteria).filter((c) => c.applicability === 'excluded_confirmed').length, exclusionCandidates: Object.values(ws.criteria).filter((c) => c.applicability === 'exclusion_candidate').length },
    facts: { total: ws.facts.length, unconfirmed: ws.facts.filter((f) => !f.confirmed).length, conflicts: factConflicts(ws).length },
    evidence: ws.evidence.length,
    tasks: { total: ws.tasks.length, open: openTasks.length },
    documents: { total: ws.documents.length, drafts: ws.documents.filter((d) => d.status === 'draft').length },
    exports: ws.exports.length,
    lastActivity: ws.history.at(-1)?.at ?? null,
  };
}

/** Does a conditional scope question apply, given the answer it depends on? true, false, or null when that answer is missing. */
export function scopeQuestionApplies(ws, question) {
  if (!question.onlyIf) return true;
  const parent = ws.scope.answers[question.onlyIf.question]?.text;
  if (!parent) return null;
  return parent.trim().toLowerCase().startsWith(`${question.onlyIf.option}.`);
}

/**
 * Is the assessment ready to hand to a ★3確認責任者?
 * "Ready" means complete and confirmed by the organisation. It does not mean conforming, confirmed or registered.
 */
export function readiness(ws, snapshot) {
  assertPinned(ws, snapshot);
  const blockers = [];
  const block = (code, message, ref = null) => blockers.push({ code, message, ref });
  if (!snapshot.officialExportAllowed) block('template-not-verified', '取り込んだアセスメントシートが、本ツールで検証済みの様式と一致しません');
  for (const [key, label] of [['orgName', '登録組織の名称'], ['orgAddress', '登録組織の住所'], ['unit', '取得単位'], ['scope', '適用範囲']]) {
    if (!ws.organization[key]) block('organization-missing', `アセスメントシート冒頭の「${label}」欄が未入力です（org set --${{ orgName: 'name', orgAddress: 'address', unit: 'unit', scope: 'scope' }[key]}）`, `organization:${key}`);
    else if (!ws.organization[key].confirmed) block('organization-not-confirmed', `「${label}」が未確認です`, `organization:${key}`);
  }
  for (const q of snapshot.scopeQuestions) {
    const applies = scopeQuestionApplies(ws, q);
    const answer = ws.scope.answers[q.key];
    if (applies === false) continue;
    if (applies === null) block('scope-depends-on-unanswered', `質問No.${q.no} の要否が未確定です（質問No.${q.onlyIf.question.slice(1)} が未回答）`, `scope:${q.key}`);
    else if (!answer) block('scope-answer-missing', `適用範囲に関する質問No.${q.no} が未回答です`, `scope:${q.key}`);
    else if (!answer.confirmed) block('scope-answer-not-confirmed', `適用範囲に関する質問No.${q.no} の回答が未確認です`, `scope:${q.key}`);
    else if (answer.stale) block('scope-answer-stale', `適用範囲に関する質問No.${q.no} は、公式文書の改訂により再確認が必要です`, `scope:${q.key}`);
  }
  for (const f of scopeFindings(ws, snapshot).filter((x) => x.severity === '要修正')) block(`scope:${f.code}`, f.message, f.assetId ? `asset:${f.assetId}` : null);
  for (const gap of gapList(ws, snapshot)) for (const issue of gap.issues) block(issue.code, `${gap.rowKey}: ${issue.message}`, `row:${gap.rowKey}`);
  for (const [key, label] of [['criteriaVersion', '参照した要求事項・評価基準のバージョン'], ['guideVersion', '参照した自己評価等ガイドのバージョン']]) {
    if (!ws.organization[key]) blockers.push({ code: 'reference-version-missing', message: `「${label}」欄が未入力です（自己適合宣言の欄の一部。org set --${key === 'criteriaVersion' ? 'criteria-version' : 'guide-version'}）`, ref: `organization:${key}`, advisory: true });
  }
  const onUnconfirmed = snapshot.rows.filter((r) => {
    const row = ws.rows[r.rowKey];
    const used = [...(row?.result?.factRefs ?? []), ...(row?.answer?.factRefs ?? [])];
    return row?.result?.status?.endsWith('_user_confirmed') && used.some((id) => !ws.facts.find((f) => f.id === id)?.confirmed);
  });
  if (onUnconfirmed.length) blockers.push({ code: 'confirmed-on-unconfirmed-facts', message: `確認済みの結果のうち ${onUnconfirmed.length} 行は、未確認の事実を根拠にしています（参考。事実の記録を見直しておくと、後で説明するときに役立ちます）`, ref: null, advisory: true });
  for (const c of factConflicts(ws)) block('conflicting-facts', `「${c.name}」について矛盾する事実があります（${c.factIds.join(', ')}）`, `fact:${c.factIds[0]}`);
  // Confirmed is not the same as finished: a placeholder left in an entry would be written into the sheet as it is.
  const placeholder = (text, where, ref) => {
    if (isBlankText(text)) block('entry-blank', `${where}が空です`, ref);
    else if (hasPlaceholder(text)) block('placeholder-left', `${where}に、仮の記載（XX、〇〇、【要確認】など）が残っています`, ref);
  };
  const ORG_LABELS = { orgName: '登録組織の名称', orgAddress: '登録組織の住所', unit: '取得単位', scope: '適用範囲', criteriaVersion: '参照した要求事項・評価基準のバージョン', guideVersion: '参照した自己評価等ガイドのバージョン' };
  for (const [key, entry] of Object.entries(ws.organization)) if (entry?.confirmed) placeholder(entry.text, `「${ORG_LABELS[key] ?? key}」`, `organization:${key}`);
  for (const [key, entry] of Object.entries(ws.scope.answers)) if (entry?.confirmed) placeholder(entry.text, `適用範囲に関する質問 ${key} の回答`, `scope:${key}`);
  for (const [rowKey, row] of Object.entries(ws.rows)) if (row.answer?.confirmed && !row.answer.stale && !isBlankText(row.answer.text)) placeholder(row.answer.text, `${rowKey} の回答`, `answer:${rowKey}`);
  for (const [id, c] of Object.entries(ws.criteria)) if (c.applicability === 'excluded_confirmed' && !c.stale) placeholder(c.reason, `評価基準No.${id} の対象外とする理由`, `exclusion:${id}`);
  for (const [id, c] of Object.entries(ws.criteria)) {
    if (c.applicability === 'excluded_confirmed' && c.needsExpertJudgement) {
      // Not a blocker: the decision belongs to the confirmer. It must be visible, though.
      blockers.push({ code: 'exclusion-needs-expert-judgement', message: `評価基準No.${id} は「対象外となるための条件: 該当なし」です。対象外とするには★3確認責任者の判断と理由の記録が必要です`, ref: `criterion:${id}`, advisory: true });
    }
  }
  const hard = blockers.filter((b) => !b.advisory);
  return { ready: hard.length === 0, blockers: hard, advisories: blockers.filter((b) => b.advisory) };
}

/**
 * What may be written into the official workbook: only what a person confirmed.
 * Candidates, unknowns and unconfirmed answers are left out and listed as unresolved.
 */
export function exportEntries(ws, snapshot) {
  assertPinned(ws, snapshot);
  const entries = { header: {}, scope: {}, criteria: {}, rows: {} };
  const unresolved = [];
  for (const [key, value] of Object.entries(ws.organization)) {
    if (isBlankText(value.text)) unresolved.push({ ref: `organization:${key}`, reason: 'missing' });
    else if (value.confirmed) entries.header[key] = value.text;
    else unresolved.push({ ref: `organization:${key}`, reason: 'not-confirmed' });
  }
  for (const q of snapshot.scopeQuestions) {
    const answer = ws.scope.answers[q.key];
    if (!answer || isBlankText(answer.text)) {
      if (scopeQuestionApplies(ws, q) !== false) unresolved.push({ ref: `scope:${q.key}`, reason: 'missing' });
    } else if (scopeQuestionApplies(ws, q) === false) unresolved.push({ ref: `scope:${q.key}`, reason: 'not-applicable-but-answered' });
    else if (!answer.confirmed || answer.stale) unresolved.push({ ref: `scope:${q.key}`, reason: answer.stale ? 'stale' : 'not-confirmed' });
    else entries.scope[q.key] = answer.text;
  }
  for (const [id, c] of Object.entries(ws.criteria)) {
    if (c.applicability === 'excluded_confirmed' && c.stale) unresolved.push({ ref: `exclusion:${id}`, reason: 'stale' });
    else if (c.applicability === 'excluded_confirmed') entries.criteria[id] = { excluded: true, reason: c.reason };
    else if (c.applicability === 'exclusion_candidate') unresolved.push({ ref: `exclusion:${id}`, reason: 'not-confirmed' });
  }
  for (const r of snapshot.rows) {
    if (entries.criteria[r.criterionId]?.excluded) continue;
    const row = ws.rows[r.rowKey] ?? {};
    const out = {};
    const status = row.result?.status ?? 'unassessed';
    if (status in RESULT_VALUE && !row.result.stale) out.result = snapshot.values.result[RESULT_VALUE[status]];
    else unresolved.push({ ref: `result:${r.rowKey}`, reason: row.result?.stale ? 'stale' : status });
    if (r.cells.answer) {
      if (row.answer?.confirmed && !row.answer.stale && !isBlankText(row.answer.text)) out.answer = row.answer.text;
      else unresolved.push({ ref: `answer:${r.rowKey}`, reason: !row.answer || isBlankText(row.answer.text) ? 'missing' : row.answer.stale ? 'stale' : 'not-confirmed' });
    }
    if (out.result || out.answer) entries.rows[r.rowKey] = out;
  }
  return { entries, unresolved };
}

/** Which rows and criteria each piece of evidence supports. A shared reference never implies a result. */
export function evidenceIndex(ws) {
  return ws.evidence.map((e) => ({
    ...e,
    usedBy: Object.entries(ws.rows).flatMap(([rowKey, row]) => [row.result?.evidenceRefs?.includes(e.id) ? `result:${rowKey}` : null, row.answer?.evidenceRefs?.includes(e.id) ? `answer:${rowKey}` : null].filter(Boolean)),
    usedByFacts: ws.facts.filter((f) => f.evidenceRefs?.includes(e.id)).map((f) => f.id),
    documentStatus: e.documentId ? ws.documents.find((d) => d.id === e.documentId)?.status ?? null : null,
  }));
}
