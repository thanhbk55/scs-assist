// Which scope answers a row depends on. A condition about 重要な機密情報 covers every item the
// organisation named in scope questions 8 and 11, and so on. Matched on the official wording of the row.

const SCOPE_LINKS = [
  [/重要な機密情報/, ['S8', 'S11']],
  [/事業継続上重要なシステム/, ['S10']],
  [/事業継続上重要な情報/, ['S9']],
  [/(?<!事業継続上)重要なシステム/, ['S12']],
  [/(?<!重要な)機密情報/, ['S7']],
];

/** Scope question keys whose answers this row has to cover. */
export const scopeLinks = (row) => [...new Set(SCOPE_LINKS.filter(([re]) => re.test(`${row.conditionText}${row.questionText ?? ''}`)).flatMap(([, keys]) => keys))];

/** Scope questions that classify information and systems; a change there concerns only the rows that depend on it. */
export const CLASSIFICATION_KEYS = new Set(SCOPE_LINKS.flatMap(([, keys]) => keys));
