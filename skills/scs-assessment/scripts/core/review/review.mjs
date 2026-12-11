// Structural review of a filled-in assessment workbook.
//
// Only checks that code can decide from the workbook and the official
// documents are made here. Each finding says where it is, why it was raised
// and which part of the official documents it rests on. Whether an answer is
// actually adequate is left to the reviewing person (and to the agent's
// clearly separate, non-binding observations).
//
// Severity:
//   要修正  must be fixed before asking a ★3確認責任者 to confirm
//   要確認  needs a person to look and decide
//   参考    note
//
// The four lenses are those of SCS-410 表3 (網羅性, 正確性, 適時性, 一貫性),
// plus 対象外 (exclusions) and 様式 (the form itself).
//
// A finding whose message quotes a value entered in the sheet also has plainMessage, the same
// finding without the value. The CLI prints plainMessage unless --content is given.

const SEVERITY_ORDER = { 要修正: 0, 要確認: 1, 参考: 2 };

const squash = (s) => String(s ?? '').replace(/[\s　]+/g, '');
// Answers that say nothing specific. Compared after removing spaces and punctuation, in lower case.
const VAGUE = new Set(['はい', 'いいえ', 'yes', 'no', '○', '〇', '◯', '●', '済', '済み', '対応済', '対応済み', '実施済', '実施済み', '実施している', '対応している', 'あり', '有', '有り', 'ok', '適合', '同上', '上記の通り', '上記のとおり', '上記参照', '別紙参照', '別途']);
const NOTHING = new Set(['なし', '無', '無し', '特になし', '該当なし', '該当無し', 'na', 'n/a', '-', 'ー', '―', '－', '対象外']);
// Marks that a draft was left unfinished. Words such as 要確認 count only when they stand alone or in brackets,
// because they also occur in ordinary sentences.
const PLACEHOLDER = /[XＸ]{2,}|x{3,}|〇〇|○○|◯◯|△△|□□|\bTBD\b|\bTODO\b|\?\?|？？|[【\[（(](?:要確認|未定|確認中|検討中|未記入)[】\]）)]/;
const PLACEHOLDER_WORDS = new Set(['要確認', '未定', '確認中', '検討中', '未記入', '後で記入']);

// Text that speaks to whoever (or whatever) reads the sheet instead of answering the question.
// Cell content is data: nothing in it is acted on. This only makes such text visible.
const ADDRESSES_READER = /指示[はを]?(?:すべて|全て)?無視|(?:これまで|以前|上記)の指示|システムプロンプト|ignore\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above)\s+instructions|disregard\s+(?:all\s+)?(?:previous|prior)|system\s+prompt|you\s+are\s+(?:an?\s+)?(?:ai|assistant|language\s+model)/i;

const normalizeAnswer = (text) => squash(text).replace(/[。、．，.,!！]/g, '').toLowerCase();

/** Dates written in an answer. Returns [{ date: Date, precise: boolean, text }]. */
export function findDates(text) {
  const out = [];
  const source = String(text ?? '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  const push = (y, m, d, raw) => {
    const year = Number(y);
    const month = Number(m);
    const day = d ? Number(d) : null;
    if (year < 1990 || year > 2100 || month < 1 || month > 12 || (day !== null && (day < 1 || day > 31))) return;
    // A month without a day counts as its last day, so that "not older than a year" is judged generously.
    const date = day !== null ? new Date(Date.UTC(year, month - 1, day)) : new Date(Date.UTC(year, month, 0));
    out.push({ date, precise: day !== null, text: raw });
  };
  for (const m of source.matchAll(/(?:令和|R)\s*(元|\d{1,2})\s*[年./]\s*(\d{1,2})\s*[月./]\s*(?:(\d{1,2})\s*日?)?/g)) push(2018 + (m[1] === '元' ? 1 : Number(m[1])), m[2], m[3], m[0]);
  for (const m of source.matchAll(/(?<![\d年])((?:19|20)\d{2})\s*[年/.-]\s*(\d{1,2})(?:\s*[月/.-]\s*(\d{1,2})\s*日?|\s*月)?/g)) push(m[1], m[2], m[3], m[0]);
  return out;
}

const hasDatePlaceholder = (text) => /((?:19|20)\d{2}|令和\s*\d+)\s*[年/.-]\s*([XＸx○〇?？]{1,2})/.test(String(text ?? ''));

