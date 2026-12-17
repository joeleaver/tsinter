/* util.format / util.formatWithOptions over compile-time format strings:
 * the %s/%o/%O/%d/%i/%f/%j/%c conversions of one argument, the dyn
 * toString/toNumber helpers they use, the %o array gate, and
 * lowerFormatCall. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, JSVAL, IrExpr, IrStmt, IrType, STRING, SrcLoc } from "../../../ir/nodes.js";
import { noLoweringDiag } from "../../../diagnostics/registry/type-rules.js";
import type { ClassInfo } from "../classes/class-info.js";
import { evaluateAssertedFirst, nullElse } from "../exprs/non-null.js";
import { afterArgs, pureReemittable } from "../exprs/operands.js";
import { mayHoldSlotUndef, undefElse } from "../exprs/undef-values.js";
import { formatValueExpr } from "./console-value.js";
import { inspectExpr } from "./render-expr.js";
import { lowerRuntimeFormat } from "./runtime-format.js";
import { reachesAttrs } from "../record-attrs/writes.js";
import { str, num, concatAll } from "./shared.js";
import { isErrorClass, inspectSupport } from "./support.js";

/* ── util.format / util.formatWithOptions ────────────────────────────── */

/** One argument as format's %s conversion (Node: numbers via
 * formatNumber, strings verbatim, objects through inspect at the given
 * depth) over its already-lowered value; unsupported kinds fence. The
 * rest-argument tail shares it; `pct` marks the real `%s` specifier,
 * whose dynamic object with a user-defined toString is String()ed (GH
 * #134) where a rest argument always inspects. */
export function formatSArg(L: Lowerer, node: ts.Expression, value: IrExpr, depth: number, loc: SrcLoc, pct = false): IrExpr {
  value = jsvalAsDyn(value);
  const t = value.type;
  if (t.kind === "string") return value;
  if (t.kind === "f64") return { kind: "libCall", fn: "insp.f64", args: [value], type: STRING, loc };
  if (t.kind === "bool") return { kind: "toString", operand: value, type: STRING, loc };
  if (t.kind === "undefinedT") return str("undefined", loc);
  if (t.kind === "nullT") return str("null", loc);
  // %s of a symbol prints inspect's text ("Symbol(foo)") — String(sym)'s
  // answer too, one runtime call either way.
  if (t.kind === "symbol") return { kind: "libCall", fn: "sym.toString", args: [value], type: STRING, loc };
  if (t.kind === "dyn") {
    // GH #134: the %s specifier's own rule (fmtS) — an object whose
    // toString is user-defined is String()ed, every other one inspects.
    return pct
      ? { kind: "libCall", fn: "insp.dynS", args: [value, num(depth, loc)], fmtS: true, type: STRING, loc }
      : { kind: "libCall", fn: "insp.dynS", args: [value, num(depth, loc)], type: STRING, loc };
  }
  // A UNION argument dispatches per arm at runtime: a string arm prints
  // VERBATIM (typeof arg === 'string' in Node's formatter — inspect's
  // quoting never applies at the top level), every other arm inspects.
  if (t.kind === "union") {
    const walk = { recursive: false };
    const reason = inspectSupport(L, t, new Set(), walk);
    if (reason !== null) L.noLowering(`util.format %s of '${L.fmt(t)}' values`, node, reason);
    return formatValueExpr(L, t, value, depth, loc);
  }
  if (t.kind === "object" && !isErrorClass(L, t.className)) {
    // hasBuiltInToString: a class with its OWN toString goes through
    // String(arg) in Node, not inspect — call it explicitly instead.
    for (let info: ClassInfo | null = L.classes.get(t.className) ?? null; info; info = info.base) {
      if (info.methods.has("toString")) {
        L.noLowering(
          "util.format %s over a class with its own toString",
          node,
          "Node calls the override (String(arg)) — call it explicitly",
        );
      }
    }
  }
  if (t.kind === "bytes") {
    L.noLowering(`util.format %s of typed-array values`, node, "pass util.inspect(buf) explicitly");
  }
  const walk = { recursive: false };
  const reason = inspectSupport(L, t, new Set(), walk);
  if (reason !== null) L.noLowering(`util.format %s of '${L.fmt(t)}' values`, node, reason);
  return inspectExpr(L, t, value, num(0, loc), num(depth, loc), loc);
}

