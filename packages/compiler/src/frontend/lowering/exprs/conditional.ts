/* Conditionals and truthiness: the ternary, conditions and ToBoolean
 * (lowerCondition, ensureBool), and the union-comparison checks. */
import * as ts from "../../ts7/adapter.js";
import { dynamicArms } from "./object-literal-generic.js";
import type { Lowerer } from "../lowerer.js";
import { orderNotedValue } from "../fresh-literal-keys.js";
import { BOOL, DYN, IrExpr, IrType, JSVAL, REF_TRUTHY_KINDS, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { unitEffects } from "../unit-values.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { decidedKeeping } from "../lower-class-unions.js";
import { pureReemittable } from "./operands.js";
import { aliasTypeofNarrows } from "./typeof.js";
import { isArrayKind } from "../isarray-narrowing.js";
import { intoSlotMap, slotMapType, throughOwnType } from "./slot-map.js";

/** `c ? a : b` — see the inline comments. `expected` plays the contextual
   * array type's role when the caller knows the slot's array type and tsc's
   * API doesn't surface it (a ternary as a SPREAD source — lowerArrayLiteral
   * threads the literal's own type in). */
  export function lowerTernary(L: Lowerer, expr: ts.ConditionalExpression,
    expected?: IrType & { kind: "array" },): IrExpr {
    const loc = locOf(expr);
      // `Array.isArray(x) ? x : [x]` over a `T | readonly T[]` union: tsc
      // narrows the TRUE branch to `any[]` (maybeNarrow's isArray bridge
      // rides that) but leaves the FALSE branch wide — a readonly array
      // is not assignable to `any[]`, so the arm never subtracts. The
      // RUNTIME tag test proves the remaining arm exactly, so the false
      // arm's reads of x narrow to the union's one non-array checker
      // constituent (the certs configuredTlds shape). Nested functions
      // stay out (they run later, when the proof is stale — tsc's own
      // invalidation rule).
      const falseArmNarrows: ts.Identifier[] = [];
      let falseArmNarrowType: ts.Type | null = null;
      {
        let c: ts.Expression = expr.condition;
        while (ts.isParenthesizedExpression(c)) c = c.expression;
        if (
          ts.isCallExpression(c) &&
          ts.isPropertyAccessExpression(c.expression) &&
          c.arguments.length === 1 &&
          ts.isIdentifier(c.arguments[0]!) &&
          L.stdlibGlobalMember(c.expression, "Array") === "isArray"
        ) {
          const argIdent = c.arguments[0] as ts.Identifier;
          const sym = L.resolveValueSymbol(argIdent);
          const t = L.checker.getTypeAtLocation(argIdent);
          const constituents = t.isUnionType() ? t.getTypes() : [];
          const nonArray = constituents.filter((a) => !L.checker.isArrayType(a) && !L.checker.isTupleType(a));
          const mapped = L.mapTypeOf(t);
          const armCount =
            mapped?.kind === "union"
              ? (L.unions.get(mapped.unionId)?.arms.filter((a) => isArrayKind(L, a)).length ?? 0)
              : 0;
          if (sym && nonArray.length === 1 && armCount === 1) {
            falseArmNarrowType = nonArray[0]!;
            const collect = (n: ts.Node): void => {
              if (ts.isFunctionLike(n)) return;
              if (ts.isIdentifier(n) && L.resolveValueSymbol(n) === sym && !L.chainNarrowedType.has(n)) {
                falseArmNarrows.push(n);
              }
              n.forEachChild(collect);
            };
            collect(expr.whenFalse);
          }
        }
      }
      for (const n of falseArmNarrows) L.chainNarrowedType.set(n, falseArmNarrowType!);
      try {
      const cond = L.lowerCondition(expr.condition);
      // A condition the LOWERING proved constant (typeof-dyn against a
      // kind no dyn box can hold — the bigint/symbol/function fold): only
      // the taken arm exists at runtime, so only it lowers — which is
      // exactly what lets a dual-mode arm with no static lowering (bigint
      // literals) sit untaken in compiled JS. A boolLit carries no
      // effects, so dropping the condition read loses nothing.
      if (cond.kind === "boolLit") {
        return L.lowerExpr(cond.value ? expr.whenTrue : expr.whenFalse);
      }
      // A condition decided but for a class-union narrowing it keeps
      // (SEMANTICS.md S122): the narrowing runs, then only the chosen arm.
      const decided = L.classUnionChecks ? decidedKeeping(cond) : null;
      if (decided !== null) {
        const arm = L.lowerExpr(decided.value ? expr.whenTrue : expr.whenFalse);
        return { kind: "seqExpr", stmts: decided.effects, result: arm, type: arm.type, loc: locOf(expr) };
      }
      if (dynamicArms(L, expr)) {
        return { kind: "ternary", cond, then: L.jsvalIn(L.lowerExpr(expr.whenTrue), expr.whenTrue), else_: L.jsvalIn(L.lowerExpr(expr.whenFalse), expr.whenFalse), type: JSVAL, loc };
      }
      const ctxTs = L.checker.getContextualType(expr);
      const ctxMapped = ctxTs ? L.mapTypeOf(ctxTs) : null;
      // Array-literal arms build directly as the slot's array type when
      // the ternary sits under an ARRAY context (tsc accepts each arm
      // covariantly — `[stdin]` types string[] against an
      // (Uint8Array | string)[] slot — but a tagged element representation
      // must be BUILT as the slot's element type, the same rule element
      // expressions follow inside every array literal). And an EMPTY
      // array-literal arm with no usable type of its own (tsc infers
      // `never[]`; no mappable contextual type reaches into the arm — the
      // conditional-spread idiom `[...(c ? [x] : [])]`) adopts the SIBLING
      // arm's array type: the ternary twin of the union-slot rule in
      // lowerArrayLiteral, and just as unambiguous — tsc already typed the
      // whole ternary by the filled arm alone. Both arms empty stays
      // fenced (no element type exists anywhere).
      const ctxArray = expected ?? (ctxMapped?.kind === "array" ? ctxMapped : null);
      const armLiteral = (e: ts.Expression): ts.ArrayLiteralExpression | null => {
        let x = e;
        while (ts.isParenthesizedExpression(x)) x = x.expression;
        return ts.isArrayLiteralExpression(x) ? x : null;
      };
      const emptyUntypedArrayArm = (e: ts.Expression): boolean => {
        const lit = armLiteral(e);
        if (!lit || lit.elements.length !== 0) return false;
        const t = L.checker.getContextualType(lit) ?? L.typeOf(lit);
        if (!L.mapTypeOf(t)) return true;
        // never[] MAPS (the f64 representation for the uninhabited) but
        // carries no element information — an empty literal typed that way
        // still adopts the sibling arm's array type, tsc's own reading.
        if (L.checker.isArrayType(t)) {
          const elem = L.checker.getTypeArguments(t as ts.TypeReference)[0];
          if (elem !== undefined && elem.flags & ts.TypeFlags.Never) return true;
        }
        return false;
      };
      const lowerArm = (e: ts.Expression, siblingType?: IrType): IrExpr => {
        const lit = armLiteral(e);
        if (lit && ctxArray) return L.lowerArrayLiteral(lit, ctxArray);
        if (lit && siblingType?.kind === "array") {
          if (emptyUntypedArrayArm(e)) {
            return { kind: "arrayLit", elems: [], type: siblingType, loc: locOf(lit) };
          }
          // A FILLED literal arm whose own element type is a UNION
          // carrying the sibling's element as an arm (`Array.isArray(x) ?
          // x : [x]` — the false arm's x checker-types as the whole union
          // even though the runtime tag proved the non-array arm): build
          // as the sibling's array type — each element coerces into the
          // sibling element or fences on its own.
          const ownT = L.mapTypeOf(L.typeOf(lit));
          if (
            ownT?.kind === "array" &&
            ownT.elem.kind === "union" &&
            siblingType.elem.kind !== "union" &&
            L.armTag(ownT.elem.unionId, siblingType.elem) >= 0
          ) {
            return L.lowerArrayLiteral(lit, siblingType);
          }
          // A FILLED literal arm whose own array type has NO lift into the
          // sibling's (`isWindows ? ['cmd.exe', ['/d']] : ['pwd', []]` —
          // the empty nested literal types never[], whose f64-element
          // representation re-tags into nothing): the generic path could
          // only fence the whole ternary, so build AS the sibling type —
          // each element coerces into the sibling's element slot or fences
          // on its own, and a nested empty literal adopts the slot's array
          // arm (the union-slot rule). tsc already accepted the arm
          // covariantly against the join, so a fitting literal is exactly
          // the value the checker typed.
          if (ownT?.kind === "array" && !typeEquals(ownT, siblingType) && L.widthLiftPlan(ownT, siblingType) === null) {
            return L.lowerArrayLiteral(lit, siblingType);
          }
        }
        return L.lowerExpr(e);
      };
      // Lower the filled arm first so an empty arm can adopt its type.
      // When the checker's OWN join for the ternary maps to an ARRAY,
      // literal arms build against it directly (tsc collapses the arms'
      // covariant array types into one — `c ? ['sh', []] : ['cmd', ['/d']]`
      // joins as (string | string[])[] whichever arm nests the empty
      // literal), so neither arm's uninhabited never[] reading decides.
      const ownArrayJoin = (() => {
        const m = L.mapTypeOf(L.typeOf(expr));
        return m?.kind === "array" ? m : null;
      })();
      let thenRaw: IrExpr;
      let elseRaw: IrExpr;
      if (!ctxArray && emptyUntypedArrayArm(expr.whenTrue) && !emptyUntypedArrayArm(expr.whenFalse)) {
        elseRaw = L.lowerExpr(expr.whenFalse);
        thenRaw = lowerArm(expr.whenTrue, elseRaw.type);
      } else {
        thenRaw = lowerArm(expr.whenTrue, ownArrayJoin ?? undefined);
        elseRaw = lowerArm(expr.whenFalse, thenRaw.type);
      }
      // The ternary's IR type is normally the checker's own: it collapses
      // same-kind literal unions ("a" | "b" → string) and forms tagged
      // unions for mixed arms that map (`c ? okRec : errRec`); anything
      // left unmappable gets the type fence (badType) here. A record/union CONTEXTUAL type
      // takes over exactly when the own type can't carry the value —
      // unmappable, or a DIFFERENT union (branch literals omitting
      // DIFFERENT optional subsets make the own type a union of the
      // narrower fresh shapes, and a union-typed slot can sub-union the
      // same way; neither has a runtime re-tag, while tsc guarantees each
      // branch is assignable to the context). A base-CLASS context absorbs
      // the same case: branches producing different subclasses make the
      // own type a class union (`c ? new Dog() : new Bird()` against an
      // Animal slot), while each branch upcasts into the context fine. A
      // collapsed own type must WIN over a wider contextual union
      // (`console.log(c ? "yes" : "no")` stays string against the ambient
      // string | number | boolean parameter), and an 'unknown'/'any'
      // context never absorbs the ternary (`JSON.stringify(c ? 1 : 2)`
      // stays f64-typed). Arms that AGREE on an array type decide it
      // themselves (a context- or sibling-built literal arm can carry a
      // tagged element type the checker's own type doesn't spell).
      const own = L.mapTypeOf(L.typeOf(expr));
      const withMap = slotMapType(L, expr, own, [{ node: expr.whenTrue, value: thenRaw }, { node: expr.whenFalse, value: elseRaw }]);
      // (`a ?? (c ? { ...v } : null) ?? {}`: the context has no null.)
      const nullBesideMap = withMap?.kind === "union" && ctxMapped?.kind === "record" && (L.unions.get(withMap.unionId)?.arms.some(isUnitType) ?? false);
      const ctxWins =
        (ctxMapped?.kind === "record" || ctxMapped?.kind === "union" || ctxMapped?.kind === "object") &&
        (own === null ||
          (own.kind === "union" && !typeEquals(own, ctxMapped) && !L.inLogicalLeftPosition(expr)));
      const useCtx = ctxWins && !nullBesideMap;
      // Mixed dyn/unit arms under an unmappable own type (`typeof pkg.name
      // === "string" ? pkg.name : null` — the lowering world types the
      // unknown-receiver read `any`, which a static build cannot hold):
      // dyn represents null and undefined directly, so the ternary stays
      // dyn — a unit arm converts to the dyn unit value (the dynFrom form
      // the index-signature lowerings already use). A FRESH literal arm
      // (`... ? pkg.scripts : {}` — the default-object idiom) converts the
      // same way when it is JSON-safe: nothing else aliases a literal, so
      // the dyn copy is unobservable.
      const dynish = (e: IrExpr): boolean =>
        e.type.kind === "dyn" ||
        e.kind === "unitLit" ||
        ((e.kind === "recordLit" || e.kind === "arrayLit" || orderNotedValue(e)?.kind === "recordLit") && L.dynConvertible(e.type));
      const dynJoin =
        own === null &&
        !(useCtx && ctxMapped) &&
        dynish(thenRaw) &&
        dynish(elseRaw) &&
        (thenRaw.type.kind === "dyn" || elseRaw.type.kind === "dyn");
      // A checker-`any` ternary whose lowered arms are STATIC (`rawName ?
      // rawName.replace(...) : null` — the dyn-receiver string machinery
      // answers a static string): the checker's `any` carries no shape,
      // but the arms do — equal arms take their shared type, a unit arm
      // joins the other arm as its null/undefined-armed union. Gated on
      // genuine `any` so every other unmappable keeps its own diagnostic.
      let anyJoin: IrType | null = null;
      if (
        own === null && !dynJoin && !(useCtx && ctxMapped) &&
        (L.typeOf(expr).flags & ts.TypeFlags.Any) !== 0
      ) {
        const a = thenRaw.type;
        const b = elseRaw.type;
        const staticArm = (t: IrType): boolean =>
          t.kind !== "dyn" && t.kind !== "caught" && t.kind !== "jsval" && t.kind !== "void";
        if (staticArm(a) && staticArm(b)) {
          if (typeEquals(a, b)) {
            anyJoin = a;
          } else if (isUnitType(a) !== isUnitType(b)) {
            const unit = isUnitType(a) ? a : b;
            const val = isUnitType(a) ? b : a;
            const arms =
              val.kind === "union" ? (L.unions.get(val.unionId)?.arms ?? null) : [val];
            if (arms && !arms.some((x) => typeEquals(x, unit))) {
              anyJoin = { kind: "union", unionId: L.unions.intern([...arms, unit]) };
            } else if (arms) {
              anyJoin = val; // the unit is already an arm
            }
          }
        }
      }
      const type =
        thenRaw.type.kind === "array" && typeEquals(thenRaw.type, elseRaw.type)
          ? thenRaw.type
          : dynJoin
            ? DYN
            : (anyJoin ??
              (useCtx && ctxMapped
                ? ctxMapped
                : (withMap ?? L.irTypeOf(expr))));
      // Each arm flows into the ternary's type through the slot-coercion
      // path: union arms wrap, dyn slots reject the non-dyn arm with
      // SC1101, mismatched record shapes get SC2002; coerceInto is
      // inert when the types already agree.
      const intoDyn = (e: IrExpr): IrExpr =>
        e.type.kind === "dyn" ? e : { kind: "dynFrom", value: e, type: DYN, loc: e.loc };
      // (What the type would be, did the slot's map not take its place.)
      const instead = ctxWins ? ctxMapped : own;
      const inMap = !dynJoin && withMap !== null && instead && typeEquals(type, withMap) ? instead : null;
      if (inMap !== null) L.replacedTypes.set(expr, inMap);
      if (inMap !== null && !ctxWins) throughOwnType(L, expr, inMap);
      const into = (arm: ts.Expression, raw: IrExpr): IrExpr =>
        dynJoin ? intoDyn(raw) : inMap !== null ? intoSlotMap(L, arm, raw, inMap, type) : L.coerceInto(arm, raw, type);
      const then = into(expr.whenTrue, thenRaw);
      const else_ = into(expr.whenFalse, elseRaw);
      if (then.type.kind !== type.kind || else_.type.kind !== type.kind) {
        L.badType(expr, L.typeOf(expr));
      }
      // Both arms void, in a position that READS the value (statement
      // positions lower as an if — lowerVoidTernaryStatement): the
      // ternary has no value representation (GH #107: this was an ICE).
      if (type.kind === "void") {
        L.unsupported("SC1090", expr, "a conditional expression whose arms produce no value (void), used as a value (write it as an if statement)");
      }
      return { kind: "ternary", cond, then, else_, type, loc };
      } finally {
        for (const n of falseArmNarrows) L.chainNarrowedType.delete(n);
      }
  }

/** A side-effect-free CONDITION: the ToBoolean/test wrappers lowerCondition
   * builds over pure reads (evaluating one early or twice changes nothing
   * observable). Used by the island-literal conditional spread, whose
   * desugar hoists the condition ahead of the properties. */
  export function pureCondExpr(e: IrExpr): boolean {
    if (e.kind === "boolLit") return true;
    if (e.kind === "toBool") return pureReemittable(e.operand);
    if (e.kind === "unionIsTag" || e.kind === "dynTest") return pureReemittable(e.value);
    if (e.kind === "isUndef") return pureReemittable(e.operand);
    if (e.kind === "unary" && e.op === "!") return pureCondExpr(e.operand);
    if (e.kind === "logical") return pureCondExpr(e.left) && pureCondExpr(e.right);
    if (e.kind === "jsOp" && (e.op === "truthy" || e.op === "not")) return e.args.every(pureReemittable);
    return pureReemittable(e);
  }

/** A CONDITION-position expression: the result is consumed as a bool
   * only, so `&&`/`||` descend recursively over ToBoolean'd operands —
   * JS-exact (`ToBoolean(a && b)` ≡ `ToBoolean(a) && ToBoolean(b)`), still
   * short-circuiting, and mixed operand kinds that have no VALUE
   * representation (`u && flag` — a union and a bool) test fine here. */
  export function lowerCondition(L: Lowerer, expr: ts.Expression): IrExpr {
    let e: ts.Expression = expr;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        const isAnd = op === ts.SyntaxKind.AmpersandAmpersandToken;
        const left = L.lowerCondition(e.left);
        // The right operand evaluates only when the left already answered
        // (true for &&, false for ||) — aliased-typeof narrows the left
        // PROVES under that polarity hold while it lowers (`type ===
        // 'string' && val.length > 0`, the ms entry shape).
        const right = L.narrowingAliases(aliasTypeofNarrows(L, e.left, isAnd), () =>
          L.lowerCondition(e.right),
        );
        return {
          kind: "logical",
          op: isAnd ? "&&" : "||",
          left,
          right,
          type: BOOL,
          loc: locOf(expr),
        };
      }
    }
    return L.ensureBool(L.lowerExpr(expr), expr);
  }

