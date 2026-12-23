/* Runtime format strings (board #237), the scan half: the IR shorthand
 * for the synthesized scan helpers, the format-string scan loop, and the
 * interned helpers that count a runtime format string's specifiers and
 * apply its arguments. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { FORMAT_SPECS } from "./format.js";
import { str, num } from "./shared.js";

/* ── runtime format strings (board #237) ─────────────────────────────── */

/** IR construction shorthand for the synthesized scan helpers. */
export const ref = (id: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: id, type, loc });

const f64Bin = (op: "+" | "-", l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left: l, right: r, type: F64, loc });

export const cmp = (op: "<" | ">=" | "===" | "!==", l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left: l, right: r, type: BOOL, loc });

const and = (l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left: l, right: r, type: BOOL, loc });

const assign = (localId: string, value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "assign", localId, value, loc });

const strI = (method: "length" | "charCodeAt" | "indexOf" | "slice", receiver: IrExpr, args: IrExpr[], type: IrType, loc: SrcLoc): IrExpr => ({
  kind: "strIntrinsic",
  method,
  receiver,
  args,
  type,
  loc,
});

/** The scan both runtime helpers share — formatWithOptionsInternal's loop
 * over the format string `f.0`, jumping between '%' signs with indexOf
 * (the skipped characters are never '%', so the visit order is the
 * original for-loop's exactly). `n1` is args.length (format included);
 * `a.0` the argument cursor. onSpec runs when a consuming specifier
 * (char code in `c.0`) takes argument `a.0` (already advanced); onPercent
 * when a '%%' collapses (either guard branch). */
function formatScanStmts(n1: IrExpr, onSpec: IrStmt[], onPercent: IrStmt[], loc: SrcLoc): IrStmt[] {
  const f = ref("f.0", STRING, loc);
  const i = ref("i.0", F64, loc);
  const c = ref("c.0", F64, loc);
  const a = ref("a.0", F64, loc);
  let isSpec: IrExpr | null = null;
  for (const code of FORMAT_SPECS) {
    const test = cmp("===", c, num(code, loc), loc);
    isSpec = isSpec === null ? test : { kind: "logical", op: "||", left: isSpec, right: test, type: BOOL, loc };
  }
  const isPct = cmp("===", c, num(37, loc), loc);
  return [
    { kind: "varDecl", localId: "a.0", init: num(0, loc), loc },
    { kind: "varDecl", localId: "lim.0", init: f64Bin("-", strI("length", f, [], F64, loc), num(1, loc), loc), loc },
    { kind: "varDecl", localId: "i.0", init: strI("indexOf", f, [str("%", loc), num(0, loc)], F64, loc), loc },
    { kind: "varDecl", localId: "c.0", init: num(0, loc), loc },
    {
      kind: "while",
      cond: and(cmp(">=", i, num(0, loc), loc), cmp("<", i, ref("lim.0", F64, loc), loc), loc),
      body: [
        assign("i.0", f64Bin("+", i, num(1, loc), loc), loc),
        assign("c.0", strI("charCodeAt", f, [i], F64, loc), loc),
        {
          kind: "if",
          cond: cmp("!==", f64Bin("+", a, num(1, loc), loc), n1, loc),
          then: [{
            kind: "if",
            cond: isSpec!,
            then: [assign("a.0", f64Bin("+", a, num(1, loc), loc), loc), ...onSpec],
            else_: [{ kind: "if", cond: isPct, then: onPercent, else_: null, loc }],
            loc,
          }],
          else_: [{ kind: "if", cond: isPct, then: onPercent, else_: null, loc }],
          loc,
        },
        assign("i.0", strI("indexOf", f, [str("%", loc), f64Bin("+", i, num(1, loc), loc)], F64, loc), loc),
      ],
      loc,
    },
  ];
}

const SCAN_LOCALS = (loc: SrcLoc): { id: string; name: string; type: IrType; mutable: boolean }[] => {
  void loc;
  return [
    { id: "a.0", name: "a", type: F64, mutable: true },
    { id: "lim.0", name: "lim", type: F64, mutable: false },
    { id: "i.0", name: "i", type: F64, mutable: true },
    { id: "c.0", name: "c", type: F64, mutable: true },
  ];
};

/** `%util.fmtspecs.<n>(f, n): number[]` — for each of the n arguments
 * after the format string, the char code of the specifier that consumes
 * it, or 0 when it is a rest argument. Interned once per module. */
