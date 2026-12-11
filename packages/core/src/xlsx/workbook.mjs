// Read-only view of an .xlsx workbook: sheets, cell values, merged ranges,
// data validation, sheet protection and cell locking.
//
// Nothing is executed: formulas are read as text, macros are refused, and
// links to other files are reported, never followed.

import { readZip, readEntryText, ZipError } from './zip.mjs';
import { XmlError, assertSafeXml, decodeCellText, decodeXml, findElement, findElements, parseAttributes, parseAddress, parseRange, rangeContains, makeAddress } from './xml.mjs';

export class WorkbookError extends Error {}

const REL_NS_SHEET = /\/worksheet$/;

function sharedStringText(si) {
  // Phonetic runs (<rPh>, furigana in Japanese workbooks) are not part of the cell text.
  const visible = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<phoneticPr\b[^>]*\/>/g, '');
  let text = '';
  for (const m of visible.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) text += decodeCellText(m[1] ?? '');
  return text;
}

/**
 * Open a workbook from bytes.
 * @param {Uint8Array} bytes
 * @param {{inflateRaw: Function, deflateRaw?: Function}} codec
 */
export function openWorkbook(bytes, codec) {
  let zip;
  try {
    zip = readZip(bytes);
  } catch (err) {
    if (err instanceof ZipError) throw new WorkbookError(`.xlsx ファイルとして読み取れません: ${err.message}`);
    throw err;
  }
  const names = [...zip.byName.keys()];
  if (names.some((n) => /vbaProject\.bin$/i.test(n))) throw new WorkbookError('マクロを含むブック（.xlsm）は扱いません。マクロを含まない .xlsx ファイルを指定してください');
  if (!zip.byName.has('xl/workbook.xml') || !zip.byName.has('[Content_Types].xml')) throw new WorkbookError('Excel のブックではありません（xl/workbook.xml がありません）');

  const text = (name) => {
    const entry = zip.byName.get(name);
    if (!entry) throw new WorkbookError(`ブック内のファイルがありません: ${name}`);
    try {
      return assertSafeXml(readEntryText(bytes, entry, codec), name);
    } catch (err) {
      // Damaged data or XML that declares entities: one kind of error for callers, whatever the cause.
      if (err instanceof XmlError || err instanceof ZipError) throw new WorkbookError(`.xlsx ファイルとして読み取れません（${name}）: ${err.message}`);
      throw new WorkbookError(`.xlsx ファイルとして読み取れません（${name}）: 展開できません`);
    }
  };

  const workbookXml = text('xl/workbook.xml');
  const rels = new Map();
  if (zip.byName.has('xl/_rels/workbook.xml.rels')) {
    for (const el of findElements(text('xl/_rels/workbook.xml.rels'), 'Relationship')) rels.set(el.attributes.Id, el.attributes);
  }
  const externalLinks = [...rels.values()].filter((r) => r.TargetMode === 'External' || /externalLink/.test(r.Type ?? '')).map((r) => r.Target);

  const sheets = findElements(findElement(workbookXml, 'sheets')?.inner ?? '', 'sheet').map((el, index) => {
    const rel = rels.get(el.attributes['r:id']);
    if (!rel || !REL_NS_SHEET.test(rel.Type ?? '')) throw new WorkbookError(`シート「${el.attributes.name}」のワークシートがありません`);
    const target = rel.Target.startsWith('/') ? rel.Target.slice(1) : `xl/${rel.Target}`;
    return { index, name: el.attributes.name, sheetId: el.attributes.sheetId, state: el.attributes.state ?? 'visible', path: target };
  });
  const definedNames = findElements(findElement(workbookXml, 'definedNames')?.inner ?? '', 'definedName').map((el) => ({
    name: el.attributes.name,
    localSheetId: el.attributes.localSheetId ?? null,
    hidden: el.attributes.hidden === '1',
    value: decodeXml(el.inner),
  }));

  let sharedStrings = null;
  const getSharedStrings = () => {
    if (sharedStrings) return sharedStrings;
    sharedStrings = zip.byName.has('xl/sharedStrings.xml') ? findElements(text('xl/sharedStrings.xml'), 'si').map((el) => sharedStringText(el.inner)) : [];
    return sharedStrings;
  };

  let cellFormats = null;
  const getCellFormats = () => {
    if (cellFormats) return cellFormats;
    const cellXfs = zip.byName.has('xl/styles.xml') ? findElement(text('xl/styles.xml'), 'cellXfs') : null;
    cellFormats = cellXfs
      ? findElements(cellXfs.inner, 'xf').map((xf) => {
          const protection = /<protection\b([^>]*)\/?>/.exec(xf.inner ?? '');
          const attrs = protection ? parseAttributes(protection[1]) : {};
          // Cells are locked unless the format says otherwise.
          return { locked: attrs.locked !== '0', hidden: attrs.hidden === '1', numFmtId: xf.attributes.numFmtId ?? '0' };
        })
      : [];
    return cellFormats;
  };

  const sheetCache = new Map();
  const sheet = (ref) => {
    const info = typeof ref === 'number' ? sheets[ref] : sheets.find((s) => s.name === ref);
    if (!info) throw new WorkbookError(`シートがありません: ${ref}`);
    if (!sheetCache.has(info.path)) sheetCache.set(info.path, parseSheet(info, text(info.path), getSharedStrings, getCellFormats));
    return sheetCache.get(info.path);
  };

  return { bytes, zip, partNames: names, text, sheets, definedNames, externalLinks, sheet, get sharedStrings() { return getSharedStrings(); } };
}

