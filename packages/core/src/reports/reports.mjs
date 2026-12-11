// Human-readable outputs (Japanese): review report, scope summary, gap
// analysis, remediation plan and evidence index. They are separate files so
// that the official workbook is never altered to carry them.

import { toCsv } from '../documents/catalog.mjs';
import { evidenceIndex, factConflicts, gapList, readiness, scopeFindings, scopeQuestionApplies, summarize } from '../workspace/analyze.mjs';
import { ASSET_TYPE_LABELS, DOCUMENT_STATUS_LABELS, EVIDENCE_TYPE_LABELS, ORIGIN_LABELS, RESULT_LABELS, SCOPE_LABELS, TASK_STATUS_LABELS, VERIFICATION_LABELS, label, targetLabel } from '../labels.mjs';

export const DISCLAIMER = '本資料は、非公式のオープンソースツール SCS Assist で作成しました。IPA の公式ツールではなく、★3確認責任者による確認や登録申請の代わりにはなりません。';

const md = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const where = (location) => (location?.cell ? `${location.sheet}!${location.cell}` : location?.sheet ?? '');

/** Findings that only say "this required cell is empty". */
export const MISSING_CODES = { 'scope-answer-missing': '適用範囲に関する質問が未回答', 'organisation-field-missing': '登録組織に関する情報が未記入', 'result-missing': '自己評価結果が未記入', 'answer-missing': '質問事項への回答が未記入' };

