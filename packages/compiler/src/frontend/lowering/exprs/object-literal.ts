/* Object literals with a static shape (lowerObjectLiteral). lowerObjectLiteralCore
 * keeps every step's guard in order; the steps live in siblings:
 * object-literal-target.ts (the type the literal builds at),
 * object-literal-cjs.ts (a JS CJS export table's value),
 * object-literal-index-merge.ts (the pure index-signature merge),
 * object-literal-spread.ts and object-literal-spread-arms.ts (spread members) and
 * object-literal-build.ts (accessor and data members, and the loop's shared state). */
import { provenComputedKey } from "./computed-member.js";
import { dualLiteralAbsent } from "../dual-shape.js";
import { checkedExecEncodingLiteral } from "../child-options/encoding.js";
import { isFieldless } from "./fieldless-key.js";
import * as ts from "../../ts7/adapter.js";
import { recordShapeMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import type { Lowerer } from "../lowerer.js";
import { ITERATOR_SLOT, shapeFieldCopy, IrExpr } from "../../../ir/nodes.js";
import { isCjsExportTableLiteral, isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { lowerDeclaredSpreadMerge } from "./declared-spread-merge.js";
import { jsLiteralBuildsDynamic, lowerDynObjectLiteral } from "./dyn-object-literal.js";
import { literalComputedKey } from "./object-literal-keys.js";
import { isIteratorLiteralMember, lowerIteratorLiteralMember } from "./object-literal-iterator.js";
import { conditionalSpreadOf, rejectThisInObjectAccessor } from "./object-literal-members.js";
import type { ObjectLiteralBuild } from "./object-literal-build.js";
import { lowerAccessorMember, lowerPlainMember } from "./object-literal-build.js";
import { lowerCjsExportTableLiteral } from "./object-literal-cjs.js";
import { isIndexSignatureShape, lowerIndexSignatureMergeLiteral } from "./object-literal-index-merge.js";
import { lowerSpreadMember } from "./object-literal-spread.js";
import { spreadLiteralKeyOrder } from "./object-literal-key-order.js";
import { resolveObjectLiteralTarget } from "./object-literal-target.js";
import { lowerThenMember, thenMemberSlot } from "../thenables/literal.js";

export function lowerObjectLiteral(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {
  return checkedExecEncodingLiteral(L, expr, lowerObjectLiteralCore);
}

// The literal's syntax fence (lowerObjectLiteralCore runs it before resolving
// the literal's type): the member forms the lowering below does not model are
// refused by name, and `this` in accessor and method bodies is rejected.
function fenceObjectLiteralMembers(L: Lowerer, expr: ts.ObjectLiteralExpression): void {
  for (const prop of expr.properties) {
    if (ts.isSpreadAssignment(prop)) {
      // Supported shapes: FULL spreads of known record shapes read as
      // identifiers or other side-effect-free reads, all BEFORE any
      // explicit property (the field-copy desugar reads spread fields
      // first, exactly JS's eager copy order); and CONDITIONAL spreads
      // `...(c ? {k: v} : {})` — the optional-field idiom tsc types as
      // `k?: ...` — which desugar to one conditional field at the
      // spread's own position (any position: they introduce one fresh
      // name, collision-fenced in lowerConditionalSpreadMember). Everything else stays fenced.
      const cs = conditionalSpreadOf(prop.expression);
      if (cs === "unsupported" || (cs && cs.props.length !== 1)) {
        L.unsupported(
          "SC1090",
          prop,
          "conditional spreads beyond `...(c ? { field: v } : {})` (exactly one property against an empty arm — spell other shapes as optional fields)",
        );
      }
      // Spread ORDER is fenced in the field-by-field desugar (lowerSpreadMember), not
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
    // symbol the same way), and FOLDABLE computed keys (the runtime-keyed check in lowerObjectLiteralCore).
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
    fenceObjectLiteralMembers(L, expr);

    // The type the literal builds at: its slot's or its own (object-literal-target.ts).
    const { tsType, mapped } = resolveObjectLiteralTarget(L, expr);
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
      return lowerCjsExportTableLiteral(L, expr, loc);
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
      L.keysLeftOut.add(narrowedId);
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
      isIndexSignatureShape(shape) &&
      shape.fields.length === 0 &&
      !shape.tuple &&
      // (a key its type names but the program does not prove is a run-time
      // key here: the index signature holds whatever it is)
      expr.properties.some((p) => ts.isSpreadAssignment(p) || isRuntimeComputedKey(p) ||
        (ts.isPropertyAssignment(p) && ts.isComputedPropertyName(p.name) && !isIteratorLiteralMember(L, p) && !provenComputedKey(L, p.name)))
    ) {
      const merged = lowerIndexSignatureMergeLiteral(L, expr, type, shape, loc);
      if (merged !== undefined) return merged;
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
    // member reads narrow away; see the catch in lowerPlainMember).
    const droppedNames = new Set<string>();
    // The member lowerers' shared state (object-literal-build.ts): `type` and
    // `shape` hold for the whole loop (narrowed only after it).
    const cx: ObjectLiteralBuild = {
      expr,
      tsType,
      type,
      shape,
      fieldTypes,
      fields,
      conditionalNames,
      droppedNames,
      shapeMismatch,
    };
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop)) {
        lowerSpreadMember(L, cx, prop);
        continue;
      }
      if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        lowerAccessorMember(L, cx, prop);
        continue;
      }
      if (isIteratorLiteralMember(L, prop)) {
        lowerIteratorLiteralMember(L, prop as ts.MethodDeclaration | ts.PropertyAssignment, fieldTypes.get(ITERATOR_SLOT), type, fields);
        continue;
      }
      const thenable = thenMemberSlot(L, prop, type);
      if (thenable !== null) {
        const at = fields.findIndex((f) => f.name === "then");
        const entry = { name: "then", value: lowerThenMember(L, prop, tsType, thenable) };
        if (at >= 0) fields[at] = entry;
        else fields.push(entry);
        continue;
      }
      lowerPlainMember(L, cx, prop);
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
      L.keysLeftOut.add(narrowedId);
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
    const spreads = expr.properties.some((p) => ts.isSpreadAssignment(p));
    const written: IrExpr = { kind: "recordLit", fields, ...(spreads ? { spreadKeys: spreadLiteralKeyOrder(L, expr) } : {}), type, loc };
    L.writtenRecords.add(written);
    if (isFieldless(shape) && expr.properties.every((p) => ts.isSpreadAssignment(p) && spreadsSameShape(L, p, shape.id))) L.keylessLiterals.add(written);
    return written;
  }

/** Is it `...name`, of a variable that holds a record of the shape? */
function spreadsSameShape(L: Lowerer, prop: ts.SpreadAssignment, shapeId: string): boolean {
  if (!ts.isIdentifier(prop.expression)) return false;
  const { type } = L.lowerExpr(prop.expression);
  return type.kind === "record" && type.shapeId === shapeId;
}
