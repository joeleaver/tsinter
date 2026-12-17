/* Runtime format strings (board #237), the call half: each argument's
 * conversions (or the diagnostic a fence would raise), console's
 * rest-argument rendering, and lowerRuntimeFormat for console and
 * util.format calls whose format string is not a compile-time constant. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, arrayOf, isUnitType, typeEquals, typeKey } from "../../../ir/nodes.js";
import { noLoweringDiag } from "../../../diagnostics/registry/type-rules.js";
import { type ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { PoisonError } from "../lower-errors.js";
import { beforeAssertion, nullElse, reassert } from "../exprs/non-null.js";
import { pureReemittable } from "../exprs/operands.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { lowerConsoleInspectArg } from "./console-value.js";
import { formatSArg, FORMAT_SPECS, convertSpecArg } from "./format.js";
import { ref, cmp, formatSpecsHelper, formatApplyHelper } from "./runtime-scan.js";
import { str, num } from "./shared.js";

/** One argument of a runtime-format call: its source node (diagnostic
 * anchor and checker type) and its lowered value. `noSpecs` names a
 * value no specifier may convert (console's boxed function values: Node's
 * %s prints a function's SOURCE text, which a binary does not carry). */
export interface RuntimeFormatArg {
  node: ts.Expression;
  value: IrExpr;
  noSpecs?: string;
}

/** Runs one conversion with its diagnostics captured: the IR, or the
 * fence diagnostic it would have raised. */
function tryConvert(L: Lowerer, node: ts.Node, build: () => IrExpr): { ir: IrExpr } | { diag: ScrDiagnostic } {
  const saved = L.diagSink;
  const sink: ScrDiagnostic[] = [];
  L.diagSink = sink;
  let out: IrExpr | null = null;
  try {
    out = build();
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
  } finally {
    L.diagSink = saved;
  }
  if (out !== null) {
    for (const d of sink) L.pushDiag(d);
    return { ir: out };
  }
  return { diag: sink[0] ?? noLoweringDiag("this format conversion", locOf(node)) };
}

/** `%util.fmtarg.<n>(spec, v): string` — one argument's text under the
 * specifier the runtime scan chose for it (0 = a rest argument): an
 * if-chain over EXACTLY the literal-format conversions for v's static
 * type, interned per (surface, type). A conversion that would fence at
 * compile time becomes a runtimeFence on its branch — the program
 * refuses BY NAME only if that specifier meets that argument at run time
 * (SEMANTICS.md S099). The rest rendering must lower: it is the text
 * every specifier-free call prints, so its fence stays a compile error
 * (exactly the per-argument fence the call had before). */
function formatArgHelper(L: Lowerer, arg: RuntimeFormatArg, surface: "console" | "format", restOf: (node: ts.Expression, v: IrExpr) => IrExpr, loc: SrcLoc): string {
  const t = arg.value.type;
  const bytesKey = t.kind === "bytes" ? `:${L.checker.typeToString(L.checker.getBaseTypeOfLiteralType(L.typeOf(arg.node)))}` : "";
  const key = `fmtarg:${surface}:${arg.noSpecs ?? ""}:${typeKey(t)}${bytesKey}`;
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  // A unit-typed argument (undefined / null) has no value to pass — no
  // local may hold a bare unit — so its helper takes the spec alone and
  // every conversion is the constant text (the operand never reaches it).
  const unit = isUnitType(t);
  const v: IrExpr = unit
    ? { kind: "unitLit", unit: t.kind === "nullT" ? "null" : "undefined", type: t, loc }
    : ref("v.0", t, loc);
  const spec = ref("sp.0", F64, loc);
  // The rest rendering first: a compile fence here leaves nothing interned.
  const rest = restOf(arg.node, v);
  const body: IrStmt[] = [];
  for (const code of FORMAT_SPECS) {
    if (code === 99) continue;
    const res = arg.noSpecs !== undefined
      ? { diag: noLoweringDiag(`util.format %${String.fromCharCode(code)} of ${arg.noSpecs}`, locOf(arg.node)) }
      : tryConvert(L, arg.node, () => convertSpecArg(L, code, arg.node, v, loc));
    const then: IrStmt[] = "ir" in res
      ? [{ kind: "return", value: res.ir, loc }]
      : [{ kind: "runtimeFence", code: res.diag.code, message: `${res.diag.message} [${res.diag.code} at a util.format argument]`, loc }];
    body.push({ kind: "if", cond: cmp("===", spec, num(code, loc), loc), then, else_: null, loc });
  }
  body.push({ kind: "if", cond: cmp("===", spec, num(99, loc), loc), then: [{ kind: "return", value: str("", loc), loc }], else_: null, loc });
  body.push({ kind: "return", value: rest, loc });
  const name = `%util.fmtarg.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: [
      { localId: "sp.0", name: "sp", type: F64 },
      ...(unit ? [] : [{ localId: "v.0", name: "v", type: t }]),
    ],
    returnType: STRING,
    locals: [
      { id: "sp.0", name: "sp", type: F64, mutable: false },
      ...(unit ? [] : [{ id: "v.0", name: "v", type: t, mutable: false }]),
    ],
    body,
    loc,
  });
  return name;
}

/** formatArgHelper for an argument that may be an assertion over a null
 * (`x!`, exprs/non-null.ts): its value comes in as it was before, and is
 * converted as the null it is or by its asserted type. */
function assertedArgHelper(L: Lowerer, arg: RuntimeFormatArg, surface: "console" | "format", restOf: (node: ts.Expression, v: IrExpr) => IrExpr, loc: SrcLoc): string {
  const { type } = beforeAssertion(L, arg.value);
  if (typeEquals(type, arg.value.type)) return formatArgHelper(L, arg, surface, restOf, loc);
  const sp = ref("sp.0", F64, loc);
  const text = nullElse(L, reassert(arg.value, ref("v.0", type, loc)), loc, (value): IrExpr => {
    const callee = formatArgHelper(L, { ...arg, value }, surface, restOf, loc);
    return { kind: "call", callee, args: value.kind === "unitLit" ? [sp] : [sp, undefinedText(value, loc)], type: STRING, loc };
  });
  const key = `fmtarg:asserted:${formatArgHelper(L, arg, surface, restOf, loc)}:${typeKey(type)}`;
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const name = `%util.fmtarg.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  const params = [{ localId: "sp.0", name: "sp", type: F64 }, { localId: "v.0", name: "v", type }];
  L.liftedFns.push({
    name,
    params,
    returnType: STRING,
    locals: params.map((q) => ({ id: q.localId, name: q.name, type: q.type, mutable: false })),
    body: [{ kind: "return", value: text, loc }],
    loc,
  });
  return name;
}