/** An island (`any`) format argument rides the checked-dynamic arms: the
 * jsval→dyn crossing wraps BY REFERENCE (nothing is copied), and the dyn
 * renderers serve every specifier — %o's showHidden walk included, which
 * the bare insp.jsval leaf cannot honor (unit H: `any[]` IS the island
 * array, so `console.log("%o", xs)` over one must render its [length]). */
function jsvalAsDyn(value: IrExpr): IrExpr {
  if (value.type.kind !== "jsval") return value;
  return { kind: "dynFromJsval", value, type: DYN, loc: value.loc };
}

/** %O (depth 2) / %o (showHidden, depth 4) — inspect with the spec's
 * option deltas; %o fences over arrays (showHidden adds their hidden
 * [length] entry, which has no lowering). */
function formatOArg(L: Lowerer, node: ts.Expression, value: IrExpr, depth: number, loc: SrcLoc): IrExpr {
  if (value.type.kind === "bytes") {
    L.noLowering(`util.format %${depth === 4 ? "o" : "O"} of typed-array values`, node, "pass util.inspect(buf) explicitly");
  }
  if (depth === 4 && value.type.kind === "dyn") {
    // Board #192: the walker's showHidden mode — the static array fence
    // below cannot see a dyn value's arrays.
    return { kind: "libCall", fn: "insp.dynHidden", args: [value, num(depth, loc)], type: STRING, loc };
  }
  const walk = { recursive: false };
  const reason = inspectSupport(L, value.type, new Set(), walk);
  if (reason !== null) L.noLowering(`util.format %${depth === 4 ? "o" : "O"} of '${L.fmt(value.type)}' values`, node, reason);
  if (depth === 4 && typeTreeHasArray(L, value.type, new Set())) {
    L.noLowering(
      "util.format %o over arrays",
      node,
      "%o renders with showHidden (arrays gain a hidden [length] entry) — use %O for the default rendering",
    );
  }
  if (depth === 4 && reachesAttrs(L, value.type)) {
    L.noLowering(
      "util.format %o over a record that Object.defineProperty gave attributes",
      node,
      "%o renders with showHidden (non-enumerable keys appear as [k]), which has no lowering (SEMANTICS.md S160) — use %O for the default rendering",
    );
  }
  return inspectExpr(L, value.type, value, num(0, loc), num(depth, loc), loc);
}

/** A constant conversion result whose operand the conversion never reads:
 * the operand still evaluates for its effects (literals and pure reads
 * fold away). */
function constAfter(value: IrExpr, text: string, loc: SrcLoc): IrExpr {
  const result = str(text, loc);
  if (pureReemittable(value) || value.kind === "unitLit" || value.kind === "numLit" ||
      value.kind === "strLit" || value.kind === "boolLit") {
    return result;
  }
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: value, loc }], result, type: STRING, loc };
}

/** The format specifiers that consume an argument (formatWithOptions-
 * Internal's switch): s j d O o i f c. */
export const FORMAT_SPECS = [115, 106, 100, 79, 111, 105, 102, 99] as const;

/** One consumed argument under one specifier — formatWithOptionsInternal's
 * per-case conversion over the argument's STATIC type (the value is
 * already lowered: a literal format's call-site argument, or a runtime
 * format helper's parameter). %c never reaches here (it prints nothing).
 * Unsupported kinds fence through L.noLowering. */
