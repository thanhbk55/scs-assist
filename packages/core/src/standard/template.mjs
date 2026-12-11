// Reads SCS-410AP (アセスメントシート): the official self-assessment workbook.
//
// Produces the mapping the rest of the tool relies on:
//   - scope questions and their answer cells
//   - one row per conformance condition (適合基準) with its question and the
//     cells the organisation fills in
//   - header fields, classified by who is allowed to fill them
//   - the "official content": every locked cell and every validation rule
//
// Everything is located by label, and the parser stops with an error when a
// label is missing, so a changed layout is noticed instead of being guessed at.

import { makeAddress, parseRange } from '../xlsx/xml.mjs';
import { sha256Text } from '../hash.mjs';
import { CRITERION_ID, StandardError, cleanLabel } from './criteria.mjs';

const firstLine = (value) => cleanLabel(value).split('\n')[0].trim();
const str = (value) => (value === null || value === undefined ? '' : String(value).replace(/\r/g, '').trim());
const exact = (label) => (v) => cleanLabel(v) === label;
const starts = (label, not) => (v) => firstLine(v).startsWith(label) && !(not && firstLine(v).startsWith(not));

const ROW_COLUMNS = {
  majorNo: exact('大分類No.'),
  major: exact('大分類'),
  middleNo: exact('中分類No.'),
  middle: exact('中分類'),
  requirementId: exact('要求事項No.'),
  requirementName: exact('要求事項名'),
  requirement: exact('要求事項'),
  level: exact('★3/★4'),
  criterionId: exact('評価基準No.'),
  criterion: exact('評価基準'),
  csf: exact('NIST CSFにおける機能'),
  excluded: starts('対象外', '対象外とする理由'),
  exclusionReason: starts('対象外とする理由'),
  condition: starts('適合基準'),
  method: starts('自己評価方法'),
  result: starts('自己評価結果'),
  question: exact('質問事項'),
  answer: exact('回答欄'),
};

const SCOPE_COLUMNS = { no: exact('No.'), question: exact('質問'), note: exact('補足事項'), answer: exact('回答欄') };

// Fields above the table. "group" says who fills the field in:
//   organization  the organisation, as part of the self-assessment
//   reference     the organisation: versions of the documents it used
//   expert        the ★3確認責任者 only. Never written by this tool.
//   declaration   the declaring officer only. Never written by this tool.
const HEADER_FIELDS = [
  { key: 'orgName', group: 'organization', match: exact('登録組織の名称') },
  { key: 'orgAddress', group: 'organization', match: exact('登録組織の住所') },
  { key: 'unit', group: 'organization', match: exact('取得単位') },
  { key: 'scope', group: 'organization', match: exact('適用範囲') },
  { key: 'expertStatement', group: 'expert', match: starts('上記の取得単位及び適用範囲において') },
  { key: 'expertName', group: 'expert', match: starts('★3確認責任者の氏名') },
  { key: 'expertId', group: 'expert', match: exact('セキュリティ専門家ID') },
  { key: 'confirmedOn', group: 'expert', match: exact('確認日') },
  { key: 'declarationStatement', group: 'declaration', match: starts('上記の取得単位及び適用範囲は') },
  { key: 'criteriaVersion', group: 'reference', match: exact('参照した要求事項・評価基準のバージョン') },
  { key: 'guideVersion', group: 'reference', match: exact('参照した自己評価等ガイドのバージョン') },
  { key: 'declarantName', group: 'declaration', match: starts('宣言者の役職・氏名') },
  { key: 'declaredOn', group: 'declaration', match: exact('宣言日') },
];
const SECTION_LABEL = /^[1-9]\.\S/; // "1.登録組織に関する情報" and the like

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

function locateColumns(sheet, spec, maxRow = 60) {
  const dim = sheet.dimension ? parseRange(sheet.dimension) : { left: 1, right: 30, bottom: maxRow };
  for (let row = 1; row <= Math.min(maxRow, dim.bottom); row++) {
    const columns = {};
    for (let column = dim.left; column <= dim.right; column++) {
      const value = sheet.cell(makeAddress(column, row))?.value;
      if (typeof value !== 'string') continue;
      for (const [key, test] of Object.entries(spec)) if (columns[key] === undefined && test(value)) columns[key] = column;
    }
    const missing = Object.keys(spec).filter((k) => columns[k] === undefined);
    if (missing.length === 0) return { row, columns };
  }
  return null;
}

