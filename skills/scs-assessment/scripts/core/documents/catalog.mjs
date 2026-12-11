// Draft documents an organisation may want while preparing for ★3.
//
// This is a list of suggestions written for this tool. It is not an official
// list: SCS does not prescribe a number of documents or their titles, and an
// existing approved rule that already covers a point is better than a new one.
//
// A draft produced here contains no facts about the organisation. Everything
// the organisation must decide or check is a 【要確認】 placeholder. Nothing is
// invented: no approver, no date of approval, no record of something done.
import { ASSET_TYPE_LABELS, SCOPE_LABELS, label } from '../labels.mjs';

const PLACEHOLDER = '【要確認】';

export const DOCUMENT_TYPES = [
  { id: 'scope-statement', title: '取得単位・適用範囲整理書', family: '適用範囲', format: 'md', requirements: [], purpose: '登録の取得単位、要求事項・評価基準を適用する範囲、適用範囲から除外するものとその理由、境界での保護策を整理し、★3確認責任者による妥当性確認の資料とする。' },
  { id: 'security-policy', title: '情報セキュリティ対応方針', family: 'ガバナンス', format: 'md', requirements: ['1-3-1'], purpose: '組織としての情報セキュリティへの取り組み方針を定め、役員・従業員等に周知する。' },
  { id: 'organization-roles', title: '情報セキュリティ体制・役割一覧', family: 'ガバナンス', format: 'md', requirements: ['1-2-1'], purpose: 'セキュリティを統括する役員、担当部署、平時の連絡先とそれぞれの役割・責任を定める。' },
  { id: 'confidentiality-rule', title: '守秘義務・機密情報取扱規程', family: 'ガバナンス', format: 'md', requirements: ['1-2-3', '3-1-4', '2-1-2'], purpose: '守秘義務、情報の機密区分、区分に応じた取扱い、取引先と機密情報を共有する際の取り決めを定める。' },
  { id: 'supplier-register', title: '取引先・外部接続管理台帳', family: '取引先管理', format: 'csv', requirements: ['2-1-1', '2-1-2', '2-1-4'], purpose: '取引先とのビジネス上・システム上の関係、共有する機密情報、インシデント発生時の役割・責任の取り決めを一覧で把握する。', columns: ['取引先名', '取引・委託の内容', '自社資産が接続している相手方のシステム', '共有している機密情報', '機密情報の取扱いに関する取り決め（文書名）', 'インシデント発生時の役割・責任の取り決め（文書名）', '最終確認日', '備考'] },
  { id: 'asset-register', title: 'IT資産管理台帳', family: '資産管理', format: 'csv', requirements: ['3-1-1'], purpose: '情報機器、OS、ソフトウェアに関する情報を把握し、定期的に点検する。', columns: ['資産ID', '種別（パソコン／サーバ／ネットワーク機器／スマートデバイス等）', '名称', '製造元', 'OS・バージョン', '台数', '主なソフトウェア', '設置場所・利用者', '管理者', '適用範囲（内／外）', '最終点検日', '備考'] },
  { id: 'network-overview', title: 'ネットワーク構成・境界整理書', family: '資産管理', format: 'md', requirements: ['3-1-2', '4-5-1'], purpose: 'ネットワークに関する情報を把握し、外部ネットワークとの境界における防護の内容を整理する。' },
  { id: 'cloud-register', title: '外部情報サービス（クラウドサービス）管理台帳', family: '資産管理', format: 'csv', requirements: ['3-1-3'], purpose: '利用している外部情報サービスと、そこで取り扱う情報、提供事業者との合意・確認の状況を把握する。', columns: ['サービス名', '提供事業者', '用途', '取り扱う情報と機密区分', '管理者', '機密情報の取扱いに関する合意・確認の方法（利用規約／契約書／公開情報等）', '多要素認証（利用者／管理者）', '最終確認日', '備考'] },
  { id: 'id-access-rule', title: 'ID・アクセス権管理規程', family: 'アクセス制御', format: 'md', requirements: ['4-1-1', '4-1-2', '4-1-7'], purpose: 'ユーザID・管理者IDの付与・変更・削除の手続と、アクセス権の管理ルールを定める。' },
  { id: 'authentication-rule', title: '認証・パスワード管理規程', family: 'アクセス制御', format: 'md', requirements: ['4-1-3', '4-1-4', '4-1-5', '4-1-6'], purpose: '認証の強度と実装方法、アカウントロック、パスワードの設定・管理のルールを定める。' },
  { id: 'training-plan', title: 'セキュリティインシデント対応の教育・訓練計画（実施記録）', family: '教育', format: 'md', requirements: ['4-2-2'], purpose: 'インシデントが起きたときの動き方を身につけるための教育・訓練について、計画と実施記録を残す。' },
  { id: 'backup-rule', title: 'バックアップ管理規程（実施記録）', family: '運用', format: 'md', requirements: ['4-3-4'], purpose: 'バックアップの対象、頻度、保管方法、復元の確認方法を定め、実施を記録する。' },
  { id: 'platform-rule', title: '機器・ソフトウェアの安全な構成及びパッチ管理規程', family: '運用', format: 'md', requirements: ['4-4-1', '4-4-4', '4-4-5'], purpose: '情報機器・OS・ソフトウェアの安全な構成、セキュリティパッチ・アップデートの適用手続、マルウェア対策を定める。' },
  { id: 'monitoring-procedure', title: 'ネットワーク監視手順書', family: '検知', format: 'md', requirements: ['5-1-1'], purpose: 'ネットワーク接続・データの監視の方法、確認の頻度、異常時の連絡先を定める。' },
  { id: 'incident-procedure', title: 'インシデント対応手順書', family: 'インシデント対応', format: 'md', requirements: ['6-1-1', '2-1-4'], purpose: 'セキュリティインシデントの発見から報告、初動対応、復旧、再発防止までの手順と連絡体制を定める。' },
  { id: 'recovery-procedure', title: '事業継続上重要なシステムの復旧手順書', family: '復旧', format: 'md', requirements: ['7-1-1'], purpose: '事業継続上重要なシステムについて、事業継続の要件に沿った復旧に必要な準備と手順を定める。' },
];

