// Reads SCS-400 (★3・★4 要求事項・評価基準): the list of requirements and criteria.
//
// Columns are found by their header labels, never by fixed positions, and the
// parser refuses a sheet whose headers it does not recognise. Counts are
// reported, not assumed.

import { makeAddress, parseRange } from '../xlsx/xml.mjs';

export class StandardError extends Error {}

export const CRITERION_ID = /^\d+-\d+-\d+-\d+$/;
export const REQUIREMENT_ID = /^\d+-\d+-\d+$/;

const HEADERS = {
  majorNo: '大分類No.',
  major: '大分類',
  middleNo: '中分類No.',
  middle: '中分類',
  requirementId: '要求事項No.',
  star3: '★3',
  star4: '★4',
  requirementName: '要求事項名',
  requirement: '要求事項',
  level: '★3/★4',
  criterionId: '評価基準No.',
  criterion: '評価基準',
  csf: 'NIST CSFにおける機能',
};

export const cleanLabel = (value) => String(value ?? '').replace(/\r/g, '').trim();
const str = (value) => (value === null || value === undefined ? '' : String(value).trim());

/** Find the row whose cells contain all the given labels. Returns { row, columns: Map<label, column> } or null. */
export function findHeaderRow(sheet, labels, { maxRow = 40, match = (cell, label) => cleanLabel(cell) === label } = {}) {
  const dim = sheet.dimension ? parseRange(sheet.dimension) : { left: 1, right: 30, top: 1, bottom: maxRow };
  for (let row = 1; row <= Math.min(maxRow, dim.bottom); row++) {
    const columns = new Map();
    for (let column = dim.left; column <= dim.right; column++) {
      const value = sheet.cell(makeAddress(column, row))?.value;
      if (value === null || value === undefined) continue;
      for (const label of labels) if (!columns.has(label) && match(value, label)) columns.set(label, column);
    }
    if (labels.every((l) => columns.has(l))) return { row, columns };
  }
  return null;
}

/**
 * @param workbook result of openWorkbook() for SCS-400
 * @returns {{sheet, title, version, date, headerRow, criteria, requirements, issues}}
 */
export function parseCriteriaWorkbook(workbook) {
  let found = null;
  for (const info of workbook.sheets) {
    const sheet = workbook.sheet(info.index);
    const header = findHeaderRow(sheet, Object.values(HEADERS));
    if (header) {
      found = { sheet, header };
      break;
    }
  }
  if (!found) throw new StandardError('SCS-400 の様式を認識できません（「要求事項No.」「評価基準No.」などの見出し行が見つかりません）。IPA の公式ファイルか確認してください。');
  const { sheet, header } = found;
  const col = Object.fromEntries(Object.entries(HEADERS).map(([key, label]) => [key, header.columns.get(label)]));
  const at = (key, row) => sheet.cell(makeAddress(col[key], row))?.value ?? null;
  const bottom = sheet.dimension ? parseRange(sheet.dimension).bottom : header.row + 2000;

  const criteria = [];
  const issues = [];
  const seen = new Set();
  for (let row = header.row + 1; row <= bottom; row++) {
    const id = str(at('criterionId', row));
    if (!CRITERION_ID.test(id)) continue;
    const requirementId = str(at('requirementId', row));
    const level = str(at('level', row));
    if (seen.has(id)) issues.push({ kind: 'duplicate-criterion', id, cell: makeAddress(col.criterionId, row) });
    seen.add(id);
    if (!id.startsWith(`${requirementId}-`)) issues.push({ kind: 'criterion-outside-requirement', id, requirementId, cell: makeAddress(col.criterionId, row) });
    if (level !== '★3' && level !== '★4') issues.push({ kind: 'unknown-level', id, value: level, cell: makeAddress(col.level, row) });
    criteria.push({
      criterionId: id,
      requirementId,
      level,
      text: str(at('criterion', row)),
      csfFunction: str(at('csf', row)),
      majorNo: str(at('majorNo', row)),
      major: str(at('major', row)),
      middleNo: str(at('middleNo', row)),
      middle: str(at('middle', row)),
      requirementName: str(at('requirementName', row)),
      requirementText: str(at('requirement', row)),
      // The ★3 and ★4 columns are marked per criterion row: a ★4-only criterion under a ★3 requirement has "-" for ★3.
      star3: str(at('star3', row)) === '○',
      star4: str(at('star4', row)) === '○',
      sourceRef: { document: 'SCS-400', sheet: sheet.name, cell: makeAddress(col.criterionId, row) },
    });
  }
  if (criteria.length === 0) throw new StandardError('SCS-400 に評価基準の行が見つかりません。');

  const requirements = [];
  const byRequirement = new Map();
  for (const c of criteria) {
    if (!byRequirement.has(c.requirementId)) {
      const r = { requirementId: c.requirementId, name: c.requirementName, text: c.requirementText, majorNo: c.majorNo, major: c.major, middleNo: c.middleNo, middle: c.middle, star3: false, star4: false, criterionIds: [] };
      byRequirement.set(c.requirementId, r);
      requirements.push(r);
    }
    const r = byRequirement.get(c.requirementId);
    r.criterionIds.push(c.criterionId);
    r.star3 ||= c.star3;
    r.star4 ||= c.star4;
    // The level column and the ★3/★4 marks say the same thing in two ways; they must agree.
    if ((c.level === '★3') !== c.star3) issues.push({ kind: 'level-and-star3-mark-disagree', id: c.criterionId });
    if (!c.star4) issues.push({ kind: 'criterion-not-marked-for-star4', id: c.criterionId });
  }

  const title = str(sheet.cell('A1')?.value);
  const version = /Ver\.?\s*([\d.]+)/i.exec(title)?.[1] ?? null;
  const date = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(title);
  return {
    sheet: sheet.name,
    title,
    version,
    date: date ? `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}` : null,
    headerRow: header.row,
    criteria,
    requirements,
    issues,
  };
}
