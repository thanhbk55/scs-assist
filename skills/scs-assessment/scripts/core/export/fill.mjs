// Fills a copy of the official assessment workbook.
//
// Rules this module enforces, whatever the caller asks for:
//   - only a workbook whose layout was verified may be filled;
//   - only cells on the allowlist derived from that layout are written, and
//     never the fields of the ★3確認責任者 or of the declaring officer;
//   - result and exclusion cells accept only the values the workbook's own
//     validation rules allow;
//   - everything is written as text;
//   - the result is read back and compared with the original: the official
//     content, every other cell and every other part must be unchanged.

import { openWorkbook } from '../xlsx/workbook.mjs';
import { writeCells } from '../xlsx/patch.mjs';
import { readZip, rewriteZip } from '../xlsx/zip.mjs';
import { parseAssessmentTemplate } from '../standard/template.mjs';

export class ExportError extends Error {}

const MAX_CELL_CHARACTERS = 32767; // Excel's limit for one cell

/**
 * Turn entries into a list of cell writes, checking each against the snapshot.
 * @param snapshot the pinned standard snapshot
 * @param entries  { header: {key: text}, scope: {key: text}, criteria: {criterionId: {excluded: boolean, reason: text}}, rows: {rowKey: {result: text|null, answer: text|null}} }
 * @returns {{writes: Array<{sheet: string, role: string, cell: string, value: string, kind: string}>}}
 */
export function planWrites(snapshot, entries) {
  if (!snapshot.officialExportAllowed) {
    throw new ExportError('取り込んだアセスメントシートが、本ツールで検証済みの様式と一致しないため、記入できません（sources status で状態を確認してください）。');
  }
  const allowed = new Map(snapshot.inputCells.filter((c) => c.writable).map((c) => [`${c.sheet}!${c.cell}`, c]));
  const writes = [];
  const put = (role, cell, value, kind) => {
    if (value === null || value === undefined || value === '') return;
    if (typeof value !== 'string') throw new ExportError(`${cell}: 値は文字列で指定してください`);
    if (value.length > MAX_CELL_CHARACTERS) throw new ExportError(`${cell}: 1つのセルに入力できる文字数（${MAX_CELL_CHARACTERS}）を超えています`);
    const entry = allowed.get(`${role}!${cell}`);
    if (!entry) throw new ExportError(`${cell} は書き込みが許可されたセルではありません`);
    writes.push({ sheet: snapshot.sheets[role], role, cell, value, kind });
  };

  for (const [key, value] of Object.entries(entries.header ?? {})) {
    const field = snapshot.headerFields.find((f) => f.key === key);
    if (!field) throw new ExportError(`不明な項目: ${key}`);
    if (field.group === 'expert' || field.group === 'declaration') throw new ExportError(`「${field.label}」は★3確認責任者または宣言者が記入する欄です。本ツールでは記入しません。`);
    put('star3', field.cell, value, `header:${key}`);
  }
  for (const [key, value] of Object.entries(entries.scope ?? {})) {
    const q = snapshot.scopeQuestions.find((x) => x.key === key);
    if (!q) throw new ExportError(`不明な質問: ${key}`);
    if (value && q.options && !q.options.includes(value)) throw new ExportError(`質問No.${q.no} の回答は選択肢（${q.options.join(' / ')}）から指定してください`);
    put('scope', q.answerCell, value, `scope:${key}`);
  }
  const mark = snapshot.values.excluded?.[0];
  for (const [criterionId, value] of Object.entries(entries.criteria ?? {})) {
    if (!value?.excluded) continue;
    const rows = snapshot.rows.filter((r) => r.criterionId === criterionId);
    if (rows.length === 0) throw new ExportError(`不明な評価基準: ${criterionId}`);
    if (!mark) throw new ExportError('対象外欄の選択肢を様式から取得できません');
    if (!value.reason || !value.reason.trim()) throw new ExportError(`評価基準No.${criterionId}: 対象外とする理由がありません`);
    for (const r of rows) {
      put('star3', r.cells.excluded, mark, `excluded:${r.rowKey}`);
      put('star3', r.cells.exclusionReason, value.reason, `exclusionReason:${r.rowKey}`);
    }
  }
  for (const [rowKey, value] of Object.entries(entries.rows ?? {})) {
    const r = snapshot.rows.find((x) => x.rowKey === rowKey);
    if (!r) throw new ExportError(`不明な行: ${rowKey}`);
    const excluded = entries.criteria?.[r.criterionId]?.excluded;
    if (value.result) {
      if (excluded) throw new ExportError(`評価基準No.${r.criterionId} は対象外のため、自己評価結果は記入できません`);
      if (!snapshot.values.result?.includes(value.result)) throw new ExportError(`${rowKey}: 自己評価結果は ${snapshot.values.result?.join(' / ')} のいずれかです`);
      put('star3', r.cells.result, value.result, `result:${rowKey}`);
    }
    if (value.answer) {
      if (!r.cells.answer) throw new ExportError(`${rowKey}: この行には質問事項がないため、回答欄は使用しません`);
      put('star3', r.cells.answer, value.answer, `answer:${rowKey}`);
    }
  }
  const seen = new Set();
  for (const w of writes) {
    const key = `${w.role}!${w.cell}`;
    if (seen.has(key)) throw new ExportError(`${w.cell} に複数の値が指定されています`);
    seen.add(key);
  }
  return { writes };
}

