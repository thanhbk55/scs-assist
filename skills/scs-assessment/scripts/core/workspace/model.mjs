// The assessment workspace: one versioned JSON document that holds everything
// an organisation enters or confirms. Pure functions only; reading and writing
// files is the adapter's job.
//
// Distinctions this model keeps apart on purpose:
//   fact        something reported about the organisation (with who said so)
//   evidence    a pointer to a document, setting or record (metadata only)
//   answer      the text for one question of the official sheet
//   result      the organisation's judgement on one row (適合 / 不適合)
//   applicability  whether a criterion is excluded (対象外), per criterion
//   task        something to do before a row can be judged conforming
//
// Two rules run through all of it:
//   1. Nothing proposed by an AI counts until a person confirms it.
//   2. "Unknown" stays unknown. It is never turned into a pass.

import { CLASSIFICATION_KEYS, scopeLinks } from './scope-links.mjs';
import { hasPlaceholder } from '../review/review.mjs';
export const WORKSPACE_SCHEMA_VERSION = 1;
export const WORKSPACE_KIND = 'scs-assist-workspace';

export class WorkspaceError extends Error {}

export const RESULT_STATUSES = ['unassessed', 'unknown', 'conform_candidate', 'nonconform_candidate', 'conform_user_confirmed', 'nonconform_user_confirmed'];
export const APPLICABILITY = ['unknown', 'applicable', 'exclusion_candidate', 'excluded_confirmed'];
export const TASK_STATUSES = ['open', 'planned', 'in_progress', 'done_pending_recheck', 'closed'];
export const EVIDENCE_TYPES = ['declaration', 'policy', 'configuration', 'operation_record', 'external'];
export const EVIDENCE_VERIFICATION = ['user_reported', 'user_confirmed', 'reviewed_document'];
export const DOCUMENT_STATUSES = ['draft', 'approved', 'retired'];
export const ORIGINS = ['user', 'ai', 'import'];
export const PRIVACY_MODES = ['knowledge', 'assessment', 'review'];
export const ASSET_TYPES = ['server', 'internet_server', 'endpoint', 'byod', 'network_device', 'cloud', 'shared_network', 'ot', 'product', 'vendor_device', 'dev_environment', 'other'];
export const ASSET_SCOPE = ['in', 'out', 'unknown'];

const oneOf = (value, list, name) => {
  if (!list.includes(value)) throw new WorkspaceError(`${name} は ${list.join(' / ')} のいずれかです（指定: ${value}）`);
  return value;
};
/** Text that holds nothing but spaces (including full-width ones) or invisible characters counts as empty. */
export const isBlankText = (value) => typeof value !== 'string' || !value.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
const text = (value, name, { required = false, max = 20000 } = {}) => {
  if (value === undefined || value === null || (typeof value === 'string' && isBlankText(value))) {
    if (required) throw new WorkspaceError(`${name} を指定してください`);
    return null;
  }
  if (typeof value !== 'string') throw new WorkspaceError(`${name} は文字列で指定してください`);
  if (value.length > max) throw new WorkspaceError(`${name} が長すぎます（最大 ${max} 文字）`);
  return value;
};
const stamp = (meta) => {
  if (!meta?.at || Number.isNaN(Date.parse(meta.at))) throw new WorkspaceError('内部エラー: 日時が指定されていません');
  return meta.at;
};
const GENERIC_CONFIRMERS = new Set(['利用者', 'ユーザ', 'ユーザー', 'user', '担当', '担当者', '確認者', '責任者', '本人', '私', '自分', '未定', '不明', 'ai', 'assistant', 'アシスタント', 'エージェント', 'agent', 'system', 'システム']);
const isGenericConfirmer = (by) => {
  const s = by.replace(/[\s\u3000]/g, '').toLowerCase();
  return GENERIC_CONFIRMERS.has(s) || /claude|chatgpt|codex|aiアシスタント|aiエージェント/.test(s) || hasPlaceholder(by);
};
/** A confirmation is recorded only when the caller states that a person confirmed it. */
const confirmation = (meta) => {
  if (!meta.confirmed) return null;
  // What a model proposed, or what a file says, is confirmed in a separate step by a person: never in the same breath.
  if ((meta.origin ?? 'user') !== 'user') throw new WorkspaceError('AI の提案や取り込んだ内容を、そのまま確認済みとして記録することはできません。内容を確認した人の名前で、確認の操作（assess confirm）を行ってください。');
  // The record says who confirmed: a person (name or role), not the organisation.
  const by = text(meta.by, '確認者', { max: 200 })?.trim();
  if (!by) throw new WorkspaceError('確認した人を記録してください（CLI では --by "役職 氏名"、例: --by "代表 架空一郎"）。組織名ではなく、内容を確認した人です。');
  // A confirmation names the person who confirmed: not a generic role, a placeholder, or the assistant itself.
  if (isGenericConfirmer(by)) throw new WorkspaceError(`確認者（${by}）として、特定の人を指定してください（例: --by "総務部長 架空花子"）。「利用者」「担当者」のような一般的な呼び方、仮の記載、AI アシスタントの名前では記録できません。誰が確認したか分からない場合は、確認を記録せずに利用者に尋ねてください。`);
  return { at: stamp(meta), by };
};
const nextId = (list, prefix) => `${prefix}-${list.reduce((max, item) => Math.max(max, Number(/-(\d+)$/.exec(item.id)?.[1] ?? 0)), 0) + 1}`;
const log = (ws, meta, action, target) => {
  // Identifiers only: the trail must never contain answers or other content.
  ws.history.push({ at: stamp(meta), action, target: target ?? null, origin: meta.origin ?? 'user' });
};