export function convertSpecArg(L: Lowerer, spec: number, node: ts.Expression, value: IrExpr, loc: SrcLoc): IrExpr {
  const fmtNum = (n: IrExpr): IrExpr => ({ kind: "libCall", fn: "insp.f64", args: [n], type: STRING, loc });
  // The numeric specifiers over an island value run the ENGINE's own
  // conversions — %d is Number(arg) (unary plus), %i/%f parse String(arg)
  // — rather than the checked-dynamic kind ladders, which see a wrapped
  // engine composite as an opaque leaf.
  if (value.type.kind === "jsval" && (spec === 100 || spec === 105 || spec === 102)) {
    if (spec === 100) {
      const n: IrExpr = { kind: "jsOp", op: "plus", args: [value], type: JSVAL, loc };
      return fmtNum({ kind: "jsExit", value: n, type: F64, loc });
    }
    const text: IrExpr = { kind: "jsOp", op: "toStr", args: [value], type: STRING, loc };
    return fmtNum(
      spec === 105
        ? { kind: "libCall", fn: "num.parseInt", args: [text, num(0, loc)], type: F64, loc }
        : { kind: "libCall", fn: "num.parseFloat", args: [text], type: F64, loc },
    );
  }
  value = jsvalAsDyn(value);
  // GH #102/#104 (SEMANTICS.md S119): a plain slot holding undefined is
  // `undefined` to every specifier — NaN to the numeric ones.
  const uk = value.type.kind;
  if ((uk === "f64" || uk === "string" || uk === "bool" || uk === "record" || uk === "array" || uk === "object") && mayHoldSlotUndef(value)) {
    const text = spec === 100 || spec === 105 || spec === 102 ? "NaN" : "undefined";
    return undefElse(L, value, loc, () => str(text, loc), (read) => convertSpecArg(L, spec, node, read, loc));
  }
  const t = value.type;
  const textOf =(): IrExpr => (t.kind === "string" ? value : { kind: "toString", operand: value, type: STRING, loc });
  switch (spec) {
    case 115: // %s
      return formatSArg(L, node, value, 0, loc, true);
    case 100: {
      // %d — Number(arg) formatted: numbers as-is, booleans 1/0,
      // strings through the runtime's ECMA-exact StringToNumber
      // (num.fromString — the same lowering Number(aString) takes);
      // Node prints 'NaN' for a symbol (it never calls Number on one).
      if (t.kind === "f64") return fmtNum(value);
      if (t.kind === "string") return fmtNum({ kind: "libCall", fn: "num.fromString", args: [value], type: F64, loc });
      if (t.kind === "bool") {
        return fmtNum({ kind: "ternary", cond: value, then: num(1, loc), else_: num(0, loc), type: F64, loc });
      }
      if (t.kind === "symbol" || t.kind === "undefinedT") return constAfter(value, "NaN", loc);
      if (t.kind === "nullT") return constAfter(value, "0", loc);
      // A checked-dynamic argument (`console.log('... actual %d.',
      // context.actual)` — test/common's exit report): Number(arg) per
      // its runtime kind (dynToNumberHelper), formatted.
      if (t.kind === "dyn") {
        return fmtNum({ kind: "call", callee: dynToNumberHelper(L, loc), args: [value], type: F64, loc });
      }
      L.noLowering(`util.format %d of '${L.fmt(t)}' values`, node, "numbers, booleans, and strings lower; ToNumber over other types has no static lowering");
      break;
    }
    case 105:
    case 102: {
      // %i — parseInt(ToString(arg)), %f — parseFloat(ToString(arg)): the
      // spec-exact compositions ('NaN' for a symbol, as Node prints it;
      // undefined and null ToString to non-numeric text).
      if (t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "dyn") {
        // A checked-dynamic argument ToStrings per its runtime kind
        // (dynToStringHelper — arrays join, a user toString runs, exactly
        // as Node's parseInt/parseFloat would call it).
        const text: IrExpr = t.kind === "dyn"
          ? { kind: "call", callee: dynToStringHelper(L, loc), args: [value], type: STRING, loc }
          : textOf();
        const parsed: IrExpr = spec === 105
          ? { kind: "libCall", fn: "num.parseInt", args: [text, num(0, loc)], type: F64, loc }
          : { kind: "libCall", fn: "num.parseFloat", args: [text], type: F64, loc };
        return fmtNum(parsed);
      }
      if (t.kind === "symbol" || t.kind === "undefinedT" || t.kind === "nullT") return constAfter(value, "NaN", loc);
      L.noLowering(`util.format %${spec === 105 ? "i" : "f"} of '${L.fmt(t)}' values`, node);
      break;
    }
    case 106: {
      // %j — JSON.stringify; undefined-valued args print "undefined"
      // (Node appends the non-string result of tryStringify).
      if (t.kind === "undefinedT") return constAfter(value, "undefined", loc);
      if (t.kind === "nullT") return constAfter(value, "null", loc);
      // JSON.stringify(sym) is undefined in Node — %j prints the
      // "undefined" text. Folding drops the operand, so only
      // side-effect-free reads compose (the typeof-fold stance).
      if (t.kind === "symbol") {
        if (!pureReemittable(value)) {
          L.noLowering(
            `util.format %j of computed symbol values`,
            node,
            "bind the symbol to a const first (the %j text is always \"undefined\")",
          );
        }
        return str("undefined", loc);
      }
      // A checked-dynamic argument (`console.error('headers: %j',
      // headers)` — the suite's http logging idiom): the runtime dyn
      // walk stringifies JS-exactly (root undefined/function prints
      // "undefined"; a handle in the tree throws the loud fence).
      if (t.kind === "dyn") return { kind: "libCall", fn: "insp.jsonDyn", args: [value], type: STRING, loc };
      if (!L.jsonSafe(t)) {
        L.noLowering(`util.format %j of '${L.fmt(t)}' values`, node, "only JSON-safe static types lower");
      }
      return { kind: "jsonStringify", value, type: STRING, loc };
    }
    case 79: // %O — inspect at the defaults
      return formatOArg(L, node, value, 2, loc);
    case 111: // %o — showHidden semantics; depth 4
      return formatOArg(L, node, value, 4, loc);
  }
  throw new Error("unreachable format spec");
}