export function formatSpecsHelper(L: Lowerer, loc: SrcLoc): string {
  const existing = L.inspectHelpers.get("fmtspecs");
  if (existing) return existing;
  const name = `%util.fmtspecs.${L.inspectHelpers.size}`;
  const arrT = arrayOf(F64);
  const out = ref("out.0", arrT, loc);
  const n = ref("n.0", F64, loc);
  const body: IrStmt[] = [
    { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: arrT, loc }, loc },
    { kind: "varDecl", localId: "k.0", init: num(0, loc), loc },
    {
      kind: "while",
      cond: cmp("<", ref("k.0", F64, loc), n, loc),
      body: [
        { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: out, args: [num(0, loc)], type: F64, loc }, loc },
        assign("k.0", f64Bin("+", ref("k.0", F64, loc), num(1, loc), loc), loc),
      ],
      loc,
    },
    ...formatScanStmts(
      f64Bin("+", n, num(1, loc), loc),
      [{
        kind: "arraySet",
        arr: out,
        index: f64Bin("-", ref("a.0", F64, loc), num(1, loc), loc),
        value: ref("c.0", F64, loc),
        within: true, // (one element per argument, pushed above)
        loc,
      }],
      [],
      loc,
    ),
    { kind: "return", value: out, loc },
  ];
  L.inspectHelpers.set("fmtspecs", name);
  L.liftedFns.push({
    name,
    params: [
      { localId: "f.0", name: "f", type: STRING },
      { localId: "n.0", name: "n", type: F64 },
    ],
    returnType: arrT,
    locals: [
      { id: "f.0", name: "f", type: STRING, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "out.0", name: "out", type: arrT, mutable: false },
      { id: "k.0", name: "k", type: F64, mutable: true },
      ...SCAN_LOCALS(loc),
    ],
    body,
    loc,
  });
  return name;
}

/** `%util.fmtapply.<n>(f, head, convs): string` — the scan again, now
 * building formatWithOptionsInternal's string: literal runs between
 * specifiers, `convs[a - 1]` for each consumed argument (the converted
 * text — "" for %c), '%%' collapsed, then the rest arguments' texts joined
 * with single spaces. `head` is the format argument's own rendering when
 * no substitution fired (Node's lastPos === 0: the first argument then
 * prints as an ordinary argument). Interned once per module. */
export function formatApplyHelper(L: Lowerer, loc: SrcLoc): string {
  const existing = L.inspectHelpers.get("fmtapply");
  if (existing) return existing;
  const name = `%util.fmtapply.${L.inspectHelpers.size}`;
  const convT = arrayOf(STRING);
  const f = ref("f.0", STRING, loc);
  const s = ref("s.0", STRING, loc);
  const a = ref("a.0", F64, loc);
  const i = ref("i.0", F64, loc);
  const lastPos = ref("lp.0", F64, loc);
  const n1 = ref("n1.0", F64, loc);
  const cat = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "strConcat", left: l, right: r, type: STRING, loc });
  const conv = (): IrExpr => ({
    kind: "arrayGet",
    arr: ref("cv.0", convT, loc),
    index: f64Bin("-", a, num(1, loc), loc),
    type: STRING,
    loc,
  });
  const body: IrStmt[] = [
    {
      kind: "varDecl",
      localId: "n1.0",
      init: f64Bin("+", { kind: "arrIntrinsic", method: "length", receiver: ref("cv.0", convT, loc), args: [], type: F64, loc }, num(1, loc), loc),
      loc,
    },
    { kind: "varDecl", localId: "s.0", init: str("", loc), loc },
    { kind: "varDecl", localId: "lp.0", init: num(0, loc), loc },
    ...formatScanStmts(
      n1,
      [
        {
          kind: "if",
          cond: cmp("!==", lastPos, f64Bin("-", i, num(1, loc), loc), loc),
          then: [assign("s.0", cat(s, strI("slice", f, [lastPos, f64Bin("-", i, num(1, loc), loc)], STRING, loc)), loc)],
          else_: null,
          loc,
        },
        assign("s.0", cat(s, conv()), loc),
        assign("lp.0", f64Bin("+", i, num(1, loc), loc), loc),
      ],
      [
        assign("s.0", cat(s, strI("slice", f, [lastPos, i], STRING, loc)), loc),
        assign("lp.0", f64Bin("+", i, num(1, loc), loc), loc),
      ],
      loc,
    ),
    {
      kind: "if",
      cond: cmp("!==", lastPos, num(0, loc), loc),
      then: [
        assign("a.0", f64Bin("+", a, num(1, loc), loc), loc),
        {
          kind: "if",
          cond: cmp("<", lastPos, strI("length", f, [], F64, loc), loc),
          then: [assign("s.0", cat(s, strI("slice", f, [lastPos], STRING, loc)), loc)],
          else_: null,
          loc,
        },
      ],
      else_: [assign("s.0", ref("h.0", STRING, loc), loc), assign("a.0", num(1, loc), loc)],
      loc,
    },
    {
      kind: "while",
      cond: cmp("<", a, n1, loc),
      body: [
        assign("s.0", cat(cat(s, str(" ", loc)), conv()), loc),
        assign("a.0", f64Bin("+", a, num(1, loc), loc), loc),
      ],
      loc,
    },
    { kind: "return", value: s, loc },
  ];
  L.inspectHelpers.set("fmtapply", name);
  L.liftedFns.push({
    name,
    params: [
      { localId: "f.0", name: "f", type: STRING },
      { localId: "h.0", name: "h", type: STRING },
      { localId: "cv.0", name: "cv", type: convT },
    ],
    returnType: STRING,
    locals: [
      { id: "f.0", name: "f", type: STRING, mutable: false },
      { id: "h.0", name: "h", type: STRING, mutable: false },
      { id: "cv.0", name: "cv", type: convT, mutable: false },
      { id: "n1.0", name: "n1", type: F64, mutable: false },
      { id: "s.0", name: "s", type: STRING, mutable: true },
      { id: "lp.0", name: "lp", type: F64, mutable: true },
      ...SCAN_LOCALS(loc),
    ],
    body,
    loc,
  });
  return name;
}