/** JS ToBoolean: bool passes through; f64/string get a `toBool` wrapper
   * (falsy: 0, -0, NaN, ""); unions get the same wrapper answered by a
   * per-union interned helper (unit arms falsy; scalar/string arms by
   * value; ref arms always truthy). Anything else (void) cannot be
   * tested. */
  export function ensureBool(L: Lowerer, e: IrExpr, node: ts.Expression): IrExpr {
    if (e.type.kind === "bool") return e;
    if (e.type.kind === "f64" || e.type.kind === "string" || e.type.kind === "bigint") {
      return { kind: "toBool", operand: e, type: BOOL, loc: e.loc };
    }
    if (e.type.kind === "dyn") {
      // ToBoolean over the checked-dynamic tree (`if (pkg)` on a JSON.parse result): every
      // dyn kind has a JS-exact answer — the truthy dynTest reads the kind
      // tag (plus the scalar payload for number/string).
      return { kind: "dynTest", test: "truthy", value: e, type: BOOL, loc: e.loc };
    }
    if (e.type.kind === "jsval") {
      // ToBoolean of an island value — the engine answers (never throws).
      return { kind: "jsOp", op: "truthy", args: [e], type: BOOL, loc: e.loc };
    }
    if (e.type.kind === "union") {
      L.requireTruthyUnion(e.type.unionId, node);
      return { kind: "toBool", operand: e, type: BOOL, loc: e.loc };
    }
    if (REF_TRUTHY_KINDS.has(e.type.kind)) {
      // JS objects are ALWAYS truthy ([] and {} included) — the operand
      // still evaluates (side effects), the test is constant.
      return { kind: "toBool", operand: e, type: BOOL, loc: e.loc };
    }
    // Unit values (undefined/null literals, the capability-probe reads
    // that answer them, a comma expression ending in one): ToBoolean is
    // constantly false — after the value's effects (`(f(), undefined)`,
    // GH #163), which unitEffects keeps; a literal has none.
    if (isUnitType(e.type)) {
      const value: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc: e.loc };
      const effects = unitEffects(e, e.loc);
      return effects.length === 0 ? value : { kind: "seqExpr", stmts: effects, result: value, type: BOOL, loc: e.loc };
    }
    L.badType(node, L.typeOf(node));
  }

