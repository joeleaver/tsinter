/* assert.strictEqual / notStrictEqual / deepStrictEqual /
 * notDeepStrictEqual (and assert/strict's loose names, aliased to them
 * by lower-assert.ts): the per-type comparison libCalls, the bytes
 * brand, and deep equality through lower-assert-deep.ts. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { jsFuncNameOf } from "../fn-names.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { deepEqHelper, deepUnsupportedReason } from "../lower-assert-deep.js";
import {
  BOOL,
  DYN,
  DYN_HANDLE_KINDS,
  F64,
  IrExpr,
  IrType,
  SrcLoc,
  VOID,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { stripParens } from "../calls/generic-any-value.js";
import { losesGenericMember, markTypedSlot, sameGenericMembers, writesGenericMember } from "../exprs/object-literal-generic.js";
import { buildsDynamic } from "../exprs/expr-island-literal.js";
import { requireStatementPosition, lowerMessageArg } from "./common.js";
import { unitEffects } from "../unit-values.js";

/** The equality quartet. Scalars (number/string/boolean) compare with
 * Object.is in the runtime (strictEqual and deepStrictEqual agree there —
 * Node's own rule) and generate Node's exact messages; composite
 * deepStrictEqual synthesizes the per-type structural comparison. Objects
 * under strictEqual (reference equality), mixed static types, and unions
 * fence — honestly, never a miscompare. */
