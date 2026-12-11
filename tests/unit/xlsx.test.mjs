// Reading and patching .xlsx files without executing or trusting their content.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ZipError, createZip, crc32, readEntryText, readZip, rewriteZip } from '../../packages/core/src/xlsx/zip.mjs';
import { XmlError, assertSafeXml, decodeCellText, encodeCellText, makeAddress, parseAddress, parseRange, rangeContains } from '../../packages/core/src/xlsx/xml.mjs';
import { WorkbookError, openWorkbook } from '../../packages/core/src/xlsx/workbook.mjs';
import { PatchError, writeCells } from '../../packages/core/src/xlsx/patch.mjs';
import { SCOPE_SHEET, STAR3_SHEET, STAR4_SHEET, buildFixtureWorkbook, codec } from '../helpers/fixture.mjs';

const enc = (s) => new TextEncoder().encode(s);

test('zip: what is written can be read back, byte for byte', () => {
  const zip = createZip([{ name: 'a.txt', data: 'あいう' }, { name: 'dir/b.xml', data: '<x/>'.repeat(500) }], codec);
  const { entries, byName } = readZip(zip);
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'dir/b.xml']);
  assert.equal(readEntryText(zip, byName.get('a.txt'), codec), 'あいう');
  assert.equal(byName.get('dir/b.xml').crc, crc32(enc('<x/>'.repeat(500))));
});

test('zip: rewriting one part leaves the stored bytes of the others untouched', () => {
  const zip = createZip([{ name: 'keep.xml', data: '<keep/>'.repeat(300) }, { name: 'change.xml', data: '<old/>' }, { name: 'also-keep.bin', data: new Uint8Array([0, 1, 2, 255]) }], codec);
  const out = rewriteZip(zip, new Map([['change.xml', '<new/>']]), codec);
  const a = readZip(zip);
  const b = readZip(out);
  assert.deepEqual(b.entries.map((e) => e.name), a.entries.map((e) => e.name), 'order of parts is kept');
  assert.equal(readEntryText(out, b.byName.get('change.xml'), codec), '<new/>');
  for (const name of ['keep.xml', 'also-keep.bin']) {
    const x = a.byName.get(name);
    const y = b.byName.get(name);
    assert.deepEqual(out.subarray(y.dataOffset, y.dataOffset + y.compressedSize), zip.subarray(x.dataOffset, x.dataOffset + x.compressedSize), `${name}: compressed bytes are copied as they are`);
    assert.equal(y.crc, x.crc);
  }
  assert.throws(() => rewriteZip(zip, new Map([['missing.xml', 'x']]), codec), ZipError);
});

test('zip: damaged, hostile or unsupported archives are refused', () => {
  const good = createZip([{ name: 'a.txt', data: 'hello' }], codec);
  assert.throws(() => readZip(enc('this is not a zip file at all, just text')), ZipError);
  assert.throws(() => readZip(good.subarray(0, good.length - 10)), ZipError, 'truncated');
  assert.throws(() => readZip(new Uint8Array(5)), ZipError);
  // A flipped byte in the data is caught by the CRC check when the entry is read.
  const bad = good.slice();
  bad[readZip(good).entries[0].dataOffset] ^= 0xff;
  assert.throws(() => readEntryText(bad, readZip(bad).entries[0], codec));
  // Limits: too many entries, too large when unpacked.
  const many = createZip(Array.from({ length: 5 }, (_, i) => ({ name: `f${i}`, data: 'x' })), codec);
  assert.throws(() => readZip(many, { maxEntries: 3, maxEntryBytes: 1e6, maxTotalBytes: 1e6, maxRatio: 400 }), /エントリ数が多すぎます/);
  const big = createZip([{ name: 'big', data: 'x'.repeat(5000) }], codec);
  assert.throws(() => readZip(big, { maxEntries: 10, maxEntryBytes: 1000, maxTotalBytes: 1e6, maxRatio: 400 }), /大きすぎます/);
  assert.throws(() => readZip(big, { maxEntries: 10, maxEntryBytes: 1e6, maxTotalBytes: 1000, maxRatio: 400 }), /大きすぎます/);
  // Duplicate names could make two readers see different content.
  const dup = createZip([{ name: 'a', data: '1' }, { name: 'a', data: '2' }], codec);
  assert.throws(() => readZip(dup), /エントリ名が重複/);
});