export function createWorkspace({ id, name, privacyMode = 'assessment', snapshot, at }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(String(id))) throw new WorkspaceError('ワークスペースIDは英数字・ハイフン・アンダースコア（64文字以内）で指定してください');
  const ws = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    kind: WORKSPACE_KIND,
    project: { id, name: text(name, '名称', { max: 200 }) ?? id, createdAt: at, privacyMode: oneOf(privacyMode, PRIVACY_MODES, 'プライバシーモード') },
    snapshot: null,
    organization: {},
    scope: { answers: {}, assets: [], status: 'draft', confirmed: null },
    facts: [],
    evidence: [],
    criteria: {},
    rows: {},
    tasks: [],
    documents: [],
    exports: [],
    history: [],
  };
  log(ws, { at }, 'workspace.create', id);
  if (snapshot) pinSnapshot(ws, snapshot, { at });
  return ws;
}

/** Structural check. Returns a list of problems; an empty list means the document is usable. */
export function validateWorkspace(ws) {
  const errors = [];
  if (!ws || typeof ws !== 'object') return ['ワークスペースのデータではありません'];
  if (ws.kind !== WORKSPACE_KIND) errors.push(`kind が ${WORKSPACE_KIND} ではありません`);
  if (ws.schemaVersion !== WORKSPACE_SCHEMA_VERSION) errors.push(`schemaVersion ${ws.schemaVersion} には対応していません（対応: ${WORKSPACE_SCHEMA_VERSION}）。ツールを更新するか、移行手順を確認してください。`);
  if (errors.length) return errors;
  for (const key of ['project', 'organization', 'scope', 'criteria', 'rows']) if (!ws[key] || typeof ws[key] !== 'object') errors.push(`${key} がありません`);
  for (const key of ['facts', 'evidence', 'tasks', 'documents', 'exports', 'history']) if (!Array.isArray(ws[key])) errors.push(`${key} は配列である必要があります`);
  if (errors.length) return errors;
  if (!PRIVACY_MODES.includes(ws.project.privacyMode)) errors.push('project.privacyMode が不正です');
  const ids = (list, name) => {
    const seen = new Set();
    for (const item of list) {
      if (!item?.id || seen.has(item.id)) errors.push(`${name} の id が不正または重複しています: ${item?.id}`);
      seen.add(item?.id);
    }
    return seen;
  };
  const factIds = ids(ws.facts, 'facts');
  const evidenceIds = ids(ws.evidence, 'evidence');
  ids(ws.tasks, 'tasks');
  ids(ws.documents, 'documents');
  for (const [rowKey, row] of Object.entries(ws.rows)) {
    if (row.result && !RESULT_STATUSES.includes(row.result.status)) errors.push(`rows.${rowKey}.result.status が不正です`);
    if (row.result && /_user_confirmed$/.test(row.result.status) && !row.result.confirmed) errors.push(`rows.${rowKey}: 確認済みの結果に確認の記録がありません`);
    for (const ref of [...(row.result?.factRefs ?? []), ...(row.answer?.factRefs ?? [])]) if (!factIds.has(ref)) errors.push(`rows.${rowKey}: 存在しない fact ${ref} を参照しています`);
    for (const ref of [...(row.result?.evidenceRefs ?? []), ...(row.answer?.evidenceRefs ?? [])]) if (!evidenceIds.has(ref)) errors.push(`rows.${rowKey}: 存在しない evidence ${ref} を参照しています`);
  }
  for (const [id, c] of Object.entries(ws.criteria)) {
    if (!APPLICABILITY.includes(c.applicability)) errors.push(`criteria.${id}.applicability が不正です`);
    if (c.applicability === 'excluded_confirmed' && (!c.confirmed || !c.reason)) errors.push(`criteria.${id}: 確認済みの対象外に理由または確認の記録がありません`);
  }
  return errors;
}

