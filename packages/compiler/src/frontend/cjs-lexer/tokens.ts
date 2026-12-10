/* The CJS lexer port's byte and token helpers (merve's identifier-byte
 * classification and maximal identifier runs, read from the raw source
 * text), the `require('spec')` / `exports` / `module.exports`
 * recognizers every detection site shares, and the whitespace-and-
 * comment skip after a table value. The port's design notes are in
 * lex.ts. */
import ts from "typescript5";

/** merve's byte classification: [A-Za-z_$] plus every non-ASCII byte. */
export function isIdentStartChar(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

/** End of the identifier run starting at `pos` (merve consumes maximal
 * identifier characters and nothing else — no member chains, no calls). */
export function identRunEnd(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && isIdentChar(text[i]!)) i++;
  return i;
}

/** True when the node's SOURCE spelling starts like a lexer identifier —
 * a `a`-escaped name parses to the same AST as its plain spelling,
 * but merve reads bytes and stops at the backslash. */
export function sourceSpellsIdentifier(node: ts.Node, sf: ts.SourceFile): boolean {
  const ch = sf.text[node.getStart(sf)];
  return ch !== undefined && isIdentStartChar(ch);
}

/** True when the node's WHOLE source span is one identifier run — what
 * merve takes for IDENT. Keywords count (`return this.x` satisfies the
 * defineProperty getter's `return IDENT.IDENT` because `this` lexes as an
 * identifier run — probed), escapes and private names do not. */
export function isIdentTokenNode(node: ts.Node, sf: ts.SourceFile): boolean {
  const start = node.getStart(sf);
  const ch = sf.text[start];
  return ch !== undefined && isIdentStartChar(ch) && identRunEnd(sf.text, start) === node.getEnd();
}

/** The identifier run at the node's START — the whole name when its
 * spelling is plain, the byte prefix merve consumed when a unicode escape
 * interrupts the run mid-name. */
export function identPrefixOf(node: ts.Node, sf: ts.SourceFile): string {
  const start = node.getStart(sf);
  return sf.text.slice(start, identRunEnd(sf.text, start));
}

/** The bare `require('spec')` call merve recognizes: callee is exactly the
 * identifier `require` (no optional chaining), one string-literal argument
 * (quotes only — templates never match). */
export function bareRequireSpecOf(e: ts.Node): string | null {
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined) return null;
  if (!ts.isIdentifier(e.expression) || e.expression.text !== "require") return null;
  if (e.arguments.length !== 1) return null;
  const arg = e.arguments[0]!;
  return ts.isStringLiteral(arg) ? arg.text : null;
}

/** The `require(...)` call at the very START of `e`'s source span, if any:
 * merve records the reexport as soon as it lexes `require('spec')` and any
 * TRAILER (`.foo`, `()`, `|| y`, `? a : b`) merely stops whatever scan
 * follows — so the recognizer descends the leftmost-child chain while it
 * still starts where `e` starts. A ParenthesizedExpression breaks the
 * chain naturally (its child starts after the `(`), matching merve. */
export function leadingRequireOf(e: ts.Expression, sf: ts.SourceFile): { spec: string; end: number } | null {
  const start = e.getStart(sf);
  let cur: ts.Node = e;
  for (;;) {
    const spec = bareRequireSpecOf(cur);
    if (spec !== null && cur.getStart(sf) === start) return { spec, end: cur.getEnd() };
    let first: ts.Node | undefined;
    ts.forEachChild(cur, (c) => {
      first ??= c;
    });
    if (first === undefined || first.getStart(sf) !== start) return null;
    cur = first;
  }
}

/** True when `e` is exactly the `exports` identifier. */
export function isExportsIdent(e: ts.Expression): boolean {
  return ts.isIdentifier(e) && e.text === "exports";
}

/** True when `e` is exactly `module.exports`. */
export function isModuleExports(e: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(e) &&
    e.questionDotToken === undefined &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === "module" &&
    ts.isIdentifier(e.name) &&
    e.name.text === "exports"
  );
}

/** Skips ECMA whitespace and comments forward from `pos` (merve's
 * commentWhitespace) and answers the next meaningful character (or ""). */
export function nextMeaningfulChar(text: string, pos: number): string {
  let i = pos;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === " " || (ch.charCodeAt(0) > 8 && ch.charCodeAt(0) < 14)) {
      i++;
    } else if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      if (nl < 0) return "";
      i = nl;
    } else if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      if (close < 0) return "";
      i = close + 2;
    } else {
      return ch;
    }
  }
  return "";
}