test('xml: DOCTYPE and entity declarations are rejected (no entity expansion, no external entities)', () => {
  assert.throws(() => assertSafeXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>', 'part'), XmlError);
  assert.throws(() => assertSafeXml('<!ENTITY xxe SYSTEM "file:///etc/passwd">', 'part'), XmlError);
  assert.equal(assertSafeXml('<x>fine</x>', 'part'), '<x>fine</x>');
});

test('xml: cell text survives encoding, including characters XML and OOXML treat specially', () => {
  for (const text of ['plain', 'a < b & c > d "q"', '改行\nあり', 'tab\there', 'literal _x000D_ stays literal', '=SUM(A1)', '  leading and trailing  ', '絵文字😀']) {
    assert.equal(decodeCellText(encodeCellText(text)), text);
  }
  assert.ok(!encodeCellText('a<b').includes('<'));
  assert.deepEqual([parseAddress('AB12').column, parseAddress('AB12').row], [28, 12]);
  assert.equal(makeAddress(28, 12), 'AB12');
  assert.ok(rangeContains(parseRange('B2:D4'), 3, 3));
  assert.ok(!rangeContains(parseRange('B2:D4'), 5, 3));
});

test('workbook: sheets, shared strings, formulas, merges, validation and protection are read', () => {
  const wb = openWorkbook(buildFixtureWorkbook(), codec);
  assert.deepEqual(wb.sheets.map((s) => s.name), [SCOPE_SHEET, STAR3_SHEET, STAR4_SHEET]);
  const sheet = wb.sheet(STAR3_SHEET);
  assert.equal(sheet.valueAt('I19'), '9-1-1-1');
  assert.equal(sheet.valueAt('B19'), '架空の分類', 'phonetic (furigana) runs are not part of the text');
  assert.ok(sheet.valueAt('L18').includes('\n'), 'line breaks inside a cell are kept');
  assert.ok(sheet.cell('A17').formula.includes('TEXTAFTER'), 'the formula is read as text, never evaluated');
  assert.deepEqual(sheet.merges.map((m) => m.ref), ['A1:C1']);
  assert.equal(sheet.isLocked('N19'), true, 'official cells are locked');
  assert.equal(sheet.isLocked('P19'), false, 'input cells are unlocked');
  assert.deepEqual(sheet.validationFor('P19').values, ['適合', '不適合']);
  assert.deepEqual(sheet.validationFor('L20').values, ['○']);
  assert.equal(sheet.validationFor('R19'), null);
  assert.deepEqual(wb.externalLinks, []);
  assert.equal(wb.definedNames.length, 2);
});

test('workbook: macros, non-workbooks and unsafe XML are refused', () => {
  const part = (name, data) => ({ name, data });
  const base = [part('[Content_Types].xml', '<Types/>'), part('xl/workbook.xml', '<workbook><sheets/></workbook>')];
  assert.throws(() => openWorkbook(createZip([...base, part('xl/vbaProject.bin', 'x')], codec), codec), /マクロ/);
  assert.throws(() => openWorkbook(createZip([part('word/document.xml', '<w/>')], codec), codec), WorkbookError);
  assert.throws(() => openWorkbook(enc('PK not really'), codec), WorkbookError);
  assert.throws(() => openWorkbook(createZip([part('[Content_Types].xml', '<Types/>'), part('xl/workbook.xml', '<!DOCTYPE w [<!ENTITY e SYSTEM "http://example.invalid/">]><workbook/>')], codec), codec), WorkbookError);
  // Corrupt compressed data surfaces as the same kind of error.
  const good = buildFixtureWorkbook();
  const broken = good.slice();
  const entry = readZip(good).byName.get('xl/workbook.xml');
  broken.fill(0xff, entry.dataOffset, entry.dataOffset + entry.compressedSize);
  assert.throws(() => openWorkbook(broken, codec), WorkbookError);
});

test('patch: text is written as an inline string, keeps the cell style, and is never a formula', () => {
  const wb = openWorkbook(buildFixtureWorkbook(), codec);
  const sheet = wb.sheet(STAR3_SHEET);
  const style = sheet.cell('R19').style;
  const xml = writeCells(sheet.xml, [{ cell: 'R19', value: '=HYPERLINK("http://example.invalid","click")' }, { cell: 'P19', value: '適合' }, { cell: 'R21', value: '+1+1\n@SUM(A1)\n-2' }]);
  assert.ok(!/<f[\s>]/.test(xml.slice(xml.indexOf('r="R19"'), xml.indexOf('r="R19"') + 200)), 'no <f> element is produced');
  assert.ok(xml.includes(`<c r="R19" s="${style}" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(`), 'stored as an inline string with the original style');
  // Reading it back gives the same text, typed as a string.
  const bytes = rewriteZip(wb.bytes, new Map([[sheet.path, xml]]), codec);
  const again = openWorkbook(bytes, codec).sheet(STAR3_SHEET);
  assert.equal(again.cell('R19').value, '=HYPERLINK("http://example.invalid","click")');
  assert.equal(again.cell('R19').formula, null);
  assert.equal(again.cell('R19').type, 'inlineStr');
  assert.equal(again.cell('R21').value, '+1+1\n@SUM(A1)\n-2');
  assert.equal(again.cell('P19').style, style);
  assert.equal(again.valueAt('N19'), sheet.valueAt('N19'), 'neighbouring official text is unchanged');
});

test('patch: formula cells and rows outside the layout are refused', () => {
  const sheet = openWorkbook(buildFixtureWorkbook(), codec).sheet(STAR3_SHEET);
  assert.throws(() => writeCells(sheet.xml, [{ cell: 'A17', value: 'x' }]), /数式/);
  assert.throws(() => writeCells(sheet.xml, [{ cell: 'R999', value: 'x' }]), PatchError);
  assert.throws(() => writeCells(sheet.xml, [{ cell: 'R19', value: 42 }]), PatchError);
});
