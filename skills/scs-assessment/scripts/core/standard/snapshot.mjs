// A "standard snapshot" is the normalised form of the official documents a
// user imported: criteria, conditions, questions, the workbook mapping and
// page locators, all tied to the hashes of the files they came from.
//
// A workspace pins one snapshot. Nothing in an assessment is ever reinterpreted
// against a different snapshot without an explicit, reported update.

import { sha256Text } from '../hash.mjs';
import { makeAddress } from '../xlsx/xml.mjs';
import { describeMapping, inputCells } from './template.mjs';
import { KNOWN_DOCUMENTS, KNOWN_TEMPLATES, LOCATORS } from './known.mjs';

export const SNAPSHOT_SCHEMA_VERSION = 1;

const squash = (s) => String(s ?? '').replace(/[\s　]+/g, '');

/** Which registered official document has this hash, if any. */
export function identifyDocument(sha256) {
  return KNOWN_DOCUMENTS.find((d) => d.sha256 === sha256) ?? null;
}

/** Guess the document a file is meant to be from its name, to give a useful message when the hash is unknown. */
export function guessDocumentId(fileName) {
  const m = /SCS-?(400|410AP|410|620)/i.exec(String(fileName));
  return m ? `SCS-${m[1].toUpperCase()}` : null;
}

/**
 * Is this the layout the tool was verified against?
 * "verified": same official content (fingerprint) and the parser found everything where the pinned mapping says.
 */
export function verifyTemplate(template, knownTemplates = KNOWN_TEMPLATES) {
  const known = knownTemplates.find((k) => k.fingerprint === template.fingerprint);
  if (!known) return { status: 'unverified', reason: 'unknown-fingerprint', known: null };
  const same = JSON.stringify(describeMapping(template)) === JSON.stringify(known.mapping);
  if (!same) return { status: 'unverified', reason: 'mapping-differs-from-pinned', known };
  if (template.issues.length) return { status: 'unverified', reason: 'parser-issues', known };
  return { status: 'verified', reason: null, known };
}

function crossCheckCriteria(template, criteria) {
  const out = { performed: Boolean(criteria), missingInTemplate: [], missingInCriteria: [], textDiffers: [] };
  if (!criteria) return out;
  const loose = (s) => squash(s).replace(/[（(]/g, '(').replace(/[）)]/g, ')').replace(/[・•]/g, '');
  const inTemplate = new Map();
  for (const r of template.star3.rows) if (!inTemplate.has(r.criterionId)) inTemplate.set(r.criterionId, r);
  const star3 = criteria.criteria.filter((c) => c.level === '★3');
  for (const c of star3) {
    const row = inTemplate.get(c.criterionId);
    if (!row) out.missingInTemplate.push(c.criterionId);
    else if (loose(row.criterionText) !== loose(c.text)) out.textDiffers.push(c.criterionId);
  }
  for (const id of inTemplate.keys()) if (!star3.some((c) => c.criterionId === id)) out.missingInCriteria.push(id);
  return out;
}

/**
 * @param {object} input
 * @param input.template   parseAssessmentTemplate() of the user's SCS-410AP file
 * @param [input.criteria] parseCriteriaWorkbook() of the user's SCS-400 file
 * @param input.sources    [{ documentId, fileName, sha256, bytes }] every file imported
 */