/** An asserted argument's string slot holding undefined, as its text: what
 * the other arguments' already are (lower-console.ts). */
const undefinedText = (v: IrExpr, loc: SrcLoc): IrExpr => (v.type.kind === "string" ? undefinedAsText(v, loc) : v);

/** The format-string view of a runtime first argument: itself when
 * statically a string; for a checked-dynamic or string-armed union value,
 * the string when it holds one and "" otherwise (an empty format makes
 * Node's scan a no-op — exactly its non-string-first path). Null when the
 * type can never hold a string (no formatting is possible). */
export function runtimeFormatString(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr | null {
  const t = v.type;
  if (t.kind === "string") return v;
  if (t.kind === "dyn") {
    return {
      kind: "ternary",
      cond: { kind: "dynTest", test: "string", value: v, type: BOOL, loc },
      then: { kind: "dynCheck", value: v, type: STRING, loc },
      else_: str("", loc),
      type: STRING,
      loc,
    };
  }
  if (t.kind === "union") {
    const def = L.unions.get(t.unionId);
    const tag = def ? def.arms.findIndex((arm) => arm.kind === "string") : -1;
    if (tag < 0) return null;
    return {
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: v, type: BOOL, loc },
      then: { kind: "unionNarrow", unionId: t.unionId, tag, value: v, type: STRING, loc },
      else_: str("", loc),
      type: STRING,
      loc,
    };
  }
  return null;
}

/** formatWithOptionsInternal over a RUNTIME first argument (board #237):
 * the call becomes `%util.fmtcall.<n>(args...)`, a helper interned per
 * argument-type signature whose PARAMETERS are the arguments — so every
 * argument evaluates once, in order, before any scanning, and the caller
 * gains no hidden locals (a temp declared mid-expression would escape the
 * native emitters' switch-case NULL-reset prescan). Inside: the scan
 * helper picks each argument's specifier from the runtime format string,
 * each argument converts through its interned per-type helper, and the
 * apply helper splices the texts. `surface` picks the rest rendering —
 * the console argument rules (console.*) or format's %s-at-depth-2
 * (util.format) — exactly what each printed before. Null when no
 * formatting can happen (the caller's plain join is exact). */
