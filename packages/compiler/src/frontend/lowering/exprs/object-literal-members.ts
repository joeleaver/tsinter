/* Object literal members and spreads: spread fences, union arms,
 * conditional spreads, shorthand values, `this` in methods, and the
 * spelled key order (withLiteralOrder). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { orderNoteLiteral, orderNoteSpread, type SpreadPart } from "../record-order/literals.js";
import { refuseAddedKeys } from "../rest-keys.js";
import { orderedShape } from "../record-order/shape.js";
import { spreadSnapshots } from "../record-order/copies.js";
import {
  IrExpr,
  IrRecordShape,
  IrType,
  UNDEFINED_T,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { stubModuleOf, stubTouch } from "../stub-builtins.js";
import { propNameText } from "./object-literal-keys.js";
import { mayHoldSlotUndef } from "./undef-values.js";

/** Spreading a source whose shape carries accessor slots: Node's copy
 * invokes each getter exactly once in insertion order — even for keys a
 * later contributor overrides — while the field-copy desugar assumes pure
 * reads it may drop or reorder. Getter-call counts would silently diverge,
 * so accessor-carrying sources fence by name. */
/** GH #148: a spread source key the literal's shape has no slot for — the
 * object Node builds keeps it, so the literal refuses instead of dropping it. */
export function refuseSpreadDrop(L: Lowerer, prop: ts.Node, name: string, target: IrType): never {
  return L.unsupported(
    "SC1090",
    prop,
    `object spread of a key ('${name}') the literal's type '${L.fmt(target)}' has no slot for (Node's object keeps the key; give the literal a type that lists it)`,
  );
}

export function fenceAccessorSpreadSource(L: Lowerer, prop: ts.Node, srcShape: IrRecordShape | undefined): void {
  if (srcShape && shapeHasAccessorSlots(srcShape)) {
    L.unsupported(
      "SC1090",
      prop,
      "object spread of sources carrying get/set accessor properties (Node invokes each getter once during the copy — the field-copy desugar cannot model the calls; bind the reads to consts first)",
    );
  }
}

/** The union arm an object LITERAL inhabits when its fields must widen
 * PER FIELD into exactly one record arm — the reducer-action pattern
 * (`{ kind: "a", parsed: 1 }` into `{ kind: "a"; parsed: number | null }
 * | { kind: "b" }`). The IR shapes erased the literal types tsc
 * discriminated on, so the probe runs against the contextual union's
 * CHECKER members: every literal field must exist on the member
 * (excess-property freshness — tsc already enforced it), every arm field
 * missing from the literal must be optional-flavored (an undefined-armed
 * union, or a dyn slot — the absent-completion rule), and each present
 * field's LITERAL type must fit the member's field type — literal against
 * literal decides by VALUE (the discriminant), everything else by the
 * widened IR pair under the width-lift relation. Exactly ONE fitting arm
 * answers it; zero or several answer null and the caller keeps its
 * fences. Plain property-assignment/shorthand literals only — spreads,
 * accessors, methods, and unfoldable computed keys keep their own paths. */
