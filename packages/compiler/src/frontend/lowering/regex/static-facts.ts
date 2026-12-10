/* Board #301's regex lowering: static regex facts — the (pattern, flags)
 * of a regex known at compile time, its capture count and named groups
 * by the one build-time regex compiler, and which captures always
 * participate in a match. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { namedCaptureGroupsOfPattern } from "../exprs/regex-groups.js";
// Deliberate boundary crossing: regex literals fold through the ONE build-time regex
// compiler (backend/wasm/regex-fold.ts) rather than a second frontend copy. Moving it
// out of backend/ is a separate change.
// eslint-disable-next-line no-restricted-imports
import { foldRegexLiteral } from "../../../backend/wasm/regex-fold.js";

/* ── static regex facts ───────────────────────────────────────────────── */

/** The (pattern, flags) of a regex expression known at compile time: a
 * literal, `new RegExp("…", "…")` over string literals, or a const bound
 * to one of those. */
export function staticRegexOf(L: Lowerer, e: ts.Expression): { pattern: string; flags: string } | null {
  let expr = e;
  while (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr)) expr = expr.expression;
  if (ts.isRegularExpressionLiteral(expr)) {
    const text = expr.text;
    const at = text.lastIndexOf("/");
    return { pattern: text.slice(1, at), flags: text.slice(at + 1) };
  }
  const isStr = (n: ts.Node | undefined): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
    n !== undefined && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));
  if (
    ts.isNewExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === "RegExp" &&
    L.isStdlibGlobal(expr.expression, "RegExp") && expr.arguments !== undefined &&
    expr.arguments.length >= 1 && expr.arguments.length <= 2 && isStr(expr.arguments[0]) &&
    (expr.arguments.length === 1 || isStr(expr.arguments[1]))
  ) {
    const flags = expr.arguments.length === 2 ? (expr.arguments[1] as ts.StringLiteral).text : "";
    return { pattern: (expr.arguments[0] as ts.StringLiteral).text, flags };
  }
  if (ts.isIdentifier(expr)) {
    const sym = L.resolveValueSymbol(expr);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return null;
    if (!ts.isVariableDeclarationList(decl.parent) || (decl.parent.flags & ts.NodeFlags.Const) === 0) return null;
    return staticRegexOf(L, decl.initializer);
  }
  return null;
}

/** Capture count (whole match included) and named groups of a static
 * regex, by the one regex compiler; null when it does not compile. */
export interface RegexShape {
  count: number;
  groups: { name: string; index: number }[];
  /** per capture index: always participates (captureAlwaysParticipates) */
  always: boolean[];
}

export function staticRegexShape(L: Lowerer, e: ts.Expression): RegexShape | null {
  const s = staticRegexOf(L, e);
  if (s === null) return null;
  const out = foldRegexLiteral(s.pattern, s.flags);
  if (out.kind !== "ok") return null;
  const groups = namedCaptureGroupsOfPattern(s.pattern);
  if (groups === null) return null;
  let always = captureAlwaysParticipates(s.pattern);
  if (always.length !== out.captureCount) always = new Array<boolean>(out.captureCount).fill(false);
  return { count: out.captureCount, groups, always };
}

/** Per capture (index 1..n; [0] the whole match): true when the capture
 * ALWAYS participates in a successful match — no enclosing (or own)
 * quantifier admits zero repetitions, no alternation sits around it, and
 * no lookaround encloses it. Conservative: anything unclear answers false
 * (the parameter then takes `string | undefined`, Node's exact values). */
export function captureAlwaysParticipates(pattern: string): boolean[] {
  interface Frame { kind: "top" | "group" | "look"; capture: number; caps: number[]; alt: boolean }
  const top: Frame = { kind: "top", capture: 0, caps: [], alt: false };
  const stack: Frame[] = [top];
  const risky = new Set<number>();
  let count = 0;
  let i = 0;
  const zeroQuant = (at: number): boolean => {
    const c = pattern[at];
    if (c === "?" || c === "*") return true;
    if (c === "{") {
      const m = /^\{(\d+)(,\d*)?\}/.exec(pattern.slice(at));
      return m !== null && Number(m[1]) === 0;
    }
    return false;
  };
  while (i < pattern.length) {
    const c = pattern[i]!;
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "[") {
      i++;
      while (i < pattern.length && pattern[i] !== "]") i += pattern[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    const cur = stack[stack.length - 1]!;
    if (c === "|") {
      cur.alt = true;
      i++;
      continue;
    }
    if (c === "(") {
      let kind: Frame["kind"] = "group";
      let capture = 0;
      if (pattern[i + 1] !== "?") {
        capture = ++count;
      } else if (pattern[i + 2] === "<" && pattern[i + 3] !== "=" && pattern[i + 3] !== "!") {
        capture = ++count; // (?<name>
      } else if (pattern[i + 2] === "=" || pattern[i + 2] === "!" || (pattern[i + 2] === "<" && (pattern[i + 3] === "=" || pattern[i + 3] === "!"))) {
        kind = "look";
      }
      stack.push({ kind, capture, caps: capture ? [capture] : [], alt: false });
      i++;
      continue;
    }
    if (c === ")") {
      const f = stack.length > 1 ? stack.pop()! : top;
      i++;
      // an alternation inside: captures in its branches may not take part
      if (f.alt) for (const k of f.caps) if (k !== f.capture) risky.add(k);
      if (f.kind === "look" || zeroQuant(i)) for (const k of f.caps) risky.add(k);
      stack[stack.length - 1]!.caps.push(...f.caps);
      continue;
    }
    i++;
  }
  // unclosed groups: give up on everything (the compiler judged the
  // pattern already; this is only a backstop)
  if (stack.length > 1) return new Array(count + 1).fill(false);
  if (top.alt) for (const k of top.caps) risky.add(k);
  const out = new Array<boolean>(count + 1).fill(true);
  for (const k of risky) out[k] = false;
  return out;
}