/** Truthiness needs a ToBoolean per arm: dyn/caught arms have none (a
   * dynamic ToBoolean over the checked-dynamic tree / the snapshot box) — fence those
   * unions; every other arm kind is answerable (units false, scalars and
   * strings by value, refs true, jsval by the engine). */
  export function requireTruthyUnion(L: Lowerer, unionId: string, node: ts.Expression): void {
    const def = L.unions.get(unionId);
    if (def && def.arms.every((a) => a.kind !== "dyn" && a.kind !== "caught")) return;
    L.unsupported(
      "SC1090",
      node,
      `union-typed conditions with 'unknown' arms (${NARROW_FIRST})`,
    );
  }

/** Strict equality needs a per-arm comparison: units, scalars, strings,
   * and ref kinds (pointer identity) all have one; dyn/caught arms have no
   * static equality and jsval arms would need the engine's `===` — those
   * unions keep the narrow-first fence. */
  export function eqComparableUnion(L: Lowerer, unionId: string): boolean {
    const def = L.unions.get(unionId);
    return (
      !!def &&
      def.arms.every((a) => a.kind !== "dyn" && a.kind !== "caught" && a.kind !== "jsval")
    );
  }

/** Does every value `e` can produce that is a boolean equal `false`,
 * proved from the syntax: `c && X` yields `c` only when it is falsy (a
 * boolean `c` is then `false`) and otherwise X's values; `A || B` yields
 * A only when truthy (so A must yield no `true`) and otherwise B's
 * values; `t ? A : B` either branch's. Any other expression must be of no
 * boolean type at all: a value merely TYPED `false` is not proof, since
 * narrowing can be wrong (a flag a call flipped). Used by the `u || d`
 * orDefault's `falseArm`. */
export function boolArmOnlyFalse(L: Lowerer, e: ts.Expression): boolean {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (ts.isBinaryExpression(x)) {
    const k = x.operatorToken.kind;
    if (k === ts.SyntaxKind.AmpersandAmpersandToken) return boolArmOnlyFalse(L, x.right);
    if (k === ts.SyntaxKind.BarBarToken) return boolArmOnlyFalse(L, x.left) && boolArmOnlyFalse(L, x.right);
  }
  if (ts.isConditionalExpression(x)) return boolArmOnlyFalse(L, x.whenTrue) && boolArmOnlyFalse(L, x.whenFalse);
  const t = L.typeOf(x);
  const parts = t.isUnionType() ? t.getTypes() : [t];
  return !parts.some((p) => (p.flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0);
}
