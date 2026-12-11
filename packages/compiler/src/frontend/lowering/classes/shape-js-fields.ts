/* A JavaScript class's constructor-assigned fields, at shape collection
 * (classes/shape-inner.ts's collectClassShapeInner, after the member loop). */
import * as ts from "../../ts7/adapter.js";
import { declaredMemberTypeOf } from "../../dts-bridge.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType, jsMixedObjectUnion } from "../binding-types.js";
import { DYN, UNDEFINED_T, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { uniqueSymbolKeyOf } from "../exprs/field-target.js";
import { declSymbolOf } from "../modules/file-init.js";
import { lateBoundKeySymOf, classReassignsDynamically, undefArmedFieldType } from "./shape.js";
import type { ClassShapeBuild } from "./shape-build.js";

/** A JavaScript class's fields declared by assignment (collectClassShapeInner's
 * comment above its call has the rule). */
export function collectJsAssignedFields(L: Lowerer, cx: ClassShapeBuild): void {
  const { decl, base, fields, symbolFields, fieldOrder, methods, ctor } = cx;
  // Named classes (declarations and self-binding expressions) resolve
  // by name; the nameless default-export declaration by its module's
  // default-export symbol.
  const classSym = decl.name ? L.checker.getSymbolAtLocation(decl.name) : ts.isClassDeclaration(decl) ? declSymbolOf(L, decl) : undefined;
  const instType = classSym ? L.checker.getDeclaredTypeOfSymbol(classSym) : undefined;
  // LATE-BOUND properties (the checker's `__@name@id` spelling —
  // `this[kLimit] = v` where kLimit is a unique symbol const) by
  // their KEY symbol: the scan below needs the checker's property
  // type (tsc types computed declarations with unique-symbol keys
  // statically, exactly like named ones) but getSymbolAtLocation
  // answers null on element-access declaration sites, so the link
  // goes through the key.
  const lateBoundByKey = new Map<ts.Symbol, ts.Symbol>();
  for (const p of instType ? L.checker.getPropertiesOfType(instType) : []) {
    if (!p.name.startsWith("__@")) continue;
    const keySym = lateBoundKeySymOf(L, p);
    if (keySym) lateBoundByKey.set(keySym, p);
  }
  if (ctor?.body) {
    for (const stmt of ctor.body.statements) {
      const lhs =
        ts.isExpressionStatement(stmt) &&
        ts.isBinaryExpression(stmt.expression) &&
        stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ? stmt.expression.left
          : null;
      if (
        lhs && ts.isPropertyAccessExpression(lhs) &&
        lhs.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        const assign = lhs;
        const name = assign.name.text;
        // Later assignments to an already-declared field (own or
        // inherited) are writes, not declarations.
        if (fields.has(name)) continue;
        if (methods.has(name) || L.findMethodOn(base, name)) {
          L.unsupported("SC1090", assign, "constructor-assigned fields shadowing methods");
        }
        const sym = L.checker.getSymbolAtLocation(assign);
        const t = sym ? L.checker.getTypeOfSymbol(sym) : undefined;
        // Implicit-any fields (assigned from UNTYPED ctor params —
        // countdown.js's `this.limit = limit`) take the JS checked-
        // dynamic fallback like every JS binding: the slot holds a dyn
        // box, reads validate per use, writes convert in (dynFrom).
        // TS-annotated `unknown` fields keep their fence (KEEP NARROW
        // applies where an annotation could say better).
        let type = t ? (L.mapTypeOf(t) ?? dynFallbackType(L, assign, t)) : null;
        if (t && jsMixedObjectUnion(L, assign, type)) type = DYN; // S014's U1b amendment
        // SEMANTICS.md S133: a field inference leaves `any` in a class
        // the package's shipped declarations describe takes the declared
        // type (`this.parent = null` declared `parent: Command | null`).
        if (t !== undefined && (t.flags & ts.TypeFlags.Any) !== 0 && classSym !== undefined) {
          const declared = declaredMemberTypeOf(classSym, name);
          const dt = declared !== undefined && (declared.flags & ts.TypeFlags.Any) === 0 ? L.mapTypeOf(declared) : null;
          if (dt !== null && dt.kind !== "void") type = jsMixedObjectUnion(L, assign, dt) ? DYN : dt;
        }
        if (!type || type.kind === "void") L.badType(assign, t ?? L.typeOf(assign));
        // A field initialized with an EMPTY object literal (`this._optionValues
        // = {}` — a JS dictionary, written by computed keys and handed
        // around as `object`): the dynamic object itself, shared, never
        // the fieldless record inference spells it.
        {
          const rhs0 = ((stmt as ts.ExpressionStatement).expression as ts.BinaryExpression).right;
          if (L.sharedDynamic && type.kind === "record" && ts.isObjectLiteralExpression(rhs0) && rhs0.properties.length === 0) {
            const shape = L.shapes.get(type.shapeId);
            if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
          }
          // An object-literal-initialized JavaScript field the class
          // REASSIGNS with a dynamic value elsewhere (commander's
          // configureOutput: `this._outputConfiguration = {
          // ...this._outputConfiguration, ...configuration }` over its
          // untyped parameter): the field holds the dynamic object, as
          // the empty literal above does — never a record the
          // reassignment could only copy into.
          if (L.sharedDynamic && type.kind === "record" && ts.isObjectLiteralExpression(rhs0) &&
            isJsSourceFile(stmt.getSourceFile()) && classReassignsDynamically(L, stmt, name)) {
            type = DYN;
          }
          // A null-initialized JavaScript field the class later assigns
          // such a dynamic object (saveStateBeforeParse's `_savedState`).
          if (L.sharedDynamic && rhs0.kind === ts.SyntaxKind.NullKeyword && (type.kind === "union" || type.kind === "record") &&
            isJsSourceFile(stmt.getSourceFile()) && classReassignsDynamically(L, stmt, name)) {
            type = DYN;
          }
        }
        // A JSDoc claim the BODY contradicts (`@type {Command}`
        // assigned `undefined` — the lazy-init idiom): the
        // representation follows the body — the field widens to the
        // undefined-armed union, so the declaring assignment and
        // every pre-init read carry Node's actual undefined.
        // Trust-but-verify: the claim never silently narrows the
        // runtime value.
        {
          const rhsT = L.typeOf(((stmt as ts.ExpressionStatement).expression as ts.BinaryExpression).right);
          const assignsUndef = (rhsT.flags & ts.TypeFlags.Undefined) !== 0;
          const admitsUndef =
            type.kind === "dyn" || type.kind === "jsval" ||
            isUnitType(type) ||
            (type.kind === "union" && L.armTag(type.unionId, UNDEFINED_T) >= 0);
          if (assignsUndef && !admitsUndef) {
            const widened = L.withUndefinedArmOf(type);
            if (widened !== null) type = widened;
          }
        }
        fields.set(name, type);
        fieldOrder.push({ name, type, initializer: undefined });
        continue;
      }
      // `this[kLimit] = v` at the constructor's top level with a
      // STATICALLY-RESOLVABLE unique-symbol key (uniqueSymbolKeyOf's
      // contract — the countdown.js idiom): the key is a compile-time
      // identity, so the member is an ordinary hidden field of the
      // static layout under Node's inspect spelling; no runtime
      // symbol table exists. Its type is the checker's late-bound
      // property type, through the same JS checked-dynamic fallback
      // as named fields. Keys that DON'T resolve fall through to the
      // late-bound fence below.
      if (
        lhs && ts.isElementAccessExpression(lhs) &&
        lhs.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        const key = uniqueSymbolKeyOf(L, lhs.argumentExpression);
        if (!key) continue;
        // A key already declared (own or inherited) makes later
        // assignments writes, not declarations.
        if (symbolFields.has(key.sym)) continue;
        if (fields.has(key.fieldName)) {
          // Two DISTINCT Symbol(...) consts with one description in
          // one layout would need one printable name for two slots.
          L.unsupported(
            "SC1090",
            lhs,
            `distinct symbol keys sharing the printable name '${key.fieldName}' in one class`,
          );
        }
        const propSym = lateBoundByKey.get(key.sym);
        // tsgo does not synthesize the late-bound `__@name@id`
        // property for a JS `this[k] = v` declaration (the finding-5
        // family: no expando/late-bound synthesis in its stricter
        // CJS-JS modeling), so when the key found no property the
        // field's type comes from the SAME inference source 5.9.3's
        // property type did — the declaring assignment's RHS, widened.
        const rhs =
          ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression)
            ? stmt.expression.right
            : undefined;
        const t = propSym
          ? L.checker.getTypeOfSymbol(propSym)
          : rhs
            ? L.checker.getBaseTypeOfLiteralType(L.checker.getTypeAtLocation(rhs))
            : undefined;
        let type = t ? (L.mapTypeOf(t) ?? dynFallbackType(L, lhs, t)) : null;
        if (t && jsMixedObjectUnion(L, lhs, type)) type = DYN; // S014's U1b amendment
        if (!type || type.kind === "void") L.badType(lhs, t ?? L.typeOf(lhs));
        fields.set(key.fieldName, type);
        symbolFields.set(key.sym, key.fieldName);
        fieldOrder.push({ name: key.fieldName, type, initializer: undefined });
      }
    }
  }
  // Every OTHER inferred instance property — assigned only in
  // methods, only in conditional constructor positions, or via
  // computed keys — is undefined until its first write, which these
  // static layouts cannot represent. Named fence, at the first
  // assignment site.
  for (const p of instType ? L.checker.getPropertiesOfType(instType) : []) {
    if (fields.has(p.name) || methods.has(p.name)) continue;
    if (methods.has(`get:${p.name}`) || methods.has(`set:${p.name}`)) continue;
    if (base && (base.fields.has(p.name) || L.findMethodOn(base, p.name))) continue;
    const site = L.checker.declarationsOf(p).find(
      (d) =>
        ts.isPropertyAccessExpression(d) || ts.isBinaryExpression(d) ||
        ts.isElementAccessExpression(d),
    );
    if (!site) continue;
    // Late-bound properties: the ones the scan above collected are
    // real fields under their printable names — skip. The rest keep
    // a fence that names the supported form: keys that are runtime
    // identities (symbol parameters, Symbol.for consts, computed
    // descriptions) or assignments outside the constructor's top
    // level.
    if (p.name.startsWith("__@")) {
      const keySym = lateBoundKeySymOf(L, p);
      if (keySym && symbolFields.has(keySym)) continue;
      L.unsupported(
        "SC1090",
        site,
        "symbol-keyed class fields outside the supported form (a module-level `const k = Symbol('desc')` key, assigned unconditionally at the top of the constructor)",
      );
    }
    // JS classes: a property first assigned in a method or a
    // conditional constructor position holds `undefined` until the
    // write runs — exactly representable as the undefined-armed
    // union of the inferred property type, so the field COLLECTS
    // (pre-write reads answer undefined, like Node) instead of
    // poisoning the class (commander's `this.required` switch
    // assignment, `this.runningCommand` method assignment).
    // Unmappable inferences and arm-less kinds keep the fence.
    // TypeScript classes keep the loud fence too: an annotated
    // program can spell `T | undefined` itself.
    if (isJsSourceFile(decl.getSourceFile())) {
      const armed = undefArmedFieldType(L, p);
      if (armed !== null) {
        fields.set(p.name, armed);
        fieldOrder.push({ name: p.name, type: armed, initializer: undefined, late: true });
        continue;
      }
    }
    L.unsupported(
      "SC1090",
      site,
      `fields assigned outside the constructor's top level ('this.${p.name}' would be undefined until the first assignment runs — assign it unconditionally at the top of the constructor)`,
    );
  }
}
