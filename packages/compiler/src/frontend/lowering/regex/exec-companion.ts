/* Board #301's regex lowering: exec/match result COMPANIONS. A binding
 * every write of which is a direct `re.exec(s)` / `s.match(re)` call (or
 * null) in its declaring function keeps the match's capture positions
 * and subject in hidden locals, so `m.index`, `m.input` and `m.groups`
 * read Node's values (the result itself stays the honest string[] row —
 * its nonparticipating captures undefined on the WasmGC lanes, S064). */
import * as ts from "../../ts7/adapter.js";
import type { FnCtx } from "../fn-ctx.js";
import type { Lowerer } from "../lowerer.js";
import { F64, IrExpr, IrStmt, STRING, UNDEFINED_T, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isMatchSliceType, lowerGroupsProjection, namedCaptureGroupsOfPattern } from "../exprs/regex-groups.js";
import { NUMS, unparen, strLit, num, ref, bin, helperName } from "./ir-helpers.js";
import { staticRegexOf } from "./static-facts.js";

export interface ExecCompanionEntry {
  posId: string;
  inputId: string;
  ctx: FnCtx;
  /** the named groups of the one static pattern every write uses, or null
   * when the writes' regexes are not one statically known pattern */
  groups: { name: string; index: number }[] | null;
  /** every write is s.match(re) over a statically global regex */
  globalMatch: boolean;
}

export interface ExecCompanionUse {
  subject(e: IrExpr): IrExpr;
  pos(): IrExpr;
}

/* ── exec / match result companions ───────────────────────────────────── */

/** Is `e` a direct stdlib `re.exec(s)` / `s.match(re)`? Answers the regex
 * argument expression. */
function execOrMatchRegexOf(L: Lowerer, e: ts.Expression): ts.Expression | null {
  const c = unparen(e);
  if (!ts.isCallExpression(c) || !ts.isPropertyAccessExpression(c.expression)) return null;
  const acc = c.expression;
  if (acc.questionDotToken || c.questionDotToken || c.arguments.length !== 1) return null;
  if (!L.isStdlibMember(acc)) return null;
  if (acc.name.text === "exec" && L.mapTypeOf(L.typeOf(acc.expression))?.kind === "regex") return acc.expression;
  if (
    acc.name.text === "match" && L.mapTypeOf(L.typeOf(acc.expression))?.kind === "string" &&
    L.mapTypeOf(L.typeOf(c.arguments[0]!))?.kind === "regex"
  ) {
    return c.arguments[0]!;
  }
  return null;
}

function isNullish(e: ts.Expression): boolean {
  const c = unparen(e);
  return c.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(c) && c.text === "undefined");
}

function enclosingFunction(n: ts.Node): ts.Node | undefined {
  for (let p = n.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionLike(p) || p.kind === ts.SyntaxKind.ClassStaticBlockDeclaration) return p;
  }
  return undefined;
}

/** The scan behind a companion: every write of `sym` inside `scope` must be
 * `sym = <exec/match call>` or `sym = null|undefined`, in the declaring
 * function; answers the regex expressions of those calls, plus whether any
 * companion member is read at all — or null when a write disqualifies. */
function companionWrites(L: Lowerer, scope: ts.Node, sym: ts.Symbol, declFn: ts.Node | undefined, declName: ts.Node):
  { regexes: ts.Expression[]; read: boolean } | null {
  let ok = true;
  let read = false;
  const regexes: ts.Expression[] = [];
  ts.walkPreorder(scope, (n) => {
    if (!ok) return "stop";
    if (!ts.isIdentifier(n) || n === declName) return undefined;
    if (L.checker.getSymbolAtLocation(n) !== sym) return undefined;
    let top: ts.Node = n;
    while (top.parent !== undefined && ts.isParenthesizedExpression(top.parent)) top = top.parent;
    const p = top.parent;
    if (p === undefined) return undefined;
    if (ts.isPropertyAccessExpression(p) && p.expression === top) {
      const name = p.name.text;
      if (name === "index" || name === "input" || name === "groups") read = true;
      return undefined;
    }
    if (ts.isNonNullExpression(p) && p.parent !== undefined && ts.isPropertyAccessExpression(p.parent)) {
      const name = p.parent.name.text;
      if (name === "index" || name === "input" || name === "groups") read = true;
      return undefined;
    }
    if (ts.isBinaryExpression(p) && p.left === top) {
      const op = p.operatorToken.kind;
      if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) {
        if (op !== ts.SyntaxKind.EqualsToken) { ok = false; return "stop"; }
        if (isNullish(p.right)) return undefined;
        const re = execOrMatchRegexOf(L, p.right);
        if (re === null || enclosingFunction(p) !== declFn) { ok = false; return "stop"; }
        regexes.push(re);
      }
      return undefined;
    }
    if (
      ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
        (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) ||
      ts.isArrayLiteralExpression(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadElement(p) ||
      ts.isPropertyAssignment(p) || ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === top)
    ) {
      // possibly a destructuring / loop write — no companion for this one
      ok = false;
      return "stop";
    }
    return undefined;
  });
  return ok ? { regexes, read } : null;
}