export function pinSnapshot(ws, snapshot, meta) {
  ws.snapshot = {
    id: snapshot.snapshotId,
    templateFingerprint: snapshot.templateFingerprint,
    sources: snapshot.sources.map(({ documentId, version, sha256, status }) => ({ documentId, version, sha256, status })),
    status: snapshot.status,
    pinnedAt: stamp(meta),
  };
  log(ws, meta, 'snapshot.pin', snapshot.snapshotId);
  return ws;
}

/** The snapshot a workspace is pinned to must be the one in use. */
export function assertPinned(ws, snapshot) {
  if (!ws.snapshot) throw new WorkspaceError('このワークスペースには公式文書がまだ取り込まれていません。先に sources import を実行してください。');
  if (ws.snapshot.id !== snapshot.snapshotId) throw new WorkspaceError(`ワークスペースが固定している公式文書（${ws.snapshot.id}）と、読み込んだ公式文書（${snapshot.snapshotId}）が一致しません。sources update で差分を確認してください。`);
}

/**
 * Move a workspace to a new snapshot after the official documents changed.
 * Entries on rows whose official text changed, or that no longer exist, are kept and marked stale. Nothing is re-judged.
 */
export function applySnapshotUpdate(ws, snapshot, diff, meta) {
  const affected = new Set([...diff.changedRows, ...diff.removedRows]);
  let stale = 0;
  for (const rowKey of affected) {
    const row = ws.rows[rowKey];
    if (!row) continue;
    for (const part of ['result', 'answer']) {
      if (row[part]) {
        row[part].stale = { reason: diff.removedRows.includes(rowKey) ? 'row-removed-from-standard' : 'official-text-changed', since: stamp(meta), previousSnapshot: ws.snapshot?.id ?? null };
        stale++;
      }
    }
  }
  for (const key of [...diff.changedScopeQuestions, ...diff.removedScopeQuestions]) {
    if (ws.scope.answers[key]) {
      ws.scope.answers[key].stale = { reason: 'official-text-changed', since: stamp(meta), previousSnapshot: ws.snapshot?.id ?? null };
      stale++;
    }
  }
  const previous = ws.snapshot?.id ?? null;
  pinSnapshot(ws, snapshot, meta);
  log(ws, meta, 'snapshot.update', `${previous} -> ${snapshot.snapshotId}`);
  return { stale, newRows: diff.addedRows.length };
}

// ---------------------------------------------------------------- organisation and scope

const ORGANIZATION_KEYS = ['orgName', 'orgAddress', 'unit', 'scope', 'criteriaVersion', 'guideVersion'];

/**
 * The unit or the scope changed after entries were confirmed: those entries were judged for a different IT base.
 * They are kept and marked for re-confirmation, exactly as when a fact they rest on changes. `rowKeys` limits
 * the marking to the rows that depend on the change; without it every row is affected.
 */
function markScopeChanged(ws, what, meta, rowKeys = null) {
  const affected = [];
  // A confirmed exclusion was also decided for the old scope.
  const criteria = rowKeys ? new Set(rowKeys.map((k) => k.split('.')[0])) : null;
  for (const [id, c] of Object.entries(ws.criteria)) {
    if (c.applicability === 'excluded_confirmed' && !c.stale && (!criteria || criteria.has(id))) {
      c.stale = { reason: 'scope-changed', scope: what, since: stamp(meta) };
      affected.push(`exclusion:${id}`);
    }
  }
  for (const [rowKey, row] of Object.entries(ws.rows)) {
    if (rowKeys && !rowKeys.includes(rowKey)) continue;
    for (const part of ['result', 'answer']) {
      if (row[part]?.confirmed && !row[part].stale) {
        row[part].stale = { reason: 'scope-changed', scope: what, since: stamp(meta) };
        affected.push(`${rowKey}:${part}`);
      }
    }
  }
  return affected;
}