/** Every locked cell that has content, plus the validation rules: what the publisher wrote. */
function officialContent(sheet) {
  const cells = [];
  for (const cell of sheet.cells.values()) {
    if (!sheet.isLocked(cell.address)) continue;
    if (cell.formula) cells.push([cell.address, `=${cell.formula}`]);
    else if (cell.value !== null) cells.push([cell.address, cell.value]);
  }
  cells.sort((a, b) => {
    const x = /([A-Z]+)(\d+)/.exec(a[0]);
    const y = /([A-Z]+)(\d+)/.exec(b[0]);
    return Number(x[2]) - Number(y[2]) || x[1].length - y[1].length || (x[1] < y[1] ? -1 : 1);
  });
  const validations = sheet.validations.map((v) => [v.sqref.join(' '), v.type, v.formula1 ?? '']).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return { name: sheet.name, cells, validations };
}

function parseScopeSheet(sheet) {
  const header = locateColumns(sheet, SCOPE_COLUMNS, 20);
  if (!header) throw new StandardError(`シート「${sheet.name}」の見出し（No.／質問／補足事項／回答欄）が見つかりません。`);
  const { columns } = header;
  const bottom = sheet.dimension ? parseRange(sheet.dimension).bottom : header.row + 200;
  const questions = [];
  for (let row = header.row + 1; row <= bottom; row++) {
    const no = str(sheet.cell(makeAddress(columns.no, row))?.value);
    if (!/^\d+(-\d+)?\.$/.test(no)) continue;
    const question = str(sheet.cell(makeAddress(columns.question, row))?.value);
    const answerCell = makeAddress(columns.answer, row);
    const condition = /^[(（]質問No\.(\d+(?:-\d+)?)で([a-z])\.を選択した場合のみ[)）]/.exec(question);
    const validation = sheet.validationFor(answerCell);
    questions.push({
      key: `S${no.slice(0, -1)}`,
      // "1-1." in the sheet; kept without the trailing dot for messages (質問No.1-1).
      no: no.slice(0, -1),
      question,
      note: str(sheet.cell(makeAddress(columns.note, row))?.value),
      answerCell,
      options: validation?.values ?? null,
      onlyIf: condition ? { question: `S${condition[1]}`, option: condition[2] } : null,
      sourceRef: { document: 'SCS-410AP', sheet: sheet.name, cell: makeAddress(columns.question, row) },
    });
  }
  if (questions.length === 0) throw new StandardError(`シート「${sheet.name}」に質問の行が見つかりません。`);
  return { sheet: sheet.name, headerRow: header.row, columns, questions };
}