/** The declaration interception (lowerVarStatement): declares the hidden
 * companions of an eligible exec/match result binding that reads
 * `.index` / `.input` / `.groups`, and registers it. The ordinary
 * declaration lowering follows (its initializer finds the registration
 * through execCompanionFor). */
export function lowerExecCompanionDecl(L: Lowerer, decl: ts.VariableDeclaration): IrStmt[] | null {
  if (!ts.isIdentifier(decl.name)) return null;
  const sym = L.checker.getSymbolAtLocation(decl.name);
  if (!sym || L.tdzPredeclared.has(sym)) return null;
  const declared = L.mapTypeOf(L.typeOf(decl.name));
  if (!declared || !isMatchSliceType(L, declared)) return null;
  const regexes: ts.Expression[] = [];
  if (decl.initializer !== undefined && !isNullish(decl.initializer)) {
    const re = execOrMatchRegexOf(L, decl.initializer);
    if (re === null) return null;
    regexes.push(re);
  }
  const declFn = enclosingFunction(decl);
  const scope = declFn ?? decl.getSourceFile();
  const scan = companionWrites(L, scope, sym, declFn, decl.name);
  if (scan === null || !scan.read) return null;
  regexes.push(...scan.regexes);
  // .groups: known when every write's regex is the same static pattern
  let groups: { name: string; index: number }[] | null = null;
  const pats = regexes.map((r) => staticRegexOf(L, r));
  if (pats.length > 0 && pats.every((p) => p !== null && p.pattern === pats[0]!.pattern)) {
    groups = namedCaptureGroupsOfPattern(pats[0]!.pattern);
  }
  const loc = locOf(decl);
  const pos = L.declareHiddenMutableLocal("%mpos", NUMS);
  const input = L.declareHiddenMutableLocal("%minput", STRING);
  // every write a match() over a statically GLOBAL regex: the every-match
  // array, whose .index/.input Node answers undefined — refused at compile
  // time (a mix of shapes keeps the run-time check)
  const globalMatch = regexes.length > 0 && regexes.every((re, k) => {
    const p = re.parent;
    const isMatch = p !== undefined && ts.isCallExpression(p) && p.arguments.includes(re);
    return isMatch && (pats[k]?.flags.includes("g") ?? false);
  });
  L.execCompanions.set(sym, { posId: pos.id, inputId: input.id, ctx: L.ctx, groups, globalMatch });
  return [
    { kind: "varDecl", localId: pos.id, init: { kind: "arrayLit", elems: [], type: NUMS, loc }, loc },
    { kind: "varDecl", localId: input.id, init: strLit("", loc), loc },
  ];
}

/** Why a `.index` / `.input` / `.groups` read on a match result found no
 * companion — the refusal hint's second half (surfaces/provenance.ts). */
export function companionRejectionReason(L: Lowerer, recv: ts.Expression, member: string): string {
  let r: ts.Expression = recv;
  while (ts.isParenthesizedExpression(r) || ts.isNonNullExpression(r)) r = r.expression;
  if (!ts.isIdentifier(r)) {
    return "this result is not held in a variable — bind it first (`const m = re.exec(s)`)";
  }
  const sym = L.resolveValueSymbol(r);
  const entry = sym ? L.execCompanions.get(sym) : undefined;
  if (entry !== undefined && entry.ctx !== L.ctx) {
    return `'${r.text}' is read inside a closure, away from the function that assigned it`;
  }
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl === undefined) return `'${r.text}' has no declaration this lowering can follow`;
  if (ts.isParameter(decl)) return `'${r.text}' is a parameter — the exec/match call happened in another function`;
  if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) {
    return `'${r.text}' is not a plain local variable (a destructured binding, a loop variable or a property)`;
  }
  if (ts.isVariableDeclarationList(decl.parent) && (ts.isForOfStatement(decl.parent.parent) || ts.isForInStatement(decl.parent.parent))) {
    return `'${r.text}' is a for-of/for-in binding over something other than a direct s.matchAll(re)`;
  }
  const initRe = decl.initializer !== undefined && !isNullish(decl.initializer) ? execOrMatchRegexOf(L, decl.initializer) : undefined;
  if (initRe === null) {
    return `'${r.text}' is initialized from something other than a direct exec/match call (an alias, a function's result, an array element)`;
  }
  if (member === "groups" && initRe !== undefined && staticRegexOf(L, initRe) === null) {
    return "the regex is not statically known (a parameter or a computed value), so its group names are not";
  }
  return `'${r.text}' is also assigned from something other than a direct exec/match call, destructured into, or assigned inside a closure`;
}

