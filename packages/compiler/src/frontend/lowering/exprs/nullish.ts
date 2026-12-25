/* Nullish coalescing (`a ?? b`) and its retagging helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  JSVAL,
  SrcLoc,
  isUnitType,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { droppableStatic, bindOnce, holdsNarrowing, onlyRunsGetters } from "./operands.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { unitEffects, unitLitOf } from "../unit-values.js";
import { nullishIntoArray } from "../tuple-arms.js";

/** `a ?? b` — JS-exact nullish coalescing: ONLY null/undefined take the
   * default (0, "", and false do not), and the right side evaluates lazily.
   * On a unit-armed union left this is the `nullish` node (a runtime tag
   * test against the unit arms, docs/ir.md); the two lowered shapes follow
   * the checker's result type — pass-through (`(s: string | undefined) ??
   * t` with t also `string | undefined`) and narrowed (`s ?? "d"` → plain
   * string, the single non-unit arm). A left the checker types non-nullish
   * never takes the right side, so the whole expression folds to the left
   * value — dropping only the never-evaluated default, the same
   * trust-the-checker bet as lowerUnitComparison's static fold. Sub-union
   * results (several non-unit arms) and defaults that change the result
   * type are fenced with narrow-first hints. */
  export function lowerNullishCoalesce(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr {
    const left = L.lowerExpr(expr.left);
    if (left.type.kind === "dyn") {
      // `a ?? b` on a CHECKED-DYNAMIC left: the deciding test is the
      // runtime kind (scr_dyn_is_nullish — UNDEF/NULL take the default;
      // a wrapped island value routes to the engine's test, defensively:
      // the wrap constructor scalar-normalizes engine null/undefined
      // away). Both sides live in the checked-dynamic tree — the right converts through
      // the usual boundary and evaluates lazily in its branch; a default
      // with no dyn representation keeps the fence.
      const right = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
      if (right.type.kind !== "dyn") {
        L.unsupported("SC1100", expr, "nullish coalescing on 'unknown' values against defaults with no dynamic representation");
      }
      return { kind: "nullish", left, right, type: DYN, loc };
    }
    if (left.type.kind === "jsval") {
      // `a ?? b` on an ISLAND value: the engine's own nullish test — the
      // left evaluates once, the right runs lazily in its branch and
      // marshals in (the emitter's jsval nullish arm).
      const right = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
      return { kind: "nullish", left, right, type: JSVAL, loc };
    }
    // A left that IS undefined or null (a JavaScript source's read of a key
    // its record lacks — `widthOptions.regularWidth` over a `{}` instance —
    // lowers to the unit itself): always nullish, so the value is the
    // default's, after the left's own effects.
    if (left.type.kind === "undefinedT" || left.type.kind === "nullT") {
      // The default lands where the whole expression's type puts it (the
      // checker's `any` for an absent key: the dynamic value).
      const whole = L.mapTypeOf(L.typeOf(expr));
      const right = whole !== null && whole.kind !== "void" ? L.lowerExprExpecting(expr.right, whole) : L.lowerExpr(expr.right);
      if (left.kind === "unitLit" || droppableStatic(left)) return right;
      // (The guarded form: the receiver check's statements, then the unit;
      // likewise a comma expression ending in one, nested or not —
      // `(f(), (g(), undefined)) ?? x`, GH #163.)
      if (unitLitOf(left) !== null) {
        return { kind: "seqExpr", stmts: unitEffects(left, loc), result: right, type: right.type, loc };
      }
      L.unsupported("SC1090", expr, "'??' whose left operand is always nullish but has effects");
    }
    const unitFree = left.type.kind === "union" && !(L.unions.get(left.type.unionId)?.arms.some(isUnitType) ?? true);
    if (left.type.kind !== "union" || unitFree) {
      // Unit U (SEMANTICS.md S119): a plain-typed left (or a union with no
      // unit arm, holding its reserved undefined) can hold undefined on
      // the WasmGC lanes — the default runs then. A default the left's
      // slot cannot take keeps the historical fold.
      const whole = mayHoldSlotUndef(left) ? L.mapTypeOf(L.typeOf(expr)) : null;
      if (whole !== null && typeEquals(whole, left.type)) {
        const right = L.lowerExprExpecting(expr.right, left.type);
        if (typeEquals(right.type, left.type)) {
          return bindOnce(L, left, loc, (read) => ({
            kind: "ternary", cond: isUndefExpr(read, false, loc), then: right, else_: read, type: left.type, loc,
          }));
        }
      }
      return defaultBehindCast(L, expr, left, loc) ?? left;
    }
    const def = L.unions.get(left.type.unionId);
    if (!def) L.badType(expr.left, L.typeOf(expr.left));
    if (!def.arms.some(isUnitType)) return left;
    const rest = def.arms.filter((a) => !isUnitType(a));
    // An implicit-any binding (a function replacer's `string | undefined`
    // capture, an implicit-any instance's param): the checker still types
    // the whole expression `any` — the narrowed left arm is its type.
    const type =
      L.implicitParamTypes !== null && (L.typeOf(expr).flags & ts.TypeFlags.Any) !== 0 && rest.length === 1
        ? rest[0]!
        : L.irTypeOf(expr);
    if (typeEquals(type, left.type) || (rest.length === 1 && typeEquals(type, rest[0]!))) {
      const right = L.lowerExprExpecting(expr.right, type);
      return { kind: "nullish", left, right, type, loc };
    }
    const shared = nullishIntoArray(L, expr, left, type);
    if (shared !== null) return shared;
    // The RETAGGED shape — the default changes the result union (`s ??
    // null` over `string | undefined` answers `null | string`): every
    // non-unit arm of the left has a home in the result, so an interned
    // helper tests the unit tags and re-wraps the payload per arm. The
    // helper call evaluates the default EAGERLY where JS is lazy, so only
    // effect-free defaults (the literal null/0/"" spellings) qualify. A
    // field read that may run a getter is evaluated in its own branch
    // instead (nullishRetagInPlace), where the result is compared by its
    // value and nothing is narrowed; anything else effectful keeps the
    // fence.
    if (type.kind === "union") {
      const leftT = left.type;
      const armPairs = rest.map((a) => ({ arm: a, src: L.armTag(leftT.unionId, a), dst: L.armTag(type.unionId, a) }));
      if (armPairs.every((p) => p.src >= 0 && p.dst >= 0)) {
        const right = L.lowerExprExpecting(expr.right, type);
        if (droppableStatic(right)) {
          const helper = nullishRetagHelper(L, leftT, type, loc);
          return { kind: "call", callee: helper, args: [left, right], type, loc };
        }
        const read = right.kind === "unionWrap" ? right.value : right;
        if (onlyRunsGetters(read) && comparedByValue(L, type) && !holdsNarrowing([left, right])) {
          return nullishRetagInPlace(L, left, leftT.unionId, armPairs, right, type, loc);
        }
      }
    }
    // One world: a whole expression the checker types dynamic (a JS
    // `useColor() ?? (isTTY && hasColors?.())`): the left crosses into the
    // dynamic world and the engine's nullish test picks, the default
    // lowering lazily in its branch.
    if (L.sharedDynamic && (type.kind === "jsval" || type.kind === "dyn")) {
      const lj = L.coerceToExpected(left, JSVAL);
      if (lj.type.kind === "jsval") {
        const right = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
        const out: IrExpr = { kind: "nullish", left: lj, right, type: JSVAL, loc };
        return type.kind === "dyn" ? { kind: "dynFromJsval", value: out, type: DYN, loc } : out;
      }
    }
    L.unsupported(
      "SC1090",
      expr,
      rest.length !== 1
        ? `'??' on '${L.fmt(left.type)}' (the non-nullish result is a sub-union; check a discriminant field first)`
        : `'??' where the default changes the result type (left is '${L.fmt(left.type)}' but the whole expression is '${L.fmt(type)}' — give both sides one type)`,
    );
  }

/** `(t as T | undefined) ?? d`, where `t` is narrowed to `T`: the cast is
   * erased, so `left` is lowered as the `T`, a type without undefined, though
   * a call may have cleared `t` since. The checker types the whole by the
   * cast, which can be wider than `T` (`d` of another type): the left's value
   * enters that type where it has one, and the default runs where it has not
   * (GH #1026). Null where the checker's left admits no undefined.
   *
   * Something the program does with the wider type may have no lowering where
   * `T` has one. lower-entry.ts then lowers again, `cautious`: the
   * whole is the `T`, and a left holding undefined stops by name. */
  function defaultBehindCast(L: Lowerer, expr: ts.BinaryExpression, left: IrExpr, loc: SrcLoc): IrExpr | null {
    if (!mayHoldSlotUndef(left) || !admitsNullish(L.typeOf(expr.left))) return null;
    L.tupleArms.risked = true;
    const whole = L.mapTypeOf(L.typeOf(expr));
    if (L.tupleArms.cautious || whole === null || whole.kind === "void" || isUnitType(whole)) return stopAtUndef(L, left, loc);
    const right = L.lowerExprExpecting(expr.right, whole);
    return bindOnce(L, left, loc, (read) => {
      const value = L.coerceToExpected(read, whole);
      if (!typeEquals(value.type, whole) || !typeEquals(right.type, whole)) {
        L.unsupported("SC1090", expr, `'??' where the default changes the result type (left is '${L.fmt(left.type)}' but the whole expression is '${L.fmt(whole)}' — give both sides one type)`);
      }
      return { kind: "ternary", cond: isUndefExpr(read, false, loc), then: right, else_: value, type: whole, loc };
    });
  }

  /** `%nullish.held.<n>(x)`: `x`, where it holds a value. */
  function stopAtUndef(L: Lowerer, x: IrExpr, loc: SrcLoc): IrExpr {
    const type = x.type;
    const key = `nullish.held:${typeKey(type)}`;
    let name = L.widthHelpers.get(key);
    if (name === undefined) {
      name = `%nullish.held.${L.widthHelpers.size}`;
      L.widthHelpers.set(key, name);
      const read: IrExpr = { kind: "varRef", localId: "x.0", type, loc };
      L.liftedFns.push({
        name,
        params: [{ localId: "x.0", name: "x", type }],
        returnType: type,
        locals: [{ id: "x.0", name: "x", type, mutable: false }],
        body: [
          { kind: "if", cond: isUndefExpr(read, false, loc), then: [{ kind: "runtimeFence", code: "SC1090", message: LOST_DEFAULT, loc }], else_: null, loc },
          { kind: "return", value: read, loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [x], type, loc };
  }

  const LOST_DEFAULT = "'??' whose left was narrowed to a type without undefined but holds undefined, where the program uses the result in a way only that type supports (give both sides of the '??' one type)";

  /** Does the checker's type `t` list undefined or null? */
  function admitsNullish(t: ts.Type): boolean {
    const unit = ts.TypeFlags.Undefined | ts.TypeFlags.Null;
    return (t.flags & unit) !== 0 || (t.isUnionType() && t.getTypes().some((a) => (a.flags & unit) !== 0));
  }

/** Is every value of type `t` a string, number, boolean, null or
   * undefined, which `===` compares by value? Which object or function a
   * getter answers is not always told as in Node (SEMANTICS.md S170). */
  function comparedByValue(L: Lowerer, t: IrType): boolean {
    if (t.kind === "union") return L.unions.get(t.unionId)?.arms.every((a) => comparedByValue(L, a)) ?? false;
    return t.kind === "string" || t.kind === "f64" || t.kind === "bool" || isUnitType(t);
  }

/** The retagged `??` with its default in its own branch, evaluated only
   * where the left (read once) is nullish: each arm's tag test, its payload
   * wrapped into the result, and the default last. */
  function nullishRetagInPlace(L: Lowerer, left: IrExpr, unionId: string, arms: readonly { arm: IrType; src: number; dst: number }[],
    right: IrExpr, type: IrType & { kind: "union" }, loc: SrcLoc): IrExpr {
    return bindOnce(L, left, loc, (l) => arms.reduceRight((else_, { arm, src, dst }): IrExpr => ({
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId, tag: src, negated: false, value: l, type: BOOL, loc },
      then: { kind: "unionWrap", unionId: type.unionId, tag: dst, value: { kind: "unionNarrow", unionId, tag: src, value: l, type: arm, loc }, type, loc },
      else_,
      type,
      loc,
    }), right));
  }

/** Interned `%nullish.retag.<n>(l, r)` — the retagged `??` (see
   * lowerNullishCoalesce): unit-armed left answers the pre-evaluated
   * default; every other arm narrows out of the left union and wraps into
   * the result union's matching arm. */
  function nullishRetagHelper(L: Lowerer, leftT: IrType & { kind: "union" }, resT: IrType & { kind: "union" }, loc: SrcLoc): string {
    const key = `nullish:${leftT.unionId}:${typeKey(resT)}`;
    const existing = L.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%nullish.retag.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const def = L.unions.get(leftT.unionId)!;
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const l = ref("l.0", leftT);
    const r = ref("r.0", resT);
    const body: IrStmt[] = [];
    def.arms.forEach((arm, tag) => {
      if (isUnitType(arm)) return;
      const dst = L.armTag(resT.unionId, arm);
      body.push({
        kind: "if",
        cond: { kind: "unionIsTag", unionId: leftT.unionId, tag, negated: false, value: l, type: BOOL, loc },
        then: [
          {
            kind: "return",
            value: {
              kind: "unionWrap",
              unionId: resT.unionId,
              tag: dst,
              value: { kind: "unionNarrow", unionId: leftT.unionId, tag, value: l, type: arm, loc },
              type: resT,
              loc,
            },
            loc,
          },
        ],
        else_: null,
        loc,
      });
    });
    body.push({ kind: "return", value: r, loc });
    L.liftedFns.push({
      name,
      params: [
        { localId: "l.0", name: "l", type: leftT },
        { localId: "r.0", name: "r", type: resT },
      ],
      returnType: resT,
      locals: [
        { id: "l.0", name: "l", type: leftT, mutable: true },
        { id: "r.0", name: "r", type: resT, mutable: true },
      ],
      body,
      loc,
    });
    return name;
  }