export async function buildSnapshot({ template, criteria = null, sources, knownTemplates = KNOWN_TEMPLATES }) {
  // knownTemplates is replaced only by the test suite, to exercise the verified path with a synthetic workbook.
  const verification = verifyTemplate(template, knownTemplates);
  const crossCheck = crossCheckCriteria(template, criteria);
  const sourceOf = (id) => sources.find((s) => s.documentId === id) ?? null;
  const documentStatus = (id) => {
    const s = sourceOf(id);
    if (!s) return 'not-imported';
    return identifyDocument(s.sha256)?.id === id ? 'verified' : 'unknown-version';
  };

  const locatorStatus = {
    'SCS-410': sourceOf('SCS-410') ? (sourceOf('SCS-410').sha256 === LOCATORS.scs410.sha256 ? 'verified' : 'unknown-version') : 'not-imported',
    'SCS-620': sourceOf('SCS-620') ? (sourceOf('SCS-620').sha256 === LOCATORS.scs620.sha256 ? 'verified' : 'unknown-version') : 'not-imported',
  };

  const criteriaById = new Map();
  for (const row of template.star3.rows) {
    if (!criteriaById.has(row.criterionId)) {
      const p410 = LOCATORS.scs410.criteria[row.criterionId] ?? null;
      const p620 = LOCATORS.scs620.criteria[row.criterionId] ?? null;
      criteriaById.set(row.criterionId, {
        criterionId: row.criterionId,
        requirementId: row.requirementId,
        requirementName: row.requirementName,
        requirementText: row.requirementText,
        majorNo: row.majorNo,
        major: row.major,
        middleNo: row.middleNo,
        middle: row.middle,
        level: row.level,
        text: row.criterionText,
        csfFunction: row.csfFunction,
        rowKeys: [],
        // Page references are valid for the document versions named in locatorVersions.
        guidePage: p410 ? p410[0] : null,
        exclusionConditionDefined: p410 ? p410[1] === 1 : null,
        handbookPages: p620 ? { listed: p620[0], explained: p620[1] } : null,
        sourceRef: { document: 'SCS-410AP', sheet: template.sheets.star3, cell: makeAddress(template.star3.columns.criterionId, row.row) },
      });
    }
    criteriaById.get(row.criterionId).rowKeys.push(row.rowKey);
  }

  const rows = template.star3.rows.map((r) => ({
    rowKey: r.rowKey,
    row: r.row,
    criterionId: r.criterionId,
    conditionNo: r.conditionNo,
    methodNo: r.methodNo,
    conditionText: r.conditionText,
    methodText: r.methodText,
    questionText: r.questionText,
    cells: { excluded: r.cells.excluded, exclusionReason: r.cells.exclusionReason, result: r.cells.result, answer: r.cells.answer },
  }));

  const requirements = [];
  for (const c of criteriaById.values()) {
    let r = requirements.find((x) => x.requirementId === c.requirementId);
    if (!r) requirements.push((r = { requirementId: c.requirementId, name: c.requirementName, text: c.requirementText, majorNo: c.majorNo, major: c.major, middleNo: c.middleNo, middle: c.middle, criterionIds: [] }));
    r.criterionIds.push(c.criterionId);
  }

  const sourceList = sources.map((s) => {
    const known = identifyDocument(s.sha256);
    return { documentId: s.documentId, fileName: s.fileName, sha256: s.sha256, bytes: s.bytes, version: known?.version ?? null, status: known && known.id === s.documentId ? 'verified' : 'unknown-version' };
  });
  const identity = JSON.stringify({ v: SNAPSHOT_SCHEMA_VERSION, fingerprint: template.fingerprint, sources: sourceList.map((s) => [s.documentId, s.sha256]).sort() });
  const snapshotId = (await sha256Text(identity)).slice(0, 16);

  const status = {
    template: verification.status,
    templateReason: verification.reason,
    templateVersion: verification.known?.version ?? null,
    criteria: !criteria ? 'not-imported' : documentStatus('SCS-400') !== 'verified' ? 'unknown-version' : crossCheck.missingInTemplate.length || crossCheck.missingInCriteria.length ? 'mismatch' : 'verified',
    guide: locatorStatus['SCS-410'],
    handbook: locatorStatus['SCS-620'],
  };

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    snapshotId,
    sources: sourceList,
    status,
    // Filling the official workbook is only allowed on a layout that was verified cell by cell.
    officialExportAllowed: verification.status === 'verified',
    counts: { ...template.counts },
    sheets: template.sheets,
    templateFingerprint: template.fingerprint,
    values: { result: template.star3.values.result, excluded: template.star3.values.excluded },
    scopeQuestions: template.scope.questions,
    headerFields: template.star3.headerFields,
    requirements,
    criteria: [...criteriaById.values()],
    rows,
    inputCells: [...inputCells(template).values()],
    official: template.official,
    locatorVersions: { 'SCS-410': { version: LOCATORS.scs410.version, sha256: LOCATORS.scs410.sha256, sections: LOCATORS.scs410.sections }, 'SCS-620': { version: LOCATORS.scs620.version, sha256: LOCATORS.scs620.sha256, sections: LOCATORS.scs620.sections } },
    crossCheck,
  };
}

/** A citation for one criterion, in Japanese, pointing into the user's own copies of the documents. */
export function citeCriterion(snapshot, criterionId) {
  const c = snapshot.criteria.find((x) => x.criterionId === criterionId);
  if (!c) return null;
  const parts = [`SCS-410AP「${snapshot.sheets.star3}」評価基準No.${criterionId}`];
  if (c.guidePage) parts.push(`SCS-410 v${snapshot.locatorVersions['SCS-410'].version} 別紙 p.${c.guidePage}`);
  const pages = c.handbookPages ? [c.handbookPages.listed, ...c.handbookPages.explained].filter(Boolean) : [];
  if (pages.length) parts.push(`SCS-620 v${snapshot.locatorVersions['SCS-620'].version} p.${[...new Set(pages)].join(', ')}`);
  return parts.join(' / ');
}

/**
 * What changed between two snapshots, for an explicit update of a workspace.
 * Compares meaning-bearing text per row and per scope question.
 */
export function diffSnapshots(before, after) {
  const key = (r) => squash(`${r.conditionText}|${r.methodText}|${r.questionText ?? ''}`);
  const criterionText = (s) => new Map(s.criteria.map((c) => [c.criterionId, squash(c.text)]));
  const a = new Map(before.rows.map((r) => [r.rowKey, r]));
  const b = new Map(after.rows.map((r) => [r.rowKey, r]));
  const ca = criterionText(before);
  const cb = criterionText(after);
  const changedRows = [...b.keys()].filter((k) => a.has(k) && (key(a.get(k)) !== key(b.get(k)) || ca.get(a.get(k).criterionId) !== cb.get(b.get(k).criterionId)));
  const sa = new Map(before.scopeQuestions.map((q) => [q.key, squash(q.question)]));
  const sb = new Map(after.scopeQuestions.map((q) => [q.key, squash(q.question)]));
  return {
    sameTemplate: before.templateFingerprint === after.templateFingerprint,
    addedRows: [...b.keys()].filter((k) => !a.has(k)),
    removedRows: [...a.keys()].filter((k) => !b.has(k)),
    changedRows,
    movedRows: [...b.keys()].filter((k) => a.has(k) && a.get(k).row !== b.get(k).row),
    addedScopeQuestions: [...sb.keys()].filter((k) => !sa.has(k)),
    removedScopeQuestions: [...sa.keys()].filter((k) => !sb.has(k)),
    changedScopeQuestions: [...sb.keys()].filter((k) => sa.has(k) && sa.get(k) !== sb.get(k)),
  };
}
