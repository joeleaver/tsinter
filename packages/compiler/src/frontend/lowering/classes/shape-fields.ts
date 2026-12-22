/* Instance property declarations and the constructor, at shape collection
 * (shape-member.ts's collectClassMember dispatches here). */
import { voidHeld } from "../../types/void-slot.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, typeEquals } from "../../../ir/nodes.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { isJsSourceFile } from "../../program.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { findGenericMethodOn } from "./hierarchy.js";
import { genericFieldFnNodeOf, isThisMethodRead, dynClassFieldAdmitted } from "./shape.js";
import type { ClassShapeBuild } from "./shape-build.js";

/** An instance property declaration: one field of the layout (or a generic field method). */
export function collectPropertyMember(
  L: Lowerer,
  cx: ClassShapeBuild,
  member: ts.PropertyDeclaration,
  modifiers: readonly ts.Modifier[] | undefined,
): void {
  const { base, fields, fieldOrder, unguardedFields, collectGenericMember } = cx;
  // An ABSTRACT property declaration is erased at runtime — Node
  // defines NO field for it (verified: `abstract p: number` in the
  // base leaves the concrete subclass's own `p = 3` as the only
  // property, at the SUBCLASS's position in inspect order). So it
  // contributes nothing to the layout; the concrete subclass's
  // declaration is an ordinary OWN field (tsc guarantees every
  // instantiable subclass declares it and, under
  // strictPropertyInitialization, initializes it). Reads through
  // ABSTRACT-typed receivers have no slot to read and keep a
  // per-site fence.
  if (modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword)) return;
  if (modifiers?.some((m) => m.kind === ts.SyntaxKind.AccessorKeyword)) {
    // `accessor x = 1` desugars (in JS) to a private slot plus a
    // get/set pair — declare the field and accessors explicitly.
    L.unsupported("SC1090", member, "auto-accessor fields ('accessor x')");
  }
  // #private fields ride the ordinary field machinery — the '#'
  // name is unspellable publicly, so the slot never collides, and
  // enumeration surfaces (inspect) exclude it like Node.
  if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) {
    L.unsupported("SC1090", member, "computed field names");
  }
  // A field initialized with a GENERIC arrow/function expression
  // (`time = async <T>(label, fn) => {...}` — the Output.time
  // idiom): a generic MEMBER, not a field. No closure slot can
  // hold a generic function (the record-shape exclusion rule), so
  // the member collects like a generic method — no field slot,
  // static per-instantiation dispatch, `this` as param 0 (the
  // arrow's lexical `this` IS the instance). Reads of the field as
  // a VALUE and writes to it fence at their sites — there is no
  // slot — which enforces never-reassigned by construction.
  // Guarded on the member TYPE still carrying its type parameters:
  // an annotation that pins a concrete signature makes an ordinary
  // closure field, which the normal path below owns.
  if (
    genericFieldFnNodeOf(member) !== null &&
    isGenericCallableMemberType(L.typeOf(member.name), L.checker)
  ) {
    if (fields.has(member.name.text)) {
      L.unsupported("SC1090", member.name, "redeclaring inherited fields");
    }
    if (L.findMethodOn(base, member.name.text)) {
      L.unsupported("SC1090", member.name, "fields shadowing inherited methods");
    }
    if (findGenericMethodOn(L, base, member.name.text)) {
      L.unsupported(
        "SC1090",
        member.name,
        `redeclaring the inherited generic member '${member.name.text}' (generic members dispatch statically, so the base's call sites could never reach this redeclaration)`,
      );
    }
    collectGenericMember(member, false);
    return;
  }
  // Non-generic fields shadowing an inherited GENERIC member split
  // the two dispatch worlds (static per-instantiation calls would
  // never see the field's value) — the method-vs-generic mixing
  // fence, field form.
  if (findGenericMethodOn(L, base, member.name.text)) {
    L.unsupported(
      "SC1090",
      member.name,
      `fields shadowing the inherited generic member '${member.name.text}' (generic members dispatch statically and would never reach this field's value)`,
    );
  }
  // OPTIONAL fields (`a?: string`) are the record-field precedent
  // applied to class shapes: the checker already types the slot
  // `string | undefined`, the allocation writes the interned
  // undefined arm (undefFieldInitLineC — Node defines the property
  // as undefined on construction, verified), and reads/writes ride
  // the ordinary undefined-armed union machinery.
  // A JavaScript field declared `undefined` and assigned nowhere in
  // its class (drizzle's Column: `enumValues = void 0`, which
  // subclasses redeclare): the checker types it `undefined` alone,
  // no static slot kind — the dynamic value holds it, as Node does.
  const unitOnly = L.sharedDynamic && isJsSourceFile(member.getSourceFile()) && member.initializer !== undefined &&
    (() => {
      const t = L.checker.getTypeAtLocation(member.name);
      return (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0 && (t.flags & ~(ts.TypeFlags.Undefined | ts.TypeFlags.Void)) === 0;
    })();
  let type = unitOnly ? JSVAL : voidHeld(L.typeCtx, L.irTypeOf(member.name));
  // A method ALIAS field (drizzle's ColumnBuilder: `$default =
  // this.$defaultFn`): the method read as a value, which on the
  // one-world lanes is the instance's method function (its `this`
  // the call's own, as in Node) — a dynamic value the field holds.
  if (L.sharedDynamic && member.initializer !== undefined && isThisMethodRead(L, member.initializer) &&
    isJsSourceFile(member.getSourceFile()) && npmStaticPackageOfPath(member.getSourceFile().fileName) !== null) type = JSVAL;
  if (type.kind === "void") L.badType(member.name, L.typeOf(member.name));
  // dyn stays out of class fields (KEEP NARROW; record
  // fields and array elements are unmappable via mapType already)
  // — except a JavaScript source's implicit-any field on the
  // WasmGC lanes' one dynamic world (dynClassFieldAdmitted).
  if (type.kind === "dyn" && !dynClassFieldAdmitted(L, member)) {
    L.unsupported("SC1090", member.name, "'unknown'-typed class fields");
  }
  if (fields.has(member.name.text)) {
    // REDECLARING an inherited field: Node [[Define]]s the OWN
    // property again when THIS class's field initializers run
    // (after super()), so the base slot simply takes the new
    // value at that position — a slot-type-exact redeclare WITH
    // an initializer lowers as an assignment into the inherited
    // slot, no new slot, no layout change (the `class
    // ConfigError extends Error { name = "ConfigError" }`; the
    // builtin Error prefix included — reads, toString, and throw
    // reports all answer the overwritten name like Node). A BARE
    // redeclare writes undefined in Node (`class B extends A
    // { x; }` reads undefined!) and a type-changing redeclare has
    // no single slot type — both keep the fence.
    const baseType = fields.get(member.name.text)!;
    if (member.initializer && typeEquals(type, baseType)) {
      fieldOrder.push({ name: member.name.text, type, initializer: member.initializer, redeclared: true });
      return;
    }
    L.unsupported(
      "SC1090",
      member.name,
      member.initializer
        ? "redeclaring inherited fields at a different type"
        : "redeclaring inherited fields without an initializer (Node resets the field to undefined)",
    );
  }
  if (L.findMethodOn(base, member.name.text)) {
    L.unsupported("SC1090", member.name, "fields shadowing inherited methods");
  }
  // Initializer-less fields whose type ADMITS undefined start as
  // JS's undefined (the allocation writes the interned undefined
  // arm — see the backend's undefFieldInitLineC), exactly Node's
  // fresh-instance read. A field whose type CANNOT hold undefined
  // has no honest pre-assignment value in these monomorphic
  // layouts — zeroed memory would read as garbage (0, NULL) where
  // Node reads undefined — so it needs a definite-assignment
  // guarantee. tsc's strictPropertyInitialization is that
  // guarantee; where the program waives it — a `x!: T` assertion,
  // or a project tsconfig with the option off (scriptc adopts the
  // project's strictness knobs) — the field goes on the deferred
  // list checked against the constructor after the member loop
  // (the constructor may be declared later in the class body).
  const admitsUndefined =
    (type.kind === "union" &&
      (L.unions.get(type.unionId)?.arms.some((a) => a.kind === "undefinedT") ?? false)) ||
    type.kind === "jsval" ||
    type.kind === "dyn";
  if (!member.initializer && !admitsUndefined) {
    const opts = L.program.getCompilerOptions();
    const spi = opts.strictPropertyInitialization ?? opts.strict ?? false;
    if (member.postfixToken?.kind === ts.SyntaxKind.ExclamationToken) {
      unguardedFields.push({
        node: member.name,
        name: member.name.text,
        why: `definite assignment assertions on fields not assigned at the constructor's top level ('${member.name.text}!' defers the first assignment past construction — the field would hold garbage, not undefined, until it runs; assign it in the constructor or include undefined in its type)`,
      });
    } else if (!spi) {
      unguardedFields.push({
        node: member.name,
        name: member.name.text,
        why: `initializer-less fields not assigned at the constructor's top level when strictPropertyInitialization is off (nothing guarantees '${member.name.text}' is assigned before a read — enable the option, assign it unconditionally at the top of the constructor, or include undefined in its type)`,
      });
    }
  }
  fields.set(member.name.text, type);
  fieldOrder.push({ name: member.name.text, type, initializer: member.initializer });
}

