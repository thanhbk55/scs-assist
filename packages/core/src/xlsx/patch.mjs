// Write text into chosen cells of a worksheet part, touching nothing else.
//
// Each value is written as an inline string, so:
//   - the shared-strings part and every other part stay byte-identical;
//   - the cell keeps its style (borders, fill, alignment, protection);
//   - text beginning with "=", "+", "-" or "@" is still text. It can never
//     become a formula, because the cell type says "string".
//
// A cell that holds a formula is never overwritten.

import { encodeCellText, findElement, parseAddress, parseAttributes } from './xml.mjs';

export class PatchError extends Error {}

const cellXml = (address, style, text) => {
  const s = style !== null && style !== undefined ? ` s="${style}"` : '';
  if (text === null || text === undefined || text === '') return `<c r="${address}"${s}/>`;
  return `<c r="${address}"${s} t="inlineStr"><is><t xml:space="preserve">${encodeCellText(text)}</t></is></c>`;
};

/**
 * @param {string} sheetXml worksheet part
 * @param {Array<{cell: string, value: string|null}>} writes text per cell address; null or "" clears the cell
 * @returns {string} new worksheet XML
 */
export function writeCells(sheetXml, writes) {
  const data = findElement(sheetXml, 'sheetData');
  if (!data || data.selfClosing) throw new PatchError('ワークシートに書き込める行がありません');

  const byRow = new Map();
  for (const w of writes) {
    const { row, column } = parseAddress(w.cell);
    if (typeof w.value !== 'string' && w.value !== null) throw new PatchError(`${w.cell} に書き込む値は文字列で指定してください`);
    if (!byRow.has(row)) byRow.set(row, []);
    byRow.get(row).push({ ...w, column });
  }

  let inner = data.inner;
  for (const [rowNumber, rowWrites] of byRow) {
    const rowPattern = new RegExp(`<row\\b(?=[^>]*\\br="${rowNumber}")([^>]*?)(/>|>([\\s\\S]*?)</row>)`);
    const m = rowPattern.exec(inner);
    // The official templates define every row and every input cell. A missing
    // row means this is not the layout the mapping was verified against.
    if (!m) throw new PatchError(`ワークシートに行 ${rowNumber} がありません`);
    let cells = m[3] ?? '';
    for (const w of rowWrites) {
      const cellPattern = new RegExp(`<c\\b(?=[^>]*\\br="${w.cell}")([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`);
      const cm = cellPattern.exec(cells);
      if (cm) {
        if (/<f[\s>/]/.test(cm[2] ?? '')) throw new PatchError(`${w.cell} には数式があるため書き込めません`);
        const attrs = parseAttributes(cm[1]);
        cells = cells.slice(0, cm.index) + cellXml(w.cell, attrs.s ?? null, w.value) + cells.slice(cm.index + cm[0].length);
      } else {
        // Insert in column order.
        let at = cells.length;
        for (const other of cells.matchAll(/<c\b[^>]*\br="([A-Z]+)(\d+)"/g)) {
          if (parseAddress(other[1] + other[2]).column > w.column) {
            at = other.index;
            break;
          }
        }
        cells = cells.slice(0, at) + cellXml(w.cell, null, w.value) + cells.slice(at);
      }
    }
    const rowAttrs = m[1];
    inner = `${inner.slice(0, m.index)}<row${rowAttrs}>${cells}</row>${inner.slice(m.index + m[0].length)}`;
  }
  return sheetXml.slice(0, data.innerStart) + inner + sheetXml.slice(data.innerEnd);
}
