// Small XML helpers for SpreadsheetML. Not a general XML parser: OOXML parts
// are machine-written and regular, and DOCTYPE/entity declarations (the route
// for entity-expansion and external-entity attacks) are rejected outright.

export class XmlError extends Error {}

/** Refuse XML that declares a DOCTYPE or entities. OOXML never needs them. */
export function assertSafeXml(xml, partName = 'part') {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XmlError(`${partName}: DOCTYPE やエンティティの宣言を含む XML は扱いません`);
  return xml;
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decode character references and the five predefined entities. */
export function decodeXml(text) {
  return String(text).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED[body] ?? whole;
  });
}

/** OOXML escapes characters XML cannot carry as _xHHHH_ (for example _x000D_ for CR). */
export function decodeOoxmlEscapes(text) {
  return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** Text of a cell as a reader sees it. */
export const decodeCellText = (raw) => decodeOoxmlEscapes(decodeXml(raw));

/**
 * Encode user text for a <t> element. The result is always character data:
 * markup characters are escaped, characters XML cannot carry are written as
 * OOXML escapes, and a literal "_xHHHH_" in the text is protected so Excel
 * does not read it as an escape.
 */
export function encodeCellText(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);
}

/** Attributes of a start tag as an object. Values are entity-decoded. */
export function parseAttributes(source) {
  const out = {};
  for (const m of String(source).matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return out;
}

/** First element with this name: { attributes, inner, start, end } or null. Elements of that name must not nest. */
export function findElement(xml, name, from = 0) {
  const open = new RegExp(`<${name}(?=[\\s/>])([^>]*?)(/?)>`, 'g');
  open.lastIndex = from;
  const m = open.exec(xml);
  if (!m) return null;
  if (m[2] === '/') return { attributes: parseAttributes(m[1]), inner: '', start: m.index, end: open.lastIndex, selfClosing: true };
  const close = xml.indexOf(`</${name}>`, open.lastIndex);
  if (close < 0) throw new XmlError(`<${name}> が閉じられていません`);
  return { attributes: parseAttributes(m[1]), inner: xml.slice(open.lastIndex, close), start: m.index, end: close + name.length + 3, innerStart: open.lastIndex, innerEnd: close, selfClosing: false };
}

/** Every element with this name, in order. Elements of that name must not nest. */
export function findElements(xml, name) {
  const out = [];
  let at = 0;
  for (;;) {
    const el = findElement(xml, name, at);
    if (!el) return out;
    out.push(el);
    at = el.end;
  }
}

// ---------------------------------------------------------------- cell addresses

export function columnToNumber(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numberToColumn(n) {
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** "P19" → { column: 16, row: 19, letters: "P" }. Absolute markers ($) are accepted. */
export function parseAddress(address) {
  const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/.exec(String(address));
  if (!m) throw new XmlError(`セル番地が正しくありません: ${address}`);
  return { letters: m[1], column: columnToNumber(m[1]), row: Number(m[2]) };
}

export const makeAddress = (column, row) => `${numberToColumn(column)}${row}`;

/** "P19:P126" or "D3" → { top, left, bottom, right }. */
export function parseRange(ref) {
  const [a, b = a] = String(ref).split(':');
  const s = parseAddress(a);
  const e = parseAddress(b);
  return { top: Math.min(s.row, e.row), left: Math.min(s.column, e.column), bottom: Math.max(s.row, e.row), right: Math.max(s.column, e.column) };
}

export const rangeContains = (range, column, row) => row >= range.top && row <= range.bottom && column >= range.left && column <= range.right;
