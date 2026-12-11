// Minimal ZIP container reader and writer for OOXML workbooks.
//
// Pure: works on Uint8Array and takes the raw-deflate codec from the caller
// ({ inflateRaw(bytes), deflateRaw(bytes) }), so the same code runs in Node
// (node:zlib) and in a browser.
//
// The writer is built for one job: copy a workbook and replace a few parts.
// Parts that are not replaced are copied as their original compressed bytes,
// so everything the tool does not understand survives untouched.
//
// Deliberately not supported, and rejected: encryption, ZIP64, multi-disk
// archives, compression methods other than stored and deflate.

export class ZipError extends Error {}

export const ZIP_LIMITS = { maxEntries: 2000, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024, maxRatio: 400 };

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

let crcTable = null;
export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Read the directory of a ZIP file.
 * @param {Uint8Array} bytes
 * @returns {{entries: ZipEntry[], byName: Map<string, ZipEntry>}}
 */
export function readZip(bytes, limits = ZIP_LIMITS) {
  if (!(bytes instanceof Uint8Array)) throw new ZipError('バイト列を指定してください');
  if (bytes.length < 22) throw new ZipError('ZIP 形式のファイルではありません（サイズが小さすぎます）');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(bytes, i) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('ZIP 形式のファイルではありません（終端レコードがありません）');
  if (u16(bytes, eocd + 4) !== 0 || u16(bytes, eocd + 6) !== 0) throw new ZipError('複数に分割されたアーカイブには対応していません');
  const count = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12);
  const cdOffset = u32(bytes, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ZipError('ZIP64 形式のアーカイブには対応していません');
  if (count > limits.maxEntries) throw new ZipError(`エントリ数が多すぎます（${count}）`);
  if (cdOffset + cdSize > eocd) throw new ZipError('セントラルディレクトリが壊れています');

  const entries = [];
  const byName = new Map();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== SIG_CENTRAL) throw new ZipError('セントラルディレクトリのエントリが壊れています');
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const nameLength = u16(bytes, p + 28);
    const extraLength = u16(bytes, p + 30);
    const commentLength = u16(bytes, p + 32);
    const entry = {
      name: decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)),
      versionMadeBy: u16(bytes, p + 4),
      flags,
      method,
      time: u16(bytes, p + 12),
      date: u16(bytes, p + 14),
      crc: u32(bytes, p + 16),
      compressedSize: u32(bytes, p + 20),
      size: u32(bytes, p + 24),
      internalAttributes: u16(bytes, p + 36),
      externalAttributes: u32(bytes, p + 38),
      localOffset: u32(bytes, p + 42),
    };
    if (flags & 0x0001) throw new ZipError(`暗号化されたエントリは扱いません: ${entry.name}`);
    if (method !== 0 && method !== 8) throw new ZipError(`対応していない圧縮方式です（${method}）: ${entry.name}`);
    if (entry.size > limits.maxEntryBytes) throw new ZipError(`エントリが大きすぎます: ${entry.name}`);
    if (entry.compressedSize > 0 && entry.size / entry.compressedSize > limits.maxRatio && entry.size > 1024 * 1024) throw new ZipError(`圧縮率が異常です: ${entry.name}`);
    total += entry.size;
    if (total > limits.maxTotalBytes) throw new ZipError('展開後のサイズが大きすぎます');
    if (byName.has(entry.name)) throw new ZipError(`エントリ名が重複しています: ${entry.name}`);

    const lp = entry.localOffset;
    if (lp + 30 > bytes.length || u32(bytes, lp) !== SIG_LOCAL) throw new ZipError(`ローカルヘッダが壊れています: ${entry.name}`);
    entry.dataOffset = lp + 30 + u16(bytes, lp + 26) + u16(bytes, lp + 28);
    if (entry.dataOffset + entry.compressedSize > bytes.length) throw new ZipError(`エントリが途中で切れています: ${entry.name}`);
    entries.push(entry);
    byName.set(entry.name, entry);
    p += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, byName };
}

