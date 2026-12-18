/* Array literals and the spelling of a non-iterable spread. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, IrType, JSVAL, STRING, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { neverTaintedJsType, jsMixedObjectUnion } from "../binding-types.js";
import { lowerDynArrLit } from "../dyn-array-make.js";
import { strCharsCall } from "../containers/array-from.js";
import { v8SpreadSpelling } from "../calls/v8-spelling.js";
import { underConstAssertion } from "../../types/const-assertion.js";
import { unitOnlyUnion } from "../../types/type-queries.js";
import { lowerTernary } from "./conditional.js";
import { bindOnce } from "./operands.js";
import { undefIterGuard } from "./undef-guards.js";
import { chainGuardedByQuestionDot } from "./optional-chain.js";
import { freshLiteralSlotType } from "../../types/fresh-literal-slot.js";
import { genDrainCall } from "../gen-drain.js";
import { genIterableOpenCall } from "../lower-iterables.js";

/** `[a, b, c]`. The element type comes from the contextual type when tsc
   * has one (`const a: number[] = []`, arguments, nested literals) and from
   * the literal's own inferred type otherwise. A bare `[]` with no context
   * is `never[]` — unmappable, rejected with the component fence (SC2009). `expected` overrides
   * the contextual lookup where the caller knows the slot's array type and
   * tsc's API doesn't surface it (ternary arms under an array context —
   * tsc accepts the arm covariantly, but a tagged element representation
   * must be BUILT as the slot's element type). */
  export function lowerArrayLiteral(L: Lowerer, expr: ts.ArrayLiteralExpression,
    expected?: (IrType & { kind: "array" }) | (IrType & { kind: "record" }),): IrExpr {
    const loc = locOf(expr);
    // A fresh literal passed through an identity call builds as the slot
    // the call's result flows into (fresh-literal-slot.ts).
    const ctxType = freshLiteralSlotType(L.checker, L.isStdlibFile, expr) ?? L.checker.getContextualType(expr);
    const tsType = ctxType ?? L.typeOf(expr);
    let mapped = expected ?? L.mapTypeOf(tsType);
    // S014's U1b amendment (the JSDoc-union rule): a contextual array of
    // such a union is no storage — the literal builds as the dynamic array
    // its slot holds (`/** @type {Array<Foo|string>} */ this.list = []`).
    if (expected === undefined && jsMixedObjectUnion(L, expr, mapped)) mapped = DYN;
    // The one-world lanes: see lowerObjectLiteral's rule.
    if (L.sharedDynamic && !expected && mapped?.kind === "jsval") {
      const own = L.mapTypeOf(L.typeOf(expr));
      if (own?.kind === "array" || own?.kind === "record") mapped = own;
    }
    // A JS literal whose OWN inferred type is never-tainted
    // (neverTaintedJsType — the evolving `const gb = []`, the mixed
    // command tuple `['pwd', []]`) carries no element information: route
    // it to the checked-dynamic tree fallback below rather than letting never's f64
    // representation build a static number array (a later dyn push would
    // throw "expected number at $, got string"; the tuple's union arm
    // would re-tag as number[] and fence). A REAL slot still wins:
    // `expected`, a contextual array/tuple, or a contextual union's
    // single array arm all provide element information first.
    // (The contextual lookup can answer the binding's own tainted
    // inference back — `const cmd = ['pwd', []]` — so the slot test is a
    // taint test on whichever type mapped, not a presence test.)
    const neverTaintedOwnJs =
      expected === undefined && neverTaintedJsType(L, expr, L.typeOf(expr));
    if (expected === undefined && neverTaintedJsType(L, expr, tsType)) mapped = null;
    // A union-typed slot (`const x: string[] | number = [..]`) contextually
    // types the literal as the union; build the literal as its OWN type and
    // let the slot's coercion wrap it into the union. An unknown-typed slot
    // (`JSON.stringify([1, 2])`) likewise: build the literal's own type. An
    // UNMAPPABLE context falls back the same way — a destructuring pattern
    // without annotations contextually types its initializer `[any]`, while
    // the literal's own inferred type is the real tuple.
    if (!mapped || mapped.kind === "union" || mapped.kind === "dyn") {
      const ctxUnion = mapped?.kind === "union" ? mapped : null;
      mapped = L.mapTypeOf(L.typeOf(expr));
      // The never-tainted own type carries no element information here
      // either (the JS story above) — only a contextual union's single
      // array arm below may still supply a static home.
      if (neverTaintedOwnJs) mapped = null;
      // An EMPTY literal in a union slot (`const t: string[] | undefined =
      // []`, the `[]` default argument against `string[] | undefined`) has
      // no useful own type — tsc infers `never[]`, whose f64-element
      // mapping is a representation for the uninhabited, not the slot's
      // arm. When the contextual union has exactly ONE array arm there is
      // no ambiguity: build the literal as that arm and let the slot's
      // coercion wrap it. Two array arms would need tsc's own best-fit
      // choice — none arises in practice; the fence stands.
      if (ctxUnion && expr.elements.length === 0) {
        const def = L.unions.get(ctxUnion.unionId);
        const arrayArms = def?.arms.filter((a) => a.kind === "array") ?? [];
        if (arrayArms.length === 1) mapped = arrayArms[0]!;
      }
      // A NON-EMPTY literal whose own type has no static home (the JS dyn
      // fallback — a null/dyn mapping, or an inference that degraded to a
      // unit-only-element array over non-unit elements) under a union
      // with exactly ONE array-family arm — an array, or an
      // arity-matching tuple (the option-table `default: [{ value: [] }]`
      // shape): build AS that arm, exactly the empty-literal rule above;
      // the slot's coercion wraps it.
      if (ctxUnion && expr.elements.length > 0) {
        // A unit-only-element array (`(null | undefined)[]`) cannot hold
        // non-unit elements — neither as the literal's own mapping nor as
        // a competing union arm.
        const nonUnitElems = expr.elements.some(
          (el) =>
            !ts.isOmittedExpression(el) &&
            el.kind !== ts.SyntaxKind.NullKeyword &&
            !(ts.isIdentifier(el) && el.text === "undefined"),
        );
        const ownUnhelpful =
          mapped === null || mapped.kind === "dyn" ||
          // The checker echoing the context union back as the literal's
          // own type decides nothing either — nor does an island ('any')
          // residue under a STATIC union slot.
          mapped.kind === "union" || mapped.kind === "jsval" ||
          (mapped.kind === "array" && nonUnitElems && L.unitOnlyElem(mapped.elem));
        if (ownUnhelpful) {
          const def = L.unions.get(ctxUnion.unionId);
          const arms = (def?.arms ?? []).filter(
            (a) =>
              (a.kind === "array" && !(nonUnitElems && L.unitOnlyElem(a.elem))) ||
              (a.kind === "record" &&
                !!L.shapes.get(a.shapeId)?.tuple &&
                L.shapes.get(a.shapeId)!.fields.length === expr.elements.length),
          );
          if (arms.length === 1) mapped = arms[0]!;
        }
      }
    }
    // An EMPTY literal under a CONST ASSERTION whose type queries panicked
    // (tsgo's readonly-[] TupleType conversion — the facade answers `any`,
    // which maps to nothing statically and to an island value under
    // --dynamic): the value is provably the empty tuple; ride the
    // unit-element array, mapType's own `[] as const` rule.
    if (
      (mapped === null || mapped.kind === "jsval") &&
      expr.elements.length === 0 &&
      (tsType.flags & ts.TypeFlags.Any) !== 0 &&
      underConstAssertion(expr)
    ) {
      mapped = arrayOf(unitOnlyUnion(L.unions));
    }
    // A TUPLE-typed slot (`const t: [string, number] = ["a", 1]`): the
    // literal constructs the tuple's record shape — one positional field
    // per element, source order (which IS index order, so evaluation order
    // is JS-exact). tsc has already checked the arity; the recount below
    // backstops `as` smuggling. Spreads have no fixed positions — fenced.
    if (mapped?.kind === "record") {
      const shape = L.shapes.get(mapped.shapeId);
      if (shape?.tuple) {
        const spread = expr.elements.find(ts.isSpreadElement);
        if (spread) {
          L.unsupported(
            "SC1090",
            spread,
            "spread elements in tuple literals (positions must be spelled out)",
          );
        }
        if (expr.elements.length !== shape.fields.length) {
          // tsc padded an UNDER-LENGTH literal against an optional-element
          // tuple context (`options || []` with `options?: [string?,
          // number?]` — the instantiated type spells every position, the
          // literal spells fewer): no fixed shape holds it, but the
          // engine's real arrays do — under --dynamic the literal builds
          // island-native with its ACTUAL elements, length exact. Static
          // builds keep the type fence (badType's dynamic probe tells the
          // --dynamic story).
          if (
            L.dynamic &&
            expr.elements.length < shape.fields.length &&
            expr.elements.every((el) => !ts.isOmittedExpression(el))
          ) {
            return {
              kind: "jsOp",
              op: "arrLit",
              args: expr.elements.map((el) => L.jsvalIn(L.lowerExpr(el), el)),
              type: JSVAL,
              loc,
            };
          }
          L.badType(expr, tsType);
        }
        const byName = new Map(shape.fields.map((f) => [f.name, f.type]));
        const fields = expr.elements.map((el, i) => {
          const fieldType = byName.get(String(i));
          if (!fieldType) L.badType(el, L.typeOf(el));
          return { name: String(i), value: L.lowerExprExpecting(el, fieldType) };
        });
        return { kind: "recordLit", fields, type: mapped, loc };
      }
    }
    if (!mapped || mapped.kind !== "array") {
      // The JS declaration fallback, literal-side: an element type with no
      // static home (a string | string[] mixed command tuple, an evolving
      // []) builds as a dyn ARRAY — one dyn value whose elements each
      // convert through the usual boundary (dynFrom's JSON-safe domain);
      // an element that cannot convert fences per element. length/index
      // reads and dynamic consumers ride the keyed-dyn paths. TS literals
      // take the same build when the slot ITSELF is checked-dynamic — an
      // `unknown[]` annotation or a collapsed `(string | object)[]` maps
      // to DYN wholesale now (mapType's dyn-element array rule), so the
      // literal IS the dyn array.
      if (isJsSourceFile(expr.getSourceFile()) || mapped?.kind === "dyn") return lowerDynArrLit(L, expr);
      L.badType(expr, tsType);
    }
    const type = mapped as IrType & { kind: "array" };
    const spreads: number[] = [];
    const elems = expr.elements.map((el, i) => {
      if (ts.isSpreadElement(el)) {
        // `[...xs, b]`: xs must be an array of the literal's own element
        // type — its elements copy in at construction (a fresh array,
        // JS-exact). Iterables that aren't arrays (strings, Sets, Maps)
        // and mismatched element types stay fenced. A TERNARY source gets
        // the literal's own type as its expected type (the conditional-
        // spread idiom — tsc surfaces no contextual type through spreads,
        // and the arm literals must BUILD as this element type).
        let srcNode: ts.Expression = el.expression;
        while (ts.isParenthesizedExpression(srcNode)) srcNode = srcNode.expression;
        let src = ts.isConditionalExpression(srcNode)
          ? lowerTernary(L, srcNode, type)
          : L.lowerExpr(el.expression);
        // `[...someSet]`: a same-element Set drains into a fresh array in
        // insertion order (setIntrinsic toArray); the spread machinery
        // then copies like any array source.
        if (src.type.kind === "set" && typeEquals(src.type.elem, type.elem)) {
          src = {
            kind: "setIntrinsic",
            method: "toArray",
            receiver: src,
            args: [],
            type: arrayOf(src.type.elem),
            loc: locOf(el),
          };
        }
        // `[...new SymbolIterator]`: a CLASS ITERABLE drains through its
        // own protocol into a fresh element array (classIteratorDrainCall
        // — an infinite iterator loops forever, exactly Node), and the
        // spread machinery copies like any array source.
        if (src.type.kind === "object") {
          const drained = L.classIteratorDrainCall(src, locOf(el), type.elem);
          if (drained) src = drained;
        }
        // `[...gen()]`, and `[...it]` over a class or record whose
        // [Symbol.iterator]() answers a generator: the protocol runs to
        // exhaustion into a fresh array (gen-drain.ts).
        if (src.type.kind === "generator" || src.type.kind === "object" || src.type.kind === "record") {
          const opened = src.type.kind === "generator" ? (src as IrExpr & { type: IrType & { kind: "generator" } }) : genIterableOpenCall(L, src, locOf(el));
          const drained = opened ? genDrainCall(L, opened, type.elem, locOf(el)) : null;
          if (drained) src = drained;
        }
        // `[...s]` on a STRING spreads its code-point characters (the
        // string iterator's walk — astral chars whole) through the same
        // interned helper as Array.from(s); the result rides the array
        // machinery below like any string[] source.
        if (src.type.kind === "string") {
          src = strCharsCall(L, undefIterGuard(L, src, arraySpreadSpelling(el.expression) || null, locOf(el)), locOf(el));
        }
        // `[...typedArray]`: represented typed arrays are dense numeric
        // iterables, so drain their elements into the fresh number[] that
        // the surrounding array literal will copy. In particular this is
        // the Uint8Array-to-Array bridge (`[...u8]`), with element values
        // read rather than backing bytes for the wider typed-array kinds.
        if (src.type.kind === "bytes") {
          src = {
            kind: "bytesIntrinsic",
            method: "toArray",
            receiver: src,
            args: [],
            type: arrayOf(F64),
            loc: locOf(el),
          };
        }
        // `[...tuple]` of a fixed tuple whose elements share one type
        // (`["-id", id, ...NAMES]` over `readonly [string, string, string]`):
        // a tuple's array iterator yields its elements in index order, a
        // fixed count, so the spread is a fresh array of its field reads
        // (the source read once); the array then spreads, or lifts, below
        // like any `T[]` source.
        if (src.type.kind === "record") {
          const shape = L.shapes.get(src.type.shapeId);
          const fields = shape?.tuple === true ? [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name)) : [];
          if (fields.length > 0 && fields.every((f) => typeEquals(f.type, fields[0]!.type))) {
            const sloc = locOf(el);
            const elemT = fields[0]!.type;
            const tupleSrc = src as IrExpr & { type: { kind: "record"; shapeId: string } };
            src = bindOnce(L, tupleSrc, sloc, (r) => ({
              kind: "arrayLit",
              elems: fields.map((f): IrExpr => ({ kind: "recordGet", obj: r, shapeId: tupleSrc.type.shapeId, field: f.name, type: f.type, loc: sloc })),
              type: arrayOf(elemT),
              loc: sloc,
            }));
          }
        }
        // A same-family array whose ELEMENT lifts (string[] into a
        // (string | symbol)[] literal — per-element wrap/width copy):
        // the interned width helper reshapes before the spread copies.
        if (src.type.kind === "array" && !typeEquals(src.type, type)) {
          const w = L.widthCoerce(src, type);
          if (w) src = w;
        }
        // `[...x]` of an ISLAND value into a typed literal (unit H,
        // S115 (d)): the engine drains x into a fresh island array, which
        // leaves as a fresh, element-checked copy — when the elements are
        // not typed composites (those would be shared).
        if (src.type.kind === "jsval" && L.dynamic && !L.copiesOnCrossing(type.elem)) {
          const sloc = locOf(el);
          const acc = L.declareHiddenLocal("%arrcopy", JSVAL);
          const accRef = (): IrExpr => ({ kind: "varRef", localId: acc.id, type: JSVAL, loc: sloc });
          const mstr = (value: string): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value, type: STRING, loc: sloc }, type: JSVAL, loc: sloc });
          const pack: IrExpr = {
            kind: "libCall",
            fn: "dyn.iterPack",
            args: [
              { kind: "dynFromJsval", value: src, type: DYN, loc: sloc },
              { kind: "strLit", value: arraySpreadSpelling(el.expression), type: STRING, loc: sloc },
            ],
            type: DYN,
            loc: sloc,
          };
          src = {
            kind: "jsExit",
            fresh: true,
            type,
            loc: sloc,
            value: {
              kind: "seqExpr",
              stmts: [
                { kind: "varDecl", localId: acc.id, init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc: sloc }, loc: sloc },
                {
                  kind: "exprStmt",
                  expr: {
                    kind: "jsOp", op: "callSpread", name: v8SpreadSpelling(el.expression.getText()),
                    args: [accRef(), { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc: sloc }, { kind: "jsMarshal", value: pack, type: JSVAL, loc: sloc }, mstr("push"), mstr("push")],
                    type: JSVAL, loc: sloc,
                  },
                  loc: sloc,
                },
              ],
              result: accRef(),
              type: JSVAL,
              loc: sloc,
            },
          };
        }
        if (!typeEquals(src.type, type)) {
          L.unsupported(
            "SC1090",
            el,
            `spreading '${L.fmt(src.type)}' into a '${L.fmt(type)}' literal (only a same-element-type array spreads)`,
          );
        }
        spreads.push(i);
        return undefIterGuard(L, src, arraySpreadSpelling(el.expression) || null, locOf(el));
      }
      // A HOLE (`[,]` — an elision): the slot materializes the undefined
      // arm — reads, length, and JSON answer exactly Node (JSON.stringify
      // prints null for holes AND for undefined elements). Iteration
      // methods do not skip the position the way JS skips holes — the
      // documented sparse-literal divergence.
      if (ts.isOmittedExpression(el)) {
        const hole = type.elem.kind === "union" ? L.wrappedUndefined(type.elem, locOf(el)) : null;
        if (hole) return hole;
        L.unsupported("SC1090", el, "holes in array literals of this element type");
      }
      // An ARRAY-LITERAL element under a UNION element slot whose own type
      // has no lift into the slot builds against the union's single array
      // arm instead (`['pwd', []]` as (string | string[])[] — tsc pushes no
      // contextual type through the unannotated chain, so the empty nested
      // literal types never[], whose f64-element representation re-tags
      // into nothing). One array arm is unambiguous — the union-slot rule's
      // stance; several keep the fence.
      if (type.elem.kind === "union" || type.elem.kind === "array") {
        let x: ts.Expression = el;
        while (ts.isParenthesizedExpression(x)) x = x.expression;
        if (ts.isArrayLiteralExpression(x)) {
          const ownT = L.mapTypeOf(L.checker.getContextualType(x) ?? L.typeOf(x));
          if (ownT === null || L.widthLiftPlan(ownT, type.elem) === null) {
            // An ARRAY-typed slot takes the literal directly; a union slot
            // routes through its single array arm and wraps.
            if (type.elem.kind === "array") {
              return L.lowerArrayLiteral(x, type.elem);
            }
            const def = L.unions.get(type.elem.unionId);
            const arrayArms = def?.arms.filter((a) => a.kind === "array") ?? [];
            if (arrayArms.length === 1) {
              const built = L.lowerArrayLiteral(x, arrayArms[0] as IrType & { kind: "array" });
              return L.coerceInto(el, built, type.elem);
            }
          }
        }
      }
      // Elements flow into the element slot like an assignment: union
      // elements wrap plain arm values (`[1, "a"]` as (number | string)[]),
      // holes reject inside lowerExpr.
      const lowered = L.lowerExprExpecting(el, type.elem);
      if (!typeEquals(lowered.type, type.elem)) L.badType(el, L.typeOf(el));
      return lowered;
    });
    const holes = expr.elements.some((el) => ts.isOmittedExpression(el));
    return { kind: "arrayLit", elems, ...(spreads.length > 0 ? { spreads } : {}), ...(holes ? { holes: true as const } : {}), type, loc };
  }

