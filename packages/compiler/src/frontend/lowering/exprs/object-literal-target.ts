/* The type an object literal builds at (exprs/object-literal.ts's
 * lowerObjectLiteralCore resolves it here). */
import { freshLiteralSlotType } from "../../types/fresh-literal-slot.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType } from "../../../ir/nodes.js";
import { isConstAssertionTypeNode } from "../../types/const-assertion.js";
import { thenableLiteralType } from "../thenables/literal.js";
import { anySlot } from "../calls/generic-any-value.js";
import { withGenericMembers } from "./object-literal-generic.js";
import { literalUnionArmOf } from "./object-literal-members.js";

/** What resolveObjectLiteralTarget answers. */
export interface ObjectLiteralTarget {
  readonly tsType: ts.Type;
  readonly mapped: IrType | null;
}

/** The type an object literal builds at (lowerObjectLiteralCore's step after
 * the syntax fence): the checker type the literal is lowered against, and its
 * mapping — the contextual slot's, or the literal's own where the context
 * cannot hold it. `mapped` is null when neither maps. */
export function resolveObjectLiteralTarget(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
): ObjectLiteralTarget {
  // A fresh literal passed through an identity call (`Object.freeze`)
  // builds as the slot the call's result flows into (fresh-literal-slot.ts).
  let tsType = freshLiteralSlotType(L.checker, L.isStdlibFile, L.staticAliases, expr, L.typeCtx.soleLiterals?.own) ?? L.checker.getContextualType(expr) ?? L.typeOf(expr);
  // `lit satisfies T` is TYPE-LEVEL only: the expression's checker type —
  // and therefore the shape every downstream consumer sees — is the
  // literal's OWN type (T still contextually types members, so inferred
  // parameter types flow). Building at T would reshape the value tsc
  // says has the literal's type: `{...} satisfies Movable &
  // Record<string, unknown>` must NOT become an index-signature record.
  // Own type wins whenever it maps to a record; an unmappable own type
  // keeps the contextual fallback (a bare-null field whose satisfies
  // target names the wider slot type).
  {
    let p: ts.Node = expr.parent;
    // `{...} as const satisfies Record<string, number>` (paperclip's
    // telemetry RETENTION_DAYS): the const assertion sits between.
    while (ts.isParenthesizedExpression(p) || (ts.isAsExpression(p) && isConstAssertionTypeNode(p.type))) p = p.parent;
    if (ts.isSatisfiesExpression(p)) {
      const own = L.typeOf(expr);
      if (L.mapTypeOf(own)?.kind === "record") tsType = own;
    }
  }
  // An async function's return position types the literal
  // `T | PromiseLike<T>` (the lib's await-unwrapping contract). A literal
  // with a `then` is the PromiseLike arm; any other is T, and the record the return slot actually
  // holds is exactly the checker's awaited type — strip to it BEFORE the
  // own-type fallback below: the awaited contextual type carries the
  // slot's field types (`lanIp: string | null`), which the literal's own
  // type narrows away (a field written as `lanIp: null` types as bare
  // `null`, which maps to nothing on its own).
  const thenable = thenableLiteralType(L, expr, tsType);
  if (thenable !== null) tsType = thenable;
  else if (tsType.isUnionType() && tsType.getTypes().some((t) => t.getSymbol()?.name === "PromiseLike")) {
    tsType = L.checker.getAwaitedType(tsType) ?? tsType;
  }
  let mapped = L.mapTypeOf(tsType);
  // A slot that says nothing of the literal's members (an `any`, a record
  // holding one, a type with no mapping, `{}`) reads them off the object.
  let dynamicSlot = mapped === null || mapped.kind === "dyn" || mapped.kind === "jsval" || anySlot(L, expr);
  // The one-world lanes: an island context the island-literal rule
  // declined (lowerExpr's static-literal rules) builds as the literal's
  // own type.
  if (L.sharedDynamic && mapped?.kind === "jsval") {
    const own = L.mapTypeOf(L.typeOf(expr));
    if (own?.kind === "record") mapped = own;
  }
  // An EMPTY-record context under a NON-empty literal (`Object.keys({
  // ...process.env })` — the lib's `{}`-typed parameters admit every
  // object): `{}` carries no shape information, so the literal builds as
  // its OWN type, exactly the unmappable-context fallback below. An
  // empty LITERAL keeps the context (the shapes agree).
  if (mapped?.kind === "record" && expr.properties.length > 0) {
    const ctxShape = L.shapes.get(mapped.shapeId);
    if (ctxShape && ctxShape.fields.length === 0 && !ctxShape.indexValue && !ctxShape.tuple) {
      mapped = L.mapTypeOf(L.typeOf(expr)) ?? mapped;
      dynamicSlot ||= tsType !== L.typeOf(expr) && L.checker.getContextualType(expr) !== undefined;
    }
  }
  // A literal with a property the contextual TYPE ITSELF lacks — only
  // reachable through type assertions and satisfies (fresh-literal
  // excess-property checks reject the direct spelling): the context
  // cannot hold the value, so the literal builds at its OWN type and the
  // slot's width coercion narrows it (a width COPY, which S125 (b)
  // judges: refused by name where its missing keys could be observed).
  // The probe is against the CHECKER's
  // contextual type, not the mapped shape: a property the contextual
  // type carries but the shape dropped (settled value/reason,
  // generic-callable members) belongs to the drop paths of lowerPlainMember, and
  // index-signature contexts keep every key (overflow capture).
  if (mapped?.kind === "record" && expr.properties.length > 0) {
    const ctxShape = L.shapes.get(mapped.shapeId);
    if (ctxShape && !ctxShape.indexValue && !ctxShape.tuple) {
      const names = new Set(ctxShape.fields.map((f) => f.name));
      const ctxHasProp = (name: string): boolean => {
        const members = tsType.isUnionType() ? tsType.getTypes() : [tsType];
        return members.some((m) => L.checker.getPropertyOfType(m, name) !== undefined);
      };
      const extraOf = (text: string): boolean => !names.has(text) && !ctxHasProp(text);
      // GH #148: a SPREAD source's keys count too — `const n: Narrow =
      // { ...wide, a: 3 }` (spreads escape tsc's excess-property check)
      // has every key of `wide` in Node, so the literal builds at its
      // own type and the slot holds a width COPY, which S125 (b) judges:
      // a copy the program could tell from the original by its keys
      // refuses by name instead of dropping them silently.
      // The literal's OWN type is tsc's spread type (a class source's
      // methods already left out, a conditional spread's key included).
      const spreadExtra = (): boolean => {
        const own = L.typeOf(expr);
        const members = own.isUnionType() ? own.getTypes() : [own];
        return members.some((m) =>
          (m.flags & ts.TypeFlags.Object) !== 0 &&
          L.checker.getPropertiesOfType(m).some((s) => extraOf(s.name)));
      };
      const extra = (expr.properties.some(ts.isSpreadAssignment) && spreadExtra()) || expr.properties.some((p) => {
        if (ts.isSpreadAssignment(p) || !p.name) return false;
        if (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) return extraOf(p.name.text);
        if (ts.isNumericLiteral(p.name)) return extraOf(String(Number(p.name.text)));
        return false; // computed keys keep their existing paths
      });
      if (extra) mapped = L.mapTypeOf(L.typeOf(expr)) ?? mapped;
    }
  }
  // A union-typed slot (`const r: Res = { kind: "ok", ... }`) contextually
  // types the literal as the WHOLE union; build the literal as its own
  // (arm) shape and let the slot's coercion wrap it into the union. An
  // unknown-typed slot (`JSON.stringify({ a: 1 })`) likewise. An
  // UNMAPPABLE context falls back the same way — the literal's own type
  // is the plain record the slot coerces. A CLASS-INSTANCE context
  // (`const p: Point = { x, y }` — tsc's structural view of data
  // classes) falls back too: the literal builds as its own record and
  // the slot's width coercion constructs through the trivial
  // parameter-property constructor (recordToClassPlan), or fences with
  // the record-shape story.
  // A jsval-mapped context reaches here only when lowerExpr's island
  // gate DECLINED it (a project-declared typedef that absorbed to the
  // island through checker-`any` field residue): the literal builds at
  // its own type like every unmappable context.
  if (mapped === null || mapped.kind === "union" || mapped.kind === "dyn" || mapped.kind === "object" || mapped.kind === "jsval") {
    const ctxUnion = mapped?.kind === "union" ? mapped : null;
    mapped = L.mapTypeOf(L.typeOf(expr)) ?? mapped;
    // A literal whose own shape re-tags into NO arm of the contextual
    // union, where the union has exactly ONE record arm: build AS that
    // arm — there is no ambiguity (tsc already checked the literal
    // against the union, and the record arm is the only shape it can
    // inhabit), and the arm's field types drive every property's
    // coercion (`{ env: {...spread...}, onCleanup }` against an
    // optional options param — the env value builds by ITS contextual
    // index-signature type and wraps into the arm's `| undefined`
    // field, where the literal's own inferred width would mismatch).
    // Empty literals (`_env = {}` — the fieldless own shape) and
    // literals against PURE index-signature arms (`{ OPENSSL_CONF:
    // candidate }` — keys become overflow entries) are the same rule's
    // simplest cases. The empty-array-in-union rule, record form.
    if (ctxUnion) {
      const def = L.unions.get(ctxUnion.unionId);
      const recordArms = def?.arms.filter((a) => a.kind === "record") ?? [];
      if (recordArms.length === 1) {
        const armShape = L.shapes.get(recordArms[0]!.shapeId);
        if (
          (mapped?.kind !== "record" || mapped.shapeId !== recordArms[0]!.shapeId) &&
          !armShape?.tuple
        ) {
          mapped = recordArms[0]!;
        }
      } else if (recordArms.length > 1) {
        const ownShapeId = mapped?.kind === "record" ? mapped.shapeId : null;
        // SEVERAL record arms (the reducer-action / discriminated-message
        // pattern): the literal's own inferred shape re-tags into no arm
        // — its field types widened per field (`parsed: 1` against
        // `parsed: number | null`), so the IR-level candidate probe is
        // ambiguous (a narrower arm also admits the literal by dropping
        // fields). The LITERAL types tsc checked carry the discriminant
        // the shapes erased: match the literal's fields against each
        // union member's CHECKER types (literal-vs-literal field pairs
        // decide by value — the `kind: "a"` discriminant), and when
        // exactly ONE member fits, build AS that arm — its field types
        // drive every property's coercion, exactly the single-record-arm
        // rule above. Ambiguous literals keep the SC2003 fence.
        if (ownShapeId === null || !recordArms.some((a) => a.shapeId === ownShapeId)) {
          const arm = literalUnionArmOf(L, expr, tsType, recordArms);
          if (arm) mapped = arm;
        }
      }
    }
  }
  if (dynamicSlot && mapped?.kind === "record") mapped = withGenericMembers(L, expr, mapped);
  return { tsType, mapped };
}