/** The constructor implementation (`cx.ctor`), and its parameter properties. */
export function collectConstructorMember(
  L: Lowerer,
  cx: ClassShapeBuild,
  member: ts.ConstructorDeclaration,
): void {
  const { base, fields, paramProps } = cx;
  // A body-less constructor is an OVERLOAD SIGNATURE: type-world,
  // lowers to nothing — tsc resolved each `new` against the
  // signatures, and construction flows through the implementation's
  // ABI (its parameter types are supersets by the
  // overload-compatibility rules).
  if (!member.body) return;
  if (cx.ctor) L.unsupported("SC1090", member, "constructor overloads");
  // PARAMETER PROPERTIES (`constructor(public x: number)`): pure
  // sugar — the parameter declares a field and assigns it from the
  // parameter's value. Visibility (public/private/protected) and
  // readonly/override are type-world; the field is an ordinary
  // property at runtime. The field's type is the parameter's BODY
  // type (paramShape's contract: the plain T of a defaulted
  // `public x = e`, the `T | undefined` union of `public x?: T`) —
  // exactly what the ctor's body local carries, so the synthesized
  // assignment is slot-exact. Layout/inspect position and
  // assignment order are Node's, probed exactly: the fields define
  // FIRST (before every declared field, as undefined), and the
  // assignments run after super() and the field initializers, in
  // parameter order (see paramPropInitStmts).
  for (const p of member.parameters) {
    const isParamProp = p.modifiers?.some(
      (m) =>
        m.kind === ts.SyntaxKind.PublicKeyword ||
        m.kind === ts.SyntaxKind.PrivateKeyword ||
        m.kind === ts.SyntaxKind.ProtectedKeyword ||
        m.kind === ts.SyntaxKind.ReadonlyKeyword ||
        m.kind === ts.SyntaxKind.OverrideKeyword,
    );
    if (!isParamProp) {
      // Non-keyword modifiers (parameter decorators) are rejected
      // by tsc under standard decorators; defensive.
      if (p.modifiers?.length) L.unsupported("SC1090", p, "this parameter form");
      continue;
    }
    // tsc rejects binding patterns (TS1187) and rest params
    // (TS1317) as parameter properties; defensive.
    if (!ts.isIdentifier(p.name) || p.dotDotDotToken) {
      L.unsupported("SC1090", p, "this parameter property form");
    }
    const name = (p.name as ts.Identifier).text;
    const shape = L.paramShape(p);
    const type = voidHeld(L.typeCtx, shape.bodyType ?? shape.type);
    if (type.kind === "void") L.badType(p.name, L.typeOf(p.name));
    // The class-field dyn rule verbatim (KEEP NARROW).
    if (type.kind === "dyn" && !dynClassFieldAdmitted(L, p)) {
      L.unsupported("SC1090", p.name, "'unknown'-typed class fields");
    }
    // `override x` (and any same-named inherited member) would
    // redeclare a base slot — the declared-field rule verbatim.
    if (fields.has(name)) {
      L.unsupported("SC1090", p.name, "redeclaring inherited fields");
    }
    if (L.findMethodOn(base, name)) {
      L.unsupported("SC1090", p.name, "fields shadowing inherited methods");
    }
    paramProps.push({ name, type, param: p });
  }
  cx.ctor = member;
}
