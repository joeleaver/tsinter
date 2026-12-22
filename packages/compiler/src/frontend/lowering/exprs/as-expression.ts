/* `as` casts: typed casts, casts out of a dynamic value, and JSON document copies. */
import { dynExitToClassSlot } from "../dyn-class-exit.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  CAUGHT,
  DYN,
  DYN_HANDLE_KINDS,
  IrExpr,
  IrType,
  JSVAL,
  arrayOf,
  canAdaptDynFuncTo,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { isDynArmSite } from "../dyn-arm.js";
import { armCast, armRetCast } from "../dyn-arm-rooted.js";
import { noteDynArmExit } from "../dyn-arm-exits.js";
import { tupleCastToArray } from "../tuple-array-casts.js";
import { exitIsConsumedCopy, judgedExit, exitIsOwnView, exitRefusal, s115Diag, unviewWhat } from "../island-views/exits.js";
import { exitIsFresh } from "../island-views/freshness.js";
import { isConstAssertionTypeNode } from "../../types/const-assertion.js";
import { unitOnlyUnion } from "../../types/type-queries.js";
import { refuseStatsRecast } from "../lower-bigint.js";
import { noteVoidCast } from "../thenables/lost-void.js";
import { voidCast, voidCastOperand } from "../thenables/void-narrow.js";
import { assertedRecvGuard } from "./narrowing.js";
import { asDynOperand } from "./unary.js";

const stripParensTs = (e: ts.Expression): ts.Expression => { let c = e; while (ts.isParenthesizedExpression(c)) c = c.expression; return c; };

/** pc-json: a cast that COPIES a JSON document held as the dynamic value
 * (`doc as T`, `[a0, a1] as T[]`, a member chain off one) into typed
 * storage keeps only the keys T declares. The documents are data known at
 * build time, so the copy is checked here: every key of every object the
 * copy takes must be declared by its type (an index signature takes any
 * key; a union, the arm that declares them). Answers where and why it
 * would drop a key (or cannot tell), else null — also when the operand is
 * no document. Key ORDER follows the type (S041's checked-conversion rule). */