export function literalUnionArmOf(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
  tsType: ts.Type,
  recordArms: (IrType & { kind: "record" })[],
): (IrType & { kind: "record" }) | null {
  if (!tsType.isUnionType()) return null;
  const props: { name: string; node: ts.Expression }[] = [];
  for (const p of expr.properties) {
    if (ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name)) {
      props.push({ name: propNameText(L, p.name), node: p.initializer });
    } else if (ts.isShorthandPropertyAssignment(p) && ts.isIdentifier(p.name)) {
      props.push({ name: p.name.text, node: p.name });
    } else {
      return null;
    }
  }
  /** litT fits ftT: unions per arm; literal-vs-literal by value; unit
   * types only into their own unit; otherwise the widened IR pair must be
   * equal or width-liftable. */
  const fits = (litT: ts.Type, ftT: ts.Type): boolean => {
    if (ftT.isUnionType()) return ftT.getTypes().some((a) => fits(litT, a));
    if (ftT.isStringLiteralType()) return litT.isStringLiteralType() && litT.value === ftT.value;
    if (ftT.isNumberLiteralType()) return litT.isNumberLiteralType() && litT.value === ftT.value;
    if (ftT.flags & ts.TypeFlags.BooleanLiteral) {
      return (litT.flags & ts.TypeFlags.BooleanLiteral) !== 0 && L.checker.typeToString(litT) === L.checker.typeToString(ftT);
    }
    if (ftT.flags & ts.TypeFlags.Null) return (litT.flags & ts.TypeFlags.Null) !== 0;
    if (ftT.flags & ts.TypeFlags.Undefined) return (litT.flags & ts.TypeFlags.Undefined) !== 0;
    if (litT.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) return false;
    const li = L.mapTypeOf(L.checker.getBaseTypeOfLiteralType(litT));
    const fi = L.mapTypeOf(ftT);
    if (!li || !fi) return false;
    return typeEquals(li, fi) || L.widthLiftPlan(li, fi) !== null;
  };
  const armShapeIds = new Set(recordArms.map((a) => a.shapeId));
  const candidates = new Set<string>();
  for (const member of tsType.getTypes()) {
    const mMapped = L.mapTypeOf(member);
    if (mMapped?.kind !== "record" || !armShapeIds.has(mMapped.shapeId) || candidates.has(mMapped.shapeId)) continue;
    const shape = L.shapes.get(mMapped.shapeId);
    if (!shape || shape.tuple || shape.indexValue) continue;
    // Excess-property freshness: every literal field must exist on the
    // member (tsc rejected the others for a fresh literal).
    if (!props.every((p) => L.checker.getPropertyOfType(member, p.name) !== undefined)) continue;
    // Arm fields the literal leaves unset must be optional-flavored (the
    // absent-completion rule: an undefined-armed union or a dyn slot).
    const names = new Set(props.map((p) => p.name));
    const absentOk = shape.fields.every((f) => {
      if (names.has(f.name)) return true;
      if (f.type.kind === "dyn") return true;
      if (f.type.kind !== "union") return false;
      return L.unions.get(f.type.unionId)?.arms.some((a) => a.kind === "undefinedT") ?? false;
    });
    if (!absentOk) continue;
    const fieldsFit = props.every((p) => {
      const sym = L.checker.getPropertyOfType(member, p.name);
      if (!sym) return false;
      return fits(L.typeOf(p.node), L.checker.getTypeOfSymbol(sym));
    });
    if (fieldsFit) candidates.add(mMapped.shapeId);
  }
  if (candidates.size !== 1) return null;
  const [only] = candidates;
  return recordArms.find((a) => a.shapeId === only) ?? null;
}

/** A conditional spread's carrier property: `name: value` or shorthand,
   * with an identifier/string-literal name. */
  export type CondSpreadProp = (ts.PropertyAssignment | ts.ShorthandPropertyAssignment) & { name: ts.Identifier | ts.StringLiteral };

/** Parses the conditional-spread idiom `...(c ? { k: v, ... } : {})`
   * (either orientation). Returns the condition, the non-empty arm's
   * properties, and which arm carries them; "unsupported" for conditional
   * sources OUTSIDE the idiom (both arms non-empty, computed/method
   * members); null when the spread source isn't a conditional at all.
   * Callers slice their own honest subset (the static record path takes
   * exactly one property; the island literal takes any number; spawn's
   * options walk takes a `detached` boolean literal). */
  export function conditionalSpreadOf(expr: ts.Expression):
    | { cond: ts.Expression; props: CondSpreadProp[]; whenTrue: boolean }
    | "unsupported"
    | null {
    let e: ts.Expression = expr;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (!ts.isConditionalExpression(e)) return null;
    const unwrap = (a: ts.Expression): ts.Expression => {
      let x = a;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      return x;
    };
    const whenTrue = unwrap(e.whenTrue);
    const whenFalse = unwrap(e.whenFalse);
    if (!ts.isObjectLiteralExpression(whenTrue) || !ts.isObjectLiteralExpression(whenFalse)) {
      return "unsupported";
    }
    const trueCarries = whenFalse.properties.length === 0 && whenTrue.properties.length > 0;
    const falseCarries = whenTrue.properties.length === 0 && whenFalse.properties.length > 0;
    if (!trueCarries && !falseCarries) return "unsupported"; // both empty is tsc-unreachable; both non-empty has no single desugar
    const carrier = trueCarries ? whenTrue : whenFalse;
    const props: CondSpreadProp[] = [];
    for (const p of carrier.properties) {
      if (
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
        p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
      ) {
        props.push(p as CondSpreadProp);
      } else {
        return "unsupported";
      }
    }
    return { cond: e.condition, props, whenTrue: trueCarries };
  }