function parseAssessmentSheet(sheet) {
  const header = locateColumns(sheet, ROW_COLUMNS);
  if (!header) throw new StandardError(`シート「${sheet.name}」の見出し行（評価基準No.／適合基準／自己評価結果／質問事項／回答欄 など）が見つかりません。`);
  const { columns } = header;
  const at = (key, row) => sheet.cell(makeAddress(columns[key], row))?.value ?? null;
  const bottom = sheet.dimension ? parseRange(sheet.dimension).bottom : header.row + 2000;

  const rows = [];
  const issues = [];
  const perCriterion = new Map();
  const keys = new Set();
  for (let row = header.row + 1; row <= bottom; row++) {
    const criterionId = str(at('criterionId', row));
    if (!CRITERION_ID.test(criterionId)) continue;
    const condition = str(at('condition', row));
    const index = (perCriterion.get(criterionId) ?? 0) + 1;
    perCriterion.set(criterionId, index);
    const method = str(at('method', row));
    // One condition can occupy several rows (one per self-assessment method and question),
    // so the condition number comes from its own leading mark, not from the row position.
    const conditionNo = CIRCLED.indexOf(condition[0]) + 1;
    const methodNo = CIRCLED.indexOf(method[0]) + 1 || null;
    const previous = rows.at(-1)?.criterionId === criterionId ? rows.at(-1).conditionNo : 0;
    if (!condition) issues.push({ kind: 'row-without-condition', criterionId, cell: makeAddress(columns.condition, row) });
    else if (conditionNo === 0) issues.push({ kind: 'condition-without-number', criterionId, cell: makeAddress(columns.condition, row) });
    else if (conditionNo !== previous && conditionNo !== previous + 1) issues.push({ kind: 'condition-number-out-of-sequence', criterionId, previous, found: conditionNo, cell: makeAddress(columns.condition, row) });
    // Criterion number, a dot, the row's position within the criterion: "4-1-3-2.2".
    // No "#" or other character a shell or a command checker treats specially, so the key can be typed bare.
    let rowKey = `${criterionId}.${index}`;
    if (keys.has(rowKey)) {
      issues.push({ kind: 'duplicate-row-key', rowKey });
      rowKey = `${rowKey}@${row}`;
    }
    keys.add(rowKey);
    const question = str(at('question', row));
    rows.push({
      rowKey,
      row,
      criterionId,
      rowIndex: index,
      conditionNo: conditionNo || index,
      methodNo,
      requirementId: str(at('requirementId', row)),
      requirementName: str(at('requirementName', row)),
      requirementText: str(at('requirement', row)),
      majorNo: str(at('majorNo', row)),
      major: str(at('major', row)),
      middleNo: str(at('middleNo', row)),
      middle: str(at('middle', row)),
      level: str(at('level', row)),
      criterionText: str(at('criterion', row)),
      csfFunction: str(at('csf', row)),
      conditionText: condition,
      methodText: method,
      questionText: question || null,
      cells: {
        excluded: makeAddress(columns.excluded, row),
        exclusionReason: makeAddress(columns.exclusionReason, row),
        result: makeAddress(columns.result, row),
        // Rows without a question have no answer to give (their cells are greyed out in the official example).
        answer: question ? makeAddress(columns.answer, row) : null,
        answerColumnCell: makeAddress(columns.answer, row),
      },
    });
  }
  if (rows.length === 0) throw new StandardError(`シート「${sheet.name}」に評価基準の行が見つかりません。`);

  const sample = rows[0];
  const values = {
    result: sheet.validationFor(sample.cells.result)?.values ?? null,
    excluded: sheet.validationFor(sample.cells.excluded)?.values ?? null,
  };
  for (const r of rows) {
    for (const key of ['excluded', 'exclusionReason', 'result', 'answerColumnCell']) {
      if (sheet.isLocked(r.cells[key])) issues.push({ kind: 'input-cell-is-locked', cell: r.cells[key], rowKey: r.rowKey });
    }
    const v = sheet.validationFor(r.cells.result)?.values;
    if (JSON.stringify(v ?? null) !== JSON.stringify(values.result)) issues.push({ kind: 'result-validation-differs', cell: r.cells.result });
  }

  const headerFields = [];
  const unknownHeaderLabels = [];
  const dim = sheet.dimension ? parseRange(sheet.dimension) : { left: 1, right: 30 };
  for (let row = 1; row < header.row; row++) {
    for (let column = dim.left; column <= dim.right; column++) {
      const cell = sheet.cell(makeAddress(column, row));
      if (!cell || typeof cell.value !== 'string' || cell.formula || !sheet.isLocked(cell.address)) continue;
      const field = HEADER_FIELDS.find((f) => f.match(cell.value));
      if (!field) {
        if (!SECTION_LABEL.test(firstLine(cell.value))) unknownHeaderLabels.push({ cell: cell.address, label: firstLine(cell.value).slice(0, 40) });
        continue;
      }
      const valueCell = makeAddress(column + 1, row);
      if (sheet.isLocked(valueCell)) issues.push({ kind: 'header-value-cell-is-locked', cell: valueCell, key: field.key });
      headerFields.push({ key: field.key, group: field.group, label: str(cell.value), labelCell: cell.address, cell: valueCell, options: sheet.validationFor(valueCell)?.values ?? null });
    }
  }
  const missingFields = HEADER_FIELDS.filter((f) => !headerFields.some((h) => h.key === f.key)).map((f) => f.key);
  if (missingFields.length) issues.push({ kind: 'header-fields-not-found', keys: missingFields });
  if (unknownHeaderLabels.length) issues.push({ kind: 'unknown-header-labels', labels: unknownHeaderLabels });

  return { sheet: sheet.name, headerRow: header.row, columns, firstRow: rows[0].row, lastRow: rows.at(-1).row, rows, headerFields, values, issues };
}