export function lowerRuntimeFormat(
  L: Lowerer,
  args: RuntimeFormatArg[],
  surface: "console" | "format",
  loc: SrcLoc,
  consoleSurface?: string,
): IrExpr | null {
  if (args.length < 2) return null;
  const first = args[0]!;
  if (runtimeFormatString(L, ref("%probe", first.value.type, loc), loc) === null) return null;
  if (first.noSpecs !== undefined) return null;
  // A first argument the front end already knows holds no '%' (a literal,
  // or a folded constant) can never substitute: the plain join is exact.
  if (first.value.kind === "strLit" && !first.value.value.includes("%")) return null;
  // A unit-typed argument (undefined / null) is no parameter — no local
  // holds a bare unit — so an EFFECTFUL one keeps the plain path (and its
  // per-argument rule there).
  if (args.some((a) => isUnitType(a.value.type) && a.value.kind !== "unitLit" && !pureReemittable(a.value))) return null;
  const restOf = (node: ts.Expression, v: IrExpr): IrExpr =>
    surface === "format" ? formatSArg(L, node, v, 2, loc) : consoleRestText(L, node, v, consoleSurface ?? "console.log", loc);
  const argHelpers = args.slice(1).map((a) => assertedArgHelper(L, a, surface, restOf, loc));
  const whole = args.map((a) => beforeAssertion(L, a.value));
  const key = `fmtcall:${surface}:${typeKey(whole[0]!.type)}:${whole[0] === first.value ? "" : "asserted:"}${argHelpers.join(",")}`;
  const passed = whole.filter((v) => !isUnitType(v.type));
  const existing = L.inspectHelpers.get(key);
  if (existing) return { kind: "call", callee: existing, args: passed, type: STRING, loc };
  const specsFn = formatSpecsHelper(L, loc);
  const applyFn = formatApplyHelper(L, loc);
  const params: { localId: string; name: string; type: IrType }[] = [];
  const pref: (IrExpr | null)[] = whole.map(({ type }, k) => {
    if (isUnitType(type)) return null;
    params.push({ localId: `p${k}.0`, name: `p${k}`, type });
    return ref(`p${k}.0`, type, loc);
  });
  // Never a unit: a unit first argument is no format string. An asserted
  // one is, unless it is null.
  const p0 = whole[0] === first.value ? pref[0]! : reassert(first.value, pref[0]!);
  const head = nullElse(L, p0, loc, (v) => restOf(first.node, p0 === pref[0] ? v : undefinedText(v, loc)));
  const format = nullElse(L, p0, loc, (v) =>
    v.kind === "unitLit" ? str("", loc) : runtimeFormatString(L, p0 === pref[0] ? v : undefinedText(v, loc), loc)!);
  const specsT = arrayOf(F64);
  const body: IrStmt[] = [
    { kind: "varDecl", localId: "fs.0", init: format, loc },
    {
      kind: "varDecl",
      localId: "sp.0",
      init: { kind: "call", callee: specsFn, args: [ref("fs.0", STRING, loc), num(args.length - 1, loc)], type: specsT, loc },
      loc,
    },
    {
      kind: "return",
      value: {
        kind: "call",
        callee: applyFn,
        args: [
          ref("fs.0", STRING, loc),
          head,
          {
            kind: "arrayLit",
            elems: pref.slice(1).map((pk, k) => ({
              kind: "call",
              callee: argHelpers[k]!,
              args: [
                { kind: "arrayGet", arr: ref("sp.0", specsT, loc), index: num(k, loc), type: F64, loc },
                ...(pk === null ? [] : [pk]),
              ],
              type: STRING,
              loc,
            })),
            type: arrayOf(STRING),
            loc,
          },
        ],
        type: STRING,
        loc,
      },
      loc,
    },
  ];
  const name = `%util.fmtcall.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params,
    returnType: STRING,
    locals: [
      ...params.map((q) => ({ id: q.localId, name: q.name, type: q.type, mutable: false })),
      { id: "fs.0", name: "fs", type: STRING, mutable: false },
      { id: "sp.0", name: "sp", type: specsT, mutable: false },
    ],
    body,
    loc,
  });
  return { kind: "call", callee: name, args: passed, type: STRING, loc };
}

/** console's rest-argument rendering of one value (formatWithOptions'
 * rest rule under the console call site's per-argument lowering):
 * strings verbatim, numbers/booleans as the ScrLogArg protocol prints
 * them, checked-dynamic values through the dyn walk at depth 2, every
 * other kind through lowerConsoleInspectArg (its fences included). */
function consoleRestText(L: Lowerer, node: ts.Expression, v: IrExpr, surface: string, loc: SrcLoc): IrExpr {
  switch (v.type.kind) {
    case "string":
      return v;
    case "f64":
      return { kind: "libCall", fn: "insp.f64", args: [v], type: STRING, loc };
    case "bool":
      return { kind: "toString", operand: v, type: STRING, loc };
    case "dyn":
      return { kind: "libCall", fn: "insp.dynS", args: [v, num(2, loc)], type: STRING, loc };
    default:
      return lowerConsoleInspectArg(L, node, v, surface, loc);
  }
}