export function setOrganization(ws, values, meta) {
  for (const [key, value] of Object.entries(values)) {
    if (!ORGANIZATION_KEYS.includes(key)) throw new WorkspaceError(`不明な項目: ${key}（指定可能: ${ORGANIZATION_KEYS.join(', ')}）`);
    const before = ws.organization[key]?.text;
    const after = text(value, key, { required: true, max: 2000 });
    if ((key === 'unit' || key === 'scope') && before !== undefined && before !== after) markScopeChanged(ws, `organization:${key}`, meta);
    ws.organization[key] = { text: after, origin: oneOf(meta.origin ?? 'user', ORIGINS, 'origin'), confirmed: confirmation(meta), updatedAt: stamp(meta) };
  }
  log(ws, meta, 'organization.set', Object.keys(values).join(','));
  return ws;
}

export function setScopeAnswer(ws, snapshot, key, value, meta) {
  assertPinned(ws, snapshot);
  const q = snapshot.scopeQuestions.find((x) => x.key === key);
  if (!q) throw new WorkspaceError(`不明な質問: ${key}（指定可能: ${snapshot.scopeQuestions.map((x) => x.key).join(', ')}）`);
  let answer = text(value, '回答', { required: true });
  if (q.options && !q.options.includes(answer)) {
    // "a", "a." or the option typed with different spacing all mean that option. What is stored is the form's own wording.
    const squash = (x) => x.replace(/[\s\u3000]/g, '').toLowerCase();
    const wanted = squash(answer);
    const matches = q.options.filter((o) => squash(o) === wanted || squash(o).split('.')[0] === wanted.replace(/\.$/, ''));
    if (matches.length !== 1) throw new WorkspaceError(`質問No.${q.no} は選択肢から指定してください: ${q.options.join(' / ')}`);
    answer = matches[0];
  }
  const before = ws.scope.answers[key]?.text;
  if (before !== undefined && before !== answer) {
    // Classification questions (重要な機密情報 and the like) concern the rows that depend on them; the others define the scope itself.
    markScopeChanged(ws, `scope:${key}`, meta, CLASSIFICATION_KEYS.has(key) ? snapshot.rows.filter((r) => scopeLinks(r).includes(key)).map((r) => r.rowKey) : null);
  }
  ws.scope.answers[key] = { text: answer, origin: oneOf(meta.origin ?? 'user', ORIGINS, 'origin'), confirmed: confirmation(meta), updatedAt: stamp(meta) };
  ws.scope.confirmed = null;
  log(ws, meta, 'scope.answer', key);
  return ws;
}

export function upsertAsset(ws, asset, meta) {
  const existing = asset.id ? ws.scope.assets.find((a) => a.id === asset.id) : null;
  if (asset.id && !existing) throw new WorkspaceError(`資産 ${asset.id} はありません`);
  // Options that were not given keep their current value.
  const merged = { ...(existing ?? {}), ...Object.fromEntries(Object.entries(asset).filter(([, v]) => v !== undefined)) };
  const record = {
    id: existing?.id ?? nextId(ws.scope.assets, 'A'),
    type: oneOf(merged.type, ASSET_TYPES, '資産の種別'),
    name: text(merged.name, '資産の名称', { required: true, max: 300 }),
    scope: oneOf(merged.scope ?? 'unknown', ASSET_SCOPE, '適用範囲の区分'),
    owner: text(merged.owner, '管理者', { max: 300 }),
    responsibility: text(merged.responsibility, '責任分界', { max: 2000 }),
    dataClasses: Array.isArray(merged.dataClasses) ? merged.dataClasses.map((d) => text(d, '情報の分類', { max: 100 })).filter(Boolean) : [],
    internetFacing: merged.internetFacing === true ? true : merged.internetFacing === false ? false : null,
    onlyCallsSmsMfa: merged.onlyCallsSmsMfa === true ? true : merged.onlyCallsSmsMfa === false ? false : null,
    connectedToScope: merged.connectedToScope === true ? true : merged.connectedToScope === false ? false : null,
    exclusionReason: text(merged.exclusionReason, '除外理由', { max: 2000 }),
    boundaryProtection: text(merged.boundaryProtection, '境界の保護策', { max: 2000 }),
    note: text(merged.note, '備考', { max: 2000 }),
    origin: oneOf(meta.origin ?? existing?.origin ?? 'user', ORIGINS, 'origin'),
    confirmed: confirmation(meta) ?? (meta.keepConfirmation ? existing?.confirmed ?? null : null),
    updatedAt: stamp(meta),
  };
  // What the assessment covers changes when an asset enters the scope, leaves it, or changes kind while in it.
  const inScope = (a) => a && a.scope !== 'out';
  if (existing ? existing.scope !== record.scope || (inScope(record) && existing.type !== record.type) : inScope(record)) markScopeChanged(ws, `asset:${record.id}`, meta);
  if (existing) ws.scope.assets[ws.scope.assets.indexOf(existing)] = record;
  else ws.scope.assets.push(record);
  ws.scope.confirmed = null;
  log(ws, meta, existing ? 'asset.update' : 'asset.add', record.id);
  return record;
}

