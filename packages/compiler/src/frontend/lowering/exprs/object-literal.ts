/* Object literals with a static shape (lowerObjectLiteral). */
import { dualLiteralAbsent } from "../dual-shape.js";
import { freshLiteralSlotType } from "../../types/fresh-literal-slot.js";
import { checkedExecEncodingLiteral } from "../child-options/encoding.js";
import * as ts from "../../ts7/adapter.js";
import { recordShapeMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import type { Lowerer } from "../lowerer.js";
import { spreadSnapshotEntry } from "../record-order/copies.js";
import {
  BOOL,
  DYN,
  ITERATOR_SLOT,
  shapeFieldCopy,
  IrExpr,
  IrType,
  STRING,
  UNDEFINED_T,
  canDynCheckTo,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { isCjsExportTableLiteral, isJsSourceFile, locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { IndexMergeContributor, lowerIndexMergeHelper } from "../containers/index-merge.js";
import { isConstAssertionTypeNode } from "../../types/const-assertion.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { lowerDeclaredSpreadMerge } from "./declared-spread-merge.js";
import { jsLiteralBuildsDynamic, lowerDynObjectLiteral, fenceClosureProbe } from "./dyn-object-literal.js";
import { spreadFieldPresent } from "./holes.js";
import { settledDropNames, literalComputedKey, propNameText } from "./object-literal-keys.js";
import { isIteratorLiteralMember, lowerIteratorLiteralMember } from "./object-literal-iterator.js";
import {
  refuseSpreadDrop,
  fenceAccessorSpreadSource,
  literalUnionArmOf,
  conditionalSpreadOf,
  rejectThisInObjectAccessor,
} from "./object-literal-members.js";
import { pureReemittable } from "./operands.js";
import { probeLower } from "./probes.js";
import { undefinedAsText } from "./undef-values.js";

export function lowerObjectLiteral(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {
  return checkedExecEncodingLiteral(L, expr, lowerObjectLiteralCore);
}

function lowerObjectLiteralCore(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {
    const loc = locOf(expr);
    // GH #238 review, GH #244 (every lowering path of a literal).
    for (const p of expr.properties) {
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "__proto__") {
        L.unsupported("SC1090", p, "a `__proto__: value` entry in an object literal (it sets the object's prototype, GH #244)");
      }
    }
    // The RUNTIME-KEYED literal (JS): a computed key that doesn't fold to a
    // compile-time string means the literal's shape is not a compile-time
    // fact — no record shape can hold it. The whole literal builds as a dyn
    // object instead (`{ [field]: criteria, actual: 0, ... }` —
    // test/common's _mustCallInner context), where keys are runtime string
    // values. TypeScript keeps the record world and its fence: this shape
    // only arises in checked-dynamic JS.
    if (
      isJsSourceFile(expr.getSourceFile()) &&
      expr.properties.some(
        (p) => {
          const n = ts.isSpreadAssignment(p) ? undefined : p.name;
          return n !== undefined && ts.isComputedPropertyName(n) && literalComputedKey(L, n) === null;
        },
      )
    ) {
      return lowerDynObjectLiteral(L, expr);
    }
    // A JavaScript literal SPREADING a dynamic value (commander's
    // saveStateBeforeParse: `{ ...this._optionValues }` over its dynamic
    // option-value object): the literal is the dynamic object too — the
    // spread copies the source's own members in order (lowerDynObjectLiteral).
    // So is a literal HOLDING such a literal (the same method's outer
    // `this._savedState = { _name, _optionValues: { ...dyn }, … }`): its
    // member is the dynamic object, which no record field can share.
    if (L.sharedDynamic && isJsSourceFile(expr.getSourceFile()) && jsLiteralBuildsDynamic(L, expr)) {
      return lowerDynObjectLiteral(L, expr);
    }
    // Syntax fence FIRST: unsupported member forms get their specific
    // message even when they also make the literal's type unmappable
    // (a getter or a `this`-returning method would otherwise surface as an
    // opaque type fence on the whole literal).
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop)) {
        // Supported shapes: FULL spreads of known record shapes read as
        // identifiers or other side-effect-free reads, all BEFORE any
        // explicit property (the field-copy desugar reads spread fields
        // first, exactly JS's eager copy order); and CONDITIONAL spreads
        // `...(c ? {k: v} : {})` — the optional-field idiom tsc types as
        // `k?: ...` — which desugar to one conditional field at the
        // spread's own position (any position: they introduce one fresh
        // name, collision-fenced below). Everything else stays fenced.
        const cs = conditionalSpreadOf(prop.expression);
        if (cs === "unsupported" || (cs && cs.props.length !== 1)) {
          L.unsupported(
            "SC1090",
            prop,
            "conditional spreads beyond `...(c ? { field: v } : {})` (exactly one property against an empty arm — spell other shapes as optional fields)",
          );
        }
        // Spread ORDER is fenced in the field-by-field desugar below, not
        // here: the index-signature merge path supports any order (keyed
        // last-write-wins writes), so `{ K: v, ...extra }` into a pure
        // Record shape compiles — the buildServiceEnv pattern.
        continue;
      }
      if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        // JavaScript CJS-export tables reach reads through the lifted-
        // accessor path (cjsExportAccessorRead) — the literal VALUE
        // narrows to its plain fields below (accessor names are not
        // record storage; SEMANTICS.md documents the enumeration
        // divergence). TypeScript accessors lower into the shape's
        // reserved closure slots (%get:/%set: — see accessorSlotProp);
        // `this` in the body is fenced up front: the closure slot has no
        // receiver (capturing the record under construction would be an
        // RC cycle), and the generic lexical-this walk would silently
        // capture an ENCLOSING method's `this` — the object-method rule.
        if (!isJsSourceFile(expr.getSourceFile())) {
          rejectThisInObjectAccessor(L, prop.body ?? prop);
        }
      }
      // Unfoldable computed keys are NOT fenced here: an index-signature
      // target lowers them as runtime keyed writes (the merge path below);
      // every other target re-fences them after the merge path declined
      // (fenceUnfoldableComputedKeys).
      // Identifier keys, STRING-LITERAL keys (`"content-type": v` —
      // record field names are data, never C identifiers; the mangler
      // encodes what C can't spell), NUMERIC-LITERAL keys in their
      // canonical string spelling (`{ 0: v }` stores "0", `{ 0x10: v }`
      // stores "16" — JS's ToPropertyKey; the checker names the property
      // symbol the same way), and FOLDABLE computed keys (above).
      if (
        !prop.name ||
        !(
          ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ||
          ts.isNumericLiteral(prop.name) || ts.isComputedPropertyName(prop.name)
        )
      ) {
        L.unsupported("SC1090", prop, "non-identifier property names");
      }
      // Shorthand methods are just closure-valued fields — but their `this`
      // is dynamically bound (typed as the literal by tsc, so noImplicitThis
      // lets it through) and records don't model it; the generic
      // lexical-this walk would silently capture an ENCLOSING method's
      // `this`, so any `this` in the body is rejected up front.
      if (ts.isMethodDeclaration(prop)) L.rejectThisInObjectMethod(prop.body ?? prop);
    }

    // A fresh literal passed through an identity call (`Object.freeze`)
    // builds as the slot the call's result flows into (fresh-literal-slot.ts).
    let tsType = freshLiteralSlotType(L.checker, L.isStdlibFile, expr) ?? L.checker.getContextualType(expr) ?? L.typeOf(expr);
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
    // `T | PromiseLike<T>` (the lib's await-unwrapping contract). The
    // PromiseLike arm never maps, and the record the return slot actually
    // holds is exactly the checker's awaited type — strip to it BEFORE the
    // own-type fallback below: the awaited contextual type carries the
    // slot's field types (`lanIp: string | null`), which the literal's own
    // type narrows away (a field written as `lanIp: null` types as bare
    // `null`, which maps to nothing on its own).
    if (tsType.isUnionType() && tsType.getTypes().some((t) => t.getSymbol()?.name === "PromiseLike")) {
      tsType = L.checker.getAwaitedType(tsType) ?? tsType;
    }
    let mapped = L.mapTypeOf(tsType);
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
    // generic-callable members) belongs to the drop paths below, and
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
    // The CJS EXPORT-TABLE literal in VALUE position (JS): importers reach
    // every member through alias plumbing and accessor lifts — the record
    // VALUE exists for the module's own reads (Object.keys, internal
    // member reads), so it keeps exactly the plain fields whose values
    // lower; accessor entries and members with no value representation
    // (rest-param function types) narrow away. SEMANTICS.md documents the
    // enumeration divergence.
    if (
      isJsSourceFile(expr.getSourceFile()) &&
      (!mapped || expr.properties.some((p) => ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p))) &&
      isCjsExportTableLiteral(expr)
    ) {
      const fields: { name: string; value: IrExpr }[] = [];
      for (const prop of expr.properties) {
        if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) continue;
        const propName = ts.isSpreadAssignment(prop) ? undefined : prop.name;
        if (!propName || !(ts.isIdentifier(propName) || ts.isStringLiteral(propName))) continue;
        const name = propName.text;
        let v: IrExpr | null = null;
        if (ts.isShorthandPropertyAssignment(prop)) {
          v = probeLower(L, propName as ts.Identifier);
        } else if (ts.isPropertyAssignment(prop)) {
          v = probeLower(L, prop.initializer);
        }
        if (!v || v.type.kind === "void" || v.type.kind === "caught" || v.type.kind === "jsval") continue;
        if (isUnitType(v.type)) continue;
        fields.push({ name, value: v });
      }
      // Canonical (sorted) field order — the shape registry's invariant;
      // the dropped reads are all pure, so reordering loses nothing.
      fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const shapeId = L.shapes.intern(fields.map((f) => ({ name: f.name, type: f.value.type })));
      return { kind: "recordLit", fields, type: { kind: "record", shapeId }, loc };
    }
    // The JS declaration fallback, literal-side (the checked-dynamic tree-array rule's
    // object form): a literal whose shape has no static home — an
    // unmappable contextual type over unmappable own fields (the
    // PropertyDescriptorMap argument of Object.defineProperties, nested
    // descriptor records with `any` values) — builds as a dyn OBJECT:
    // each field converts through the usual dyn boundary, and dynamic
    // consumers ride the keyed-dyn paths. TypeScript keeps the fence.
    if ((!mapped || mapped.kind === "dyn") && isJsSourceFile(expr.getSourceFile())) {
      return lowerDynObjectLiteral(L, expr);
    }
    if (!mapped || mapped.kind !== "record") L.badType(expr, tsType);
    let type = mapped;
    let shape = L.shapes.get(type.shapeId)!;
    // ACCESSOR properties, JS literals only (TS accessors fill the shape's
    // %get:/%set: closure slots below): no record storage exists for them,
    // so the literal's shape NARROWS to its plain fields (reads resolve
    // through the lifted accessors; Object.keys over the value omits
    // accessor names — the documented divergence).
    if (isJsSourceFile(expr.getSourceFile())) {
      const accessorNames = new Set(
        expr.properties
          .filter((p) => ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p))
          .map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : ""))
          .filter((n) => n !== ""),
      );
      if (accessorNames.size > 0) {
        const narrowed = shape.fields.filter((f) => !accessorNames.has(f.name));
        const narrowedId = L.shapes.intern(
          narrowed.map((f) => shapeFieldCopy(f)),
          false,
          shape.indexValue,
        );
        type = { kind: "record", shapeId: narrowedId };
        shape = L.shapes.get(narrowedId)!;
      }
    }
    const fieldTypes = new Map(shape.fields.map((f) => [f.name, f.type]));

    // A PURE index-signature target with spreads — `{ ...process.env }`,
    // `{ ...process.env, ...extraEnv }`, `{ ...env, PATH: p }` (the
    // spawn-env pattern): the field-by-field desugar below cannot
    // enumerate runtime overflow keys, so the literal lowers as ONE
    // interned merge-helper call — contributors apply in literal order
    // with keyed writes (JS last-write-wins), sources and values evaluate
    // once each in source order (the call's argument order). A CONDITIONAL
    // spread `...(c ? { k: v } : {})` contributes its one key as a ternary
    // — cond once, v lazily, the empty arm holding the value slot's
    // undefined arm (the explicit-undefined-is-absent stance: JSON and
    // child-env builders drop it, exactly Node's absent key); targets
    // with declared fields keep the historic desugar below.
    const isRuntimeComputedKey = (p: ts.ObjectLiteralElementLike): boolean =>
      !ts.isSpreadAssignment(p) &&
      p.name !== undefined &&
      ts.isComputedPropertyName(p.name) &&
      literalComputedKey(L, p.name) === null &&
      !isIteratorLiteralMember(L, p);
    if (
      shape.indexValue &&
      shape.fields.length === 0 &&
      !shape.tuple &&
      (expr.properties.some((p) => ts.isSpreadAssignment(p)) || expr.properties.some(isRuntimeComputedKey))
    ) {
      const contributors: IndexMergeContributor[] = [];
      let mergeable = true;
      for (const prop of expr.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const cs = conditionalSpreadOf(prop.expression);
          if (cs === "unsupported" || (cs && cs.props.length !== 1)) {
            L.unsupported(
              "SC1090",
              prop,
              "conditional spreads beyond `...(c ? { field: v } : {})` (exactly one property against an empty arm)",
            );
          }
          if (cs) {
            const absent = L.wrappedUndefined(shape.indexValue, locOf(prop));
            if (!absent) {
              L.unsupported(
                "SC1090",
                prop,
                `conditional spreads into '${L.fmt(shape.indexValue)}'-valued index-signature keys (the empty arm needs an undefined arm to hold — write the key in an if statement instead)`,
              );
            }
            const csProp = cs.props[0]!;
            const cond = L.lowerCondition(cs.cond);
            const vNode: ts.Node = ts.isPropertyAssignment(csProp) ? csProp.initializer : csProp;
            const v = L.intoIndexValueSlot(
              ts.isPropertyAssignment(csProp) ? L.lowerExpr(csProp.initializer) : L.lowerShorthandValue(csProp),
              shape.indexValue,
              vNode,
            );
            contributors.push({
              kind: "field",
              name: csProp.name.text,
              value: {
                kind: "ternary",
                cond,
                then: cs.whenTrue ? v : absent,
                else_: cs.whenTrue ? absent : v,
                type: shape.indexValue,
                loc: locOf(prop),
              },
            });
            continue;
          }
          const src = L.lowerExpr(prop.expression);
          if (src.type.kind !== "record") {
            L.unsupported(
              "SC1090",
              prop,
              `object spread of '${L.fmt(src.type)}' sources into an index-signature shape (only index-signature records merge — ${NARROW_FIRST})`,
            );
          }
          fenceAccessorSpreadSource(L, prop, L.shapes.get(src.type.shapeId));
          contributors.push({ kind: "spread", shapeId: src.type.shapeId, value: src });
          continue;
        }
        if (
          (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
          prop.name &&
          (ts.isIdentifier(prop.name) ||
            ts.isStringLiteral(prop.name) ||
            ts.isNumericLiteral(prop.name) ||
            (ts.isComputedPropertyName(prop.name) && literalComputedKey(L, prop.name) !== null))
        ) {
          const value = ts.isPropertyAssignment(prop)
            ? L.intoIndexValueSlot(L.lowerExpr(prop.initializer), shape.indexValue, prop.initializer)
            : L.intoIndexValueSlot(L.lowerShorthandValue(prop), shape.indexValue, prop);
          contributors.push({ kind: "field", name: propNameText(L, prop.name), value });
          continue;
        }
        // A RUNTIME-keyed property (`{ ...m, ["a" + "b"]: "" }`, `{ [K]:
        // v }` where K is a runtime string): the key evaluates before its
        // value (JS's per-property order — both are helper arguments) and
        // writes through the signature exactly like a spread's keys.
        // Number/boolean/unknown keys stringify (ToPropertyKey).
        if (ts.isPropertyAssignment(prop) && ts.isComputedPropertyName(prop.name)) {
          let k = L.lowerExpr(prop.name.expression);
          if (k.type.kind === "f64" || k.type.kind === "bool" || k.type.kind === "dyn") {
            k = { kind: "toString", operand: k, type: STRING, loc: locOf(prop.name) };
          }
          if (k.type.kind !== "string") {
            L.unsupported(
              "SC1090",
              prop.name,
              `'${L.fmt(k.type)}'-typed computed property keys (string, number, boolean, and unknown keys stringify)`,
            );
          }
          k = undefinedAsText(L, k, locOf(prop.name));
          const value = L.intoIndexValueSlot(L.lowerExpr(prop.initializer), shape.indexValue, prop.initializer);
          contributors.push({ kind: "keyedField", key: k, value });
          continue;
        }
        mergeable = false;
        break;
      }
      if (mergeable) {
        const helper = lowerIndexMergeHelper(L, type.shapeId, contributors, loc);
        if (helper === null) {
          L.unsupported(
            "SC1090",
            expr,
            `object spread into '${L.fmt(type)}' from these source shapes (spread sources must be index-signature records whose value type is, or lifts into, the target's)`,
          );
        }
        return {
          kind: "call",
          callee: helper,
          args: contributors.flatMap((c) => (c.kind === "keyedField" ? [c.key, c.value] : [c.value])),
          type,
          loc,
        };
      }
    }
    // Unfoldable computed keys outside the index-signature merge path:
    // no record shape can hold a runtime-decided name.
    for (const prop of expr.properties) {
      if (isRuntimeComputedKey(prop)) {
        L.unsupported("SC1090", (prop as ts.PropertyAssignment).name, "computed property keys (compile-time-known keys fold — a pure expression whose checker type is one string or number literal: consts, enum members, quoted keys, templates of those — `{ [MARKER]: v }`; runtime string keys write through an index-signature target; symbol keys stay out)");
      }
    }

    // A DECLARED-fields target built ENTIRELY from index-signature spreads —
    // `{ ...Object.fromEntries(...), ...Object.fromEntries(...) }` typed
    // AppConfig (the defaults-merge idiom over runtime-keyed sources): the
    // field-by-field desugar cannot enumerate runtime keys, so the literal
    // lowers as ONE interned merge-helper call — sources evaluate once each
    // in source order (the call's argument order — computed sources
    // included, no re-read), contributors apply in order with per-key
    // dispatch onto the declared fields (JS last-write-wins). Divergence 68
    // has the runtime rules (validated collisions, extra keys dropped).
    if (
      !shape.indexValue &&
      !shape.tuple &&
      shape.fields.length > 0 &&
      expr.properties.length > 0 &&
      expr.properties.every((p) => ts.isSpreadAssignment(p) && !conditionalSpreadOf(p.expression)) &&
      expr.properties.some((p) => {
        const t = L.mapTypeOf(L.typeOf((p as ts.SpreadAssignment).expression));
        return t?.kind === "record" && !!L.shapes.get(t.shapeId)?.indexValue;
      })
    ) {
      return lowerDeclaredSpreadMerge(L, expr, type, shape, loc);
    }

    const shapeMismatch = (node: ts.Node): never => {
      const own = L.mapTypeOf(L.typeOf(expr));
      L.pushDiag(
        recordShapeMismatchDiag(
          L.fmt(type),
          own ? L.fmt(own) : L.checker.typeToString(L.typeOf(expr)),
          locOf(node),
          own?.kind === "record"
            ? (L.describeRecordWidthBlocker(own.shapeId, type.shapeId) ?? undefined)
            : undefined,
        ),
      );
      throw new PoisonError();
    };

    const fields: { name: string; value: IrExpr; overflow?: true; drop?: true }[] = [];
    // Field names introduced by conditional spreads: their ternary carries
    // the spread's whole evaluation (cond once, value lazily), so a LATER
    // contributor overriding one would silently drop that evaluation —
    // collisions fence in both directions.
    const conditionalNames = new Set<string>();
    // Member names DROPPED from the shape (JS deferral — unlowerable pure
    // member reads narrow away; see the catch in the property loop).
    const droppedNames = new Set<string>();
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const cs = conditionalSpreadOf(prop.expression);
        if (cs && cs !== "unsupported") {
          // `...(c ? { k: v } : {})` — ONE conditional field at the
          // spread's own position: cond evaluates exactly once, `v` only
          // when the non-empty arm is taken (ternary arms are lazy), and
          // the empty arm holds the interned undefined arm — exactly the
          // omitted-optional-field representation, which is also why the
          // target field must be optional (tsc types the idiom that way).
          const csProp = cs.props[0]!; // single-prop-checked in the fence pass
          const name = csProp.name.text;
          const fieldType = fieldTypes.get(name);
          if (!fieldType) {
            if (shape.indexValue) {
              L.unsupported(
                "SC1090",
                prop,
                "conditional spreads into index-signature keys (overflow entries model presence — write the key in an if statement instead)",
              );
            }
            throw shapeMismatch(prop);
          }
          const absent = L.wrappedUndefined(fieldType, locOf(prop));
          if (!absent) {
            L.unsupported(
              "SC1090",
              prop,
              `conditional spreads onto the required field '${name}' (the empty arm leaves it undefined — declare the field optional)`,
            );
          }
          if (fields.some((f) => f.name === name)) {
            L.unsupported(
              "SC1090",
              prop,
              `conditional spread of '${name}' over an earlier '${name}' (the desugar keeps one entry per name — restructure so each name has one contributor)`,
            );
          }
          const cond = L.lowerCondition(cs.cond);
          const valueNode = ts.isPropertyAssignment(csProp) ? csProp.initializer : csProp;
          let v = ts.isPropertyAssignment(csProp)
            ? L.lowerExpr(csProp.initializer)
            : L.lowerShorthandValue(csProp);
          v = L.coerceInto(valueNode, v, fieldType);
          if (!typeEquals(v.type, fieldType)) L.badType(valueNode, L.typeOf(valueNode));
          conditionalNames.add(name);
          fields.push({
            name,
            value: {
              kind: "ternary",
              cond,
              then: cs.whenTrue ? v : absent,
              else_: cs.whenTrue ? absent : v,
              type: fieldType,
              loc: locOf(prop),
            },
          });
          continue;
        }
        // `{ ...base, ... }` — field-by-field copy of a known record
        // shape. Every source field must land on the target shape with an
        // equal type (a wider source would silently DROP fields JS keeps —
        // the width fence, same as literals). Later contributors override
        // earlier ones (JS last-write-wins; the reads are side-effect-free,
        // so dropping the earlier read is exact). Identifier sources
        // re-read per field (historic path); any OTHER source must be a
        // re-emittable pure read, sharing one lowered node per field.
        // The desugar's one-entry-per-name list reads spread fields
        // EAGERLY at the spread's position, so an explicit property
        // BEFORE a spread would need JS's overwrite — order-fenced (the
        // index-signature merge path above takes any order).
        // A spread whose source is a known record sharing NO field name
        // with the explicit properties before it overwrites nothing: its
        // keys land after theirs, in JS order, exactly what the desugar
        // builds (`{ source: "x", ...proof }`, rea's launcher-identity
        // shape). Only an overlap needs JS's overwrite.
        const earlierExplicit = expr.properties.slice(0, expr.properties.indexOf(prop)).filter((p) => !ts.isSpreadAssignment(p));
        const disjointFromEarlier = ((): boolean => {
          if (earlierExplicit.length === 0) return true;
          const names = new Set<string>();
          for (const p of earlierExplicit) {
            if (
              !p.name ||
              !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ||
                (ts.isComputedPropertyName(p.name) && literalComputedKey(L, p.name) !== null))
            ) {
              return false;
            }
            names.add(propNameText(L, p.name));
          }
          const st = L.mapTypeOf(L.typeOf(prop.expression));
          if (st?.kind !== "record") return false;
          const srcShapeEarly = L.shapes.get(st.shapeId);
          if (!srcShapeEarly || srcShapeEarly.indexValue) return false;
          if (!srcShapeEarly.fields.every((f) => !names.has(f.name))) return false;
          // The record prints, serializes and lists its keys in its TYPE's
          // key order (declaredOrder), which is the checker's spread-type
          // order, not necessarily JS's (an unannotated `{ kind, ...proof }`
          // types its spread's keys FIRST). Only a literal whose JS key
          // order equals the target shape's order is exact.
          // A spread source's OPTIONAL key may be absent at runtime (or
          // added after the source was built), so a later property writing
          // it puts the key at THAT later position in JS. The literal's
          // order is then a runtime fact; only a result type whose field is
          // optional too tracks it (the per-record key-order slot), so any
          // other such shape keeps the refusal.
          const laterWrites = (from: number): Set<string> => {
            const out = new Set<string>();
            for (const q of expr.properties.slice(from + 1)) {
              if (ts.isSpreadAssignment(q)) {
                const qt = L.mapTypeOf(L.typeOf(q.expression));
                const qs = qt?.kind === "record" ? L.shapes.get(qt.shapeId) : undefined;
                for (const f of qs?.fields ?? []) out.add(f.name);
              } else if (q.name && (ts.isIdentifier(q.name) || ts.isStringLiteral(q.name) || ts.isNumericLiteral(q.name))) {
                out.add(propNameText(L, q.name));
              }
            }
            return out;
          };
          const jsOrder: string[] = [];
          for (const [pi, p] of expr.properties.entries()) {
            if (ts.isSpreadAssignment(p)) {
              const pt = L.mapTypeOf(L.typeOf(p.expression));
              const ps = pt?.kind === "record" ? L.shapes.get(pt.shapeId) : undefined;
              if (!ps || ps.indexValue) return false;
              const later = laterWrites(pi);
              for (const f of ps.fields) {
                if (f.optional === true && later.has(f.name) && shape.fields.find((g) => g.name === f.name)?.optional !== true) return false;
              }
              for (const n of ps.declaredOrder ?? ps.fields.map((f) => f.name)) if (!jsOrder.includes(n)) jsOrder.push(n);
              continue;
            }
            if (
              !p.name ||
              !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ||
                (ts.isComputedPropertyName(p.name) && literalComputedKey(L, p.name) !== null))
            ) {
              return false;
            }
            const n = propNameText(L, p.name);
            if (!jsOrder.includes(n)) jsOrder.push(n);
          }
          const targetOrder = shape.declaredOrder ?? shape.fields.map((f) => f.name);
          return jsOrder.length === targetOrder.length && jsOrder.every((n, i) => targetOrder[i] === n);
        })();
        if (!disjointFromEarlier) {
          L.unsupported(
            "SC1090",
            prop,
            "object spread after explicit properties (spreads must come first — a later spread would overwrite them with JS semantics the desugar does not model)",
          );
        }
        let srcNode: ts.Expression = prop.expression;
        while (ts.isParenthesizedExpression(srcNode)) srcNode = srcNode.expression;
        const srcLowered = ts.isIdentifier(srcNode) ? null : L.lowerExpr(srcNode);
        const srcType = srcLowered ? srcLowered.type : L.mapTypeOf(L.typeOf(srcNode));
        // `...options.installConfig` — a spread of `Partial<X> | undefined`
        // (the optional-options merge idiom `{ ...DEFAULTS, ...overrides }`):
        // JS spreads nothing for the unit arm and copies present keys
        // otherwise. Per target field the desugar builds
        // `present ? extracted : earlier` — present tests the source's
        // record tag AND (optional source fields) the field's own value
        // arm; absent keeps the earlier contributor's value (both reads
        // are pure, so the reorder into the ternary is unobservable).
        if (srcType?.kind === "union") {
          const def = L.unions.get(srcType.unionId);
          const recArms = def?.arms.filter((a) => a.kind === "record") ?? [];
          if (
            !def ||
            recArms.length !== 1 ||
            !def.arms.every((a) => a.kind === "record" || isUnitType(a))
          ) {
            L.unsupported(
              "SC1090",
              prop,
              `object spread of '${L.fmt(srcType)}' sources (only known record shapes spread — ${NARROW_FIRST})`,
            );
          }
          if (srcLowered && !pureReemittable(srcLowered)) {
            L.unsupported(
              "SC1090",
              prop,
              "object spread of computed sources (the field copies re-read the source — bind it to a const first)",
            );
          }
          const recArm = recArms[0]! as IrType & { kind: "record" };
          const recTag = def.arms.indexOf(recArm);
          // A checked-dynamic VALUE under the union-mapped checker type
          // (a JS dyn-holding binding): the present/absent desugar tests
          // union tags a dyn box does not carry — fence honestly instead
          // of the validator's ICE.
          const probedSrc = srcLowered ?? probeLower(L, srcNode);
          if (probedSrc?.type.kind === "dyn") {
            L.unsupported(
              "SC1090",
              prop,
              `object spread of a checked-dynamic '${L.fmt(srcType)}' source (${NARROW_FIRST})`,
            );
          }
          const srcShape = L.shapes.get(recArm.shapeId);
          if (!srcShape) throw new Error(`lowerer bug: spread of unknown shape ${recArm.shapeId}`);
          fenceAccessorSpreadSource(L, prop, srcShape);
          if (srcShape.indexValue || shape.indexValue) {
            L.unsupported(
              "SC1090",
              prop,
              "object spread involving index-signature shapes (overflow keys are runtime state — copy the fields you need explicitly)",
            );
          }
          const laterNames = new Set<string>();
          for (const later of expr.properties.slice(expr.properties.indexOf(prop) + 1)) {
            if (ts.isSpreadAssignment(later)) {
              if (conditionalSpreadOf(later.expression)) continue;
              const lt = L.mapTypeOf(L.typeOf(later.expression));
              if (lt?.kind === "record") {
                for (const lf of L.shapes.get(lt.shapeId)?.fields ?? []) laterNames.add(lf.name);
              }
              continue;
            }
            if (
              later.name &&
              (ts.isIdentifier(later.name) ||
                ts.isStringLiteral(later.name) ||
                ts.isNumericLiteral(later.name) ||
                (ts.isComputedPropertyName(later.name) && literalComputedKey(L, later.name) !== null))
            ) {
              laterNames.add(propNameText(L, later.name));
            }
          }
          const srcRef = (): IrExpr => srcLowered ?? L.lowerExpr(srcNode);
          for (const f of srcShape.fields) {
            if (laterNames.has(f.name)) continue;
            const targetType = fieldTypes.get(f.name);
            // No slot on the target shape: refused, as in the plain-record
            // spread below (GH #148).
            if (!targetType) refuseSpreadDrop(L, prop, f.name, type);
            if (conditionalNames.has(f.name)) {
              L.unsupported(
                "SC1090",
                prop,
                `spread of '${f.name}' over an earlier conditional spread (the desugar keeps one entry per name — restructure so each name has one contributor)`,
              );
            }
            const fRead = (): IrExpr => ({
              kind: "recordGet",
              obj: { kind: "unionNarrow", unionId: srcType.unionId, tag: recTag, value: srcRef(), type: recArm, loc: locOf(prop) },
              shapeId: recArm.shapeId,
              field: f.name,
              type: f.type,
              loc: locOf(prop),
            });
            let cond: IrExpr = { kind: "unionIsTag", unionId: srcType.unionId, tag: recTag, negated: false, value: srcRef(), type: BOOL, loc: locOf(prop) };
            let thenVal: IrExpr;
            if (typeEquals(f.type, targetType)) {
              thenVal = fRead();
            } else if (
              f.type.kind === "union" &&
              L.armTag(f.type.unionId, UNDEFINED_T) >= 0 &&
              typeEquals(L.stripUndefinedArm(f.type), targetType)
            ) {
              // Optional source field into a required target slot: present
              // means the source holds the record AND the field its value
              // arm — the spread-override completion, union-source form.
              const ftUndef = L.armTag(f.type.unionId, UNDEFINED_T);
              cond = {
                kind: "logical",
                op: "&&",
                left: cond,
                right: { kind: "unionIsTag", unionId: f.type.unionId, tag: ftUndef, negated: true, value: fRead(), type: BOOL, loc: locOf(prop) },
                type: BOOL,
                loc: locOf(prop),
              };
              const ftDef = L.unions.get(f.type.unionId);
              if (targetType.kind === "union") {
                const retag = L.unionRetagHelper(f.type.unionId, targetType.unionId, locOf(prop));
                if (!retag) {
                  L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' cannot re-tag into '${L.fmt(targetType)}' behind the present-test`));
                  throw new PoisonError();
                }
                thenVal = { kind: "call", callee: retag, args: [fRead()], type: targetType, loc: locOf(prop) };
              } else if (ftDef && ftDef.arms.length === 2 && L.armTag(f.type.unionId, targetType) >= 0) {
                thenVal = { kind: "unionNarrow", unionId: f.type.unionId, tag: L.armTag(f.type.unionId, targetType), value: fRead(), type: targetType, loc: locOf(prop) };
              } else {
                L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' cannot narrow into '${L.fmt(targetType)}' behind the present-test`));
                throw new PoisonError();
              }
            } else {
              // The width-lift fallback (arm wrap, re-tag, nested
              // reshape) — the same per-field rule the slot coercion
              // applies. Runs AFTER the optional-completion branch: a
              // present-test has its own semantics a re-tag's stranded
              // undefined trap must not shadow.
              const lift = L.widthLiftPlan(f.type, targetType);
              if (!lift) {
                L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(recArm), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' does not lift into '${L.fmt(targetType)}'`));
                throw new PoisonError();
              }
              thenVal = L.applyWidthLift(lift, fRead(), targetType, locOf(prop));
            }
            const at = fields.findIndex((x) => x.name === f.name && !x.drop);
            const elseVal = at >= 0 ? fields[at]!.value : L.wrappedUndefined(targetType, locOf(prop)) ?? (targetType.kind === "dyn" ? dynUndefinedExpr(locOf(prop)) : null);
            if (!elseVal) {
              L.unsupported(
                "SC1090",
                prop,
                `object spread of '${L.fmt(srcType)}' sources where '${f.name}' has no earlier contributor (the absent arm leaves the required field unset — spread defaults first: { ...defaults, ...overrides })`,
              );
            }
            const merged: IrExpr = { kind: "ternary", cond, then: thenVal, else_: elseVal, type: targetType, loc: locOf(prop) };
            if (at >= 0) fields[at] = { name: f.name, value: merged };
            else fields.push({ name: f.name, value: merged });
          }
          continue;
        }
        if (srcType?.kind !== "record") {
          L.unsupported(
            "SC1090",
            prop,
            `object spread of '${srcType ? L.fmt(srcType) : L.checker.typeToString(L.typeOf(srcNode))}' sources (only known record shapes spread — ${NARROW_FIRST})`,
          );
        }
        if (srcLowered && !pureReemittable(srcLowered)) {
          L.unsupported(
            "SC1090",
            prop,
            "object spread of computed sources (the field copies re-read the source — bind it to a const first)",
          );
        }
        const srcShape = L.shapes.get(srcType.shapeId);
        if (!srcShape) throw new Error(`lowerer bug: spread of unknown shape ${srcType.shapeId}`);
        fenceAccessorSpreadSource(L, prop, srcShape);
        // Index-signature shapes carry runtime-keyed overflow entries the
        // field-by-field desugar cannot enumerate — fenced on either side.
        if (srcShape.indexValue || shape.indexValue) {
          L.unsupported(
            "SC1090",
            prop,
            "object spread involving index-signature shapes (overflow keys are runtime state — copy the fields you need explicitly)",
          );
        }
        // Names a LATER contributor unconditionally defines: copying such a
        // source field is dead under JS last-write-wins (and spread reads
        // are side-effect-free), so it neither lowers nor width-checks —
        // the spread-then-override completion `{ ...config, stateDir }`
        // narrows an optional source field into a required target slot
        // exactly like Node does. Conditional spreads don't count (their
        // empty arm defines nothing) — their own collision fences hold.
        const laterNames = new Set<string>();
        for (const later of expr.properties.slice(expr.properties.indexOf(prop) + 1)) {
          if (ts.isSpreadAssignment(later)) {
            if (conditionalSpreadOf(later.expression)) continue;
            const lt = L.mapTypeOf(L.typeOf(later.expression));
            if (lt?.kind === "record") {
              // S119 (i): on the WasmGC lanes a later spread may lack a
              // key, so the earlier value stays a contributor — unless it
              // has no slot in the target, which the fence below answers.
              for (const lf of L.shapes.get(lt.shapeId)?.fields ?? []) {
                if (!L.undefSlots) laterNames.add(lf.name);
                else {
                  const tt = fieldTypes.get(lf.name);
                  const sf = srcShape.fields.find((x) => x.name === lf.name);
                  if (tt !== undefined && sf !== undefined && !typeEquals(sf.type, tt) && L.widthLiftPlan(sf.type, tt) === null) laterNames.add(lf.name);
                }
              }
            }
            continue;
          }
          if (
            later.name &&
            (ts.isIdentifier(later.name) ||
              ts.isStringLiteral(later.name) ||
              ts.isNumericLiteral(later.name) ||
              (ts.isComputedPropertyName(later.name) && literalComputedKey(L, later.name) !== null))
          ) {
            laterNames.add(propNameText(L, later.name));
          }
        }
        // GH #132: the source's own keys as they are HERE, before a later
        // property can delete, add or clear one (a literal of an ordered
        // shape only).
        {
          const sobj = srcLowered ?? L.lowerExpr(srcNode);
          if (sobj.type.kind === "record" && pureReemittable(sobj)) {
            const entry = spreadSnapshotEntry(L, prop, sobj, sobj.type.shapeId, shape.id, locOf(prop));
            if (entry !== null) fields.push(entry);
          }
        }
        for (const f of srcShape.fields) {
          if (laterNames.has(f.name)) continue;
          const targetType = fieldTypes.get(f.name);
          // A source field with NO slot on the target shape. A context
          // lacking the key builds the literal at its own type (above), so
          // this is a shape that dropped a key its checker type keeps:
          // Node's object would have the key, and dropping it silently
          // would be a wrong answer (GH #148) — refused by name.
          if (!targetType) refuseSpreadDrop(L, prop, f.name, type);
          const lift = typeEquals(f.type, targetType)
            ? null
            : L.widthLiftPlan(f.type, targetType);
          if (!typeEquals(f.type, targetType) && !lift) {
            // Print the SOURCE shape, not the literal's own type: the
            // checker's own type already has later overrides applied, so
            // it can render identically to the target while the spread
            // source (the thing that actually mismatches) differs — an
            // invisible difference is a diagnostics bug.
            L.pushDiag(recordShapeMismatchDiag(L.fmt(type), L.fmt(srcType), locOf(prop), `spread field '${f.name}': '${L.fmt(f.type)}' does not lift into '${L.fmt(targetType)}'`));
            throw new PoisonError();
          }
          const obj = srcLowered ?? L.lowerExpr(srcNode);
          // A record-mapped CHECKER type whose VALUE lives in the checked-dynamic tree (a
          // JS file-scope object-literal global): read each field from
          // the checked-dynamic tree (dynKeyGet) and VALIDATE it into the source shape's
          // field type (dynCheck) — the checked-dynamic member-read
          // discipline. A missing key answers the dyn undefined, exactly
          // the undefined-armed optional's absent case; a mismatched
          // runtime value throws the catchable TypeError, never a silent
          // wrong copy. Runtime-ADDED keys drop — width subtyping in
          // spread clothing, divergence 36's stance.
          let value: IrExpr;
          if (obj.type.kind === "dyn") {
            if (!canDynCheckTo(f.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
              L.unsupported(
                "SC1100",
                prop,
                `object spread of a checked-dynamic source whose field '${f.name}' ('${L.fmt(f.type)}') cannot validate out of the checked-dynamic tree (copy the fields explicitly)`,
              );
            }
            value = {
              kind: "dynCheck",
              value: {
                kind: "dynKeyGet",
                key: { kind: "strLit", value: f.name, type: STRING, loc: locOf(prop) },
                value: obj,
                type: DYN,
                loc: locOf(prop),
              },
              type: f.type,
              loc: locOf(prop),
            };
          } else {
            value = {
              kind: "recordGet",
              obj,
              shapeId: srcType.shapeId,
              field: f.name,
              spreadCopy: true,
              type: f.type,
              loc: locOf(prop),
            };
          }
          // S119 (i): where this spread may lack the key, what an earlier
          // contributor put there stays (Node copies own keys only).
          const rawRead = value;
          // A liftable field widens into the target slot (arm wrap,
          // re-tag, nested reshape) — the same per-field rule the slot
          // coercion applies.
          if (lift) value = L.applyWidthLift(lift, value, targetType, locOf(prop));
          if (conditionalNames.has(f.name)) {
            L.unsupported(
              "SC1090",
              prop,
              `spread of '${f.name}' over an earlier conditional spread (the desugar keeps one entry per name — restructure so each name has one contributor)`,
            );
          }
          const at = fields.findIndex((x) => x.name === f.name);
          if (at >= 0) {
            const present = L.undefSlots && rawRead.kind === "recordGet" ? spreadFieldPresent(L, rawRead, locOf(prop)) : null;
            const earlier = fields[at]!.value;
            if (present !== null) {
              const lit = earlier.kind === "numLit" || earlier.kind === "strLit" || earlier.kind === "boolLit" || earlier.kind === "ternary" || earlier.kind === "seqExpr";
              if (lit || pureReemittable(earlier)) {
                value = { kind: "ternary", cond: present, then: value, else_: earlier, type: targetType, loc: locOf(prop) };
              } else {
                // the earlier value still evaluates, at its own position
                const tmp = L.declareHiddenLocal("%sprEarlier", targetType);
                const tmpRef: IrExpr = { kind: "varRef", localId: tmp.id, type: targetType, loc: locOf(prop) };
                value = {
                  kind: "seqExpr",
                  stmts: [{ kind: "varDecl", localId: tmp.id, init: earlier, loc: locOf(prop) }],
                  result: { kind: "ternary", cond: present, then: value, else_: tmpRef, type: targetType, loc: locOf(prop) },
                  type: targetType,
                  loc: locOf(prop),
                };
              }
            }
            fields[at] = { name: f.name, value };
          } else fields.push({ name: f.name, value });
        }
        continue;
      }
      if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        // JS accessor entries carry no storage (narrowed away above); TS
        // accessors fill the shape's reserved closure slots — the getter
        // body lowers as an ordinary zero-arg closure invoked per property
        // READ, the setter as a one-arg closure invoked per WRITE
        // (fieldGetExpr/fieldSetStmt dispatch on the slots). Creating the
        // closures is side-effect-free, so their position among the data
        // fields' source-order evaluation is unobservable — exactly JS,
        // where accessor definitions evaluate nothing.
        // (an npm package's JS literal whose shape carries the slot — types.ts
        // maps those accessors, @clack/prompts' spinner result — fills it too)
        if (isJsSourceFile(expr.getSourceFile())) {
          const jsName = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
          if (jsName === null || !fieldTypes.has(`${ts.isGetAccessorDeclaration(prop) ? "%get" : "%set"}:${jsName}`)) continue;
        }
        const name = propNameText(L, prop.name); // key-form-checked above
        const slotName = `${ts.isGetAccessorDeclaration(prop) ? "%get" : "%set"}:${name}`;
        const slotT = fieldTypes.get(slotName);
        if (!slotT || slotT.kind !== "func") {
          // The contextual shape stores a DATA value under this name
          // (`const p: { x: number } = { get x() {...} }` — tsc lets a
          // live accessor satisfy a data member): the slot would freeze
          // one getter answer where Node keeps the accessor live.
          if (fieldTypes.has(name)) {
            L.unsupported(
              "SC1090",
              prop,
              `a get/set accessor satisfying the data property '${name}' of '${L.fmt(type)}' (the record slot stores a plain value — Node would keep the accessor live through this type)`,
            );
          }
          throw shapeMismatch(prop);
        }
        const closure = L.coerceInto(prop, L.lowerLambda(prop), slotT);
        if (!typeEquals(closure.type, slotT)) L.badType(prop, L.typeOf(prop));
        fields.push({ name: slotName, value: closure });
        continue;
      }
      if (isIteratorLiteralMember(L, prop)) {
        lowerIteratorLiteralMember(L, prop as ts.MethodDeclaration | ts.PropertyAssignment, fieldTypes.get(ITERATOR_SLOT), type, fields);
        continue;
      }
      const name = propNameText(L, prop.name!); // key-form-checked above
      const fieldType = fieldTypes.get(name);
      // An undeclared name against an index-signature shape is an OVERFLOW
      // entry (tsc typechecked it against the signature's value type);
      // against a plain shape it is the width mismatch it always was —
      // EXCEPT the PromiseSettledResult honest subset's dropped fields
      // (value/reason — SEMANTICS.md 46): those evaluate for effect in
      // their source-order slot and store nothing.
      // A GENERIC-callable member (a generic method `m<T>(x: T) {...}` or a
      // generic arrow/function-expression property): excluded from the
      // record shape (isGenericCallableMemberType — no single closure slot
      // can hold it), so the literal stores nothing for it. Pure
      // function-creating forms skip outright (creating a closure has no
      // side effects; calls resolve statically against this declaration);
      // a computed initializer would need its evaluation kept — fenced.
      if (!fieldType && !ts.isSpreadAssignment(prop)) {
        const memberSym = prop.name && L.checker.getSymbolAtLocation(prop.name);
        const memberT = memberSym ? L.checker.getTypeOfSymbol(memberSym) : undefined;
        if (memberT && isGenericCallableMemberType(memberT, L.checker)) {
          const pureInit = (() => {
            if (ts.isMethodDeclaration(prop)) return true;
            if (ts.isShorthandPropertyAssignment(prop)) return true; // a pure read
            if (!ts.isPropertyAssignment(prop)) return false;
            let init: ts.Expression = prop.initializer;
            while (ts.isParenthesizedExpression(init)) init = init.expression;
            return ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isIdentifier(init);
          })();
          if (!pureInit) {
            L.unsupported(
              "SC1090",
              prop,
              `generic-function-valued properties with computed initializers ('${name}' has no record slot — its evaluation would be dropped; bind the function to a top-level declaration instead)`,
            );
          }
          continue;
        }
      }
      if (!fieldType && !shape.indexValue) {
        if (settledDropNames(L, tsType)?.has(name)) {
          // Identifier and shorthand initializers are effect-free reads —
          // skipped outright. The caught `reason` MUST skip: lowering the
          // read would hit the catch-binding narrowness fence, and the
          // snapshot it names needs no evaluation.
          if (ts.isPropertyAssignment(prop) && !ts.isIdentifier(prop.initializer)) {
            const v = L.lowerExpr(prop.initializer);
            // Effect-free lowerings (literals, plain reads) drop at
            // compile time; anything else — the awaited mapper — runs
            // (and may throw into the enclosing catch) with its result
            // released by the statement frame.
            if (
              v.kind !== "unitLit" && v.kind !== "numLit" && v.kind !== "strLit" &&
              v.kind !== "boolLit" && v.kind !== "varRef" && v.kind !== "closure"
            ) {
              fields.push({ name, value: v, drop: true });
            }
          }
          continue;
        }
        throw shapeMismatch(prop);
      }

      let value: IrExpr;
      let valueNode: ts.Node = prop;
      const propDiagsBefore = L.diags.length;
      try {
      if (ts.isPropertyAssignment(prop)) {
        valueNode = prop.initializer;
        // ARRAY-LITERAL initializers route through the expected-type
        // lowering: a union field with one array-family arm builds the
        // literal AS that arm (lowerExprExpecting's IR-directed rule —
        // the option-table `default: [{ value: [] }]` shape), where the
        // bare lowering would take the JS dyn fallback and fence.
        let init: ts.Expression = prop.initializer;
        while (ts.isParenthesizedExpression(init)) init = init.expression;
        value =
          fenceClosureProbe(L, prop.initializer, fieldType, () => L.lowerExpr(prop.initializer)) ??
          (fieldType !== undefined && ts.isArrayLiteralExpression(init)
            ? L.lowerExprExpecting(prop.initializer, fieldType)
            : L.lowerExpr(prop.initializer));
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        value = L.lowerShorthandValue(prop);
      } else if (ts.isMethodDeclaration(prop)) {
        value =
          fenceClosureProbe(L, prop, fieldType, () => L.lowerLambda(prop)) ?? L.lowerLambda(prop);
      } else {
        L.unsupported("SC1090", prop, `syntax '${ts.SyntaxKind[(prop as ts.Node).kind]}'`);
      }
      } catch (err) {
        // A member VALUE a JS file cannot lower (a namespace object in an
        // export aggregate — the sharedWithCli `errors` member): the
        // member NARROWS AWAY like a CJS export-table accessor entry —
        // the diagnostics defer to the runtime-fence ledger, the shape
        // drops the field, and each READ of it meets its own per-site
        // fence. Pure member forms only (identifier/shorthand reads);
        // TypeScript, probe mode, and ICEs keep the poison.
        const pureMember =
          ts.isShorthandPropertyAssignment(prop) ||
          (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer));
        if (
          !(err instanceof PoisonError) ||
          !pureMember ||
          !isJsSourceFile(expr.getSourceFile()) ||
          L.diagSink !== null ||
          L.diags.length <= propDiagsBefore ||
          L.diags.slice(propDiagsBefore).some((d) => d.code === "SC9001")
        ) {
          throw err;
        }
        L.runtimeFences.record("rejected", ...L.diags.splice(propDiagsBefore));
        droppedNames.add(name);
        continue;
      }
      if (!fieldType) {
        // Overflow entry: the value flows into the index signature's value
        // slot — dyn slots take a dyn conversion (dynFrom), typed slots the
        // ordinary coercion path. Later duplicates override (map semantics
        // are last-write-wins already; a duplicate literal key is a tsc
        // error anyway).
        const slotted = L.intoIndexValueSlot(value, shape.indexValue!, valueNode);
        fields.push({ name, value: slotted, overflow: true });
        continue;
      }
      value = L.coerceInto(valueNode, value, fieldType); // union-typed fields wrap arm values
      if (!typeEquals(value.type, fieldType)) L.badType(valueNode, L.typeOf(valueNode));
      // An explicit property overrides a spread-copied field: JS
      // last-write-wins. The entry moves to the END so explicit property
      // values keep their source-order evaluation among themselves. A
      // conditional-spread entry cannot be overridden (its ternary IS the
      // spread's evaluation; splicing it out would drop that).
      if (conditionalNames.has(name)) {
        L.unsupported(
          "SC1090",
          prop,
          `'${name}' after a conditional spread of the same name (the desugar keeps one entry per name — restructure so each name has one contributor)`,
        );
      }
      const at = fields.findIndex((x) => x.name === name);
      if (at >= 0) fields.splice(at, 1);
      fields.push({ name, value });
    }
    // Optional fields (undefined-armed union slots) may be omitted: the
    // absent field holds the interned undefined arm, exactly like writing
    // `a: undefined` (without exactOptionalPropertyTypes tsc treats the two
    // the same, and only optional fields may be omitted — tsc rejects
    // omission of required fields before lowering, undefined-armed or not).
    // A REQUIRED missing field keeps the shape-mismatch rejection (possible
    // through `as`: the cast smuggles a narrower literal past freshness).
    if (droppedNames.size > 0) {
      const narrowed = shape.fields.filter((f) => !droppedNames.has(f.name));
      const narrowedId = L.shapes.intern(
        narrowed.map((f) => shapeFieldCopy(f)),
        false,
        shape.indexValue,
      );
      type = { kind: "record", shapeId: narrowedId };
      shape = L.shapes.get(narrowedId)!;
    }
    // (a dropped entry — GH #132's spread order snapshot — is no field)
    if (fields.filter((f) => !f.overflow && f.drop !== true).length !== shape.fields.length) {
      const provided = new Set(fields.filter((f) => !f.overflow && f.drop !== true).map((f) => f.name));
      for (const f of shape.fields) {
        if (provided.has(f.name)) continue;
        // 'unknown' fields complete with the dyn undefined — the absent
        // property reads as undefined in Node, and a dyn slot holds
        // exactly that (the options-record call shape against
        // `{ plugins: unknown, ... }` — a JS caller the checker admits).
        const absent = L.wrappedUndefined(f.type, loc) ?? (f.type.kind === "dyn" ? dynUndefinedExpr(loc) : null) ?? dualLiteralAbsent(shape, provided, f.name, loc);
        if (!absent) throw shapeMismatch(expr); // only optional (undefined-armed) and 'unknown' fields may be omitted
        fields.push({ name: f.name, value: absent });
      }
    }
    // S119 (i): a spread copies keys, not values — a missing key stays
    // missing in the copy, so its read notes no explicit undefined.
    for (const prop of expr.properties) {
      if (!ts.isSpreadAssignment(prop)) continue;
      const at = locOf(prop);
      for (const f of fields) {
        if (f.value.kind === "recordGet" && f.value.loc.start >= at.start && f.value.loc.end <= at.end) f.value.spreadCopy = true;
      }
    }
    return { kind: "recordLit", fields, type, loc };
  }
