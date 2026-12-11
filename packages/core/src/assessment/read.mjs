// Reads what an organisation entered into an assessment workbook, using the
// mapping of the pinned standard snapshot. The workbook is only read; it is
// never modified.

import { parseAssessmentTemplate } from '../standard/template.mjs';
import { StandardError } from '../standard/criteria.mjs';

const MAX_DIFFS = 200;
// Built-in number formats that display a date or a date and time.
const DATE_FORMATS = new Set(['14', '15', '16', '17', '22', '27', '28', '29', '30', '31', '34', '35', '36', '50', '51', '52', '53', '54', '55', '56', '57', '58']);

/** Excel stores a typed date as a day count. Show it as a date instead of a bare number. */
function serialToDate(serial) {
  const ms = Math.round((serial - 25569) * 86400000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? String(serial) : d.toISOString().slice(0, 10);
}

function entered(sheet, address) {
  const cell = sheet.cell(address);
  if (!cell || cell.value === null || cell.value === undefined) return null;
  if (cell.formula) return { text: String(cell.value), formula: true };
  if (typeof cell.value === 'number') {
    const format = sheet.numberFormatOf(address);
    const looksLikeDate = cell.value > 20000 && cell.value < 80000 && (DATE_FORMATS.has(format) || Number(format) >= 164);
    return { text: looksLikeDate ? serialToDate(cell.value) : String(cell.value), fromDateCell: looksLikeDate };
  }
  const text = String(cell.value).replace(/\r\n?/g, '\n').trim();
  return text === '' ? null : { text };
}

function diffOfficial(expected, actual) {
  const diffs = [];
  let total = 0;
  const note = (d) => {
    total++;
    if (diffs.length < MAX_DIFFS) diffs.push(d);
  };
  for (const exp of expected.sheets) {
    const act = actual.sheets.find((s) => s.name === exp.name);
    if (!act) {
      note({ sheet: exp.name, kind: 'sheet-missing' });
      continue;
    }
    const a = new Map(exp.cells);
    const b = new Map(act.cells);
    for (const [cell, value] of a) {
      if (!b.has(cell)) note({ sheet: exp.name, cell, kind: 'official-text-removed' });
      else if (b.get(cell) !== value) note({ sheet: exp.name, cell, kind: 'official-text-changed' });
    }
    for (const cell of b.keys()) if (!a.has(cell)) note({ sheet: exp.name, cell, kind: 'text-added-in-protected-cell' });
    if (JSON.stringify(exp.validations) !== JSON.stringify(act.validations)) note({ sheet: exp.name, kind: 'validation-rules-changed' });
  }
  for (const act of actual.sheets) if (!expected.sheets.some((s) => s.name === act.name)) note({ sheet: act.name, kind: 'sheet-added' });
  return { diffs, total };
}

/**
 * @param workbook openWorkbook() of the file to read
 * @param snapshot the pinned standard snapshot
 * @returns the entries found, keyed the same way as the snapshot
 */
export async function readAssessmentWorkbook(workbook, snapshot) {
  const missing = [snapshot.sheets.scope, snapshot.sheets.star3].filter((name) => !workbook.sheets.some((s) => s.name === name));
  if (missing.length) {
    throw new StandardError(`このブックには、取り込んだ様式のシート「${missing.join('」「')}」がありません（シート名: ${workbook.sheets.map((s) => s.name).join('、')}）。IPA のアセスメントシート（SCS-410AP）と同じ版か確認してください。`);
  }
  let own = null;
  let structureError = null;
  try {
    own = await parseAssessmentTemplate(workbook);
  } catch (err) {
    if (!(err instanceof StandardError)) throw err;
    structureError = err.message;
  }
  const officialIntact = own?.fingerprint === snapshot.templateFingerprint;
  const official = own && !officialIntact ? diffOfficial(snapshot.official, own.official) : { diffs: [], total: 0 };

  const scopeSheet = workbook.sheet(snapshot.sheets.scope);
  const sheet = workbook.sheet(snapshot.sheets.star3);

  const scope = {};
  for (const q of snapshot.scopeQuestions) scope[q.key] = entered(scopeSheet, q.answerCell);
  const header = {};
  for (const f of snapshot.headerFields) header[f.key] = entered(sheet, f.cell);

  const answerColumn = /^[A-Z]+/.exec(snapshot.rows.find((r) => r.cells.answer)?.cells.answer ?? 'R1')[0];
  const rows = {};
  for (const r of snapshot.rows) {
    rows[r.rowKey] = {
      excluded: entered(sheet, r.cells.excluded),
      exclusionReason: entered(sheet, r.cells.exclusionReason),
      result: entered(sheet, r.cells.result),
      answer: r.cells.answer ? entered(sheet, r.cells.answer) : null,
      // Text in the answer column of a row that has no question.
      strayAnswer: r.cells.answer ? null : entered(sheet, `${answerColumn}${r.row}`),
    };
  }

  // Anything entered outside the mapped cells (for example columns a confirmer added).
  const mapped = new Set(snapshot.inputCells.map((c) => `${c.sheet}!${c.cell}`));
  const extras = [];
  for (const [role, s] of [['scope', scopeSheet], ['star3', sheet]]) {
    for (const cell of s.cells.values()) {
      if (cell.value === null || cell.formula || s.isLocked(cell.address) || mapped.has(`${role}!${cell.address}`)) continue;
      if (role === 'star3' && rows[snapshot.rows.find((r) => r.row === cell.row && !r.cells.answer)?.rowKey]?.strayAnswer && cell.address.startsWith(answerColumn)) continue;
      extras.push({ sheet: s.name, cell: cell.address });
    }
  }

  return {
    sheets: { scope: scopeSheet.name, star3: sheet.name },
    structureError,
    officialIntact,
    officialDiffs: official.diffs,
    officialDiffCount: official.total,
    externalLinks: workbook.externalLinks,
    scope,
    header,
    rows,
    extras,
  };
}