export function lowerAssertEqual(
  L: Lowerer,
  expr: ts.CallExpression,
  loc: SrcLoc,
  negated: boolean,
  deep: boolean,
): IrExpr {
  const surface = `assert.${deep ? (negated ? "notDeepStrictEqual" : "deepStrictEqual") : negated ? "notStrictEqual" : "strictEqual"}`;
  requireStatementPosition(L, expr, surface);
  if (expr.arguments.length < 2 || expr.arguments.length > 3) {
    L.noLowering(`${surface} with ${expr.arguments.length} arguments`, expr);
  }
  // A context-free EMPTY array literal on either side has no element type
  // of its own (`deepStrictEqual(ee.listeners('x'), [])` — the checker
  // says any[]): it adopts the OTHER side's array type. Literals have no
  // side effects, so lowering order is unobservable.
  const aNode = expr.arguments[0]!;
  const bNode = expr.arguments[1]!;
  // A side whose static type leaves a generic function out compares with
  // what the other side's type holds (GH #870).
  // Likewise two literals that cannot be dynamic objects (a Map inside):
  // the rest decides where it differs. Where it does not, functions that are
  // the same leave the two equal, and others stop by name (undecided).
  const literal = (n: ts.Expression): boolean => {
    const x = stripParens(n);
    return ts.isObjectLiteralExpression(x) || ts.isArrayLiteralExpression(x);
  };
  const written = literal(aNode) && literal(bNode) && !(losesGenericMember(L, aNode) || losesGenericMember(L, bNode)) &&
    (writesGenericMember(L, aNode) || writesGenericMember(L, bNode)) && !(buildsDynamic(L, aNode) && buildsDynamic(L, bNode));
  const undecided = deep && written && !sameGenericMembers(L, aNode, bNode);
  if (written || losesGenericMember(L, aNode) || losesGenericMember(L, bNode)) {
    markTypedSlot(L, aNode);
    markTypedSlot(L, bNode);
  }
  const emptyArrayLit = (n: ts.Expression): boolean =>
    ts.isArrayLiteralExpression(n) && n.elements.length === 0;
  const emptyOf = (t: IrType): IrExpr => ({ kind: "arrayLit", elems: [], type: t, loc });
  // A dyn other side adopts number[] — the dyn array a boxed empty
  // literal builds is elementless, so any elem type serves.
  const adoptedEmpty = (other: IrType): IrExpr | null =>
    other.kind === "array" ? emptyOf(other) : other.kind === "dyn" || other.kind === "jsval" ? emptyOf({ kind: "array", elem: F64 }) : null;
  let a: IrExpr;
  let b: IrExpr;
  if (emptyArrayLit(aNode) && !emptyArrayLit(bNode)) {
    b = L.lowerExpr(bNode);
    a = adoptedEmpty(b.type) ?? L.lowerExpr(aNode);
  } else {
    a = L.lowerExpr(aNode);
    b = emptyArrayLit(bNode) ? (adoptedEmpty(a.type) ?? L.lowerExpr(bNode)) : L.lowerExpr(bNode);
  }
  // A LITERAL the checker typed as an island value (`[h1, h2]` against
  // an `unknown` parameter) beside a static other side re-lowers into
  // that side's type: literals have no side effects, and the old world
  // built it statically the same way.
  const relit = (n: ts.Expression, e: IrExpr, other: IrExpr): IrExpr => {
    let u = n;
    while (ts.isParenthesizedExpression(u)) u = u.expression;
    if (e.type.kind !== "jsval" || other.type.kind === "jsval" || other.type.kind === "dyn") return e;
    if (ts.isArrayLiteralExpression(u) && (other.type.kind === "array" || other.type.kind === "record")) {
      return L.lowerArrayLiteral(u, other.type);
    }
    return e;
  };
  a = relit(aNode, a, b);
  b = relit(bNode, b, a);
  // Island operands (any/unknown on the one-world lanes) are the same
  // \$dyn value: they take the checked-dynamic arm below.
  if (a.type.kind === "jsval") a = { kind: "dynFromJsval", value: a, type: DYN, loc: a.loc };
  if (b.type.kind === "jsval") b = { kind: "dynFromJsval", value: b, type: DYN, loc: b.loc };
  const { msg, hasMsg } = lowerMessageArg(L, expr.arguments[2], loc);
  const flag = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  // CHECKED-DYNAMIC operands (dyn-vs-dyn, dyn-vs-static): both sides
  // cross into the checked-dynamic tree and one runtime entry answers the whole quartet —
  // SameValue for the strict pair (boxed-closure identity for
  // functions), the structural dyn walk for the deep pair, with
  // assertion_error.js's generated messages (scalar forms byte-exact;
  // composites render compact:false/sorted through the checked-dynamic tree). The static
  // side boxes only when the conversion is HONEST for the operator:
  // scalars and unit literals always; boxable functions (the closure
  // crosses by identity); JSON-safe composites under the deep pair only.
  // Under strictEqual a composite fences instead: crossing the unknown
  // boundary COPIES, so a strict compare against a static composite
  // would answer false where Node can answer true (the value's own
  // earlier crossing) — a miscompare, never lowered. Bytes fence both
  // ways (the dyn copy cannot carry the Buffer/Uint8Array brand the
  // checker type knows); class instances and everything non-convertible
  // keep the fence too.
  if (a.type.kind === "dyn" || b.type.kind === "dyn") {
    const box = (e: IrExpr, node: ts.Expression): IrExpr => {
      if (e.type.kind === "dyn") return e;
      const k = e.type.kind;
      const ok =
        e.kind === "unitLit" ||
        k === "f64" ||
        k === "string" ||
        k === "bool" ||
        (k === "func" && L.dynConvertible(e.type)) ||
        // Runtime handles cross by REFERENCE (identity preserved), so the
        // strict compare is honest: assert.strictEqual(this, server) —
        // the ambient-receiver suite shape. The runtime's deep arm
        // answers same-handle only (its documented stance).
        DYN_HANDLE_KINDS.has(k) ||
        // %Error crosses as the checked-dynamic tree's error encoding ({%error, name,
        // message, code?}) through scr_dyn_from_error's IDENTITY CACHE —
        // one error instance is ONE dyn node however it crosses. Strict
        // compares are therefore honest reference equality (a trace
        // context's stamped .error, a caught dyn, and the static error's
        // own boxing are the same node exactly when Node's objects are the
        // same), and the deep walk compares the encoding's name/message/
        // code — Node's deepStrictEqual over Errors. Island round trips
        // re-encode and lose the identity (SEMANTICS.md).
        (k === "object" && e.type.kind === "object" && e.type.className === "%Error") ||
        (deep && k !== "bytes" && k !== "object" && L.dynConvertible(e.type));
      if (!ok) {
        const hint =
          !deep && (k === "record" || k === "array" || k === "map" || k === "set" || k === "union")
            ? "strictEqual on objects is reference equality, which does not survive the unknown boundary (values copy when they cross) — deepStrictEqual compares structure, or narrow the unknown side first"
            : k === "bytes"
              ? "the unknown boundary cannot carry the Buffer-vs-Uint8Array brand Node compares — narrow the unknown side to a typed array and compare those"
              : "the static side must convert into the checked-dynamic tree (numbers, strings, booleans, null/undefined, boxable functions, or JSON-safe structures under the deep forms) — narrow the unknown side instead";
        L.noLowering(`${surface} of 'unknown' and '${L.fmt(e.type)}' values`, node, hint);
      }
      // A boxed closure takes its best-effort JS name from the source
      // node (the coerceInto convention) — the failure message renders
      // [Function: name] like Node.
      const fnName = k === "func" ? jsFuncNameOf(node) : null;
      return { kind: "dynFrom", value: e, ...(fnName !== null ? { fnName } : {}), type: DYN, loc: e.loc };
    };
    return {
      kind: "libCall",
      fn: "assert.eqDyn",
      args: [box(a, aNode), box(b, bNode), flag(negated), flag(deep), msg, hasMsg],
      type: VOID,
      loc,
    };
  }
  const scalarFn =
    a.type.kind === b.type.kind
      ? a.type.kind === "f64"
        ? ("assert.eqF64" as const)
        : a.type.kind === "string"
          ? ("assert.eqStr" as const)
          : a.type.kind === "bool"
            ? ("assert.eqBool" as const)
            : a.type.kind === "symbol"
              ? // Symbols are primitives under SameValue: strictEqual IS
                // deepStrictEqual (pointer identity), with v24's
                // "Symbol(desc)" stacked-diff messages.
                ("assert.eqSym" as const)
              : null
      : null;
  if (scalarFn) {
    return {
      kind: "libCall",
      fn: scalarFn,
      args: [a, b, flag(negated), flag(deep), msg, hasMsg],
      type: VOID,
      loc,
    };
  }
  // Typed arrays / Buffers, both sides one static bytes type. strictEqual
  // is reference identity (Object.is on objects — the runtime value IS its
  // pointer); deepStrictEqual is brand + content: Node compares prototypes
  // first (Buffer.from([1]) is never deep-equal to new Uint8Array([1])),
  // and the brand lives in each argument's own checker type (the
  // inspect/ precedent: the runtime representation is one ScrBytes
  // either way). A checker brand this code cannot classify fences — never
  // a miscompare. The one accepted approximation: a bytes value reaching
  // the call through a binding whose DECLARED constructor differs from the
  // value's runtime one compares by the declared brand (SEMANTICS.md).
  // Typed arrays of two DIFFERENT element kinds under the deep pair: each
  // kind is its own constructor at runtime (the IR kind is the runtime
  // representation, never a declared approximation), and Node's deep
  // equality compares prototypes / Symbol.toStringTag before content — so
  // the verdict is false whatever the contents (deepStrictEqual throws,
  // notDeepStrictEqual passes). Both operands still evaluate, in order.
  if (deep && a.type.kind === "bytes" && b.type.kind === "bytes" && a.type.elem !== b.type.elem) {
    const verdict: IrExpr = {
      kind: "seqExpr",
      stmts: [
        { kind: "exprStmt", expr: a, loc },
        { kind: "exprStmt", expr: b, loc },
      ],
      result: flag(false),
      type: BOOL,
      loc,
    };
    return { kind: "libCall", fn: "assert.deepResult", args: [verdict, flag(negated), msg, hasMsg], type: VOID, loc };
  }
  if (a.type.kind === "bytes" && typeEquals(a.type, b.type)) {
    const brandA = bytesBrandOf(L, expr.arguments[0]!);
    const brandB = bytesBrandOf(L, expr.arguments[1]!);
    if (!deep) {
      // Brands shape only the failure HEADER (same-structure vs
      // reference-equal expectation); an unclassifiable side defers to the
      // content probe.
      const brandsEq = flag(brandA === null || brandB === null || brandA === brandB);
      return {
        kind: "libCall",
        fn: "assert.refEqBytes",
        args: [a, b, flag(negated), brandsEq, msg, hasMsg],
        type: VOID,
        loc,
      };
    }
    if (brandA === null || brandB === null) {
      L.noLowering(
        `${surface} of typed-array values whose constructor is not in the static type`,
        brandA === null ? expr.arguments[0]! : expr.arguments[1]!,
        "Node's deep equality compares prototypes (a Buffer is never deep-equal to a plain Uint8Array) — annotate the value so its constructor is visible",
      );
    }
    const verdict: IrExpr = {
      kind: "libCall",
      fn: "assert.bytesDeepEq",
      args: [a, b, flag(brandA === brandB)],
      type: BOOL,
      loc,
    };
    return {
      kind: "libCall",
      fn: "assert.deepResult",
      args: [verdict, flag(negated), msg, hasMsg],
      type: VOID,
      loc,
    };
  }
  // Function values (ANY two static signatures — a tuple-typed
  // listeners() element against a prefix-declared handler): strictEqual
  // is reference identity (functions are objects to Object.is), Node's
  // object-comparison headers. The deep forms fall through to the generic
  // deep path below — deep equality over functions IS reference identity
  // (same-typed there; the per-type helper carries it).
  if (!deep && a.type.kind === "func" && b.type.kind === "func") {
    return {
      kind: "libCall",
      fn: "assert.refEqFn",
      args: [a, b, flag(negated), msg, hasMsg],
      type: VOID,
      loc,
    };
  }
  if (!deep) {
    const hint =
      a.type.kind === "union" || b.type.kind === "union"
        ? `union-typed comparisons need one arm (${NARROW_FIRST})`
        : a.type.kind !== b.type.kind
          ? "both sides must share one static scalar type (number, string, or boolean)"
          : "strictEqual on objects is reference equality — deepStrictEqual compares structure";
    L.noLowering(`${surface} of '${L.fmt(a.type)}' and '${L.fmt(b.type)}' values`, expr, hint);
  }
  // Deep equality: identical static types, structurally comparable.
  if (!typeEquals(a.type, b.type)) {
    L.noLowering(
      `${surface} of '${L.fmt(a.type)}' and '${L.fmt(b.type)}' values`,
      expr,
      "deep equality lowers when both sides have the SAME static type — annotate or narrow one side",
    );
  }
  if (isUnitType(a.type)) {
    // undefined vs undefined / null vs null: trivially deep-equal, after
    // the operands' effects (`(f(), undefined)`, GH #797) and before the
    // message's.
    const result: IrExpr = {
      kind: "libCall",
      fn: "assert.deepResult",
      args: [flag(true), flag(negated), msg, hasMsg],
      type: VOID,
      loc,
    };
    const effects = [...unitEffects(a, loc), ...unitEffects(b, loc)];
    return effects.length === 0 ? result : { kind: "seqExpr", stmts: effects, result, type: VOID, loc };
  }
  const unsupported = deepUnsupportedReason(L, a.type, new Set());
  if (unsupported !== null) {
    L.noLowering(`${surface} of '${L.fmt(a.type)}' values`, expr, unsupported);
  }
  const helper = deepEqHelper(L, a.type, loc);
  const rest: IrExpr = { kind: "call", callee: helper, args: [a, b], type: BOOL, loc };
  const verdict: IrExpr = undecided
    ? { kind: "ternary", cond: rest, then: undecidedStop(L, surface, loc), else_: flag(false), type: BOOL, loc }
    : rest;
  return {
    kind: "libCall",
    fn: "assert.deepResult",
    args: [verdict, flag(negated), msg, hasMsg],
    type: VOID,
    loc,
  };
}