/** The companion of the binding an exec/match call is assigned to (its
 * initializer, or `m = call` — through parentheses), in this function. */
export function execCompanionFor(L: Lowerer, call: ts.CallExpression): ExecCompanionUse | null {
  if (L.execCompanions.size === 0) return null;
  let top: ts.Node = call;
  while (top.parent !== undefined && ts.isParenthesizedExpression(top.parent)) top = top.parent;
  const p = top.parent;
  let name: ts.Node | null = null;
  if (p !== undefined && ts.isVariableDeclaration(p) && p.initializer === top && ts.isIdentifier(p.name)) name = p.name;
  if (
    p !== undefined && ts.isBinaryExpression(p) && p.right === top &&
    p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(unparen(p.left))
  ) {
    name = unparen(p.left);
  }
  if (name === null) return null;
  const sym = L.checker.getSymbolAtLocation(name);
  const entry = sym ? L.execCompanions.get(sym) : undefined;
  if (entry === undefined || entry.ctx !== L.ctx) return null;
  const loc = locOf(call);
  return {
    subject: (e) => ({ kind: "assignExpr", localId: entry.inputId, value: e, type: STRING, loc }),
    pos: () => ref(entry.posId, NUMS, loc),
  };
}

/** `m.index` / `m.input` / `m.groups` on a companion binding narrowed to
 * its row (string[]). The every-match form of a GLOBAL match has neither
 * (Node: undefined) — its positions are empty, and the read throws a
 * named Error rather than invent a number. */
export function lowerExecCompanionRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  const name = expr.name.text;
  if (name !== "index" && name !== "input" && name !== "groups") return null;
  let r: ts.Expression = expr.expression;
  while (ts.isParenthesizedExpression(r) || ts.isNonNullExpression(r)) r = r.expression;
  if (!ts.isIdentifier(r)) return null;
  const sym = L.resolveValueSymbol(r);
  const entry = sym ? L.execCompanions.get(sym) : undefined;
  if (entry === undefined || entry.ctx !== L.ctx) return null;
  const recvT = L.mapTypeOf(L.typeOf(expr.expression));
  if (!recvT || !typeEquals(recvT, arrayOf(STRING))) return null;
  const loc = locOf(expr);
  if (name === "groups") {
    if (entry.groups === null) return null;
    if (entry.groups.length === 0) return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
    return lowerGroupsProjection(L, L.lowerExpr(expr.expression), entry.groups, loc);
  }
  if (entry.globalMatch) {
    L.unsupported(
      "SC1120",
      expr,
      `'.${name}' of a global match() result (Node answers undefined: the every-match array has no ${name})`,
    );
  }
  const resultT = name === "index" ? F64 : STRING;
  const fn = helperName(L, `companion:${name}`, (fname) => {
    const P = "p.0";
    const I = "i.0";
    const body: IrStmt[] = [
      {
        kind: "if",
        cond: bin("===", { kind: "arrIntrinsic", method: "length", receiver: ref(P, NUMS, loc), args: [], type: F64, loc }, num(0, loc), loc),
        // GH #86: a runtime fence — it ends the program (one helper serves
        // every read site, so the text names no single line).
        then: [{
          kind: "runtimeFence",
          code: "SC1120",
          message: `'.${name}' of a global match() result (Node: undefined) is not supported: the every-match array has no ${name} [SC1120 at a read of a match result]`,
          loc,
        }],
        else_: null,
        loc,
      },
      {
        kind: "return",
        value: name === "index"
          ? { kind: "arrayGet", arr: ref(P, NUMS, loc), index: num(0, loc), type: F64, loc }
          : ref(I, STRING, loc),
        loc,
      },
    ];
    return {
      name: fname,
      params: [{ localId: P, name: "p", type: NUMS }, { localId: I, name: "i", type: STRING }],
      returnType: resultT,
      locals: [
        { id: P, name: "p", type: NUMS, mutable: false },
        { id: I, name: "i", type: STRING, mutable: false },
      ],
      body,
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [ref(entry.posId, NUMS, loc), ref(entry.inputId, STRING, loc)], type: resultT, loc };
}
