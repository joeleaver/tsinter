/* The checker codes that never gate a JavaScript file. */

import * as ts from "../ts7/adapter.js";
import { isJsSourceFileName, JS_ANY_OPERATOR_CODES, JS_RELAXED_TSC_CODES } from "../shared.js";

/* Finding 5: tsgo's strict CommonJS modeling fires checker codes on JS
 * shapes 5.9.3 accepted, and the real hazards those shapes carry are fenced
 * by scriptc's OWN analysis, never by these codes — so for JS FILES ONLY
 * they join the relaxation (TS sources keep the full gate; the order-parity
 * harness holds both lanes to identical verdicts, so a case where 5.9.3
 * itself raises one of these on a JS file would fail there, not slip by):
 *  - TS2309 ("export assignment with other exported elements") on the
 *    table-then-member pattern — cjsExportDiscardReason names every export
 *    Node actually discards.
 *  - TS2323 ("cannot redeclare exported variable") on symbol-keyed expando
 *    assignments in CJS classes (`this[kSym] = v` under `module.exports =
 *    Class`) — 5.9.3 synthesized expando symbols, tsgo trips its
 *    redeclaration check instead (the corpus's countdown fixture). */
const TS7_JS_RELAXED_EXTRA: ReadonlySet<number> = new Set([2309, 2323]);

export function suppressedJsStrictness7(d: ts.Diagnostic): boolean {
  const file = d.fileName;
  if (!file || !isJsSourceFileName(file)) return false;
  if (JS_RELAXED_TSC_CODES.has(d.code) || TS7_JS_RELAXED_EXTRA.has(d.code)) return true;
  // The 8xxx range is TypeScript's JSDoc-specific diagnostic family
  // (malformed tags, signature/tag mismatches): comment semantics with no
  // runtime meaning in a JS file.
  if (d.code >= 8000 && d.code <= 8999) return true;
  if (JS_ANY_OPERATOR_CODES.has(d.code)) {
    return ts.flattenDiagnosticMessageText(d, "\n").includes("'any'");
  }
  return false;
}