/** Uncompressed bytes of one entry, verified against its CRC-32. */
export function readEntry(bytes, entry, codec) {
  const raw = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  const data = entry.method === 0 ? raw : codec.inflateRaw(raw, entry.size);
  if (data.length !== entry.size) throw new ZipError(`サイズが一致しません: ${entry.name}`);
  if (crc32(data) !== entry.crc) throw new ZipError(`チェックサムが一致しません: ${entry.name}`);
  return data;
}

export const readEntryText = (bytes, entry, codec) => decoder.decode(readEntry(bytes, entry, codec));

/**
 * Write a copy of a ZIP in which some entries have new content.
 * Entries keep their order, names, timestamps and attributes. Entries that are
 * not replaced keep their original compressed bytes.
 * @param {Uint8Array} bytes original archive
 * @param {Map<string, Uint8Array|string>} replacements new uncompressed content by entry name (every name must exist)
 */
export function rewriteZip(bytes, replacements, codec) {
  const { entries, byName } = readZip(bytes);
  for (const name of replacements.keys()) if (!byName.has(name)) throw new ZipError(`存在しないファイルは置き換えられません: ${name}`);

  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (chunk) => {
    chunks.push(chunk);
    offset += chunk.length;
  };
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    let { method, crc, compressedSize, size } = entry;
    let data = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    if (replacements.has(entry.name)) {
      const content = replacements.get(entry.name);
      const plain = typeof content === 'string' ? encoder.encode(content) : content;
      data = codec.deflateRaw(plain);
      method = 8;
      crc = crc32(plain);
      compressedSize = data.length;
      size = plain.length;
    }
    const flags = entry.flags & ~0x0008; // sizes are written in the header, so no data descriptor follows
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, entry.time, true);
    lv.setUint16(12, entry.date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressedSize, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const localOffset = offset;
    push(local);
    push(data);

    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, entry.versionMadeBy, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, entry.time, true);
    cv.setUint16(14, entry.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressedSize, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(36, entry.internalAttributes, true);
    cv.setUint32(38, entry.externalAttributes, true);
    cv.setUint32(42, localOffset, true);
    cd.set(name, 46);
    central.push(cd);
  }
  const cdOffset = offset;
  let cdSize = 0;
  for (const cd of central) {
    chunks.push(cd);
    cdSize += cd.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  chunks.push(eocd);

  const out = new Uint8Array(cdOffset + cdSize + 22);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/**
 * @typedef {object} ZipEntry
 * @property {string} name
 * @property {number} method 0 stored, 8 deflate
 * @property {number} crc
 * @property {number} compressedSize
 * @property {number} size
 * @property {number} dataOffset
 */

/**
 * Build a ZIP from scratch. Used to create workbooks for tests and examples;
 * real exports always start from the official file and go through rewriteZip().
 * @param {Array<{name: string, data: Uint8Array|string}>} files
 */
export function createZip(files, codec) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const plain = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const data = codec.deflateRaw(plain);
    const header = (size, signature) => {
      const b = new Uint8Array(size + name.length);
      new DataView(b.buffer).setUint32(0, signature, true);
      return b;
    };
    const local = header(30, SIG_LOCAL);
    const lv = new DataView(local.buffer);
    const fields = (v, at) => {
      v.setUint16(at, 20, true); // version needed
      v.setUint16(at + 2, 0x0800, true); // UTF-8 names
      v.setUint16(at + 4, 8, true); // deflate
      v.setUint16(at + 6, 0, true); // time
      v.setUint16(at + 8, 0x21, true); // date 1980-01-01, so output is reproducible
      v.setUint32(at + 10, crc32(plain), true);
      v.setUint32(at + 14, data.length, true);
      v.setUint32(at + 18, plain.length, true);
      v.setUint16(at + 22, name.length, true);
    };
    fields(lv, 4);
    local.set(name, 30);
    const cd = header(46, SIG_CENTRAL);
    const cv = new DataView(cd.buffer);
    cv.setUint16(4, 20, true);
    fields(cv, 6);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    chunks.push(local, data);
    central.push(cd);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let at = 0;
  for (const chunk of [...chunks, ...central, eocd]) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