/** `%util.dynstr.<n>(v): string` — String(v) over a checked-dynamic
 * value (format's %i / %f ToString, %d's array leg): strings as they
 * are, numbers and booleans by their String, arrays by Array.prototype.
 * join (",", nullish elements empty, elements by this same rule),
 * null/undefined by their text, a plain object by its OWN toString
 * (called through dyn.toStringCoerce) or "[object Object]". A function
 * (Node prints its source text), a Buffer and an Error refuse by name at
 * run time (SEMANTICS.md S099). Interned once per module. */
function dynToStringHelper(L: Lowerer, loc: SrcLoc): string {
  const key = "fmt:dynstr";
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const name = `%util.dynstr.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  const v: IrExpr = { kind: "varRef", localId: "v.0", type: DYN, loc };
  const e: IrExpr = { kind: "varRef", localId: "e.0", type: DYN, loc };
  const n: IrExpr = { kind: "varRef", localId: "n.0", type: F64, loc };
  const k: IrExpr = { kind: "varRef", localId: "k.0", type: F64, loc };
  const sv: IrExpr = { kind: "varRef", localId: "s.0", type: STRING, loc };
  const test = (x: IrExpr, t: "number" | "string" | "boolean" | "nullish" | "null" | "undefined" | "function" | "bytes" | "array" | "error" | "object"): IrExpr =>
    ({ kind: "dynTest", test: t, value: x, type: BOOL, loc });
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
  const fence = (what: string): IrStmt => {
    const d = noLoweringDiag(what, loc);
    return { kind: "runtimeFence", code: d.code, message: `${d.message} [${d.code} at a util.format argument]`, loc }; // a shared per-shape helper: no single line (GH #86)
  };
  const cat = (l: IrExpr, r: IrExpr): IrExpr => ({ kind: "strConcat", left: l, right: r, type: STRING, loc });
  const body: IrStmt[] = [
    when(test(v, "string"), [ret({ kind: "dynCheck", value: v, type: STRING, loc })]),
    when(test(v, "number"), [ret({ kind: "toString", operand: { kind: "dynCheck", value: v, type: F64, loc }, type: STRING, loc })]),
    when(test(v, "boolean"), [ret({ kind: "toString", operand: { kind: "dynCheck", value: v, type: BOOL, loc }, type: STRING, loc })]),
    when(test(v, "function"), [fence("util.format ToString of a checked-dynamic function (Node prints its source text)")]),
    when(test(v, "bytes"), [fence("util.format ToString of a checked-dynamic Buffer value")]),
    when(test(v, "error"), [fence("util.format ToString of a checked-dynamic Error value")]),
    when(test(v, "null"), [ret(str("null", loc))]),
    when(test(v, "undefined"), [ret(str("undefined", loc))]),
    when(test(v, "array"), [
      { kind: "assign", localId: "n.0", value: { kind: "libCall", fn: "dyn.arrLen", args: [v], type: F64, loc }, loc },
      { kind: "assign", localId: "s.0", value: str("", loc), loc },
      { kind: "assign", localId: "k.0", value: num(0, loc), loc },
      {
        kind: "while",
        cond: { kind: "bin", op: "<", left: k, right: n, type: BOOL, loc },
        body: [
          when({ kind: "bin", op: ">", left: k, right: num(0, loc), type: BOOL, loc }, [
            { kind: "assign", localId: "s.0", value: cat(sv, str(",", loc)), loc },
          ]),
          { kind: "assign", localId: "e.0", value: { kind: "libCall", fn: "dyn.arrAt", args: [v, k], type: DYN, loc }, loc },
          {
            kind: "if",
            cond: test(e, "nullish"),
            then: [],
            else_: [{ kind: "assign", localId: "s.0", value: cat(sv, { kind: "call", callee: name, args: [e], type: STRING, loc }), loc }],
            loc,
          },
          { kind: "assign", localId: "k.0", value: { kind: "bin", op: "+", left: k, right: num(1, loc), type: F64, loc }, loc },
        ],
        loc,
      },
      ret(sv),
    ]),
    // A plain object: its OWN toString runs (dyn.toStringCoerce's object
    // protocol); otherwise Object.prototype.toString's "[object Object]".
    when(
      { kind: "logical", op: "&&", left: test(v, "object"), right: { kind: "dynHasKey", key: "toString", negated: true, value: v, type: BOOL, loc }, type: BOOL, loc },
      [ret(str("[object Object]", loc))],
    ),
    ret({ kind: "libCall", fn: "dyn.toStringCoerce", args: [v], type: STRING, loc }),
  ];
  L.liftedFns.push({
    name,
    params: [{ localId: "v.0", name: "v", type: DYN }],
    returnType: STRING,
    locals: [
      { id: "v.0", name: "v", type: DYN, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: true },
      { id: "s.0", name: "s", type: STRING, mutable: true },
      { id: "k.0", name: "k", type: F64, mutable: true },
      { id: "e.0", name: "e", type: DYN, mutable: true },
    ],
    body: [
      { kind: "varDecl", localId: "n.0", init: num(0, loc), loc },
      { kind: "varDecl", localId: "s.0", init: str("", loc), loc },
      { kind: "varDecl", localId: "k.0", init: num(0, loc), loc },
      { kind: "varDecl", localId: "e.0", init: { kind: "dynFrom", value: str("", loc), type: DYN, loc }, loc },
      ...body,
    ],
    loc,
  });
  return name;
}

/** `%util.dynnum.<n>(v): number` — Number(v) over a checked-dynamic
 * value, per its runtime kind (format's %d — Node's formatNumber(Number(
 * arg))): numbers as they are, strings through StringToNumber, booleans
 * 1/0, null 0, undefined and functions NaN, arrays through their join
 * (dynToStringHelper), and every other object through ToPrimitive's
 * toString leg (dynToStringHelper: an own toString runs; a plain object
 * is "[object Object]", NaN). An object carrying its OWN valueOf (which
 * ToPrimitive's number hint would call first) and a Buffer refuse by
 * name at run time (SEMANTICS.md S099). Interned once per module. */
function dynToNumberHelper(L: Lowerer, loc: SrcLoc): string {
  const key = "fmt:dynnum";
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const name = `%util.dynnum.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  const v: IrExpr = { kind: "varRef", localId: "v.0", type: DYN, loc };
  type DT = "number" | "string" | "boolean" | "null" | "undefined" | "function" | "bytes" | "object" | "array";
  const test = (t: DT): IrExpr => ({ kind: "dynTest", test: t, value: v, type: BOOL, loc });
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
  const fence = (what: string): IrStmt => {
    const d = noLoweringDiag(what, loc);
    return { kind: "runtimeFence", code: d.code, message: `${d.message} [${d.code} at a Number() of a dynamic value]`, loc }; // a shared per-shape helper: no single line (GH #86)
  };
  const body: IrStmt[] = [
    when(test("number"), [ret({ kind: "dynCheck", value: v, type: F64, loc })]),
    when(test("string"), [ret({ kind: "libCall", fn: "num.fromString", args: [{ kind: "dynCheck", value: v, type: STRING, loc }], type: F64, loc })]),
    when(test("boolean"), [ret({ kind: "ternary", cond: { kind: "dynCheck", value: v, type: BOOL, loc }, then: num(1, loc), else_: num(0, loc), type: F64, loc })]),
    when(test("null"), [ret(num(0, loc))]),
    when(test("undefined"), [ret(num(NaN, loc))]),
    when(test("function"), [ret(num(NaN, loc))]),
    when(test("bytes"), [fence("util.format %d of a checked-dynamic Buffer value")]),
    // Arrays: Number(String(a)) — the join (dynToStringHelper).
    when(test("array"), [ret({
      kind: "libCall",
      fn: "num.fromString",
      args: [{ kind: "call", callee: dynToStringHelper(L, loc), args: [v], type: STRING, loc }],
      type: F64,
      loc,
    })]),
    when(
      { kind: "logical", op: "&&", left: test("object"), right: { kind: "dynHasKey", key: "valueOf", value: v, type: BOOL, loc }, type: BOOL, loc },
      [fence("util.format %d of a value with its own valueOf")],
    ),
    ret({ kind: "libCall", fn: "num.fromString", args: [{ kind: "call", callee: dynToStringHelper(L, loc), args: [v], type: STRING, loc }], type: F64, loc }),
  ];
  L.liftedFns.push({
    name,
    params: [{ localId: "v.0", name: "v", type: DYN }],
    returnType: F64,
    locals: [{ id: "v.0", name: "v", type: DYN, mutable: false }],
    body,
    loc,
  });
  return name;
}