function parseSheet(info, xml, getSharedStrings, getCellFormats) {
  const data = findElement(xml, 'sheetData');
  const cells = new Map();
  const rows = new Map();
  if (data && !data.selfClosing) {
    const rowPattern = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    for (const rm of data.inner.matchAll(rowPattern)) {
      const rowAttrs = parseAttributes(rm[1]);
      const rowNumber = Number(rowAttrs.r);
      rows.set(rowNumber, { hidden: rowAttrs.hidden === '1', height: rowAttrs.ht ? Number(rowAttrs.ht) : null });
      if (!rm[2]) continue;
      for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = parseAttributes(cm[1]);
        const inner = cm[2] ?? '';
        const { column, row } = parseAddress(attrs.r);
        const formulaMatch = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner);
        const valueMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner);
        const type = attrs.t ?? 'n';
        let value = null;
        if (type === 's') value = valueMatch ? getSharedStrings()[Number(valueMatch[1])] ?? null : null;
        else if (type === 'inlineStr') {
          value = '';
          for (const t of inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) value += decodeCellText(t[1]);
        } else if (valueMatch) value = type === 'str' || type === 'e' ? decodeCellText(valueMatch[1]) : type === 'b' ? valueMatch[1] === '1' : Number(valueMatch[1]);
        cells.set(attrs.r, {
          address: attrs.r,
          column,
          row,
          type,
          value: value === '' ? null : value,
          formula: formulaMatch ? decodeXml(formulaMatch[2] ?? '') || '(shared)' : null,
          style: attrs.s ? Number(attrs.s) : 0,
        });
      }
    }
  }

  const merges = findElements(findElement(xml, 'mergeCells')?.inner ?? '', 'mergeCell').map((el) => ({ ref: el.attributes.ref, ...parseRange(el.attributes.ref) }));

  const validations = [];
  for (const el of findElements(findElement(xml, 'dataValidations')?.inner ?? '', 'dataValidation')) {
    const f1 = /<formula1>([\s\S]*?)<\/formula1>/.exec(el.inner);
    validations.push(makeValidation(el.attributes, el.attributes.sqref, f1 ? decodeXml(f1[1]) : null));
  }
  // Excel stores validations that refer to another sheet in an extension list.
  for (const m of xml.matchAll(/<x14:dataValidation\b([^>]*)>([\s\S]*?)<\/x14:dataValidation>/g)) {
    const f1 = /<x14:formula1>\s*<xm:f>([\s\S]*?)<\/xm:f>/.exec(m[2]);
    const sqref = /<xm:sqref>([\s\S]*?)<\/xm:sqref>/.exec(m[2]);
    validations.push(makeValidation(parseAttributes(m[1]), sqref ? sqref[1] : '', f1 ? decodeXml(f1[1]) : null));
  }

  const protectionEl = /<sheetProtection\b([^>]*)\/?>/.exec(xml);
  const protection = protectionEl ? parseAttributes(protectionEl[1]) : null;
  const hiddenColumns = findElements(findElement(xml, 'cols')?.inner ?? '', 'col')
    .filter((el) => el.attributes.hidden === '1')
    .map((el) => ({ min: Number(el.attributes.min), max: Number(el.attributes.max) }));
  const dimension = /<dimension\b[^>]*\bref="([^"]+)"/.exec(xml)?.[1] ?? null;

  const mergeOf = (address) => {
    const { column, row } = parseAddress(address);
    return merges.find((m) => rangeContains(m, column, row)) ?? null;
  };
  /** Address of the cell that holds the value for this address (the top-left cell of its merged range). */
  const anchorOf = (address) => {
    const merge = mergeOf(address);
    return merge ? makeAddress(merge.left, merge.top) : address;
  };
  const cell = (address) => cells.get(address) ?? null;
  /** Value at an address, reading through merged ranges. */
  const valueAt = (address) => cells.get(anchorOf(address))?.value ?? null;
  const isLocked = (address) => getCellFormats()[cells.get(address)?.style ?? 0]?.locked !== false;
  /** Number format id of a cell: tells a date typed into a cell from a plain number. */
  const numberFormatOf = (address) => getCellFormats()[cells.get(address)?.style ?? 0]?.numFmtId ?? '0';
  const validationFor = (address) => {
    const { column, row } = parseAddress(address);
    return validations.find((v) => v.ranges.some((r) => rangeContains(r, column, row))) ?? null;
  };

  return { ...info, xml, dimension, cells, rows, merges, validations, protection, hiddenColumns, cell, valueAt, mergeOf, anchorOf, isLocked, numberFormatOf, validationFor };
}

function makeValidation(attrs, sqref, formula1) {
  const refs = String(sqref ?? '').trim().split(/\s+/).filter(Boolean);
  // A list written inline looks like "a,b,c" including the quotes.
  const literal = attrs.type === 'list' && formula1 && /^"[\s\S]*"$/.test(formula1) ? formula1.slice(1, -1).split(',').map((v) => v.replace(/""/g, '"')) : null;
  return {
    type: attrs.type ?? 'any',
    sqref: refs,
    ranges: refs.map(parseRange),
    formula1,
    values: literal,
    allowBlank: attrs.allowBlank === '1',
    showError: attrs.showErrorMessage === '1',
    errorTitle: attrs.errorTitle ?? null,
    error: attrs.error ?? null,
    promptTitle: attrs.promptTitle ?? null,
    prompt: attrs.prompt ?? null,
  };
}