export function jsonDocCopyDrops(L: Lowerer, value: ts.Expression, target: IrType): { node: ts.Node; why: string } | null {
  if (L.dynJsonImportSyms.size === 0) return null;
  const operand = stripParensTs(value);
  if (!L.dynJsonRooted(operand)) return null;
  const NO = Symbol("unresolved");
  const docOf = (e: ts.Expression): unknown => {
    const n = stripParensTs(e);
    if (ts.isIdentifier(n)) {
      const a = L.checker.getSymbolAtLocation(n);
      if (a === undefined || (a.flags & ts.SymbolFlags.Alias) === 0) return NO;
      const d = L.dynJsonDocs.get(L.checker.getAliasedSymbol(a));
      return d === undefined ? NO : d;
    }
    if (ts.isNonNullExpression(n)) return docOf(n.expression);
    if (ts.isPropertyAccessExpression(n) || (ts.isElementAccessExpression(n) && (ts.isStringLiteral(n.argumentExpression) || ts.isNumericLiteral(n.argumentExpression)))) {
      const base = docOf(n.expression);
      if (base === NO || typeof base !== "object" || base === null) return NO;
      const key = ts.isPropertyAccessExpression(n) ? n.name.text : (n.argumentExpression as ts.StringLiteral | ts.NumericLiteral).text;
      return Object.prototype.hasOwnProperty.call(base, key) ? (base as Record<string, unknown>)[key] : NO;
    }
    return NO;
  };
  // The first undeclared key's path (or a target this check cannot model),
  // or null when the copy keeps every key. A value of the wrong KIND for its
  // target is null here: the checked copy itself ends the program by name
  // there (S009's `expected <T> at <path>, got <kind>`).
  const undeclared = (v: unknown, t: IrType, path: string): string | null => {
    if (v === null || typeof v !== "object") return null;
    const isArr = Array.isArray(v);
    // Can a target of this kind hold an object (or array) value at all?
    const holds = (k: IrType): boolean => {
      if (k.kind === "jsval" || k.kind === "dyn") return true;
      if (k.kind === "array") return isArr;
      if (k.kind === "record") {
        const sh = L.shapes.get(k.shapeId);
        return sh !== undefined && (sh.tuple === true) === isArr;
      }
      if (k.kind === "union") return (L.unions.get(k.unionId)?.arms ?? []).some(holds);
      // Unit and primitive kinds cannot; anything else (a class, a map, ...)
      // might, and is checked as "cannot tell" below.
      return !["f64", "string", "bool", "nullT", "undefinedT", "void", "bigint", "symbol"].includes(k.kind);
    };
    switch (t.kind) {
      case "jsval":
      case "dyn":
        return null; // shared as the dynamic value itself
      case "array": {
        if (!isArr) return null;
        const arr = v as unknown[];
        for (let i = 0; i < arr.length; i++) {
          const r = undeclared(arr[i], t.elem, `${path}[${i}]`);
          if (r !== null) return r;
        }
        return null;
      }
      case "union": {
        const arms = (L.unions.get(t.unionId)?.arms ?? []).filter(holds);
        if (arms.length === 0) return null;
        let first: string | null = null;
        for (const arm of arms) {
          const r = undeclared(v, arm, path);
          if (r === null) return null;
          first ??= r;
        }
        return first;
      }
      case "record": {
        const shape = L.shapes.get(t.shapeId);
        if (shape === undefined) return `${path} (a type this check cannot read)`;
        if ((shape.tuple === true) !== isArr) return null;
        const visible = shape.fields.filter((f) => f.internal !== true);
        if (isArr) {
          const arr = v as unknown[];
          for (let i = 0; i < arr.length; i++) {
            const ft = visible[i]?.type;
            if (ft === undefined) return `${path}[${i}]`;
            const r = undeclared(arr[i], ft, `${path}[${i}]`);
            if (r !== null) return r;
          }
          return null;
        }
        const fields = new Map(visible.map((f) => [f.name, f.type] as const));
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          const ft = fields.get(k) ?? shape.indexValue;
          if (ft === undefined) return `${path}.${k}`;
          const r = undeclared(val, ft, `${path}.${k}`);
          if (r !== null) return r;
        }
        return null;
      }
      default:
        return holds(t) ? `${path} (a '${L.fmt(t)}' target this check cannot read)` : null;
    }
  };
  const check = (e: ts.Expression, t: IrType): { node: ts.Node; why: string } | null => {
    const doc = docOf(e);
    const where = e.getText().slice(0, 60);
    if (doc === NO) {
      return { node: e, why: `a typed copy of a JSON document's value ('${where}') whose keys the build cannot check against '${L.fmt(t)}' (cast the whole document, or read it as 'any')` };
    }
    const r = undeclared(doc, t, "$");
    if (r === null) return null;
    return { node: e, why: `a typed copy of the JSON document '${where}' into '${L.fmt(t)}', which does not declare its key ${r} (the copy would drop it where JavaScript keeps it; declare the key, or read the document as 'any')` };
  };
  if (ts.isArrayLiteralExpression(operand)) {
    if (target.kind !== "array") return { node: operand, why: "a JSON document copied by a cast to a non-array type" };
    for (const el of operand.elements) {
      if (ts.isSpreadElement(el) || ts.isOmittedExpression(el)) return { node: el, why: "a spread or hole among JSON documents copied by a cast" };
      const r = check(el, target.elem);
      if (r !== null) return r;
    }
    return null;
  }
  return check(operand, target);
}