export function confirmScope(ws, meta) {
  if (!meta.confirmed) throw new WorkspaceError('適用範囲の確認は、利用者が内容を確認した場合にだけ記録できます');
  ws.scope.confirmed = confirmation(meta);
  ws.scope.status = 'user_confirmed';
  log(ws, meta, 'scope.confirm');
  return ws;
}

// ---------------------------------------------------------------- facts and evidence

export function addFact(ws, fact, meta) {
  const origin = oneOf(meta.origin ?? 'user', ORIGINS, 'origin');
  const record = {
    id: nextId(ws.facts, 'F'),
    subject: text(fact.subject, '対象', { max: 300 }),
    name: text(fact.name, '事実の名称', { required: true, max: 300 }),
    value: text(fact.value === undefined || fact.value === null ? null : String(fact.value), '内容', { max: 5000 }),
    observedAt: text(fact.observedAt, '確認日', { max: 40 }),
    source: text(fact.source, '情報源', { max: 500 }),
    evidenceRefs: refs(ws.evidence, fact.evidenceRefs, 'evidence'),
    origin,
    confirmed: confirmation(meta),
    updatedAt: stamp(meta),
  };
  ws.facts.push(record);
  log(ws, meta, 'fact.add', record.id);
  return record;
}

/** Changing a fact marks everything that relied on it for re-checking. */
export function updateFact(ws, id, changes, meta) {
  const fact = ws.facts.find((f) => f.id === id);
  if (!fact) throw new WorkspaceError(`事実 ${id} はありません`);
  const before = JSON.stringify([fact.value, fact.observedAt, fact.subject]);
  if ('value' in changes) fact.value = text(changes.value === null ? null : String(changes.value), '内容', { max: 5000 });
  if ('observedAt' in changes) fact.observedAt = text(changes.observedAt, '確認日', { max: 40 });
  if ('subject' in changes) fact.subject = text(changes.subject, '対象', { max: 300 });
  if ('source' in changes) fact.source = text(changes.source, '情報源', { max: 500 });
  fact.origin = oneOf(meta.origin ?? fact.origin, ORIGINS, 'origin');
  const changed = before !== JSON.stringify([fact.value, fact.observedAt, fact.subject]);
  fact.confirmed = confirmation(meta) ?? (changed ? null : fact.confirmed);
  fact.updatedAt = stamp(meta);
  const affected = [];
  if (changed) {
    for (const [rowKey, row] of Object.entries(ws.rows)) {
      for (const part of ['result', 'answer']) {
        if (row[part]?.factRefs?.includes(id)) {
          row[part].stale = { reason: 'fact-changed', fact: id, since: stamp(meta) };
          affected.push(`${rowKey}:${part}`);
        }
      }
    }
  }
  log(ws, meta, 'fact.update', id);
  return { fact, affected };
}

export function addEvidence(ws, evidence, meta) {
  const record = {
    id: nextId(ws.evidence, 'EV'),
    title: text(evidence.title, '名称', { required: true, max: 500 }),
    type: oneOf(evidence.type, EVIDENCE_TYPES, '証跡の種別'),
    // Where the item can be found. Metadata only: the item itself is not copied.
    locator: text(evidence.locator, '所在', { max: 1000 }),
    date: text(evidence.date, '日付', { max: 40 }),
    version: text(evidence.version, '版', { max: 100 }),
    scope: text(evidence.scope, '対象範囲', { max: 1000 }),
    verification: oneOf(evidence.verification ?? 'user_reported', EVIDENCE_VERIFICATION, '確認の程度'),
    documentId: evidence.documentId ? (ws.documents.find((d) => d.id === evidence.documentId)?.id ?? fail(`文書 ${evidence.documentId} はありません`)) : null,
    sha256: text(evidence.sha256, 'SHA-256', { max: 64 }),
    origin: oneOf(meta.origin ?? 'user', ORIGINS, 'origin'),
    confirmed: confirmation(meta),
    updatedAt: stamp(meta),
  };
  ws.evidence.push(record);
  log(ws, meta, 'evidence.add', record.id);
  return record;
}