/** util.format(...) / util.formatWithOptions({}, ...): the compile-time
 * %-substitution over a literal format string (formatWithOptionsInternal
 * ported exactly — the arg cursor, the args-exhausted guard, %c's
 * consume-and-drop), with per-static-type conversions. A non-literal
 * format string runs the same port AT RUN TIME (lowerRuntimeFormat). */
/** `lowered`: the arguments already lowered, in order (a console call
 * whose arguments were bound before its console was chosen,
 * console-swap.ts); without it each argument lowers here. */
export function lowerFormatCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc, withOptions: boolean, lowered?: readonly IrExpr[]): IrExpr {
  const argNodes = [...expr.arguments];
  if (withOptions) {
    const opts = argNodes.shift();
    if (!opts || !ts.isObjectLiteralExpression(opts) || opts.properties.length > 0) {
      L.noLowering(
        "util.formatWithOptions with a non-empty options literal",
        opts ?? expr,
        "only the empty literal {} (the defaults — exactly util.format) is lowered",
      );
    }
  }
  if (argNodes.length === 0) return str("", loc);
  const first = argNodes[0]!;
  const firstIsLiteral = ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first);
  // GH #117: every argument evaluates, in order, before any formats — a
  // `%c` argument included (consumed and never printed, but evaluated).
  const bound = evaluateAssertedFirst(
    L,
    argNodes.map((n, i) => lowered?.[i] ?? L.lowerExpr(n)),
    loc,
    firstIsLiteral && (first as ts.StringLiteralLike).text.includes("%c"),
  );
  const valueOf = new Map(argNodes.map((n, i) => [n, bound.values[i]!] as const));

  /** The rest-args tail: ` ` + (strings verbatim, everything else
   * inspected at the default depth). */
  const restArg = (node: ts.Expression): IrExpr =>
    nullElse(L, valueOf.get(node)!, loc, (v) => formatSArg(L, node, v, 2, loc));

  if (!firstIsLiteral) {
    const lowered = argNodes.map((n) => ({ node: n, value: valueOf.get(n)! }));
    if (lowered.length > 1) {
      // A runtime format string (board #237): Node's scan runs at run time.
      // GH #139: an island ('any') value scans and prints through the
      // checked-dynamic renderer, as console's arguments do (the jsval→dyn
      // crossing wraps BY REFERENCE), so an `any` format string formats.
      const scanned = lowered.map((a) =>
        a.value.type.kind === "jsval"
          ? { node: a.node, value: { kind: "dynFromJsval", value: a.value, type: DYN, loc: a.value.loc } as IrExpr }
          : a,
      );
      const runtime = lowerRuntimeFormat(L, scanned, "format", loc);
      if (runtime !== null) return afterArgs(bound.stmts, runtime, loc);
    }
    // No substitutions possible: every argument joins with spaces.
    const parts: IrExpr[] = [];
    for (let i = 0; i < lowered.length; i++) {
      if (i > 0) parts.push(str(" ", loc));
      parts.push(restArg(lowered[i]!.node));
    }
    return afterArgs(bound.stmts, concatAll(parts, loc), loc);
  }

  const fmt = (first as ts.StringLiteralLike).text;
  // Node's early return: a lone string first argument passes VERBATIM —
  // no substitution runs, "%%" stays "%%".
  if (argNodes.length === 1) return str(fmt, loc);
  const parts: IrExpr[] = [];
  let a = 0; // the arg cursor over argNodes (0 = the format string)
  let lastPos = 0;
  const args = argNodes;

  for (let i = 0; i < fmt.length - 1; i++) {
    if (fmt.charCodeAt(i) === 37 /* % */) {
      const nextChar = fmt.charCodeAt(++i);
      if (a + 1 !== args.length) {
        switch (nextChar) {
          case 115: // s
          case 106: // j
          case 100: // d
          case 79: // O
          case 111: // o
          case 105: // i
          case 102: { // f
            const node = args[++a]!;
            if (lastPos !== i - 1) parts.push(str(fmt.slice(lastPos, i - 1), loc));
            parts.push(nullElse(L, valueOf.get(node)!, loc, (v) => convertSpecArg(L, nextChar, node, v, loc)));
            lastPos = i + 1;
            continue;
          }
          case 99: // c — consumes its argument, contributes nothing
            a += 1;
            if (lastPos !== i - 1) parts.push(str(fmt.slice(lastPos, i - 1), loc));
            lastPos = i + 1;
            continue;
          case 37: // %%
            parts.push(str(fmt.slice(lastPos, i), loc));
            lastPos = i + 1;
            continue;
          default:
            continue;
        }
      } else if (nextChar === 37) {
        parts.push(str(fmt.slice(lastPos, i), loc));
        lastPos = i + 1;
      }
    }
  }
  if (lastPos !== 0) {
    a++;
    if (lastPos < fmt.length) parts.push(str(fmt.slice(lastPos), loc));
  } else {
    // No substitution touched the format string: it joins verbatim, and
    // the cursor advances past it.
    parts.push(str(fmt, loc));
    a++;
  }
  for (; a < args.length; a++) {
    parts.push(str(" ", loc));
    parts.push(restArg(args[a]!));
  }
  return afterArgs(bound.stmts, concatAll(parts, loc), loc);
}

/** Arrays anywhere in the tree — the %o (showHidden) gate. */
function typeTreeHasArray(L: Lowerer, t: IrType, visiting: Set<string>): boolean {
  switch (t.kind) {
    case "array":
      return true;
    case "record": {
      if (visiting.has(t.shapeId)) return false;
      visiting.add(t.shapeId);
      const shape = L.shapes.get(t.shapeId);
      if (shape?.tuple) return true;
      return (shape?.fields ?? []).some((f) => typeTreeHasArray(L, f.type, visiting));
    }
    case "map":
      return typeTreeHasArray(L, t.key, visiting) || typeTreeHasArray(L, t.value, visiting);
    case "set":
      return typeTreeHasArray(L, t.elem, visiting);
    case "union": {
      if (visiting.has(t.unionId)) return false;
      visiting.add(t.unionId);
      return (L.unions.get(t.unionId)?.arms ?? []).some((a) => typeTreeHasArray(L, a, visiting));
    }
    case "object": {
      if (visiting.has(t.className)) return false;
      visiting.add(t.className);
      return (L.classes.get(t.className)?.def.fields ?? []).some((f) => typeTreeHasArray(L, f.type, visiting));
    }
    case "bytes":
      return true;
    default:
      return false;
  }
}
