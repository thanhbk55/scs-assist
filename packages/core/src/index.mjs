// Public surface of the core. Everything here is pure: no file system, no
// network, no process state. Adapters such as the CLI supply bytes, a
// raw-deflate codec and the current time.

export { openWorkbook, WorkbookError } from './xlsx/workbook.mjs';
export { ZipError } from './xlsx/zip.mjs';
export { sha256Hex, sha256Text } from './hash.mjs';
export { parseCriteriaWorkbook, StandardError } from './standard/criteria.mjs';
export { parseAssessmentTemplate, describeMapping } from './standard/template.mjs';
export { buildSnapshot, citeCriterion, diffSnapshots, guessDocumentId, identifyDocument, verifyTemplate, SNAPSHOT_SCHEMA_VERSION } from './standard/snapshot.mjs';
export { KNOWN_DOCUMENTS, KNOWN_TEMPLATES, LANDING_PAGE, REGISTRATION, VERIFIED_ON } from './standard/known.mjs';
export { readAssessmentWorkbook } from './assessment/read.mjs';
export { reviewAssessment, findDates, mustFixFindings } from './review/review.mjs';
export { planWrites, fillWorkbook, ExportError } from './export/fill.mjs';
export * from './workspace/model.mjs';
export * from './workspace/analyze.mjs';
export { DOCUMENT_TYPES, documentType, draftDocument, toCsv } from './documents/catalog.mjs';
export * from './reports/reports.mjs';
export * from './labels.mjs';
export { scopeLinks } from './workspace/scope-links.mjs';
export { hasPlaceholder } from './review/review.mjs';

export const CORE_VERSION = '0.1.2';