const fail = (message) => {
  throw new WorkspaceError(message);
};
function refs(list, ids, name) {
  const out = [...new Set(ids ?? [])];
  for (const id of out) if (!list.some((item) => item.id === id)) throw new WorkspaceError(`${name} ${id} はありません`);
  return out;
}

// ---------------------------------------------------------------- per criterion and per row

const rowOf = (snapshot, rowKey) => snapshot.rows.find((r) => r.rowKey === rowKey) ?? fail(`不明な行: ${rowKey}（例: ${snapshot.rows[0].rowKey}）`);
const criterionOf = (snapshot, id) => snapshot.criteria.find((c) => c.criterionId === id) ?? fail(`不明な評価基準: ${id}`);

export function setApplicability(ws, snapshot, criterionId, { applicability, reason }, meta) {
  assertPinned(ws, snapshot);
  const criterion = criterionOf(snapshot, criterionId);
  oneOf(applicability, APPLICABILITY, '適用区分');
  const origin = oneOf(meta.origin ?? 'user', ORIGINS, 'origin');
  const why = text(reason, '対象外とする理由', { max: 2000 });
  if (applicability === 'excluded_confirmed') {
    if (!meta.confirmed) throw new WorkspaceError('対象外の確定は、利用者が内容を確認した場合にだけ記録できます（提案の段階では exclusion_candidate を使用してください）');
    if (origin === 'ai') throw new WorkspaceError('AI の提案をそのまま対象外として確定することはできません');
    if (!why) throw new WorkspaceError('対象外とする理由を指定してください');
  }
  if (applicability === 'exclusion_candidate' && !why) throw new WorkspaceError('対象外の候補とする理由を指定してください');
  ws.criteria[criterionId] = {
    applicability,
    reason: applicability === 'exclusion_candidate' || applicability === 'excluded_confirmed' ? why : null,
    // 「該当なし」の評価基準は、★3確認責任者が妥当と判断し理由を記録した場合に限り対象外にできる。
    needsExpertJudgement: criterion.exclusionConditionDefined === false && applicability !== 'applicable' && applicability !== 'unknown',
    origin,
    confirmed: confirmation(meta),
    updatedAt: stamp(meta),
  };
  log(ws, meta, 'criterion.applicability', criterionId);
  return ws.criteria[criterionId];
}

export function setResult(ws, snapshot, rowKey, { status, rationale, factRefs, evidenceRefs }, meta) {
  assertPinned(ws, snapshot);
  rowOf(snapshot, rowKey);
  oneOf(status, RESULT_STATUSES, '評価の状態');
  const origin = oneOf(meta.origin ?? 'user', ORIGINS, 'origin');
  const confirmedStatus = /_user_confirmed$/.test(status);
  if (confirmedStatus && !meta.confirmed) throw new WorkspaceError('確認済みの結果は、利用者が内容を確認した場合にだけ記録できます（提案の段階では *_candidate を使用してください）');
  if (confirmedStatus && origin === 'ai') throw new WorkspaceError('AI の提案をそのまま確認済みの結果にすることはできません');
  const row = (ws.rows[rowKey] ??= {});
  row.result = {
    status,
    rationale: text(rationale, '判断の根拠', { max: 5000 }),
    factRefs: refs(ws.facts, factRefs, 'fact'),
    evidenceRefs: refs(ws.evidence, evidenceRefs, 'evidence'),
    origin,
    confirmed: confirmedStatus ? confirmation(meta) : null,
    updatedAt: stamp(meta),
  };
  log(ws, meta, 'row.result', rowKey);
  return row.result;
}