/** The value of a shorthand property (`{ x }`): the binding `x` refers to.
   * The property name's own symbol is the PROPERTY, so resolution goes
   * through getShorthandAssignmentValueSymbol. */
  export function lowerShorthandValue(L: Lowerer, prop: ts.ShorthandPropertyAssignment): IrExpr {
    // 7 types the shorthand's name as PropertyName; it is always an
    // Identifier (the grammar allows nothing else in shorthand position).
    const propName = prop.name as ts.Identifier;
    const loc = locOf(propName);
    // R2 (SEMANTICS.md S129): `{ v8 }` over a stub binding is a touch.
    {
      const stubSpec = stubModuleOf(L, propName);
      if (stubSpec !== null) stubTouch(L, propName, stubSpec);
    }
    const symbol = L.checker.getShorthandAssignmentValueSymbol(prop);
    if (symbol) {
      if (L.ctx.selfSymbol === symbol) {
        return { kind: "selfRef", type: L.ctx.selfType!, loc };
      }
      const local = L.resolveKey(symbol, propName);
      if (local) {
        return L.maybeNarrow({ kind: "varRef", localId: local.id, type: local.type, loc }, propName);
      }
      const resolved = symbol.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(symbol) : symbol;
      L.flushDeferred(resolved);
      const g = L.globalsBySymbol.get(resolved);
      if (g) {
        return L.maybeNarrow({ kind: "varRef", localId: g.id, type: g.type, loc }, propName);
      }
      const sig = L.fnSigsBySymbol.get(resolved);
      const decl = L.checker.declarationsOf(resolved)[0];
      if (
        sig && decl && ts.isFunctionDeclaration(decl) &&
        (ts.isSourceFile(decl.parent) || L.nsBlocks.get(decl.parent) === "flattened")
      ) {
        L.noteEdge(sig.name);
        const funcType: IrType = {
          kind: "func",
          params: sig.params.filter((p) => p.mode !== "dynRest").map((p) => p.type),
          ret: sig.returnType,
          ...(sig.params.some((p) => p.mode === "dynRest" || p.mode === "islandRest") ? { rest: true as const } : {}),
          // An island rest (`...args: any[]`): the last declared slot IS the
          // rest array — a boxed call packs the surplus into it (U1b).
          ...(sig.params.some((p) => p.mode === "islandRest") ? { restAbi: "jsval" as const } : {}),
        };
        L.admitFunctionValue(prop, propName, sig.params, funcType);
        return { kind: "closure", fnName: sig.name, captures: [], type: funcType, loc };
      }
      if (L.genericFnsBySymbol.has(resolved)) {
        L.unsupported(
          "SC1090",
          prop,
          `generic functions as values (call '${propName.text}' directly)`,
        );
      }
    }
    L.rejectUnresolvedSymbol(
      symbol ? (symbol.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(symbol) : symbol) : null,
      propName.text,
      prop,
      `the reference to '${propName.text}' (a binding form with no lowering)`,
    );
  }

/** Rejects any `this` inside an object-literal method body — including in
   * nested arrows, which inherit the method's `this` (nested function
   * expressions reset it, but their bare `this` is already a tsc error
   * under noImplicitThis, so over-rejecting them here changes nothing). */
  export function rejectThisInObjectMethod(L: Lowerer, node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      L.unsupported("SC1090", node, "references to 'this' in object literal methods");
    }
    ts.forEachChild(node, (child) => L.rejectThisInObjectMethod(child));
  }