/**
 * @param workbook result of openWorkbook() for SCS-410AP (blank or filled in)
 */
export async function parseAssessmentTemplate(workbook) {
  const role = (pattern) => workbook.sheets.find((s) => pattern.test(s.name));
  const scopeInfo = role(/適用範囲/);
  const star3Info = role(/★3用/);
  const star4Info = role(/★4用/);
  if (!scopeInfo || !star3Info) {
    throw new StandardError(`アセスメントシートの様式を認識できません（シート名: ${workbook.sheets.map((s) => s.name).join('、')}）。IPA の SCS-410AP か確認してください。`);
  }
  const scopeSheet = workbook.sheet(scopeInfo.index);
  const star3Sheet = workbook.sheet(star3Info.index);
  const scope = parseScopeSheet(scopeSheet);
  const star3 = parseAssessmentSheet(star3Sheet);

  const official = { v: 1, sheets: [officialContent(scopeSheet), officialContent(star3Sheet)] };
  if (star4Info) official.sheets.push(officialContent(workbook.sheet(star4Info.index)));
  const fingerprint = await sha256Text(JSON.stringify(official));

  const criterionIds = [...new Set(star3.rows.map((r) => r.criterionId))];
  return {
    sheets: { scope: scopeInfo.name, star3: star3Info.name, star4: star4Info?.name ?? null },
    scope,
    star3,
    official,
    fingerprint,
    counts: {
      requirements: new Set(star3.rows.map((r) => r.requirementId)).size,
      criteria: criterionIds.length,
      rows: star3.rows.length,
      conditions: new Set(star3.rows.map((r) => `${r.criterionId}#${r.conditionNo}`)).size,
      questions: star3.rows.filter((r) => r.questionText).length,
      scopeQuestions: scope.questions.length,
      headerFields: star3.headerFields.length,
    },
    externalLinks: workbook.externalLinks,
    issues: star3.issues,
  };
}

/** Compact, comparable description of where things are: used to pin a verified template version. */
export function describeMapping(template) {
  const letters = (columns) => Object.fromEntries(Object.entries(columns).map(([k, c]) => [k, makeAddress(c, 1).replace(/\d+$/, '')]));
  return {
    sheets: template.sheets,
    scope: { headerRow: template.scope.headerRow, columns: letters(template.scope.columns), answerCells: template.scope.questions.map((q) => q.answerCell), keys: template.scope.questions.map((q) => q.key) },
    star3: {
      headerRow: template.star3.headerRow,
      firstRow: template.star3.firstRow,
      lastRow: template.star3.lastRow,
      columns: letters(template.star3.columns),
      resultValues: template.star3.values.result,
      excludedValues: template.star3.values.excluded,
      headerFields: Object.fromEntries(template.star3.headerFields.map((f) => [f.key, { cell: f.cell, group: f.group }])),
    },
    counts: template.counts,
  };
}

/** Cells the organisation fills in. `writable` are the ones this tool may write; the rest belong to the expert or the declaring officer. */
export function inputCells(template) {
  const all = new Map();
  const add = (sheet, cell, info) => all.set(`${sheet}!${cell}`, { sheet, cell, ...info });
  for (const q of template.scope.questions) add('scope', q.answerCell, { kind: 'scopeAnswer', key: q.key, writable: true });
  for (const f of template.star3.headerFields) add('star3', f.cell, { kind: 'header', key: f.key, group: f.group, writable: f.group === 'organization' || f.group === 'reference' });
  for (const r of template.star3.rows) {
    add('star3', r.cells.excluded, { kind: 'excluded', rowKey: r.rowKey, writable: true });
    add('star3', r.cells.exclusionReason, { kind: 'exclusionReason', rowKey: r.rowKey, writable: true });
    add('star3', r.cells.result, { kind: 'result', rowKey: r.rowKey, writable: true });
    if (r.cells.answer) add('star3', r.cells.answer, { kind: 'answer', rowKey: r.rowKey, writable: true });
  }
  return all;
}
