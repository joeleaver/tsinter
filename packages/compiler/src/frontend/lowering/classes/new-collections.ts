/* `new` of the stdlib collections: Object, Array, Map and the Set family
 * (classes/new.ts's lowerNew dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import {
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  VOID,
  arrayOf,
  isSupportedMapKey,
  isUnitType,
  typeEquals,
  SrcLoc,
} from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { lowerMapSeedArrayNew } from "../containers/map-seed.js";
import { optionalArmOf, undefinedAsAbsent } from "../exprs/undef-values.js";
import { lowerSetFromIterable } from "../stdlib-members/iterables.js";
import { lowerTypedNewArray } from "../typed-new-array.js";
import { dynArrayTarget, lowerDynArrayNew } from "../dyn-array-make.js";
import { weakSetSeedHelper } from "./construct.js";
import type { NewOfIdentifier } from "./new-callee.js";

// `new Object()`, `new Array(...)` and `new Map(...)` of the stdlib classes.
// Undefined when the callee is none of them.
export function lowerArrayOrMapNew(
  L: Lowerer,
  expr: NewOfIdentifier,
  symbol: ts.Symbol | null,
  loc: SrcLoc,
): IrExpr | undefined {
  // `new Map<K, V>()`: the lib Map constructor. The SEEDED forms: an
  // entries ARRAY LITERAL of PAIR LITERALS at the construction site
  // (`new Map([[k, v], ...])`) — each pair's key/value lower as
  // ordinary K/V-typed expressions and the backend set()s them in
  // order, so the tuple array never exists as a value — and a
  // `[K, V][]`-typed tuple-array VALUE (lowerMapSeedArrayNew: a
  // construct-and-set loop, pairs in array order, duplicates
  // overwrite). Other seeds — another Map, general iterables — keep
  // the fence: never silently an empty map. Unsupported key/value
  // types get their half named specifically instead of the component
  // fence (SC2009, which names Map slots at value positions elsewhere).
  // `new Array<T>()` and the ELEMENTS forms (`new Array('hi', 'bye')`,
  // any argument list that is not one lone number) ARE array literals
  // — the spec's ArrayCreate + element writes. The one-NUMBER form
  // allocates a HOLE array (reads answer undefined where the element
  // type says T) — no honest lowering exists unless the element type
  // admits undefined, so it fences by name.
  // `new Object()` — the spec's OrdinaryObjectCreate, exactly what the
  // `{}` literal builds (fresh reference identity, no own properties) —
  // lowers as the empty record. The ARGUMENT form is Object(x): it
  // returns its argument for objects and BOXES primitives — the wrapper
  // story with no lowering — so it keeps the constructor fence.
  if (
    symbol?.name === "Object" &&
    L.isStdlibSymbol(symbol) &&
    (expr.arguments ?? []).length === 0
  ) {
    return {
      kind: "recordLit",
      fields: [],
      type: { kind: "record", shapeId: L.shapes.intern([]) },
      loc,
    };
  }
  if (symbol?.name === "Array" && L.isStdlibSymbol(symbol)) {
    const args = expr.arguments ?? [];
    if (args.some(ts.isSpreadElement)) {
      L.noLowering("new Array with spread arguments", expr, "write the array literal: [...xs]");
    }
    // GH #214 H3: into a dynamic array (`any[]`, `unknown[]`, an untyped
    // JavaScript binding), every form is the spec's, holes and all.
    const dynTarget = dynArrayTarget(L, expr);
    if (dynTarget !== null) {
      const made = lowerDynArrayNew(L, expr, dynTarget);
      if (made) return made;
    }
    // Typed targets: S119's holes for a number, the elements otherwise
    // (typed-new-array.ts).
    return lowerTypedNewArray(L, expr, loc);
  }
  if (symbol?.name === "Map" && L.isStdlibSymbol(symbol)) {
    const seedArg = (expr.arguments?.length ?? 0) === 1 ? expr.arguments![0]! : null;
    const isPairLit = (el: ts.Expression): el is ts.ArrayLiteralExpression =>
      ts.isArrayLiteralExpression(el) && el.elements.length === 2 &&
      !el.elements.some(ts.isSpreadElement);
    const entriesLit =
      seedArg && ts.isArrayLiteralExpression(seedArg) && seedArg.elements.every(isPairLit)
        ? seedArg.elements.filter(isPairLit)
        : null;
    let tsType = L.typeOf(expr);
    let mapped = L.mapTypeOf(tsType);
    // JavaScript's `new Map()` has no type-argument syntax: the no-arg
    // constructor overload pins Map<any, any> whatever the JSDoc says
    // (`@type` on the declaration types the VARIABLE, not this
    // expression). The CONTEXTUAL type carries the annotation — adopt
    // it when it is a supported map. TS type arguments keep winning:
    // their expression type already maps.
    if (mapped?.kind !== "map") {
      const ctx = L.checker.getContextualType(expr);
      const ctxMapped = ctx ? L.mapTypeOf(ctx) : null;
      if (ctx && ctxMapped?.kind === "map") {
        tsType = ctx;
        mapped = ctxMapped;
      }
    }
    // JavaScript's untyped-key Map (Map<any, V>) keeps its fence, as `new
    // Set()` does below: a Map has no dynamic form in JS object literals.
    if (isJsSourceFile(expr.getSourceFile()) && mapped?.kind === "map" && (mapped.key.kind === "dyn" || mapped.key.kind === "jsval")) {
      mapped = null;
    }
    if (seedArg && !entriesLit && mapped?.kind === "map") {
      const seeded = lowerMapSeedArrayNew(L, seedArg, mapped);
      if (seeded) return seeded;
    }
    if ((expr.arguments?.length ?? 0) > 0 && !entriesLit) {
      L.noLowering(
        "new Map(entries)",
        expr,
        "supported seeds: an array literal of [key, value] pair literals, or a " +
          "[K, V][]-typed tuple-array value — construct the Map empty and set() " +
          "each entry otherwise",
      );
    }
    if (mapped?.kind === "map") {
      if (!entriesLit) return { kind: "mapNew", type: mapped, loc };
      const seed = entriesLit.map((pair) => ({
        key: L.lowerExprExpecting(pair.elements[0]!, mapped.key),
        value: L.lowerExprExpecting(pair.elements[1]!, mapped.value),
      }));
      return { kind: "mapNew", seed, type: mapped, loc };
    }
    const targs = L.checker.getTypeArguments(tsType as ts.TypeReference);
    // JAVASCRIPT `new Map()` whose arguments never resolved past
    // Map<any, any> (no annotation, no contextual type, no seed): the
    // WeakMap stance below — the VALUE lowers as an opaque dyn object
    // (identity and truthiness are real), and every reached METHOD use
    // meets its own per-site fence at runtime. The formatter's
    // config-cache shape: module init constructs the caches
    // unconditionally; the format path never touches them. TypeScript
    // keeps the compile fence.
    if (
      isJsSourceFile(expr.getSourceFile()) &&
      (expr.arguments?.length ?? 0) === 0 &&
      targs.length > 0 &&
      targs.every((t) => (t.flags & ts.TypeFlags.Any) !== 0)
    ) {
      return { kind: "dynObjLit", builtin: "Map", type: DYN, loc };
    }
    const keyIr = targs[0] ? L.mapTypeOf(targs[0]) : null;
    if (targs[0] && (!keyIr || !isSupportedMapKey(keyIr))) {
      L.unsupported(
        "SC1090",
        expr,
        `Map keys of type '${L.checker.typeToString(targs[0])}' ` +
          `(a Map key may be any value but void or a generator)`,
      );
    }
    if (targs[1]) {
      L.unsupported(
        "SC1090",
        expr,
        `Map values of type '${L.checker.typeToString(targs[1])}' ` +
          `(Map values must be number, string, boolean, records, class instances, ` +
          `arrays, promises, functions, Maps, Sets, or unions of those — not 'unknown' or 'any')`,
      );
    }
    L.badType(expr, tsType);
  }
  return undefined;
}

// `new WeakMap(...)`, `new WeakSet(...)` and `new Set(...)` of the stdlib
// classes. Undefined when the callee is none of them (or a TypeScript weak
// table that does not map, which the stdlib fence names).
export function lowerSetFamilyNew(
  L: Lowerer,
  expr: NewOfIdentifier,
  symbol: ts.Symbol | null,
  loc: SrcLoc,
): IrExpr | undefined {
  // `new Set<T>()`: Map's sibling. The SEEDED form lowers for any
  // T[]-typed argument — literal or variable, T already a legal
  // element type — as construct + bulk add (duplicates collapse,
  // insertion order preserved, exactly JS). Non-array seeds (another
  // Set, general iterables) keep the fence. Unsupported element types
  // are named specifically.
  // `new WeakMap()` / `new WeakSet()` in JAVASCRIPT sources: no weak
  // container exists in the value model, but harness code constructs
  // one unconditionally and touches it only on paths tests don't
  // reach — the value lowers as an opaque dyn object (identity only;
  // every reached METHOD use meets its own per-site fence → runtime
  // fence). TypeScript keeps the compile fence.
  // A TYPED `new WeakMap<K, V>()` / `new WeakSet<T>()` (object keys,
  // docs/design/object-keys.md): the map/set storage marked weak — a
  // strong table, which nothing in the language can tell apart.
  // JavaScript keeps the opaque stand-in below: an untyped weak table
  // there is a WeakMap<object, any>, and its any values have no slot.
  if ((symbol?.name === "WeakMap" || symbol?.name === "WeakSet") && L.isStdlibSymbol(symbol) && !isJsSourceFile(expr.getSourceFile())) {
    let wt = L.mapTypeOf(L.typeOf(expr));
    const wantKind = symbol.name === "WeakMap" ? "map" : "set";
    if (wt?.kind !== wantKind || wt.weak !== true) {
      const ctx = L.checker.getContextualType(expr);
      const cm = ctx ? L.mapTypeOf(ctx) : null;
      if (cm?.kind === wantKind && cm.weak === true) wt = cm;
    }
    if (wt?.kind === wantKind && wt.weak === true) {
      if ((expr.arguments?.length ?? 0) > 0) {
        L.noLowering(
          `new ${symbol.name}(entries)`,
          expr,
          `construct the ${symbol.name} empty and ${wantKind === "map" ? "set()" : "add()"} each entry`,
        );
      }
      return wt.kind === "map" ? { kind: "mapNew", type: wt, loc } : { kind: "setNew", type: wt, loc };
    }
  }
  if (
    (symbol?.name === "WeakMap" || symbol?.name === "WeakSet") &&
    L.isStdlibSymbol(symbol) &&
    isJsSourceFile(expr.getSourceFile()) &&
    (expr.arguments?.length ?? 0) === 0
  ) {
    return { kind: "dynObjLit", builtin: symbol.name as "WeakMap" | "WeakSet", type: DYN, loc };
  }
  // zod's module-load `new WeakSet([Object.prototype, Error.prototype])`
  // (v4/core/errors.js): the untyped stand-in, then add() of each
  // element in order, as Node's constructor does. A seed that is not an
  // array at run time stops by name (SEMANTICS.md S149).
  if (
    symbol?.name === "WeakSet" &&
    L.isStdlibSymbol(symbol) &&
    isJsSourceFile(expr.getSourceFile()) &&
    expr.arguments?.length === 1 &&
    !ts.isSpreadElement(expr.arguments[0]!)
  ) {
    const seedNode = expr.arguments[0]!;
    // A binding the checker types as a WeakSet the static build maps
    // (zod's: WeakSet<Object | Error>, elements the dynamic value):
    // the typed weak table, seeded element by element from the literal.
    const wt = L.mapTypeOf(L.typeOf(expr));
    if (wt?.kind === "set" && wt.weak === true && ts.isArrayLiteralExpression(seedNode) &&
        !seedNode.elements.some((e) => ts.isSpreadElement(e) || e.kind === ts.SyntaxKind.OmittedExpression)) {
      const t = L.declareHiddenLocal("%wseed", wt);
      const tRef: IrExpr = { kind: "varRef", localId: t.id, type: wt, loc };
      const stmts: IrStmt[] = [{ kind: "varDecl", localId: t.id, init: { kind: "setNew", type: wt, loc }, loc }];
      // Node evaluates the whole array literal, then adds each element
      // in order: a primitive or a registered symbol (Symbol.for) throws
      // its TypeError "Invalid value used in weak set" there. Elements
      // of a kind the weak table's element type does not hold refuse by
      // name.
      const adds: IrStmt[] = [];
      let thrown = false;
      for (const e of seedNode.elements) {
        const v = L.lowerExpr(e);
        const tmp = L.declareHiddenLocal("%wseedv", v.type);
        stmts.push({ kind: "varDecl", localId: tmp.id, init: v, loc });
        if (thrown) continue;
        const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: v.type, loc };
        const registered = ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) &&
          L.stdlibGlobalMember(e.expression, "Symbol") === "for";
        const primitive = v.type.kind === "f64" || v.type.kind === "string" || v.type.kind === "bool" || v.type.kind === "bigint" || isUnitType(v.type);
        if (registered || primitive) {
          adds.push({ kind: "exprStmt", expr: nodeThrowExpr(1, "", "Invalid value used in weak set", VOID, loc), loc });
          thrown = true;
          continue;
        }
        // An element of the table's type, or one arm of its union
        // (`[obj, arr, fn]`), coerces in; a symbol or another kind
        // refuses by name.
        const cv = v.type.kind === "symbol" ? null : L.coerceToExpected(ref, wt.elem);
        if (cv === null || !typeEquals(cv.type, wt.elem)) {
          L.noLowering(
            `new WeakSet(array) with a '${L.fmt(v.type)}' element where the set holds '${L.fmt(wt.elem)}'`,
            e,
            "construct the WeakSet empty and add() each element",
          );
        }
        adds.push({ kind: "exprStmt", expr: { kind: "setIntrinsic", method: "add", receiver: tRef, args: [cv], type: VOID, loc }, loc });
      }
      stmts.push(...adds);
      return { kind: "seqExpr", stmts, result: tRef, type: wt, loc };
    }
    const seed = L.jsvalIn(L.lowerExpr(seedNode), seedNode);
    return { kind: "call", callee: weakSetSeedHelper(L, loc), args: [seed], type: DYN, loc };
  }
  if (symbol?.name === "Set" && L.isStdlibSymbol(symbol)) {
    const tsType = L.typeOf(expr);
    let mapped = L.mapTypeOf(tsType);
    // JavaScript's untyped `new Set()` (Set<any>) keeps its fence: its
    // values reach JS object literals, where a Set has no dynamic form
    // yet (object keys unit — typed Set<unknown> in TypeScript compiles).
    if (
      isJsSourceFile(expr.getSourceFile()) &&
      mapped?.kind === "set" &&
      (mapped.elem.kind === "dyn" || mapped.elem.kind === "jsval")
    ) {
      mapped = null;
    }
    if (mapped?.kind === "set" && (expr.arguments?.length ?? 0) === 1) {
      const argNode = expr.arguments![0]!;
      // An array LITERAL seed builds element-wise (its contextual type
      // is the lib constructor's `readonly T[] | Iterable<T> | null`
      // union — unmappable, so the generic literal path can't type it);
      // an array-typed VALUE seed lowers as itself.
      if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement)) {
        const elems = argNode.elements.map((el) => L.lowerExprExpecting(el, mapped.elem));
        const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(mapped.elem), loc };
        return { kind: "setNew", seed, type: mapped, loc };
      }
      if (!ts.isSpreadElement(argNode)) {
        // GH #632: a `T[] | undefined` seed's undefined arm is no seed.
        const declared = L.mapTypeOf(L.typeOf(argNode));
        const argIr = declared !== null ? (optionalArmOf(L, declared) ?? declared) : null;
        if (argIr?.kind === "array" && typeEquals(argIr.elem, mapped.elem)) {
          let seed = L.lowerExpr(argNode);
          if (optionalArmOf(L, seed.type) !== null) seed = undefinedAsAbsent(L, seed, (t) => ({ kind: "arrayLit", elems: [], type: t, loc }));
          // A T[]-DECLARED seed whose value is an island handle (a
          // package's exported array — the binding never held a
          // static array): the VALIDATED exit copies the engine
          // array out (strict elements, the catchable TypeError on a
          // lying handle), and the bulk add proceeds on the copy —
          // construction reads the seed once and keeps only its
          // (string/number) elements, so nothing can observe the copy
          // — it counts as fresh (SEMANTICS.md S115 (d)).
          if (seed.type.kind === "jsval" && L.boundaryExitSafe(arrayOf(mapped.elem))) {
            seed = { kind: "jsExit", value: seed, type: arrayOf(mapped.elem), fresh: true, loc: seed.loc };
          }
          if (typeEquals(seed.type, arrayOf(mapped.elem))) {
            // GH #104 (SEMANTICS.md S119): a seed slot holding
            // undefined is no seed — `new Set(u)` is empty.
            seed = undefinedAsAbsent(L, seed, { kind: "arrayLit", elems: [], type: seed.type, loc });
            return { kind: "setNew", seed, type: mapped, loc };
          }
          // Any other lowered kind falls through to the named fence
          // below — never a mistyped seed into the validator.
        }
      }
    }
    // JavaScript's identity-Set idiom: `new Set([setTimeout, atob,
    // ...])` — the element TYPE (a union of stdlib signatures) has no
    // mapping, but the element VALUES all lower to identity tokens
    // (interned strings — see the JS token stance in exprs/builtin-tokens.ts), so
    // the honest construction is a Set of those scalars.
    if (
      !mapped &&
      isJsSourceFile(expr.getSourceFile()) &&
      (expr.arguments?.length ?? 0) === 1 &&
      ts.isArrayLiteralExpression(expr.arguments![0]!) &&
      !(expr.arguments![0] as ts.ArrayLiteralExpression).elements.some(ts.isSpreadElement)
    ) {
      const lit = expr.arguments![0] as ts.ArrayLiteralExpression;
      const elems = lit.elements.map((el) => L.lowerExpr(el));
      const first = elems[0];
      if (
        first !== undefined &&
        (first.type.kind === "string" || first.type.kind === "f64") &&
        elems.every((e) => e.type.kind === first.type.kind)
      ) {
        const setT: IrType = { kind: "set", elem: first.type };
        const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(first.type), loc };
        return { kind: "setNew", seed, type: setT, loc };
      }
    }
    // Step 2B: any other iterable seed [...x] reads (stdlib-members/iterables.ts).
    if (mapped?.kind === "set" && (expr.arguments?.length ?? 0) === 1) {
      const fromIter = lowerSetFromIterable(L, expr.arguments![0]!, mapped, loc);
      if (fromIter) return fromIter;
    }
    if ((expr.arguments?.length ?? 0) > 0) {
      L.noLowering(
        "new Set(values)",
        expr,
        "construct the Set empty and add() each value — only an array of " +
          "already-legal elements (string or number) seeds a Set",
      );
    }
    if (mapped?.kind === "set") return { kind: "setNew", type: mapped, loc };
    const targs = L.checker.getTypeArguments(tsType as ts.TypeReference);
    if (targs[0]) {
      L.unsupported(
        "SC1090",
        expr,
        `Set elements of type '${L.checker.typeToString(targs[0])}' ` +
          `(a Set element may be any value but void or a generator)`,
      );
    }
    L.badType(expr, tsType);
  }
  return undefined;
}
