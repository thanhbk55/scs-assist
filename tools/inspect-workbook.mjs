// Developer tool: print the structure of a workbook (sheets, protection,
// validation, merged ranges, and a truncated grid) to study a source file.
//
//   node tools/inspect-workbook.mjs <file.xlsx> [--sheet N] [--rows a-b] [--width 28] [--cols A-T]
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { openWorkbook } from '../packages/core/src/xlsx/workbook.mjs';
import { columnToNumber, makeAddress } from '../packages/core/src/xlsx/xml.mjs';

const codec = { inflateRaw: (b) => new Uint8Array(zlib.inflateRawSync(b)), deflateRaw: (b) => new Uint8Array(zlib.deflateRawSync(b)) };
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const wb = openWorkbook(new Uint8Array(readFileSync(args[0])), codec);
const width = Number(opt('width', 26));
const only = opt('sheet', null);
console.log('sheets:', wb.sheets.map((s) => `${s.index}:${s.name}(${s.state})`).join(' | '));
console.log('externalLinks:', wb.externalLinks.length, 'definedNames:', wb.definedNames.filter((d) => !d.hidden).map((d) => `${d.name}[${d.localSheetId}]=${d.value}`).join(' ; '));
for (const info of wb.sheets) {
  if (only !== null && String(info.index) !== only) continue;
  const s = wb.sheet(info.index);
  console.log(`\n=== sheet ${info.index} "${s.name}" dim=${s.dimension} cells=${s.cells.size} merges=${s.merges.length} protection=${s.protection ? JSON.stringify(s.protection) : 'none'}`);
  console.log('hiddenCols:', JSON.stringify(s.hiddenColumns), 'hiddenRows:', [...s.rows].filter(([, r]) => r.hidden).map(([n]) => n).join(','));
  for (const v of s.validations) console.log('validation:', v.type, v.sqref.join(' '), 'f1=', v.formula1, 'values=', JSON.stringify(v.values), 'blank=', v.allowBlank, v.prompt ? `prompt=${v.prompt.slice(0, 60)}` : '');
  const formulas = [...s.cells.values()].filter((c) => c.formula);
  console.log('formulas:', formulas.length, formulas.slice(0, 8).map((c) => `${c.address}=${c.formula.slice(0, 50)}`).join(' ; '));
  const unlocked = [...s.cells.values()].filter((c) => !s.isLocked(c.address)).map((c) => c.address);
  console.log('unlocked cells:', unlocked.length, unlocked.slice(0, 12).join(','), unlocked.length > 12 ? '…' : '');
  if (args.includes('--grid')) {
    const [r0, r1] = (opt('rows', '1-400')).split('-').map(Number);
    const [c0, c1] = (opt('cols', 'A-T')).split('-').map(columnToNumber);
    for (let r = r0; r <= r1; r++) {
      const parts = [];
      for (let c = c0; c <= c1; c++) {
        const cell = s.cell(makeAddress(c, r));
        if (!cell || cell.value === null) continue;
        const v = String(cell.value).replace(/\s+/g, ' ');
        parts.push(`${cell.address}${cell.formula ? '(f)' : ''}=${v.length > width ? v.slice(0, width) + '…' : v}`);
      }
      if (parts.length) console.log(parts.join(' │ '));
    }
  }
}