export const documentType = (id) => DOCUMENT_TYPES.find((d) => d.id === id) ?? null;

const csvCell = (value) => {
  let text = String(value ?? '');
  // A cell that begins with =, +, - or @ would be read as a formula by a spreadsheet.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export const toCsv = (rows) => `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;

const mdCell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

/**
 * Produce one draft.
 * @param type      an entry of DOCUMENT_TYPES
 * @param snapshot  the pinned standard snapshot (official text comes from the user's own copy)
 * @param ws        the workspace (only confirmed organisation fields are used)
 * @param date      'YYYY-MM-DD' of creation
 */
export function draftDocument(type, snapshot, ws, date) {
  const template = snapshot.sources.find((s) => s.documentId === 'SCS-410AP');
  const related = snapshot.criteria.filter((c) => type.requirements.includes(c.requirementId));
  const confirmed = (key) => (ws.organization[key]?.confirmed ? ws.organization[key].text : null);
  const fileName = `${type.id}.draft.${type.format}`;

  if (type.format === 'csv') {
    return { fileName, title: type.title, content: toCsv([type.columns]), relatedCriteria: related.map((c) => c.criterionId) };
  }

  const out = [];
  out.push(`> **下書き（未承認）** この文書は SCS Assist で作成した下書きです。承認・施行されるまでは規程ではなく、対策を実施している証跡にもなりません。${PLACEHOLDER}の箇所は、実態を確認して記入してください。承認済みの規程がある場合は、新しく作るより、その規程に不足分を追記することを検討してください。`, '');
  out.push(`# ${type.title}`, '');
  out.push('| 項目 | 内容 |', '| --- | --- |');
  out.push(`| 文書番号 | ${PLACEHOLDER} |`, '| 版 | 0.1（下書き） |', '| 状態 | 下書き（未承認） |', `| 下書き作成日 | ${date} |`, `| 承認者 | ${PLACEHOLDER} |`, `| 施行日 | ${PLACEHOLDER}（承認後に記入） |`, `| 管理部署・責任者 | ${PLACEHOLDER} |`, `| 対象組織 | ${mdCell(confirmed('orgName') ?? PLACEHOLDER)} |`, '');
  out.push('## 1. 目的', '', type.purpose, '');
  out.push('## 2. 適用範囲', '');
  if (type.id === 'scope-statement') {
    out.push('### 2.1 取得単位', '', mdCell(confirmed('unit') ?? PLACEHOLDER), '');
    out.push('### 2.2 適用範囲', '', mdCell(confirmed('scope') ?? PLACEHOLDER), '');
    out.push('### 2.3 資産と適用範囲の区分', '', '| ID | 種別 | 名称 | 区分 | 除外理由 | 境界での保護策 | 責任分界 |', '| --- | --- | --- | --- | --- | --- | --- |');
    if (ws.scope.assets.length === 0) out.push(`| ${PLACEHOLDER} | | | | | | |`);
    for (const a of ws.scope.assets) out.push(`| ${a.id} | ${label(ASSET_TYPE_LABELS, a.type)} | ${mdCell(a.name)} | ${label(SCOPE_LABELS, a.scope)} | ${mdCell(a.exclusionReason ?? (a.scope === 'out' ? PLACEHOLDER : ''))} | ${mdCell(a.boundaryProtection ?? (a.scope === 'out' ? PLACEHOLDER : ''))} | ${mdCell(a.responsibility ?? '')} |`);
    out.push('', '### 2.4 「適用範囲に関する質問事項」への回答（確認済みのもの）', '');
    for (const q of snapshot.scopeQuestions) {
      const answer = ws.scope.answers[q.key];
      out.push(`- 質問No.${q.no} ${answer?.confirmed ? mdCell(answer.text) : `${PLACEHOLDER}${answer ? '（未確認の回答あり）' : ''}`}`);
    }
    out.push('');
  } else {
    out.push(`${mdCell(confirmed('scope') ?? PLACEHOLDER)}`, '', `この文書が対象とする組織・人・システムの範囲: ${PLACEHOLDER}`, '');
  }
  out.push('## 3. 役割と責任', '', `| 役割 | 担当（役職・部署） | 責任 |`, '| --- | --- | --- |', `| ${PLACEHOLDER} | ${PLACEHOLDER} | ${PLACEHOLDER} |`, '');

  if (related.length) {
    out.push('## 4. 定める事項', '', 'この文書で定める必要がある事項を、対応する評価基準の適合基準に沿って並べています。「」内は公式様式からの引用です。それぞれについて、実際のルールや手順を記入してください。', '');
    let section = 0;
    for (const requirementId of type.requirements) {
      const list = related.filter((c) => c.requirementId === requirementId);
      if (list.length === 0) continue;
      section++;
      out.push(`### 4.${section} ${list[0].requirementName}（要求事項No.${requirementId}）`, '');
      for (const c of list) {
        const seen = new Set();
        for (const row of snapshot.rows.filter((r) => r.criterionId === c.criterionId)) {
          if (seen.has(row.conditionNo)) continue; // one condition can span several rows of the sheet
          seen.add(row.conditionNo);
          out.push(`- [ ] 評価基準No.${c.criterionId}: 「${row.conditionText.replace(/\r?\n/g, ' ')}」`, `  - 自組織の定め: ${PLACEHOLDER}`);
        }
      }
      out.push('');
    }
  }
  const n = related.length ? 5 : 4;
  out.push(`## ${n}. 運用（手順・頻度・記録）`, '', '規程を定めるだけでは、実施していることにはなりません。実際に行う手順と、その記録をどこに残すかを定めてください。', '', '| 実施事項 | 頻度 | 担当 | 記録の名称・保管場所 |', '| --- | --- | --- | --- |', `| ${PLACEHOLDER} | ${PLACEHOLDER} | ${PLACEHOLDER} | ${PLACEHOLDER} |`, '');
  out.push(`## ${n + 1}. 例外の取扱い`, '', PLACEHOLDER, '');
  out.push(`## ${n + 2}. 改定履歴`, '', '| 版 | 日付 | 内容 | 承認者 |', '| --- | --- | --- | --- |', `| 0.1 | ${date} | 下書き作成（SCS Assist） | 未承認 |`, '');
  out.push('---', '', `出典: 「」内の適合基準は、独立行政法人情報処理推進機構（IPA）「★3・★4 自己評価等ガイド 別紙_アセスメントシート」（SCS-410AP${template?.version ? ` v${template.version}` : ''}）から、利用者が取り込んだファイルに基づいて引用したものです。それ以外の部分は SCS Assist で作成した下書きであり、IPA の公式文書ではありません。`, '');
  return { fileName, title: type.title, content: out.join('\n'), relatedCriteria: related.map((c) => c.criterionId) };
}