export function setAnswer(ws, snapshot, rowKey, { text: value, factRefs, evidenceRefs }, meta) {
  assertPinned(ws, snapshot);
  const r = rowOf(snapshot, rowKey);
  if (!r.cells.answer) throw new WorkspaceError(`${rowKey} には質問事項がないため、回答はありません`);
  const row = (ws.rows[rowKey] ??= {});
  row.answer = {
    text: text(value, '回答', { required: true, max: 32000 }),
    factRefs: refs(ws.facts, factRefs, 'fact'),
    evidenceRefs: refs(ws.evidence, evidenceRefs, 'evidence'),
    origin: oneOf(meta.origin ?? 'user', ORIGINS, 'origin'),
    confirmed: confirmation(meta),
    updatedAt: stamp(meta),
  };
  log(ws, meta, 'row.answer', rowKey);
  return row.answer;
}

/** Record a person's confirmation of something that was proposed or imported. */
export function confirmItems(ws, snapshot, targets, meta) {
  if (!meta.confirmed) throw new WorkspaceError('確認を記録するには、利用者が内容を確認している必要があります');
  // "row:<key>" stands for what is recorded on that row: its result, and its answer if it has one.
  const expanded = targets.flatMap((t) => {
    const [kind, key] = t.split(':');
    if (kind !== 'row') return [t];
    const row = ws.rows[key];
    if (!row?.result && !row?.answer) throw new WorkspaceError(`${key} には確認する記録（評価結果・回答）がありません`);
    return [...(row.result ? [`result:${key}`] : []), ...(row.answer ? [`answer:${key}`] : [])];
  });
  const done = [];
  for (const target of expanded) {
    const [kind, key] = target.split(':');
    const c = confirmation(meta);
    if (kind === 'answer' && ws.rows[key]?.answer) ws.rows[key].answer.confirmed = c;
    else if (kind === 'result' && ws.rows[key]?.result) {
      const result = ws.rows[key].result;
      if (result.status === 'conform_candidate') result.status = 'conform_user_confirmed';
      else if (result.status === 'nonconform_candidate') result.status = 'nonconform_user_confirmed';
      else if (!/_user_confirmed$/.test(result.status)) throw new WorkspaceError(`${key}: 状態が ${result.status} の結果は確認できません（適合・不適合の候補を先に記録してください）`);
      result.confirmed = c;
      delete result.stale;
    } else if (kind === 'scope' && ws.scope.answers[key]) ws.scope.answers[key].confirmed = c;
    else if (kind === 'organization' && ws.organization[key]) ws.organization[key].confirmed = c;
    else if (kind === 'fact' && ws.facts.some((f) => f.id === key)) ws.facts.find((f) => f.id === key).confirmed = c;
    else if (kind === 'exclusion' && (ws.criteria[key]?.applicability === 'exclusion_candidate' || ws.criteria[key]?.stale)) {
      Object.assign(ws.criteria[key], { applicability: 'excluded_confirmed', confirmed: c });
      delete ws.criteria[key].stale;
    }
    else if (kind === 'answer' && snapshot.rows.some((r) => r.rowKey === key && !r.cells.answer)) throw new WorkspaceError(`${key} には質問事項がないため、回答はありません。result:${key} だけを確認してください（row:${key} と指定すれば、記録されているものだけを確認します）`);
    else if (kind === 'answer' && snapshot.rows.some((r) => r.rowKey === key)) throw new WorkspaceError(`${key} の回答はまだ記録されていません（row:${key} と指定すれば、記録されているものだけを確認します）`);
    else throw new WorkspaceError(`確認対象が見つかりません: ${target}（row:<行> / answer:<行> / result:<行> / scope:<質問> / organization:<項目> / fact:<ID> / exclusion:<評価基準>）`);
    if (kind === 'answer') delete ws.rows[key].answer.stale;
    done.push(target);
  }
  log(ws, meta, 'confirm', done.join(','));
  return done;
}

// ---------------------------------------------------------------- remediation, documents, exports

export function addTask(ws, snapshot, task, meta) {
  for (const key of task.rowKeys ?? []) rowOf(snapshot, key);
  for (const id of task.criterionIds ?? []) criterionOf(snapshot, id);
  const record = {
    id: nextId(ws.tasks, 'T'),
    rowKeys: [...new Set(task.rowKeys ?? [])],
    criterionIds: [...new Set(task.criterionIds ?? [])],
    finding: text(task.finding, '課題', { required: true, max: 2000 }),
    action: text(task.action, '対応内容', { required: true, max: 2000 }),
    // Owner and due date are recorded only when the user provides them. They are never invented.
    owner: text(task.owner, '担当者', { max: 200 }),
    due: text(task.due, '期限', { max: 40 }),
    status: oneOf(task.status ?? 'open', TASK_STATUSES, '状態'),
    origin: oneOf(meta.origin ?? 'user', ORIGINS, 'origin'),
    updatedAt: stamp(meta),
  };
  ws.tasks.push(record);
  log(ws, meta, 'task.add', record.id);
  return record;
}