/** The accessor twin of rejectThisInObjectMethod: a get/set accessor body
   * referencing `this` (`get x() { return this._x }`). The accessor lowers
   * as a closure stored IN the record — passing the record as a receiver
   * would capture the value under construction (an RC cycle), and the
   * generic lexical-this walk would silently bind an ENCLOSING method's
   * `this`; the fence names the fix (capture a binding instead). */
  export function rejectThisInObjectAccessor(L: Lowerer, node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      L.unsupported(
        "SC1090",
        node,
        "references to 'this' in object literal get/set accessors (the accessor lowers as a captured closure with no receiver — read a captured binding instead)",
      );
    }
    ts.forEachChild(node, (child) => rejectThisInObjectAccessor(L, child));
  }

/** GH #132: an object literal of a shape that keeps its own order. Node
 * gives every spelled key its place in spelling order, an undefined value
 * included; record-order/literals.ts decides when the record must carry that order
 * (a spelling out of declared order, a spelled optional field holding
 * undefined at run time, a left-out optional dynamic field, any spread).
 * Plain property lists and spreads of record-typed bindings only — a
 * method, accessor or computed name leaves the literal as it was, but a
 * shape with added keys (GH #307) cannot leave its order to chance: there a
 * method is placed as any property, and the others do not build. */
export function withLiteralOrder(L: Lowerer, expr: ts.ObjectLiteralExpression, lowered: IrExpr): IrExpr {
  if (lowered.type.kind !== "record") return lowered;
  const shapeId = lowered.type.shapeId;
  const shape = orderedShape(L, shapeId);
  if (shape === null) return lowered;
  const names: string[] = [];
  const maybeUndef: string[] = [];
  // A literal whose keys this cannot order: an added key (GH #307) sorts
  // last there, which is not always its place.
  const unordered = (): IrExpr => {
    if (expr.properties.some(ts.isSpreadAssignment) && shape.fields.some((f) => f.added === true)) {
      refuseAddedKeys(L, expr, "beside members whose place in the key order is not followed");
    }
    return lowered;
  };
  // Spread contributors (a record-typed binding): their own keys enter in
  // THEIR order, at their position.
  const parts: SpreadPart[] = [];
  const litValues = lowered.kind === "recordLit" ? new Map(lowered.fields.map((f) => [f.name, f.value] as const)) : null;
  // May this spelled value be undefined at run time? (Fresh values cannot.)
  const mayBeUndef = (name: string): boolean => {
    const v = litValues?.get(name);
    if (v === undefined) return true;
    const t = v.type;
    if (isUnitType(t) || t.kind === "dyn" || t.kind === "jsval") return true;
    if (t.kind === "union") return L.armTag(t.unionId, UNDEFINED_T) >= 0 || mayHoldSlotUndef(v);
    return mayHoldSlotUndef(v);
  };
  for (const p of expr.properties) {
    let name: string | null = null;
    if (ts.isSpreadAssignment(p)) {
      // The source's own keys, as the spread itself snapshotted them at its
      // own position (lowerObjectLiteral's spread arm).
      const found = spreadSnapshots(L).get(p);
      if (found === undefined) return unordered();
      parts.push({ spread: found.snap, shapeId: found.shapeId, snap: true });
      continue;
    }
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name))) {
      name = p.name.text;
    } else if (ts.isShorthandPropertyAssignment(p)) {
      name = ts.isIdentifier(p.name) ? p.name.text : null;
    } else if (ts.isMethodDeclaration(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && shape.fields.some((f) => f.added === true)) {
      name = p.name.text;
    }
    if (name === null) return unordered();
    names.push(name);
    parts.push({ name });
    if (shape.fields.find((f) => f.name === name)?.optional === true && mayBeUndef(name)) maybeUndef.push(name);
  }
  if (parts.some((x) => "spread" in x)) return orderNoteSpread(L, lowered, shapeId, parts, lowered.loc);
  return orderNoteLiteral(L, lowered, shapeId, names, maybeUndef, lowered.loc);
}