/** `x as T`. Non-dyn inner values keep today's pure-erasure semantics.
   * A dyn ('unknown') inner value makes this THE dynamic boundary:
   * - `as unknown` (dyn → dyn) stays erasure;
   * - dyn → a JSON-representable target type T compiles to `dynCheck`, a
   *   runtime validation that builds the typed value or THROWS a catchable
   *   TypeError-flavored error (JS `as` never checks — the headline
   *   documented divergence: a lying cast throws instead of corrupting
   *   memory);
   * - dyn → anything else (closures, class instances, void) is rejected:
   *   those types cannot be found inside a JSON dyn. */
  /** `e as T` and the old-style assertion `<T>e` — one node shape (both
   * carry `.type` and `.expression`), one lowering. */
  export function lowerAsExpression(L: Lowerer, expr: ts.AsExpression | ts.TypeAssertion): IrExpr {
    refuseStatsRecast(L, expr);
    noteVoidCast(L, expr);
    // `[] as const` — tsgo panics computing the expression's `readonly []`
    // type (the facade's fence answers `any`), but the syntax pins the
    // value exactly: the empty tuple, ridden as the unit-element array
    // (mapType's empty-tuple rule). Lower it directly; enclosing slots
    // coerce like any other empty-array source.
    if (
      ts.isAsExpression(expr) &&
      isConstAssertionTypeNode(expr.type) &&
      ts.isArrayLiteralExpression(expr.expression) &&
      expr.expression.elements.length === 0
    ) {
      return { kind: "arrayLit", elems: [], type: arrayOf(unitOnlyUnion(L.unions)), loc: locOf(expr) };
    }
    // `e as C` on a CATCH BINDING (`(err as Error).message`): the checked
    // extraction — an instanceof match extracts the payload, anything else
    // throws the catchable TypeError (dynCheck's trust-but-verify stance,
    // extended to exception payloads). Intercepts BEFORE lowerExpr — the
    // raw read would hit caughtRead's narrowness fence.
    const caughtLocal = L.caughtLocalOf(expr.expression);
    if (caughtLocal) {
      const loc = locOf(expr);
      const targetTs = L.checker.getTypeFromTypeNode(expr.type);
      const target = L.mapTypeOf(targetTs);
      if (target?.kind === "object") {
        const info = L.classes.get(target.className);
        if (info && L.inHierarchy(info)) {
          return {
            kind: "caughtCheck",
            value: { kind: "varRef", localId: caughtLocal.id, type: CAUGHT, loc },
            className: target.className,
            type: target,
            loc,
          };
        }
      }
      // Narrowed reads (`err instanceof Error` proven) still pass below;
      // other targets keep the narrowness fence with the checked-cast fix.
      // In a JS FILE the AsExpression is tsgo's spelling of a JSDoc cast
      // (`/** @type {T} */ (e)` — JS has no `as`); 5.9.3 parsed that as a
      // plain parenthesized read, which lowered caught→dyn and met the
      // target through the ordinary checked-cast coercion — so the dyn
      // bridge stays open here exactly for that shape.
      const narrowed = L.mapTypeOf(L.typeOf(expr.expression));
      const bridged =
        narrowed &&
        (narrowed.kind === "f64" || narrowed.kind === "bool" || narrowed.kind === "string" ||
          narrowed.kind === "object" ||
          ((narrowed.kind === "dyn" || (L.sharedDynamic && narrowed.kind === "jsval")) && isJsSourceFile(expr.getSourceFile())));
      if (!bridged) L.unsupported("SC1063", expr);
    }
    const inner0 = L.lowerExpr(voidCastOperand(L, expr));
    // A `() => void` call's value cast out of `void` (S083): what it gave
    // goes where the target type puts it — a dynamic value keeps it, a
    // scalar reads it as undefined, checked (thenables/void-narrow.ts).
    const inner = voidCast(L, inner0, expr);
    if (inner.type.kind === "voidResult") return inner;
    if (inner.type.kind !== "dyn" && inner.type.kind !== "jsval") {
      // A STATIC value cast `as any` is the explicit island entrance.
      const targetTs0 = L.checker.getTypeFromTypeNode(expr.type);
      // The one-world lanes: the double cast `x as unknown as T` (and
      // `as any as T`) is pure typing — the value never lands anywhere
      // dynamic, so the inner cast erases, as it did when unknown was the
      // checked-dynamic world (no box, identity and representation kept).
      if (L.sharedDynamic && L.mapTypeOf(targetTs0)?.kind === "jsval") {
        let up: ts.Node = expr.parent;
        while (ts.isParenthesizedExpression(up)) up = up.parent;
        if (ts.isAssertionExpression(up)) return inner;
      }
      if (targetTs0.flags & ts.TypeFlags.Any && L.dynamic) {
        return L.jsvalIn(inner, expr.expression);
      }
      // `xs as any[]` (and every other target that IS an island value —
      // SEMANTICS.md S014's unit-H amendment): the island entrance too.
      if (L.dynamic && L.mapTypeOf(targetTs0)?.kind === "jsval") {
        // The one-world lanes: `x as unknown` / `x as object` over a typed
        // value the island cannot hold (an accessor record, a class
        // instance it cannot box) stays the typed value — the erasure the
        // checked-dynamic world made; its uses fence or answer statically.
        if (L.sharedDynamic && !(targetTs0.flags & ts.TypeFlags.Any) && !L.canEnterIsland(inner.type)) return inner;
        return L.jsvalIn(inner, expr.expression);
      }
      // `u as Arm` on a UNION value is `u!`'s spelling with a named arm
      // (`req.headers[h] as string`): the CHECKED single-arm extraction —
      // the asserted arm's payload comes out, any other arm throws the
      // catchable TypeError (divergence 38's lying-assertion stance; an
      // erasure would just move the failure to the next typed slot as an
      // opaque union-mismatch fence). Sub-union targets and same-type
      // casts keep the historic erasure.
      if (inner.type.kind === "union") {
        const target = L.mapTypeOf(targetTs0);
        if (target && target.kind !== "union" && !typeEquals(target, inner.type)) {
          const helper = L.narrowedArmHelper(inner.type.unionId, target, locOf(expr));
          if (helper) {
            return { kind: "call", callee: helper, args: [assertedRecvGuard(L, expr, inner, locOf(expr))], type: target, loc: locOf(expr) };
          }
        }
      }
      // A tuple carried into an array type is rebuilt as that array
      // (tuple-array-casts.ts): the array code downstream cannot take the
      // fixed-shape record.
      return tupleCastToArray(L, expr, inner, L.mapTypeOf(targetTs0)) ?? inner; // otherwise erasure, unchanged
    }
    if (inner.type.kind === "jsval") {
      // The island exit. `as any` on an island value is erasure; a static
      // target compiles to a VALIDATED extraction (strict primitives; the
      // JSON round-trip + dynCheck walker for composites) that throws a
      // catchable TypeError on mismatch — same trust-but-verify rule as
      // the dyn boundary. Targets with no extraction are rejected.
      const targetTs = L.checker.getTypeFromTypeNode(expr.type);
      if (targetTs.flags & ts.TypeFlags.Any) return inner;
      const target = L.mapTypeOf(targetTs);
      if (!target) L.badType(expr.type, targetTs);
      // A target that IS an island value (`as any[]`, `as Record<string,
      // any>` — SEMANTICS.md S014's unit-H amendment): erasure, like `as any`.
      if (target.kind === "jsval") return inner;
      // The one-world lanes: targets only the checked-dynamic exits know
      // (functions, bytes, handles, undefined-armed unions) take that
      // exit over the same value (jsval and dyn are one representation).
      if (!L.boundarySafe(target) && L.sharedDynamic) {
        // (K) a cast S125 (c) refused (its exit judged at the operand,
        // dyn-arm-exits.ts) is the dynamic value itself, as below.
        if (L.copiesOnCrossing(target) && isDynArmSite(L, expr)) return inner;
        return lowerDynCastTo(L, expr, asDynOperand(inner), target);
      }
      // A scalar target takes the checked-dynamic cast too (its failure
      // names the path, `expected number at $, got string`, S009); composite
      // targets keep the island exit below, which unwraps a program's own
      // view instead of copying it.
      if (L.sharedDynamic && (target.kind === "f64" || target.kind === "bool" || target.kind === "string")) {
        return { kind: "dynCheck", value: asDynOperand(inner), type: target, loc: locOf(expr) };
      }
      if (!L.boundarySafe(target)) {
        L.unsupported(
          "SC1090",
          expr,
          `a checked cast of 'any' to '${L.fmt(target)}' ` +
            `(an 'any' value can only be validated against JSON-representable types: ` +
            `number, string, boolean, records, arrays, and unions of those)`,
        );
      }
      if (L.copiesOnCrossing(target)) {
        // Unit U2a (dyn-arm.ts): a cast S125 (c) refused is the dynamic
        // value itself — the dynamic arm.
        if (isDynArmSite(L, expr) || armCast(L, expr) || armRetCast(L, expr)) return inner;
        // Unit H (SEMANTICS.md S115): typed storage takes an island value
        // only as a copy of a FRESH one.
        if (exitIsConsumedCopy(L, expr, target)) {
          return { kind: "jsExit", value: inner, type: target, fresh: true, loc: locOf(expr) };
        }
        if (exitIsOwnView(L, expr.expression, target)) {
          return { kind: "jsUnview", value: inner, typeKey: typeKey(target), what: unviewWhat(L, target), type: target, loc: locOf(expr) };
        }
        if (!exitIsFresh(L, expr.expression, target)) {
          // S115 (d)'s U1a amendment: a judged copy, wherever it lands —
          // or, where S125 (c) refuses it, the dynamic arm (U2a).
          if (L.sharedDynamic) return noteDynArmExit(L, judgedExit(inner, target, locOf(expr)), expr);
          L.pushDiag(s115Diag(locOf(expr), exitRefusal(L, target)));
          throw new PoisonError();
        }
        return { kind: "jsExit", value: inner, type: target, fresh: true, loc: locOf(expr) };
      }
      return { kind: "jsExit", value: inner, type: target, loc: locOf(expr) };
    }
    const targetTs = L.checker.getTypeFromTypeNode(expr.type);
    const target = L.mapTypeOf(targetTs);
    if (!target) L.badType(expr.type, targetTs);
    if (target.kind === "dyn") return inner; // `as unknown`: erasure
    // `as any` / `as unknown` on the one-world lanes (jsval targets): the
    // same value under the island type — erasure (design §4.1, probe c1).
    if (target.kind === "jsval") return { kind: "jsMarshal", value: inner, type: JSVAL, loc: locOf(expr) };
    // Unit U2a (dyn-arm.ts): a cast S125 (c) refused is the dynamic value;
    // so is one a function on the result arm returns (S125 A1, (L): its
    // exit was judged at the operand and keyed on the function).
    if (L.copiesOnCrossing(target) && (isDynArmSite(L, expr) || armRetCast(L, expr))) return { kind: "jsMarshal", value: inner, type: JSVAL, loc: locOf(expr) };
    return lowerDynCastTo(L, expr, inner, target);
  }