export function updateTask(ws, id, changes, meta) {
  const task = ws.tasks.find((t) => t.id === id) ?? fail(`タスク ${id} はありません`);
  if ('status' in changes) task.status = oneOf(changes.status, TASK_STATUSES, '状態');
  if ('owner' in changes) task.owner = text(changes.owner, '担当者', { max: 200 });
  if ('due' in changes) task.due = text(changes.due, '期限', { max: 40 });
  if ('action' in changes) task.action = text(changes.action, '対応内容', { required: true, max: 2000 });
  if ('finding' in changes) task.finding = text(changes.finding, '課題', { required: true, max: 2000 });
  task.updatedAt = stamp(meta);
  // Finishing the work does not make a row conforming: the row has to be judged again.
  log(ws, meta, 'task.update', id);
  return task;
}

export function registerDocument(ws, doc, meta) {
  const record = { id: nextId(ws.documents, 'D'), type: text(doc.type, '種別', { required: true, max: 100 }), title: text(doc.title, '題名', { required: true, max: 300 }), status: oneOf(doc.status ?? 'draft', DOCUMENT_STATUSES, '状態'), version: text(doc.version, '版', { max: 40 }) ?? '0.1', path: text(doc.path, 'パス', { max: 500 }), relatedRequirements: [...(doc.relatedRequirements ?? [])], generated: Boolean(doc.generated), createdAt: stamp(meta) };
  ws.documents.push(record);
  log(ws, meta, 'document.register', record.id);
  return record;
}

export function registerExport(ws, record, meta) {
  const entry = { id: nextId(ws.exports, 'X'), ...record, at: stamp(meta) };
  ws.exports.push(entry);
  log(ws, meta, 'export', entry.id);
  return entry;
}

/**
 * Take entries read from an existing workbook into the workspace.
 * They arrive unconfirmed: what a file says is a claim until a person confirms it.
 */
export function importEntries(ws, snapshot, read, meta) {
  assertPinned(ws, snapshot);
  const m = { ...meta, origin: 'import', confirmed: false };
  const counts = { organization: 0, scope: 0, exclusions: 0, results: 0, answers: 0, skipped: [] };
  for (const f of snapshot.headerFields.filter((x) => x.group === 'organization' || x.group === 'reference')) {
    if (read.header[f.key]) {
      setOrganization(ws, { [f.key]: read.header[f.key].text }, m);
      counts.organization++;
    }
  }
  for (const q of snapshot.scopeQuestions) {
    const value = read.scope[q.key]?.text;
    if (!value) continue;
    if (q.options && !q.options.includes(value)) counts.skipped.push({ where: `scope:${q.key}`, reason: 'not-an-option' });
    else {
      setScopeAnswer(ws, snapshot, q.key, value, m);
      counts.scope++;
    }
  }
  const [conform, nonconform] = snapshot.values.result ?? [];
  for (const c of snapshot.criteria) {
    const entries = c.rowKeys.map((k) => read.rows[k]);
    if (entries.some((e) => e.excluded)) {
      const reason = entries.map((e) => e.exclusionReason?.text).find(Boolean) ?? null;
      if (reason) {
        setApplicability(ws, snapshot, c.criterionId, { applicability: 'exclusion_candidate', reason }, m);
        counts.exclusions++;
      } else counts.skipped.push({ where: `exclusion:${c.criterionId}`, reason: 'no-reason-given' });
    }
  }
  for (const r of snapshot.rows) {
    const e = read.rows[r.rowKey];
    if (e.result) {
      const status = e.result.text === conform ? 'conform_candidate' : e.result.text === nonconform ? 'nonconform_candidate' : null;
      if (status) {
        setResult(ws, snapshot, r.rowKey, { status }, m);
        counts.results++;
      } else counts.skipped.push({ where: `result:${r.rowKey}`, reason: 'not-an-option' });
    }
    if (e.answer && r.cells.answer) {
      setAnswer(ws, snapshot, r.rowKey, { text: e.answer.text }, m);
      counts.answers++;
    }
  }
  log(ws, meta, 'import.workbook', `${counts.results} results, ${counts.answers} answers`);
  return counts;
}
