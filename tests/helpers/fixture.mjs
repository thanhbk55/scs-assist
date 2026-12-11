// A synthetic workbook shaped like the official assessment sheet, for tests
// that must run without the IPA files (which are not in this repository).
//
// The layout mirrors the real one (three sheets, the short field labels the parser
// looks for, locked official cells, unlocked input cells, list validation), but every
// sentence in it is invented and it is far smaller: 4 criteria in 6 rows. It contains
// no wording of the IPA documents (the acceptance test S24 checks this file too). It also carries features an export must not
// disturb: a merged range, conditional formatting, a formula, print settings,
// a hidden column, sheet protection, a phonetic run in a shared string.

import zlib from 'node:zlib';
import { createZip } from '../../packages/core/src/xlsx/zip.mjs';
import { describeMapping, parseAssessmentTemplate } from '../../packages/core/src/standard/template.mjs';
import { openWorkbook } from '../../packages/core/src/xlsx/workbook.mjs';

export const codec = {
  inflateRaw: (b) => new Uint8Array(zlib.inflateRawSync(b)),
  deflateRaw: (b) => new Uint8Array(zlib.deflateRawSync(b)),
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const col = (n) => String.fromCharCode(64 + n);

export const SCOPE_SHEET = '【★3・★4共通】適用範囲に関する質問事項';
export const STAR3_SHEET = '【★3用】アセスメントシート';
export const STAR4_SHEET = '【★4用】アセスメントシート';

const HEADERS = ['大分類No.', '大分類', '中分類No.', '中分類', '要求事項No.', '要求事項名', '要求事項', '★3/★4', '評価基準No.', '評価基準', 'NIST CSFにおける機能', '対象外\n（テスト用の注記）', '対象外とする理由\n（テスト用の注記）', '適合基準\n（テスト用）', '自己評価方法\n（テスト用）', '自己評価結果\n[適合/不適合]', '質問事項', '回答欄'];

// criterionId, requirementId, requirement name, criterion, condition, method, question
export const ROWS = [
  ['9-1-1-1', '9-1-1', '体制', '・責任者を定めること。', '①責任者を決めていること。', '①体制図を確認する。', '責任者を定めた文書の文書名を回答してください。'],
  ['9-1-1-1', '9-1-1', '体制', '・責任者を定めること。', '②責任者の役割を決めていること。', '②規程を確認する。', null],
  ['9-1-1-2', '9-1-1', '体制', '・年1回以上の頻度で体制を点検すること。', '①年1回以上の頻度で点検していること。', '①1年以内に点検していることを確認する。', '以下の全ての項目について回答してください。\n- 実施頻度\n- 直近の実施日'],
  ['9-2-1-1', '9-2-1', '認証', '・重要なサービスでは多要素認証を使用すること。', '①多要素認証を使用していること。', '①重要なサービスがあるかを確認する。', '重要なサービスがあるかを回答してください。'],
  ['9-2-1-1', '9-2-1', '認証', '・重要なサービスでは多要素認証を使用すること。', '①多要素認証を使用していること。', '②認証要素の組み合わせを確認する。', '認証要素の組み合わせを回答してください。'],
  ['9-3-1-1', '9-3-1', '復旧', '・復旧手順を定めること。', '①復旧手順を定めていること。', '①手順書を確認する。', '復旧手順書の文書名を回答してください。'],
];

const HEADER_LABELS = [
  [1, '1.テスト用の区分A'], [2, '登録組織の名称'], [3, '登録組織の住所'], [4, '取得単位'], [5, '適用範囲'],
  [6, '2.テスト用の区分B'], [7, '上記の取得単位及び適用範囲において（テスト用）'], [8, '★3確認責任者の氏名（テスト用）'], [9, 'セキュリティ専門家ID'], [10, '確認日'],
  [11, '3.テスト用の区分C'], [12, '上記の取得単位及び適用範囲は（テスト用）'], [13, '参照した要求事項・評価基準のバージョン'], [14, '参照した自己評価等ガイドのバージョン'], [15, '宣言者の役職・氏名（テスト用）'], [16, '宣言日'],
];

const SCOPE = [
  ['1.', '登録する単位はどれですか？（テスト用）', 'テスト用の補足です。'],
  ['1-1.', '(質問No.1でb.を選択した場合のみ)\n担当者は決まっていますか？', 'テスト用の補足です。'],
  ['2.', '対象にした範囲を書いてください。', 'テスト用の補足です。'],
  ['3.', '外部に公開している機器があれば挙げてください。', '公開している機器は範囲に入れます。'],
];
export const SCOPE_OPTIONS = ['a.全体', 'b.一部', 'c.グループ'];

/**
 * @param options.fill     { 'P19': '適合', … } values to place in ★3 input cells, { scope: { 'D3': '…' } } likewise
 * @param options.edit     (rows) => rows  change the official rows (to simulate a new version)
 */
export function buildFixtureWorkbook({ fill = {}, scopeFill = {}, edit = null, extraOfficialText = null } = {}) {
  const strings = [];
  const index = new Map();
  const si = (text, phonetic = false) => {
    const key = `${phonetic}|${text}`;
    if (!index.has(key)) {
      index.set(key, strings.length);
      // A phonetic run must not leak into the cell text; CR is stored as an OOXML escape.
      strings.push(phonetic ? `<si><t>${esc(text)}</t><rPh sb="0" eb="1"><t>フリガナ</t></rPh><phoneticPr fontId="1"/></si>` : `<si><t xml:space="preserve">${esc(text).replace(/\r/g, '_x000D_')}</t></si>`);
    }
    return index.get(key);
  };
  const s = (address, text, style = 0, phonetic = false) => `<c r="${address}" s="${style}" t="s"><v>${si(text, phonetic)}</v></c>`;
  const blank = (address, style = 1) => `<c r="${address}" s="${style}"/>`;
  const input = (address, value) => (value === undefined ? blank(address) : `<c r="${address}" s="1" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`);

  // ---- scope sheet
  const scopeRows = [`<row r="1"><c r="A1" s="1" t="str"><f>_xlfn.TEXTAFTER(CELL("filename",A1),"]")</f><v>${esc(SCOPE_SHEET)}</v></c></row>`, `<row r="2">${['No.', '質問', '補足事項', '回答欄'].map((h, i) => s(`${col(i + 1)}2`, h, 2)).join('')}</row>`];
  SCOPE.forEach(([no, q, note], i) => {
    const r = i + 3;
    scopeRows.push(`<row r="${r}">${s(`A${r}`, no)}${s(`B${r}`, q)}${s(`C${r}`, note)}${input(`D${r}`, scopeFill[`D${r}`])}</row>`);
  });
  const scopeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:D${SCOPE.length + 2}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="4" width="40" customWidth="1"/></cols><sheetData>${scopeRows.join('')}</sheetData><sheetProtection formatColumns="0" formatRows="0"/><dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="D3"><formula1>"${SCOPE_OPTIONS.join(',')}"</formula1></dataValidation></dataValidations><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape"/></worksheet>`;

  // ---- ★3 sheet
  const rows = edit ? edit(ROWS.map((r) => [...r])) : ROWS;
  const star3Rows = [];
  for (const [r, label] of HEADER_LABELS) {
    const section = /^[1-9]\./.test(label);
    star3Rows.push(`<row r="${r}">${blank(`K${r}`)}${blank(`M${r}`)}${s(`O${r}`, label, 2)}${section ? '' : `${input(`P${r}`, fill[`P${r}`])}${blank(`Q${r}`)}${blank(`R${r}`)}`}</row>`);
  }
  star3Rows.push(`<row r="17"><c r="A17" s="0" t="str"><f>_xlfn.TEXTAFTER(CELL("filename",A1),"]")</f><v>${esc(STAR3_SHEET)}</v></c>${extraOfficialText ? s('B17', extraOfficialText) : ''}</row>`);
  star3Rows.push(`<row r="18">${HEADERS.map((h, i) => s(`${col(i + 1)}18`, h, 2)).join('')}</row>`);
  rows.forEach(([criterionId, requirementId, name, criterion, condition, method, question], i) => {
    const r = 19 + i;
    const cells = [
      `<c r="A${r}" s="0"><v>9</v></c>`, s(`B${r}`, '架空の分類', 0, i === 0), s(`C${r}`, requirementId.slice(0, 3)), s(`D${r}`, '架空の中分類'), s(`E${r}`, requirementId), s(`F${r}`, name), s(`G${r}`, `${name}に関する要求事項。`), s(`H${r}`, '★3'), s(`I${r}`, criterionId), s(`J${r}`, criterion), s(`K${r}`, '統治(GV)'),
      input(`L${r}`, fill[`L${r}`]), input(`M${r}`, fill[`M${r}`]), s(`N${r}`, condition), s(`O${r}`, method), input(`P${r}`, fill[`P${r}`]),
      question ? s(`Q${r}`, question) : `<c r="Q${r}" s="0"/>`, input(`R${r}`, fill[`R${r}`]), input(`U${r}`, fill[`U${r}`]),
    ];
    star3Rows.push(`<row r="${r}" ht="60" customHeight="1">${cells.join('')}</row>`);
  });
  const last = 18 + rows.length;
  const star3Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:U${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="18" topLeftCell="A19" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="11" width="14" customWidth="1"/><col min="12" max="18" width="30" customWidth="1"/><col min="20" max="20" width="9" hidden="1" customWidth="1"/></cols><sheetData>${star3Rows.join('')}</sheetData><sheetProtection formatColumns="0" formatRows="0" autoFilter="0"/><autoFilter ref="A18:T${last}"/><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells><conditionalFormatting sqref="P19:P${last}"><cfRule type="cellIs" dxfId="0" priority="1" operator="equal"><formula>"不適合"</formula></cfRule></conditionalFormatting><dataValidations count="3"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="P19:P${last}"><formula1>"適合,不適合"</formula1></dataValidation><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="L19:L${last}"><formula1>"○"</formula1></dataValidation><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="P7 P12"><formula1>"はい"</formula1></dataValidation></dataValidations><printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="8" scale="50" fitToHeight="0" orientation="landscape"/><headerFooter><oddFooter>&amp;C&amp;P/&amp;N</oddFooter></headerFooter></worksheet>`;

  const star4Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:B2"/><sheetData><row r="1">${s('A1', '★4用の様式（本ツールは変更しない）', 2)}</row><row r="2">${s('A2', '評価基準No.', 2)}${blank('B2')}</row></sheetData></worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCE4D6"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyProtection="1"><alignment vertical="top" wrapText="1"/><protection locked="0"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs></styleSheet>`;

  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(SCOPE_SHEET)}" sheetId="1" r:id="rId1"/><sheet name="${esc(STAR3_SHEET)}" sheetId="2" r:id="rId2"/><sheet name="${esc(STAR4_SHEET)}" sheetId="3" r:id="rId3"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="1">${esc(STAR3_SHEET)}!$A$1:$R$${last}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="1">${esc(STAR3_SHEET)}!$18:$18</definedName></definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>` },
    { name: 'xl/worksheets/sheet1.xml', data: scopeXml },
    { name: 'xl/worksheets/sheet2.xml', data: star3Xml },
    { name: 'xl/worksheets/sheet3.xml', data: star4Xml },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/sharedStrings.xml', data: '' },
  ];
  files.at(-1).data = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.join('')}</sst>`;
  return createZip(files, codec);
}

/** A snapshot built from the synthetic workbook, with that workbook registered as a verified template. */
export async function fixtureSnapshot(options = {}) {
  const { buildSnapshot } = await import('../../packages/core/src/standard/snapshot.mjs');
  const { sha256Hex } = await import('../../packages/core/src/hash.mjs');
  const bytes = buildFixtureWorkbook(options);
  const template = await parseAssessmentTemplate(openWorkbook(bytes, codec));
  const knownTemplates = [{ documentId: 'SCS-410AP', version: 'fixture', sourceSha256: await sha256Hex(bytes), fingerprint: template.fingerprint, mapping: describeMapping(template) }];
  const snapshot = await buildSnapshot({ template, sources: [{ documentId: 'SCS-410AP', fileName: 'fixture.xlsx', sha256: await sha256Hex(bytes), bytes: bytes.length }], knownTemplates });
  return { bytes, template, snapshot, knownTemplates };
}

export const AT = '2026-12-10T00:00:00.000Z';
export const user = (extra = {}) => ({ at: AT, origin: 'user', confirmed: false, ...extra });
export const confirmed = (extra = {}) => ({ at: AT, origin: 'user', confirmed: true, by: 'テスト担当', ...extra });