/** A checked cast of a checked-dynamic value (`inner`, dyn-typed) to a
 * typed `target` — lowerAs's dyn arm, shared with the one-world lanes'
 * jsval casts to targets only this arm knows. */
function lowerDynCastTo(L: Lowerer, expr: ts.AsExpression | ts.TypeAssertion, inner: IrExpr, target: IrType): IrExpr {
    {
    if (target.kind === "void" || !L.checkable(target)) {
      // Bare undefined-armed targets pass when every OTHER arm is
      // JSON-safe: the checked-dynamic tree holds a first-class undefined value now
      // (index-signature overflow reads produce it for missing keys), and
      // the undefined arm matches exactly it — `p[key] as string |
      // undefined` is the missing-key idiom. Parsed JSON still never
      // contains undefined, so casts over parse results keep failing on
      // non-string values with the usual path-annotated TypeError.
      if (target.kind === "union" && L.dynConvertible(target)) {
        return L.dynExitGate(expr.expression, inner, { kind: "dynCheck", value: inner, type: target, loc: locOf(expr) });
      }
      // Uint8Array targets: the checked-dynamic tree carries a bytes kind now (converted
      // stdin chunks) — the extraction validates the kind and copies out.
      // The other typed-array kinds (`u as Float32Array`, Playweft's
      // mesh.ts) are the `$dynTyped` exit (backend/wasm/dyn-typed.ts): a
      // value of the same element kind hands back the very typed array,
      // identity kept; any other value stops at the checked boundary.
      if (target.kind === "bytes") {
        return { kind: "dynCheck", value: inner, type: target, loc: locOf(expr) };
      }
      // ADAPTABLE function targets (`u as (x: number) => number` — the
      // checked-dynamic function boundary): kind check, then exact unwrap
      // or the per-target adapter shim. Non-adaptable signatures keep the
      // fence below.
      if (
        target.kind === "func" &&
        canAdaptDynFuncTo(target, (id) => L.shapes.get(id), (id) => L.unions.get(id), L.sharedDynamic)
      ) {
        return { kind: "dynCheck", value: inner, type: target, loc: locOf(expr) };
      }
      // The one-world lanes: a target whose parameters or result are the
      // island type (`unknown`/`any`) adapts as the same signature over
      // the checked-dynamic type (the same values), then converts to the
      // target through the identity-keeping function adapter.
      if (target.kind === "func" && L.sharedDynamic && !target.rest &&
          (target.ret.kind === "jsval" || target.params.some((p) => p.kind === "jsval"))) {
        const toDyn = (t: IrType): IrType => (t.kind === "jsval" ? DYN : t);
        const dynTarget: IrType & { kind: "func" } = { ...target, params: target.params.map(toDyn), ret: toDyn(target.ret) };
        if (canAdaptDynFuncTo(dynTarget, (id) => L.shapes.get(id), (id) => L.unions.get(id), L.sharedDynamic)) {
          const adapter = L.funcCoerceAdapter(dynTarget, target, locOf(expr));
          if (adapter) {
            const checked: IrExpr = { kind: "dynCheck", value: inner, type: dynTarget, loc: locOf(expr) };
            return { kind: "call", callee: adapter, args: [checked], type: target, loc: locOf(expr) };
          }
        }
      }
      // Runtime HANDLE targets (`u as IncomingMessage` — a boxed handle
      // coming back out of an untyped wrapper): a tag-checked reference
      // unwrap, identity preserved (DYN_HANDLE_KINDS).
      if (DYN_HANDLE_KINDS.has(target.kind)) {
        return { kind: "dynCheck", value: inner, type: target, loc: locOf(expr) };
      }
      // An all-`unknown`-fields record target (`err as { code?: unknown }`
      // — the errno-probing idiom): there is nothing to validate (every
      // field is unknown, exactly what the dyn value already answers) and
      // nothing to build — the cast is pure typing, so it ERASES and the
      // reads ride the dyn keyed read.
      if (target.kind === "record") {
        const shape = L.shapes.get(target.shapeId);
        if (
          shape &&
          !shape.tuple &&
          shape.fields.every((f) => f.type.kind === "dyn") &&
          (!shape.indexValue || shape.indexValue.kind === "dyn")
        ) {
          return inner;
        }
      }
      // A program class target (`u as G`, or a union carrying class
      // arms): the class exit every dynamic value leaving into a class
      // slot takes — the instance a view of it holds, subclasses
      // included; any other value stops at the cast, by name (SEMANTICS.md
      // S115's class amendment (i), which names the explicit cast).
      const classExit = dynExitToClassSlot(L, inner, target, locOf(expr));
      if (classExit !== null) return classExit;
      L.unsupported(
        "SC1090",
        expr,
        `a checked cast of 'unknown' to '${target.kind === "void" ? "void" : L.fmt(target)}' ` +
          `(a dynamic value can only be validated against JSON-representable types: ` +
          `number, string, boolean, records, arrays, and unions of those)`,
      );
    }
    }
    return L.dynExitGate(expr.expression, inner, { kind: "dynCheck", value: inner, type: target, loc: locOf(expr) });
}
