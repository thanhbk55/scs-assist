// Japanese labels for the codes stored in a workspace. The workspace keeps the
// English codes; everything shown to a person (reports, drafts, CLI text) uses
// these labels.

export const RESULT_LABELS = {
  unassessed: '未評価',
  unknown: '不明',
  conform_candidate: '適合（候補）',
  nonconform_candidate: '不適合（候補）',
  conform_user_confirmed: '適合（確認済み）',
  nonconform_user_confirmed: '不適合（確認済み）',
};

export const APPLICABILITY_LABELS = {
  unknown: '未判断',
  applicable: '対象',
  exclusion_candidate: '対象外（候補）',
  excluded_confirmed: '対象外（確認済み）',
};

export const ASSET_TYPE_LABELS = {
  server: 'サーバ',
  internet_server: '公開サーバ',
  endpoint: '端末',
  byod: '個人所有の端末',
  network_device: 'ネットワーク機器',
  cloud: 'クラウドサービス',
  shared_network: '共用ネットワーク',
  ot: '制御システム',
  product: '提供する製品・サービス',
  vendor_device: '委託先の端末',
  dev_environment: '開発環境',
  other: 'その他',
};

export const SCOPE_LABELS = { in: '適用範囲内', out: '適用範囲外', unknown: '未定' };

export const TASK_STATUS_LABELS = { open: '未着手', planned: '計画済み', in_progress: '対応中', done_pending_recheck: '対応済み（再評価待ち）', closed: '完了' };

export const EVIDENCE_TYPE_LABELS = { declaration: '申告', policy: '規程・方針', configuration: '設定', operation_record: '運用記録', external: '外部資料' };

export const VERIFICATION_LABELS = { user_reported: '利用者の申告', user_confirmed: '利用者が確認', reviewed_document: '文書を確認' };

export const DOCUMENT_STATUS_LABELS = { draft: '下書き', approved: '承認済み', retired: '廃止' };

export const ORIGIN_LABELS = { user: '利用者', ai: 'AIの提案', import: '取り込み' };

export const STALE_REASON_LABELS = {
  'fact-changed': '根拠の事実が変更されました',
  'official-text-changed': '公式の記載が変更されました',
  'row-removed-from-standard': '新しい版でこの行が削除されました',
  'scope-changed': '取得単位・適用範囲に関する内容が変更されました',
};

const TARGET_LABELS = { result: '自己評価結果', answer: '回答', scope: '適用範囲の質問', organization: '登録組織の項目', fact: '事実', exclusion: '対象外' };

/** "result:4-1-3-2.1" → "自己評価結果 4-1-3-2.1". Unknown kinds are returned unchanged. */
export function targetLabel(ref) {
  const i = String(ref).indexOf(':');
  const kind = TARGET_LABELS[String(ref).slice(0, i)];
  return i > 0 && kind ? `${kind} ${String(ref).slice(i + 1)}` : String(ref);
}

/** Label for a code, or the code itself when there is no label for it. */
export const label = (labels, code) => (code == null ? '' : labels[code] ?? code);