/** A call that stops by name: all but the generic function members of two
 * literals is equal, and whether those are is not known (GH #870). */
function undecidedStop(L: Lowerer, surface: string, loc: SrcLoc): IrExpr {
  const name = `%fn${L.lambdaCounter++}_genericequal`;
  const message = `${surface} of values that differ at most in their generic function members`;
  L.liftedFns.push({ name, params: [], returnType: BOOL, locals: [], body: [{ kind: "runtimeFence", code: "SC1090", message, loc }], loc });
  return { kind: "call", callee: name, args: [], type: BOOL, loc };
}

/** The TOP-LEVEL checker brand of a bytes-typed argument: the constructor
 * name Node's deep equality compares as the prototype. The runtime
 * representation is one ScrBytes for Buffer AND the typed arrays, so the
 * argument's own checker type is the only carrier (the inspect/
 * precedent). Null when the spelling is not a recognized constructor —
 * the caller fences. */
const BYTES_BRANDS: ReadonlySet<string> = new Set([
  "Uint8Array", "Uint8ClampedArray", "Uint16Array", "Uint32Array",
  "Int8Array", "Int16Array", "Int32Array", "Float32Array", "Float64Array",
  "BigInt64Array", "BigUint64Array", "DataView",
]);

function bytesBrandOf(L: Lowerer, node: ts.Expression): string | null {
  const tname = L.checker.typeToString(L.checker.getBaseTypeOfLiteralType(L.typeOf(node)));
  const head = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(tname)?.[0] ?? "";
  if (head === "Buffer" || head === "NonSharedBuffer") return "Buffer";
  return BYTES_BRANDS.has(head) ? head : null;
}