/** V8's CallPrinter rendering for a non-iterable ARRAY-literal spread
 * source: the printed source — a name, a property chain, an element
 * access, a literal (`5`, `true`, `null`, `{}`) — then "is not iterable";
 * a call with a printable callee "<callee> is not a function or its return
 * value is not iterable". A shape this printer does not render answers ""
 * and the runtime's kind wording applies. */
export function arraySpreadSpelling(e: ts.Expression): string {
  const strip = (n: ts.Expression): ts.Expression => {
    let x = n;
    while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) {
      x = x.expression;
    }
    return x;
  };
  const print = (n0: ts.Expression): string | null => {
    const n = strip(n0);
    if (chainGuardedByQuestionDot(n)) return "(intermediate value)";
    if (ts.isIdentifier(n)) return n.text;
    if (n.kind === ts.SyntaxKind.NullKeyword) return "null";
    if (n.kind === ts.SyntaxKind.TrueKeyword) return "true";
    if (n.kind === ts.SyntaxKind.FalseKeyword) return "false";
    if (n.kind === ts.SyntaxKind.ThisKeyword) return "this";
    if (ts.isNumericLiteral(n)) return n.getText();
    if (ts.isObjectLiteralExpression(n) && n.properties.length === 0) return "{}";
    if (ts.isPropertyAccessExpression(n) && !n.questionDotToken && ts.isIdentifier(n.name)) {
      const b = print(n.expression);
      return b !== null ? `${b}.${n.name.text}` : null;
    }
    if (ts.isElementAccessExpression(n) && !n.questionDotToken) {
      const b = print(n.expression);
      const k = print(n.argumentExpression);
      return b !== null && k !== null ? `${b}[${k}]` : null;
    }
    return null;
  };
  const x = strip(e);
  if (ts.isCallExpression(x) && !chainGuardedByQuestionDot(x)) {
    const callee = print(x.expression);
    return callee !== null ? `${callee} is not a function or its return value is not iterable` : "";
  }
  const head = print(x);
  return head !== null ? `${head} is not iterable` : "";
}