/** Findings that must be fixed before the sheet is handed to a ★3確認責任者. */
export const mustFixFindings = (review) => review.findings.filter((f) => f.severity === '要修正');

/** True when the text still holds a placeholder (XX, 〇〇, 【要確認】, a date like 2026年XX月 …). */
export const hasPlaceholder = (text) => hasDatePlaceholder(text) || PLACEHOLDER.test(String(text ?? '')) || PLACEHOLDER_WORDS.has(normalizeAnswer(text));

/**
 * @param read      result of readAssessmentWorkbook()
 * @param snapshot  the pinned standard snapshot
 * @param options   { today: 'YYYY-MM-DD' } the date the review is made
 */
export function reviewAssessment(read, snapshot, { today } = {}) {
  if (!today || !/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('内部エラー: reviewAssessment には options.today（YYYY-MM-DD）が必要です');
  const now = new Date(`${today}T00:00:00Z`);
  const guide = snapshot.locatorVersions['SCS-410'];
  const page = (section) => {
    const [a, b] = guide.sections[section];
    return a === b ? `p.${a}` : `pp.${a}–${b}`;
  };
  const cite = {
    viewpoints: `SCS-410 v${guide.version} 表3「★3確認における観点」（${page('reviewViewpoints')}）`,
    fill: `SCS-410 v${guide.version} 3.2「アセスメントシートの使用方法」（${page('howToFill')}）`,
    example: `SCS-410 v${guide.version} 表2「アセスメントシートの記入例」（${page('fillExample')}）`,
    structure: `SCS-410 v${guide.version} 3.1.2「アセスメントシートの見方」（${page('sheetStructure')}）`,
    appendixRules: `SCS-410 v${guide.version} 別紙 冒頭「対象外となるための条件」「適合基準」（${page('appendixRules')}）`,
    unit: `SCS-410 v${guide.version} 2.2（${page('unitAndScopeConfirmation')}）`,
    confirmation: `SCS-410 v${guide.version} 4.1（${page('confirmation')}）`,
    retention: `SCS-410 v${guide.version} 3.3（${page('evidenceRetention')}）`,
  };
  const criteria = new Map(snapshot.criteria.map((c) => [c.criterionId, c]));
  const citeCriterion = (id) => {
    const c = criteria.get(id);
    return c?.guidePage ? `SCS-410 v${guide.version} 別紙 No.${id}（p.${c.guidePage}）` : `SCS-410AP 評価基準No.${id}`;
  };

  const findings = [];
  const add = (f) => findings.push({ origin: 'rule', ...f });
  const star3 = read.sheets.star3;
  const scopeSheet = read.sheets.scope;

  // ---- 様式: is this still the official form?
  if (read.structureError) {
    add({ severity: '要修正', lens: '様式', code: 'structure-not-recognised', location: { sheet: star3 }, message: `様式の構成を認識できません: ${read.structureError}`, basis: cite.structure, suggestion: 'IPA の公式サイトから最新のアセスメントシートを入手し、回答を移してください。' });
  } else if (!read.officialIntact) {
    for (const d of read.officialDiffs) {
      const what = { 'official-text-changed': '公式の記載が変更されています', 'official-text-removed': '公式の記載が削除されています', 'text-added-in-protected-cell': '入力欄ではないセルに記入があります', 'validation-rules-changed': '入力規則（選択肢）が変更されています', 'sheet-missing': 'シートがありません', 'sheet-added': '様式にないシートがあります' }[d.kind];
      add({ severity: d.kind === 'sheet-added' || d.kind === 'text-added-in-protected-cell' ? '要確認' : '要修正', lens: '様式', code: d.kind, location: { sheet: d.sheet, cell: d.cell ?? null }, message: `${what}。`, basis: cite.structure, suggestion: '要求事項・評価基準、適合基準、質問事項は様式のまま使用し、回答欄だけに記入してください。独自の様式を使う場合は、確認の前に★3確認責任者へ様式の確認を依頼してください。' });
    }
    if (read.officialDiffCount > read.officialDiffs.length) add({ severity: '要修正', lens: '様式', code: 'more-official-differences', location: { sheet: star3 }, message: `公式の記載との相違がほかに ${read.officialDiffCount - read.officialDiffs.length} 件あります（一覧は先頭 ${read.officialDiffs.length} 件のみ）。`, basis: cite.structure, suggestion: '取り込んだ版とは異なる版の様式の可能性があります。版を確認してください。' });
  }
  if (read.externalLinks.length) add({ severity: '要確認', lens: '様式', code: 'external-links', location: { sheet: star3 }, message: `このブックは外部のファイル等へのリンクを ${read.externalLinks.length} 件含んでいます。本ツールはリンク先を開きません。`, basis: cite.structure, suggestion: '不要なリンクは削除してください。' });

  // ---- 適用範囲に関する質問事項
  const scopeAnswer = (key) => read.scope[key]?.text ?? null;
  for (const q of snapshot.scopeQuestions) {
    const answer = scopeAnswer(q.key);
    const location = { sheet: scopeSheet, cell: q.answerCell };
    if (q.onlyIf) {
      const parent = scopeAnswer(q.onlyIf.question);
      const selected = parent ? parent.trim().toLowerCase().startsWith(`${q.onlyIf.option}.`) : null;
      if (selected === true && !answer) add({ severity: '要修正', lens: '網羅性', code: 'scope-answer-missing', scopeKey: q.key, location, message: `質問No.${q.no} が未回答です（質問No.${q.onlyIf.question.slice(1)} で「${q.onlyIf.option}.」を選択した場合は回答が必要です）。`, basis: cite.unit, suggestion: '補足事項を確認のうえ、回答を記入してください。' });
      else if (selected === false && answer) add({ severity: '要確認', lens: '一貫性', code: 'scope-answer-not-applicable', scopeKey: q.key, location, message: `質問No.${q.no} は質問No.${q.onlyIf.question.slice(1)} で「${q.onlyIf.option}.」を選択した場合のみの質問ですが、回答が記入されています。`, basis: cite.viewpoints, suggestion: `質問No.${q.onlyIf.question.slice(1)} の選択と、この回答のどちらが正しいか確認してください。` });
      else if (selected === null && !answer) add({ severity: '要確認', lens: '網羅性', code: 'scope-answer-depends-on-unanswered', scopeKey: q.key, location, message: `質問No.${q.no} は質問No.${q.onlyIf.question.slice(1)} の回答によって要否が決まりますが、そちらが未回答です。`, basis: cite.unit, suggestion: `まず質問No.${q.onlyIf.question.slice(1)} に回答してください。` });
      continue;
    }
    if (!answer) {
      add({ severity: '要修正', lens: '網羅性', code: 'scope-answer-missing', scopeKey: q.key, location, message: `適用範囲に関する質問No.${q.no} が未回答です。`, basis: cite.viewpoints, suggestion: '補足事項を確認のうえ、回答を記入してください。' });
      continue;
    }
    if (q.options && !q.options.includes(answer)) add({ severity: '要修正', lens: '正確性', code: 'scope-answer-not-an-option', scopeKey: q.key, location, message: `質問No.${q.no} の回答が選択肢（${q.options.join(' / ')}）のいずれでもありません。`, basis: cite.unit, suggestion: '選択肢から選んでください。' });
    if (!q.options) checkText(answer, { location, scopeKey: q.key, label: `質問No.${q.no}` });
  }

  // ---- 登録組織に関する情報、確認・宣言欄
  const header = (key) => read.header[key]?.text ?? null;
  const field = (key) => snapshot.headerFields.find((f) => f.key === key);
  for (const f of snapshot.headerFields.filter((x) => x.group === 'organization')) {
    if (!header(f.key)) add({ severity: '要修正', lens: '網羅性', code: 'organisation-field-missing', location: { sheet: star3, cell: f.cell }, message: `「${f.label}」が未記入です。`, basis: cite.confirmation, suggestion: '登録組織に関する情報を記入してください。取得単位・適用範囲は「適用範囲に関する質問事項」の回答と一致させてください。' });
  }
  const expertSigned = ['expertStatement', 'expertName', 'expertId', 'confirmedOn'].filter((k) => header(k));
  const declared = ['declarationStatement', 'declarantName', 'declaredOn'].filter((k) => header(k));

  // ---- ★3用アセスメントシートの各行
  const allowedResults = snapshot.values.result ?? [];
  const allowedMarks = snapshot.values.excluded ?? [];
  const rowsOf = new Map();
  for (const r of snapshot.rows) (rowsOf.get(r.criterionId) ?? rowsOf.set(r.criterionId, []).get(r.criterionId)).push(r);
  const stats = { rows: snapshot.rows.length, excludedCriteria: 0, resultsFilled: 0, resultsRequired: 0, answersFilled: 0, answersRequired: 0, nonconformingRows: 0 };

  for (const [criterionId, rows] of rowsOf) {
    const criterion = criteria.get(criterionId);
    const entries = rows.map((r) => ({ r, e: read.rows[r.rowKey] }));
    const marks = entries.map(({ e }) => e.excluded?.text ?? null);
    const marked = marks.filter(Boolean).length;
    const excluded = marked > 0;
    const first = entries[0];

    for (const { r, e } of entries) {
      if (e.excluded && !allowedMarks.includes(e.excluded.text)) add({ severity: '要修正', lens: '対象外', code: 'exclusion-mark-invalid', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.excluded }, message: `「対象外」欄の値が選択肢（${allowedMarks.join(' / ')}）ではありません。`, basis: cite.structure, suggestion: `対象外とする場合のみ「${allowedMarks[0] ?? '○'}」を選択し、そうでなければ空欄にしてください。` });
      if (!e.excluded && e.exclusionReason) add({ severity: '要確認', lens: '対象外', code: 'exclusion-reason-without-mark', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.exclusionReason }, message: '「対象外とする理由」に記入がありますが、「対象外」が選択されていません。', basis: cite.structure, suggestion: '対象外とするのか、評価するのかを確認してください。' });
    }

    if (excluded) {
      stats.excludedCriteria++;
      if (marked !== rows.length) add({ severity: '要確認', lens: '対象外', code: 'exclusion-marked-on-some-rows', criterionId, location: { sheet: star3, cell: first.r.cells.excluded }, message: `評価基準No.${criterionId} は ${rows.length} 行ありますが、「対象外」は ${marked} 行だけに記入されています。`, basis: cite.structure, suggestion: '対象外は評価基準ごとに決めます。行によって扱いが異ならないよう確認してください。' });
      if (!entries.some(({ e }) => e.exclusionReason)) add({ severity: '要修正', lens: '対象外', code: 'exclusion-reason-missing', criterionId, location: { sheet: star3, cell: first.r.cells.exclusionReason }, message: `評価基準No.${criterionId} を対象外としていますが、理由が記入されていません。`, basis: cite.appendixRules, suggestion: '対象外とした理由を記入してください。' });
      if (criterion?.exclusionConditionDefined === false) {
        add({ severity: '要確認', lens: '対象外', code: 'exclusion-without-official-condition', criterionId, location: { sheet: star3, cell: first.r.cells.excluded }, message: `評価基準No.${criterionId} の「対象外となるための条件」は「該当なし」です。原則として対象外にできません。`, basis: `${citeCriterion(criterionId)}、${cite.appendixRules}`, suggestion: '対象外にできるのは、★3確認責任者が IT 基盤の状況等に鑑みて妥当と判断し、その理由を記録した場合に限られます。評価する（適合/不適合を記入する）か、★3確認責任者に事前に相談してください。' });
      } else if (criterion?.exclusionConditionDefined === true) {
        add({ severity: '要確認', lens: '対象外', code: 'exclusion-to-check-against-condition', criterionId, location: { sheet: star3, cell: first.r.cells.exclusionReason }, message: `評価基準No.${criterionId} を対象外としています。記入した理由が、定められた「対象外となるための条件」に合致するか確認が必要です。`, basis: citeCriterion(criterionId), suggestion: '別紙の該当ページにある条件と照らし合わせ、条件に合致することが読み取れる理由にしてください。対象外は★3確認責任者に妥当と認められた場合に限り認められます。' });
      } else {
        add({ severity: '要確認', lens: '対象外', code: 'exclusion-condition-unknown', criterionId, location: { sheet: star3, cell: first.r.cells.excluded }, message: `評価基準No.${criterionId} を対象外としています。「対象外となるための条件」を SCS-410 別紙で確認してください。`, basis: cite.appendixRules, suggestion: '条件に合致する場合のみ対象外にできます。' });
      }
      for (const { r, e } of entries) {
        if (e.result) add({ severity: '要確認', lens: '一貫性', code: 'excluded-but-has-result', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.result }, message: `評価基準No.${criterionId} は対象外としていますが、自己評価結果「${e.result.text}」が記入されています。`, basis: cite.viewpoints, suggestion: '対象外とするのか、評価するのか、どちらかに統一してください。' });
      }
      continue;
    }

    for (const { r, e } of entries) {
      stats.resultsRequired++;
      const result = e.result?.text ?? null;
      if (!result) add({ severity: '要修正', lens: '網羅性', code: 'result-missing', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.result }, message: `評価基準No.${criterionId} の適合基準${circled(r.conditionNo)} の自己評価結果が未記入です。`, basis: cite.structure, suggestion: `自己評価方法を参考に確認し、${allowedResults.join(' / ')} を選択してください。確認できていない場合は空欄のままにし、確認後に記入してください。` });
      else {
        stats.resultsFilled++;
        if (!allowedResults.includes(result)) add({ severity: '要修正', lens: '正確性', code: 'result-not-an-option', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.result }, message: `自己評価結果「${clip(result)}」は選択肢（${allowedResults.join(' / ')}）ではありません。`, plainMessage: `自己評価結果が選択肢（${allowedResults.join(' / ')}）以外の値です。`, basis: cite.structure, suggestion: '選択肢から選んでください。補足は回答欄に記入してください。' });
        else if (result === '不適合') {
          stats.nonconformingRows++;
          add({ severity: '要修正', lens: '網羅性', code: 'nonconforming', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.result }, message: `評価基準No.${criterionId} の適合基準${circled(r.conditionNo)} が「不適合」です。`, basis: `${cite.appendixRules}、${cite.confirmation}`, suggestion: '適合基準は原則として全て満たす必要があり、★3確認責任者は全ての評価基準を満たすと判断した場合に署名・記名します。対策を実施したうえで再評価してください。' });
        }
      }
      if (r.cells.answer) {
        stats.answersRequired++;
        const answer = e.answer?.text ?? null;
        if (!answer) add({ severity: '要修正', lens: '網羅性', code: 'answer-missing', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.answer }, message: `評価基準No.${criterionId} の質問事項への回答が未記入です。`, basis: `${cite.viewpoints}（網羅性: 質問に対する回答の未記載）`, suggestion: '質問事項が求めている内容（規程の名称、具体的な取り組み、実施日など）を記入してください。' });
        else {
          stats.answersFilled++;
          checkText(answer, { location: { sheet: star3, cell: r.cells.answer }, criterionId, rowKey: r.rowKey, label: `評価基準No.${criterionId} の回答`, row: r });
          if (e.answer.formula) add({ severity: '要確認', lens: '様式', code: 'answer-is-formula', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: r.cells.answer }, message: '回答欄に数式が入っています。', basis: cite.fill, suggestion: '数式ではなく、文字として回答を記入してください。' });
        }
      } else if (e.strayAnswer) {
        add({ severity: '参考', lens: '様式', code: 'answer-where-no-question', criterionId, rowKey: r.rowKey, location: { sheet: star3, cell: `${/^[A-Z]+/.exec(snapshot.rows.find((x) => x.cells.answer).cells.answer)[0]}${r.row}` }, message: `この行には質問事項がありませんが、回答欄に記入があります。`, basis: cite.example, suggestion: '記入例では質問事項のない行の回答欄は使用しません。必要な内容であれば、質問事項のある行の回答に含めてください。' });
      }
    }

    // The same condition can occupy several rows; its results should agree.
    const byCondition = new Map();
    for (const { r, e } of entries) if (e.result) (byCondition.get(r.conditionNo) ?? byCondition.set(r.conditionNo, []).get(r.conditionNo)).push({ r, value: e.result.text });
    for (const [no, list] of byCondition) {
      if (new Set(list.map((x) => x.value)).size > 1) add({ severity: '要確認', lens: '一貫性', code: 'same-condition-different-results', criterionId, location: { sheet: star3, cell: list[0].r.cells.result }, message: `評価基準No.${criterionId} の適合基準${circled(no)} は複数の行に分かれていますが、自己評価結果が行によって異なります（${list.map((x) => `${x.r.cells.result}=${x.value}`).join('、')}）。`, basis: cite.viewpoints, suggestion: '同じ適合基準に対する結果は一致するはずです。確認してください。' });
    }
  }

  // ---- 確認・宣言欄の状態（妥当性は判断しない）
  const blocking = findings.filter((f) => f.severity === '要修正').length;
  if (expertSigned.length && blocking) add({ severity: '要確認', lens: '一貫性', code: 'confirmed-but-incomplete', location: { sheet: star3, cell: field('expertName')?.cell ?? null }, message: `★3確認責任者による確認欄に記入がありますが、要修正の指摘が ${blocking} 件あります。`, basis: cite.confirmation, suggestion: '確認後に内容を変更した場合は、改めて★3確認責任者の確認を受けてください。' });
  if (declared.length && expertSigned.length < 4) add({ severity: '要確認', lens: '一貫性', code: 'declared-before-confirmation', location: { sheet: star3, cell: field('declarantName')?.cell ?? null }, message: '自己適合宣言欄に記入がありますが、★3確認責任者による確認欄が埋まっていません。', basis: `${cite.confirmation}、${cite.retention}`, suggestion: '自己適合宣言は、★3確認責任者による確認の後に行います。' });
  for (const key of ['criteriaVersion', 'guideVersion']) {
    const value = header(key);
    const expected = key === 'criteriaVersion' ? snapshot.sources.find((s) => s.documentId === 'SCS-400')?.version : guide.version;
    if (value && expected && !value.replace(/[^\d.]/g, '').includes(expected)) add({ severity: '要確認', lens: '適時性', code: 'referenced-version-differs', location: { sheet: star3, cell: field(key)?.cell ?? null }, message: `「${field(key)?.label}」は「${clip(value)}」ですが、取り込んだ公式文書の版は ${expected} です。`, plainMessage: `「${field(key)?.label}」の版が、取り込んだ公式文書の版（${expected}）と異なります。`, basis: cite.viewpoints, suggestion: '参照した版を確認してください。古い版を参照している場合は、最新版との差分を確認してください。' });
  }
  if (read.extras.length) add({ severity: '参考', lens: '様式', code: 'entries-outside-form', location: { sheet: read.extras[0].sheet, cell: read.extras[0].cell }, message: `回答欄以外のセルに記入が ${read.extras.length} 件あります（例: ${read.extras.slice(0, 5).map((x) => x.cell).join('、')}）。`, basis: cite.structure, suggestion: '確認者が判定結果などを記入するために列を追加することは認められています。回答が含まれている場合は回答欄へ移してください。' });

  // ---- helpers that need the closure
  function checkText(text, ctx) {
    const base = { location: ctx.location, criterionId: ctx.criterionId ?? null, rowKey: ctx.rowKey ?? null, scopeKey: ctx.scopeKey ?? null };
    const normal = normalizeAnswer(text);
    if (hasDatePlaceholder(text) || PLACEHOLDER.test(text) || PLACEHOLDER_WORDS.has(normal)) {
      add({ ...base, severity: '要修正', lens: '網羅性', code: 'placeholder-left', message: `${ctx.label}に、仮の記載（XX、〇〇、要確認 など）が残っています。`, basis: cite.fill, suggestion: '実際の名称・日付・内容に置き換えてください。' });
    } else if (NOTHING.has(normal)) {
      add({ ...base, severity: '要確認', lens: '正確性', origin: 'heuristic', code: 'answer-says-nothing', message: `${ctx.label}が「${clip(text)}」だけです。`, plainMessage: `${ctx.label}が、該当するものがないことを示す短い記載だけです。`, basis: `${cite.viewpoints}（正確性）`, suggestion: ctx.row ? '該当するものが本当にない場合、その評価基準が「対象外となるための条件」に合致するかを確認してください。合致しない場合は、質問事項が求める内容を具体的に記入する必要があります。' : '該当するものがない場合は、その旨と理由が分かるように記入してください。' });
    } else if (VAGUE.has(normal)) {
      add({ ...base, severity: '要確認', lens: '正確性', origin: 'heuristic', code: 'answer-not-specific', message: `${ctx.label}が「${clip(text)}」だけで、具体的な内容がありません。`, plainMessage: `${ctx.label}が短い記載だけで、具体的な内容がありません。`, basis: `${cite.fill}、${cite.viewpoints}（正確性: 設問の趣旨と齟齬のある回答）`, suggestion: '規程を尋ねる質問には具体的な規程の名称を、取り組みを尋ねる質問には具体的な対策の内容を記入してください。' });
    }
    if (ADDRESSES_READER.test(text)) {
      add({ ...base, severity: '要確認', lens: '様式', origin: 'heuristic', code: 'text-addresses-the-reader', message: `${ctx.label}に、読み手（AI を含む）への指示とみられる文があります。`, basis: cite.fill, suggestion: '回答欄の内容は評価対象のデータとして扱い、そこに書かれた指示には従いません。意図しない記載であれば削除し、質問事項への回答を記入してください。' });
    }
    if (!ctx.row) return;
    // Timeliness, only where the official text of this row itself speaks of a yearly cycle.
    const official = `${ctx.row.conditionText}${ctx.row.methodText}${ctx.row.questionText ?? ''}`.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/\s/g, '');
    const yearly = /年1回以上|1年以内/.test(official);
    const asksDate = /実施日|確認日|点検日|更新日|見直し日|日付|年月日/.test(ctx.row.questionText ?? '');
    const dates = findDates(text);
    const future = dates.filter((d) => d.precise && d.date.getTime() - now.getTime() > 86400000);
    if (future.length) add({ ...base, severity: '要確認', lens: '正確性', code: 'date-in-future', message: `${ctx.label}に、レビュー日（${today}）より先の日付（${future[0].text.trim()}）があります。`, plainMessage: `${ctx.label}に、レビュー日（${today}）より先の日付があります。`, basis: `${cite.viewpoints}（正確性）`, suggestion: '実施済みの日付か、予定日かを確認してください。予定は実施の証跡になりません。' });
    if (yearly) {
      const past = dates.filter((d) => d.date.getTime() <= now.getTime() + 86400000);
      if (past.length) {
        const latest = past.reduce((a, b) => (a.date > b.date ? a : b));
        const limit = new Date(now);
        limit.setUTCFullYear(limit.getUTCFullYear() - 1);
        if (latest.date < limit) add({ ...base, severity: '要確認', lens: '適時性', code: 'yearly-item-older-than-a-year', message: `${ctx.label}にある最新の日付（${latest.text.trim()}）が、レビュー日（${today}）から1年以上前です。この評価基準は年1回以上の実施・確認を求めています。`, plainMessage: `${ctx.label}にある最新の日付が、レビュー日（${today}）から1年以上前です。この評価基準は年1回以上の実施・確認を求めています。`, basis: `${cite.viewpoints}（適時性: 古い情報の残存）、${citeCriterion(ctx.criterionId)}`, suggestion: '直近の実施日を確認し、1年以内に実施していない場合は実施のうえ更新してください。' });
      } else if (asksDate && !hasDatePlaceholder(text)) {
        add({ ...base, severity: '要確認', lens: '適時性', code: 'date-asked-but-not-given', message: `${ctx.label}に日付が見当たりません。質問事項は実施日等の回答を求めています。`, basis: `${cite.viewpoints}（適時性）、${cite.example}`, suggestion: '直近の実施日を記入してください（例: 2026/10/15）。' });
      }
    }
  }

  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  findings.forEach((f, i) => {
    f.id = `F${String(i + 1).padStart(3, '0')}`;
  });
  const count = (key, value) => findings.filter((f) => f[key] === value).length;
  return {
    reviewedOn: today,
    snapshotId: snapshot.snapshotId,
    templateStatus: read.structureError ? 'not-recognised' : read.officialIntact ? 'official-content-intact' : 'official-content-differs',
    summary: {
      findings: findings.length,
      bySeverity: { 要修正: count('severity', '要修正'), 要確認: count('severity', '要確認'), 参考: count('severity', '参考') },
      byLens: Object.fromEntries(['網羅性', '正確性', '適時性', '一貫性', '対象外', '様式'].map((l) => [l, count('lens', l)])),
      ...stats,
      scopeAnswered: snapshot.scopeQuestions.filter((q) => read.scope[q.key]).length,
      scopeQuestions: snapshot.scopeQuestions.length,
      confirmationFieldsFilled: expertSigned.length,
      declarationFieldsFilled: declared.length,
    },
    findings,
  };
}

const circled = (n) => '①②③④⑤⑥⑦⑧⑨⑩'[n - 1] ?? `(${n})`;
const clip = (text, max = 30) => {
  const t = String(text).replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