/** @param review result of reviewAssessment(); @param meta { fileName, sha256 } of the reviewed workbook */
export function reviewReport(review, snapshot, meta = {}) {
  const s = review.summary;
  const out = ['# アセスメントシート レビュー結果', ''];
  out.push(`> ${DISCLAIMER}`, '');
  out.push('| 項目 | 内容 |', '| --- | --- |');
  if (meta.fileName) out.push(`| 対象ファイル | ${md(meta.fileName)} |`);
  if (meta.sha256) out.push(`| 対象ファイルの SHA-256 | \`${meta.sha256}\` |`);
  out.push(`| レビュー日 | ${review.reviewedOn} |`);
  // A filled-in sheet reviewed on its own is not one of the registered files, but its form can still be a verified one.
  const version = (x) => (x.version ? ` v${x.version}` : x.documentId === 'SCS-410AP' && snapshot.status.template === 'verified' ? ` v${snapshot.status.templateVersion}（様式の内容で照合）` : '（版不明）');
  out.push(`| 照合した公式文書 | ${snapshot.sources.map((x) => `${x.documentId}${version(x)}`).join('、')} |`);
  out.push(`| 様式の状態 | ${{ 'official-content-intact': '公式様式の記載と一致', 'official-content-differs': '公式様式の記載と相違あり', 'not-recognised': '様式を認識できません' }[review.templateStatus]} |`, '');
  out.push('## 概要', '');
  out.push(`- 指摘: **${s.findings} 件**（要修正 ${s.bySeverity['要修正']} / 要確認 ${s.bySeverity['要確認']} / 参考 ${s.bySeverity['参考']}）`);
  out.push(`- 観点別: ${Object.entries(s.byLens).map(([k, v]) => `${k} ${v}`).join('、')}`);
  out.push(`- 適用範囲に関する質問: ${s.scopeAnswered} / ${s.scopeQuestions} 件に記入あり`);
  out.push(`- 自己評価結果: ${s.resultsFilled} / ${s.resultsRequired} 行に記入あり（不適合 ${s.nonconformingRows} 行、対象外とした評価基準 ${s.excludedCriteria} 件）`);
  out.push(`- 質問事項への回答: ${s.answersFilled} / ${s.answersRequired} 件に記入あり`);
  out.push(`- 確認欄・宣言欄: ★3確認責任者の欄 ${s.confirmationFieldsFilled} 項目、自己適合宣言の欄 ${s.declarationFieldsFilled} 項目に記入あり（記入の有無のみを確認しており、内容の妥当性は判断していません）`, '');
  out.push('このレビューは、様式と公式文書から機械的に判定できる事項だけを対象としています。回答内容が実態に合っているか、対策として十分かは判断していません。「（推測）」と付いた指摘は、表現からの推測です。「指摘」「対応」は本ツールによる説明で、公式文書の文言ではありません。「根拠」は確認すべき箇所（参照先）を示します。', '');
  // Empty required cells are the bulk of the findings on an unfinished sheet. They are listed compactly, by cell;
  // every other finding gets a row of its own.
  const missing = review.findings.filter((f) => MISSING_CODES[f.code]);
  if (missing.length) {
    out.push(`## 未記入の項目（${missing.length} 件・すべて要修正）`, '');
    for (const [code, label] of Object.entries(MISSING_CODES)) {
      const list = missing.filter((f) => f.code === code);
      if (list.length === 0) continue;
      out.push(`- **${label}: ${list.length} 件** ― ${list.map((f) => f.location.cell).join('、')}`, `  - シート: ${md(list[0].location.sheet)}／根拠: ${md(list[0].basis)}`);
    }
    out.push('');
  }
  for (const severity of ['要修正', '要確認', '参考']) {
    const list = review.findings.filter((f) => f.severity === severity && !MISSING_CODES[f.code]);
    if (list.length === 0) continue;
    out.push(`## ${severity}${missing.length && severity === '要修正' ? '（未記入以外）' : ''}（${list.length} 件）`, '', '| ID | 観点 | 場所 | 評価基準 | 指摘 | 根拠 | 対応 |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const f of list) out.push(`| ${f.id} | ${f.lens}${f.origin === 'heuristic' ? '（推測）' : ''} | ${md(where(f.location))} | ${f.criterionId ?? (f.scopeKey ? `質問${f.scopeKey.slice(1)}` : '')} | ${md(f.message)} | ${md(f.basis)} | ${md(f.suggestion)} |`);
    out.push('');
  }
  if (review.findings.length === 0) out.push('機械的に判定できる範囲では、指摘はありませんでした。これは、内容が妥当であることや、要求事項・評価基準に適合していることを意味しません。', '');
  out.push('## 次の手順', '', '1. 「要修正」を解消し、「要確認」を一つずつ確認してください。', '2. 修正後、もう一度レビューを実行してください。', '3. 記入内容の妥当性は、★3確認責任者が確認します。本ツールの結果は、その準備のためのものです。', '');
  return out.join('\n');
}

export function scopeSummary(ws, snapshot) {
  const out = ['# 取得単位・適用範囲の整理（下書き）', '', `> ${DISCLAIMER}`, '', '取得単位と適用範囲は登録希望組織が自らの責任と判断で定め、★3確認責任者による妥当性の確認を受けます。この資料は、そのための整理です。', ''];
  out.push('## 登録組織に関する情報', '', '| 項目 | 内容 | 状態 |', '| --- | --- | --- |');
  for (const [key, label] of [['orgName', '登録組織の名称'], ['orgAddress', '登録組織の住所'], ['unit', '取得単位'], ['scope', '適用範囲']]) {
    const v = ws.organization[key];
    out.push(`| ${label} | ${md(v?.text ?? '')} | ${v ? (v.confirmed ? '確認済み' : '未確認') : '未入力'} |`);
  }
  out.push('', '## 適用範囲に関する質問事項', '', '| No. | 状態 | 回答 |', '| --- | --- | --- |');
  for (const q of snapshot.scopeQuestions) {
    const answer = ws.scope.answers[q.key];
    const applies = scopeQuestionApplies(ws, q);
    const state = applies === false ? '該当なし（条件付きの質問）' : !answer ? (applies === null ? '要否未確定' : '未回答') : answer.stale ? '再確認が必要' : answer.confirmed ? '確認済み' : '未確認';
    out.push(`| ${q.no} | ${state} | ${md(answer?.text ?? '')} |`);
  }
  out.push('', '## 資産と適用範囲の区分', '', '| ID | 種別 | 名称 | 区分 | 除外理由 | 境界での保護策 | 責任分界 | 状態 |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const a of ws.scope.assets) out.push(`| ${a.id} | ${label(ASSET_TYPE_LABELS, a.type)} | ${md(a.name)} | ${label(SCOPE_LABELS, a.scope)} | ${md(a.exclusionReason ?? '')} | ${md(a.boundaryProtection ?? '')} | ${md(a.responsibility ?? '')} | ${a.confirmed ? '確認済み' : '未確認'} |`);
  if (ws.scope.assets.length === 0) out.push('| | | （資産が未登録です） | | | | | |');
  const findings = scopeFindings(ws, snapshot);
  out.push('', `## 確認が必要な事項（${findings.length} 件）`, '');
  if (findings.length) {
    out.push('| 重要度 | 指摘 | 根拠 | 対応 |', '| --- | --- | --- | --- |');
    for (const f of findings) out.push(`| ${f.severity} | ${md(f.message)} | ${md(f.basis)} | ${md(f.suggestion)} |`);
  } else out.push('機械的に判定できる範囲では、指摘はありません。');
  out.push('', '適用範囲の最終的な妥当性は、★3確認責任者が確認します。', '');
  return out.join('\n');
}

function gapRows(ws, snapshot) {
  const criteria = new Map(snapshot.criteria.map((c) => [c.criterionId, c]));
  const rows = new Map(snapshot.rows.map((r) => [r.rowKey, r]));
  return gapList(ws, snapshot).map((g) => {
    const c = criteria.get(g.criterionId);
    const r = rows.get(g.rowKey);
    const tasks = ws.tasks.filter((t) => t.rowKeys.includes(g.rowKey) || t.criterionIds.includes(g.criterionId));
    return { g, c, r, tasks };
  });
}

export function gapAnalysis(ws, snapshot) {
  const list = gapRows(ws, snapshot);
  const s = summarize(ws, snapshot);
  const ready = readiness(ws, snapshot);
  const out = ['# ギャップ分析（下書き）', '', `> ${DISCLAIMER}`, ''];
  out.push(`- 行（適合基準×自己評価方法）: ${s.rows.total} 行。確認済み適合 ${s.rows.conformConfirmed}、確認済み不適合 ${s.rows.nonconformConfirmed}、候補（未確認） ${s.rows.candidates}、不明 ${s.rows.unknown}、未評価 ${s.rows.unassessed}、対象外（確認済み） ${s.rows.excluded}`);
  out.push(`- 対応が必要な行: **${s.rows.needingWork} 行**`);
  out.push(`- ★3確認責任者への依頼準備: ${ready.ready ? '必須項目がそろっています（適合・確認済み・登録済みを意味するものではありません）' : `未完了（残り ${ready.blockers.length} 件）`}`, '');
  out.push('「不明」「未評価」は適合として扱いません。「候補」は AI の提案または既存ファイルからの取り込みであり、利用者の確認が必要です。', '');
  out.push('| 評価基準 | 行 | 要求事項 | 状態 | 不足している事項 | 改善タスク | 参照 |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const { g, c, r, tasks } of list) out.push(`| ${g.criterionId} | ${r.cells.result} | ${md(c.requirementName)} | ${label(RESULT_LABELS, g.status)} | ${md(g.issues.map((i) => i.message).join('／'))} | ${tasks.map((t) => `${t.id}（${label(TASK_STATUS_LABELS, t.status)}）`).join('、')} | ${c.guidePage ? `SCS-410 別紙 p.${c.guidePage}` : ''} |`);
  if (list.length === 0) out.push('| | | （対応が必要な行はありません） | | | | |');
  const conflicts = factConflicts(ws);
  if (conflicts.length) {
    out.push('', '## 矛盾している事実', '');
    for (const c of conflicts) out.push(`- 「${md(c.name)}」${c.subject ? `（対象: ${md(c.subject)}）` : ''}: ${c.factIds.join('、')} の内容が一致しません。どちらが正しいか確認してください。`);
  }
  if (ready.advisories.length) {
    out.push('', '## ★3確認責任者の判断が必要な事項', '');
    for (const a of ready.advisories) out.push(`- ${md(a.message)}`);
  }
  out.push('');
  return out.join('\n');
}

export function gapAnalysisCsv(ws, snapshot) {
  const rows = [['評価基準No.', '行キー', 'セル', '要求事項名', '状態', '不足している事項', '改善タスク', 'SCS-410 別紙ページ']];
  for (const { g, c, r, tasks } of gapRows(ws, snapshot)) rows.push([g.criterionId, g.rowKey, r.cells.result, c.requirementName, label(RESULT_LABELS, g.status), g.issues.map((i) => i.message).join(' / '), tasks.map((t) => t.id).join(' '), c.guidePage ?? '']);
  return toCsv(rows);
}

export function remediationPlanCsv(ws) {
  const rows = [['ID', '評価基準No.', '行キー', '課題', '対応内容', '担当者', '期限', '状態', '作成元', '更新日']];
  for (const t of ws.tasks) rows.push([t.id, t.criterionIds.join(' '), t.rowKeys.join(' '), t.finding, t.action, t.owner ?? '', t.due ?? '', label(TASK_STATUS_LABELS, t.status), label(ORIGIN_LABELS, t.origin), t.updatedAt.slice(0, 10)]);
  return toCsv(rows);
}

export function evidenceIndexCsv(ws) {
  const rows = [['ID', '名称', '種別', '所在', '日付', '版', '対象範囲', '確認の程度', '関連文書の状態', '参照している行', '参照している事実', 'SHA-256']];
  for (const e of evidenceIndex(ws)) rows.push([e.id, e.title, label(EVIDENCE_TYPE_LABELS, e.type), e.locator ?? '', e.date ?? '', e.version ?? '', e.scope ?? '', label(VERIFICATION_LABELS, e.verification), label(DOCUMENT_STATUS_LABELS, e.documentStatus), e.usedBy.map(targetLabel).join('、'), e.usedByFacts.join(' '), e.sha256 ?? '']);
  return toCsv(rows);
}

/**
 * Everything that will be written into the sheet, row by row, in full: for the organisation's own last
 * read-through before handing it over. Invented or wrong details can only be caught by reading this.
 */
export function entriesForReview(ws, snapshot) {
  const out = ['# 記入内容の一覧（提出前の読み合わせ用）', '', `> ${DISCLAIMER}`, ''];
  out.push('アセスメントシートに記入される内容の全文です。AI が下書きした回答には、実際と異なる内容や、伝えていない詳細（担当者名、手段、日付など）が含まれていることがあります。★3確認責任者に渡す前に、1行ずつ事実と照らし合わせてください。', '');
  out.push('## 登録組織に関する情報', '', '| 項目 | 内容 | 確認 |', '| --- | --- | --- |');
  for (const [key, label] of [['orgName', '登録組織の名称'], ['orgAddress', '登録組織の住所'], ['unit', '取得単位'], ['scope', '適用範囲'], ['criteriaVersion', '参照した要求事項・評価基準のバージョン'], ['guideVersion', '参照した自己評価等ガイドのバージョン']]) {
    const v = ws.organization[key];
    out.push(`| ${label} | ${md(v?.text ?? '')} | ${v?.confirmed ? md(v.confirmed.by) : v ? '未確認' : '未入力'} |`);
  }
  out.push('', '## 適用範囲に関する質問事項', '', '| No. | 回答 | 下書き | 確認 |', '| --- | --- | --- | --- |');
  for (const q of snapshot.scopeQuestions) {
    const a = ws.scope.answers[q.key];
    if (!a) continue;
    out.push(`| ${q.no} | ${md(a.text)} | ${a.origin === 'ai' ? 'AI' : '利用者'} | ${a.confirmed ? md(a.confirmed.by) : '未確認'} |`);
  }
  out.push('', '## 評価基準ごとの記入内容', '', '| 行 | 自己評価結果 | 回答 | 下書き | 確認 |', '| --- | --- | --- | --- | --- |');
  const resultLabel = { conform_user_confirmed: '適合', nonconform_user_confirmed: '不適合', conform_candidate: '適合（候補）', nonconform_candidate: '不適合（候補）', unknown: '不明' };
  for (const r of snapshot.rows) {
    const c = ws.criteria[r.criterionId];
    const row = ws.rows[r.rowKey] ?? {};
    if (c?.applicability === 'excluded_confirmed' || c?.applicability === 'exclusion_candidate') {
      out.push(`| ${r.rowKey} | 対象外${c.applicability === 'exclusion_candidate' ? '（候補）' : ''} | 理由: ${md(c.reason ?? '')} | ${c.origin === 'ai' ? 'AI' : '利用者'} | ${c.confirmed ? md(c.confirmed.by) : '未確認'} |`);
      continue;
    }
    const result = row.result ? resultLabel[row.result.status] ?? row.result.status : '未評価';
    const answer = r.cells.answer ? md(row.answer?.text ?? '（未記入）') : '（質問なし）';
    const origin = [row.result?.origin, row.answer?.origin].includes('ai') ? 'AI' : '利用者';
    const confirmedBy = row.result?.confirmed ? md(row.result.confirmed.by) : '未確認';
    out.push(`| ${r.rowKey} | ${result} | ${answer} | ${origin} | ${confirmedBy} |`);
  }
  out.push('');
  return out.join('\n');
}