/**
 * Write the planned cells into a copy of the official template and verify the result.
 * @param templateBytes the unmodified official workbook (Uint8Array)
 * @returns {{bytes: Uint8Array, verification: object}}
 */
export async function fillWorkbook(templateBytes, snapshot, writes, codec) {
  const original = openWorkbook(templateBytes, codec);
  const originalTemplate = await parseAssessmentTemplate(original);
  if (originalTemplate.fingerprint !== snapshot.templateFingerprint) throw new ExportError('出力に使う様式ファイルが、取り込んだ公式様式と一致しません。');
  const blank = snapshot.inputCells.filter((c) => c.writable).filter((c) => original.sheet(snapshot.sheets[c.sheet]).cell(c.cell)?.value !== null && original.sheet(snapshot.sheets[c.sheet]).cell(c.cell)?.value !== undefined);
  if (blank.length) throw new ExportError(`出力に使う様式ファイルの入力欄に、すでに記入があります（${blank.slice(0, 5).map((c) => c.cell).join('、')}）。未記入の公式様式を使用してください。`);

  const bySheet = new Map();
  for (const w of writes) (bySheet.get(w.sheet) ?? bySheet.set(w.sheet, []).get(w.sheet)).push({ cell: w.cell, value: w.value });
  const replacements = new Map();
  for (const [sheetName, list] of bySheet) {
    const sheet = original.sheet(sheetName);
    replacements.set(sheet.path, writeCells(sheet.xml, list));
  }
  const bytes = replacements.size ? rewriteZip(templateBytes, replacements, codec) : templateBytes.slice();

  // Read the result back and compare it with the original, cell by cell and part by part.
  const output = openWorkbook(bytes, codec);
  const outputTemplate = await parseAssessmentTemplate(output);
  const problems = [];
  if (outputTemplate.fingerprint !== snapshot.templateFingerprint) problems.push('公式の記載が変わっています');
  const written = new Map(writes.map((w) => [`${w.sheet}!${w.cell}`, w.value]));
  let checkedCells = 0;
  for (const info of original.sheets) {
    const before = original.sheet(info.index);
    const after = output.sheet(info.index);
    if (before.cells.size !== after.cells.size) problems.push(`${info.name}: セルの数が変わっています`);
    if (JSON.stringify(before.merges) !== JSON.stringify(after.merges)) problems.push(`${info.name}: セルの結合が変わっています`);
    for (const [address, cell] of before.cells) {
      const now = after.cells.get(address);
      const key = `${info.name}!${address}`;
      checkedCells++;
      if (!now) problems.push(`${key}: セルがなくなっています`);
      else if (written.has(key)) {
        if (now.value !== written.get(key).replace(/\r\n?/g, '\n') || now.type !== 'inlineStr') problems.push(`${key}: 書き込んだ値が読み取れません`);
        if (now.style !== cell.style) problems.push(`${key}: 書式が変わっています`);
      } else if (!Object.is(now.value, cell.value) || now.formula !== cell.formula || now.style !== cell.style || now.type !== cell.type) problems.push(`${key}: 書き込んでいないのに変わっています`);
    }
  }
  const a = readZip(templateBytes);
  const b = readZip(bytes);
  const changedParts = [];
  if (a.entries.length !== b.entries.length) problems.push('ブック内のファイルの数が変わっています');
  for (const entry of a.entries) {
    const other = b.byName.get(entry.name);
    if (!other) problems.push(`ブック内のファイルがありません: ${entry.name}`);
    else if (other.crc !== entry.crc || other.size !== entry.size) changedParts.push(entry.name);
  }
  const expectedParts = [...replacements.keys()].sort();
  if (JSON.stringify(changedParts.sort()) !== JSON.stringify(expectedParts)) problems.push(`想定外のファイルが変わっています: ${changedParts.join('、')}`);
  if (problems.length) throw new ExportError(`出力したファイルの検証に失敗しました: ${problems.slice(0, 8).join(' / ')}`);

  return { bytes, verification: { cellsWritten: writes.length, cellsCompared: checkedCells, partsChanged: changedParts, partsUnchanged: a.entries.length - changedParts.length, officialContentUnchanged: true } };
}
