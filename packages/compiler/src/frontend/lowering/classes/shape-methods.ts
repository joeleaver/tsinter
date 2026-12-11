/* Instance methods and accessors, at shape collection (shape-member.ts's
 * collectClassMember dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType, VOID, typeEquals } from "../../../ir/nodes.js";
import { implicitAnyParamSymbolsOf, implicitMonoFile } from "../calls/implicit-instances.js";
import type { ParamShape } from "../calls/params.js";
import { isJsSourceFile } from "../../program.js";
import { prepareIteratorMethod } from "../lower-iterator-objects.js";
import { findGenericMethodOn } from "./hierarchy.js";
import { classMemberNameOf } from "./members.js";
import { abstractMemberSignature, symbolSlotReturnType } from "./shape.js";
import type { ClassShapeBuild } from "./shape-build.js";

/** An instance method: its signature in `methods`, or a generic method aside. */
export function collectMethodMember(L: Lowerer, cx: ClassShapeBuild, member: ts.MethodDeclaration): void {
  const { decl, inst, className, base, fields, symbolFields, methods, dynRetMethods, genericMethods, collectGenericMember } = cx;
  const mName = classMemberNameOf(L, member.name);
  if (mName === null) L.unsupported("SC1090", member, "computed method names");
  // Generator METHODS compile in two forms, both dispatched
  // statically: #PRIVATE ones (`*#walk()` — privates never enter
  // vtables, and a subclass redeclaration is fenced, so
  // overrideBelow can never flip) and `*[Symbol.iterator]()` (GH
  // #170 — the override fence below keeps it out of virtual
  // dispatch, the async-method precedent). Every call is a direct
  // call the emitter routes through the gen-spawn wrapper with
  // `this` as param 0. Other PUBLIC generator methods stay fenced:
  // a class instance shared with dynamic code answers its public
  // methods through its class view, which has no generator form
  // (it would read such a method as undefined).
  if (
    member.asteriskToken !== undefined &&
    !ts.isPrivateIdentifier(member.name) &&
    mName !== "sym:iterator"
  ) {
    L.unsupported(
      "SC1071",
      member,
      "public generator methods other than *[Symbol.iterator]() (a #private generator method compiles, and so does *[Symbol.iterator]() — or declare a module-level function* and call it from the method)",
    );
  }
  // An async #private generator (`async *#m()`) is still an async
  // generator — the blanket SC1071 fence.
  if (
    member.asteriskToken !== undefined &&
    member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
  ) {
    L.unsupported("SC1071", member, "async generators (async function*)");
  }
  // An ABSTRACT method is a signature with no body — type-world,
  // except that it declares the vtable slot: calls through
  // base-typed receivers are ordinary virtual dispatch, and tsc
  // guarantees every instantiable subclass implements it (so a
  // dispatch can never land on the empty declaration). It enters
  // `methods` (marked abstract) for slot declaration and the
  // override-exactness rule; no module function ever exists.
  if (ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword)) {
    // A GENERIC abstract method has no body to monomorphize —
    // per-call-site instantiation needs a nearest declarer WITH a
    // body, which an abstract declaration never has.
    if (member.typeParameters !== undefined) {
      L.unsupported(
        "SC1090",
        member,
        "abstract generic methods (generic methods monomorphize from the nearest declaration's body, and an abstract declaration has none)",
      );
    }
    const { shapes, ret } = abstractMemberSignature(L, member);
    if (fields.has(mName)) {
      L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
    }
    if (findGenericMethodOn(L, base, mName)) {
      L.unsupported(
        "SC1090",
        member.name,
        `overriding the inherited generic method '${mName}' with a non-generic method (generic methods dispatch statically and would never reach this override)`,
      );
    }
    // Abstract re-declarations keep the overridden ABI exactly,
    // like any override (a concrete implementation below must
    // agree with BOTH, which exactness makes one constraint).
    const overridden = L.findMethodOn(base, mName);
    if (
      overridden &&
      (overridden.sig.params.length !== shapes.length ||
        !overridden.sig.params.every((p, i) => typeEquals(p.type, shapes[i]!.type)) ||
        !typeEquals(overridden.sig.ret, ret))
    ) {
      L.unsupported(
        "SC1090",
        member.name,
        "overriding a method with a different signature (parameter and return types must match the base declaration exactly)",
      );
    }
    methods.set(mName, { params: shapes, ret, abstract: true });
    return;
  }
  // A body-less method is an OVERLOAD SIGNATURE (abstract methods
  // collected above): type-world, exactly the constructor story.
  if (!member.body) return;
  // GENERIC methods (own type parameters): collected aside — never
  // in `methods` (no single ABI signature, no vtable slot); bodies
  // lower per call-site instantiation as `%C.m%n`. Mixing generic
  // and non-generic declarations of one name across the hierarchy
  // fences (the two dispatch worlds — static per-instantiation
  // calls vs vtable slots — cannot see each other's overrides).
  if (member.typeParameters !== undefined) {
    if (fields.has(mName)) {
      L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
    }
    if (L.findMethodOn(base, mName)) {
      L.unsupported(
        "SC1090",
        member.name,
        `overriding the inherited method '${mName}' with a generic method (generic methods dispatch statically, so the base's vtable slot could never reach this override)`,
      );
    }
    collectGenericMember(member, false);
    return;
  }
  // Async METHODS in JS classes simply do not COLLECT — each call
  // fences at its own site (the JS deferral stance, the
  // async-static precedent in collectStaticMember), so a class whose driven
  // surface is synchronous still compiles (commander: parse()
  // works, parseAsync() traps where called). TS async methods
  // collect below like any method: the body is an async
  // IrFunction (fiber spawn wrapper, `this` as param 0), calls
  // dispatch STATICALLY — override chains fence (the vtable slot
  // machinery has no fiber-spawn story), so every call site is a
  // direct call the emitter routes through the spawn wrapper.
  // (One world — the WasmGC lanes: a JS async method collects like a
  // TS one, its parameters typed by JSDoc or the dynamic value —
  // commander's parseAsync() is THE entry of an async CLI.)
  if (
    member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) &&
    isJsSourceFile(decl.getSourceFile()) &&
    !(L.sharedDynamic && implicitAnyParamSymbolsOf(L, member) === null)
  ) {
    return;
  }
  // IMPLICIT-ANY monomorphization (npm-static JS): a method whose
  // signature carries bindable untyped params collects like a
  // GENERIC method — into genericMethods, no vtable slot, one
  // instance per call-site type tuple (the untyped params ARE the
  // type parameters; see calls/implicit-instances.ts). DECLINES
  // (falls through to the normal all-dyn ABI) wherever the two
  // dispatch worlds could meet: an inherited declaration of the
  // name (the override stays on the vtable), a shadowed field, or
  // a generic-class instantiation's member.
  if (
    implicitMonoFile(decl.getSourceFile()) &&
    ts.isIdentifier(member.name) &&
    inst === undefined && decl.typeParameters === undefined &&
    !fields.has(member.name.text) &&
    !L.findMethodOn(base, member.name.text) &&
    !findGenericMethodOn(L, base, member.name.text)
  ) {
    const implicit = implicitAnyParamSymbolsOf(L, member);
    if (implicit) {
      genericMethods.set(member.name.text, {
        decl: member,
        baseName: member.name.text,
        qualifiedName: `%${className}.${member.name.text}`,
        typeParams: [],
        instances: new Map(),
        implicitParams: implicit,
      });
      return;
    }
  }
  if (mName === "sym:iterator") prepareIteratorMethod(L, member);
  const { shapes, funcType: ft } = L.lambdaSignature(member);
  if (fields.has(mName)) {
    L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
  }
  if (findGenericMethodOn(L, base, mName)) {
    L.unsupported(
      "SC1090",
      member.name,
      `overriding the inherited generic method '${mName}' with a non-generic method (generic methods dispatch statically and would never reach this override)`,
    );
  }
  // Symbol-slot return refinement, INHERITED slots (own ctor-declared
  // slots refine in collectClassShapeInner's post-scan pass — the constructor hasn't
  // been scanned yet here, but base slots are already in
  // symbolFields/fields). Doing it before the exactness check keeps
  // a derived override of a refined base method agreeing.
  if (ft.ret.kind === "dyn") {
    const refined = symbolSlotReturnType(L, member, symbolFields, fields);
    if (refined) ft.ret = refined;
  }
  // Overrides keep the EXACT overridden ABI signature. tsc's method
  // bivariance would let a narrowed parameter type through, and a
  // vtable-dispatched call could then hand the override a base
  // instance it reads out-of-bounds fields from — exactness keeps
  // every slot sound (covariant returns can come later). Comparing
  // ABI types only (not modes) is deliberate: call sites complete
  // against the STATIC receiver's shape, so `m(x?: number)` and
  // `m(x: number | undefined)` interchange soundly in overrides.
  const overridden = L.findMethodOn(base, mName);
  if (overridden?.declarer.builtinError) {
    // Error.prototype.toString is a runtime implementation with no
    // vtable slot — calls to it are direct, so an override could
    // never be reached through a base-typed receiver.
    L.unsupported(
      "SC1090",
      member.name,
      `overriding the builtin Error method '${mName}'`,
    );
  }
  if (
    overridden &&
    (overridden.sig.params.length !== shapes.length ||
      !overridden.sig.params.every((p, i) => typeEquals(p.type, shapes[i]!.type)) ||
      !typeEquals(overridden.sig.ret, ft.ret))
  ) {
    L.unsupported(
      "SC1090",
      member.name,
      "overriding a method with a different signature (parameter and return types must match the base declaration exactly)",
    );
  }
  const asyncMember =
    member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
  // Async methods dispatch STATICALLY (the body enters through its
  // fiber spawn wrapper; vtable slots hold raw implementations) —
  // an override chain touching an async method on either end would
  // put a spawn wrapper behind a virtual slot, so it fences.
  if (overridden && (asyncMember || overridden.sig.async === true)) {
    L.unsupported(
      "SC1090",
      member.name,
      `overriding ${overridden.sig.async === true ? "the async method" : "a method with an async method"} '${mName}' (async methods dispatch statically — the vtable slot machinery has no fiber-spawn story)`,
    );
  }
  // Generator methods dispatch STATICALLY for the same reason (the
  // gen-spawn wrapper is the call target, never a vtable slot): an
  // override chain with a generator method on either end fences.
  if (overridden && (member.asteriskToken !== undefined || overridden.sig.gen !== undefined)) {
    L.unsupported(
      "SC1071",
      member.name,
      `overriding ${overridden.sig.gen !== undefined ? "the generator method" : "a method with a generator method"} '${mName === "sym:iterator" ? "[Symbol.iterator]" : mName}' (generator methods dispatch statically — a virtual slot has no gen-spawn story)`,
    );
  }
  // A GENERATOR method (#private, or *[Symbol.iterator]) carries its channels on the sig:
  // the body lowers as a generator IrFunction (`this` as param 0),
  // and every call — direct by construction — enters through the
  // emitted gen-spawn wrapper, answering the suspended generator.
  if (member.asteriskToken !== undefined) {
    if (ft.ret.kind !== "generator") L.badType(member.name, L.typeOf(member.name));
    methods.set(mName, { params: shapes, ret: ft.ret, gen: { yieldT: ft.ret.yieldT, nextT: ft.ret.nextT } });
  } else {
    methods.set(mName, asyncMember ? { params: shapes, ret: ft.ret, async: true as const } : { params: shapes, ret: ft.ret });
  }
  // Overrides keep the inherited ABI exactly, so only non-override
  // methods may still refine once the ctor scan runs.
  if (ft.ret.kind === "dyn" && !overridden) {
    dynRetMethods.set(mName, member);
  }
}

/** An instance get/set accessor: its `get:`/`set:` slot in `methods`. */
export function collectAccessorMember(L: Lowerer, cx: ClassShapeBuild, member: ts.AccessorDeclaration): void {
  const { base, fields, methods, accessorNodes } = cx;
  // Accessors are methods with property syntax: `get x()` collects
  // as the method entry "get:x" (a name no user identifier can
  // spell, so it can never collide with a real method) and `set x`
  // as "set:x" — every downstream mechanism (override exactness,
  // whole-program devirtualization, vtable slots, may-throw) then
  // applies verbatim, with the get and set halves independent.
  const isGet = ts.isGetAccessor(member);
  // #private accessors collect as "get:#x"/"set:#x" — the same
  // reserved spelling, one more unspellable segment.
  if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) {
    L.unsupported("SC1090", member, "computed accessor names");
  }
  // ABSTRACT accessors are the abstract-method story with property
  // syntax: body-less by definition, they enter `methods` (marked
  // abstract) as their "get:x"/"set:x" halves — slot declaration
  // and override exactness verbatim; no module function exists.
  const abstractAccessor =
    ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) === true;
  if (!member.body && !abstractAccessor) L.unsupported("SC1090", member, "bodyless accessors");
  const prop = member.name.text;
  const mName = `${isGet ? "get" : "set"}:${prop}`;
  if (fields.has(prop)) {
    // tsc rejects field/accessor mixing (TS2610/2611); defensive.
    L.unsupported("SC1090", member.name, "accessors sharing a name with a field");
  }
  let sig: { params: ParamShape[]; ret: IrType };
  if (isGet) {
    const ret = L.declaredReturnType(member, member.name);
    if (ret.kind === "void") L.badType(member.name, L.typeOf(member.name));
    sig = { params: [], ret };
  } else {
    // tsc rejects optional/default/rest setter params (TS1051-53).
    sig = { params: L.paramShapes(member.parameters), ret: VOID };
  }
  // One property, ONE type: tsc (5.1+) admits get/set pairs with
  // unrelated annotated types; a property slot here has a single
  // IR type, so the pair must agree exactly.
  const twin = methods.get(`${isGet ? "set" : "get"}:${prop}`);
  const twinType = twin ? (isGet ? twin.params[0]!.type : twin.ret) : null;
  const ownType = isGet ? sig.ret : sig.params[0]!.type;
  if (twinType && !typeEquals(twinType, ownType)) {
    L.unsupported(
      "SC1090",
      member.name,
      `getter/setter pairs with different types (the property '${prop}' must have one type)`,
    );
  }
  // Same exactness rule as methods — an accessor override keeps
  // the overridden accessor's type (getter return / setter param).
  const overridden = L.findMethodOn(base, mName);
  if (
    overridden &&
    (overridden.sig.params.length !== sig.params.length ||
      !overridden.sig.params.every((p, i) => typeEquals(p.type, sig.params[i]!.type)) ||
      !typeEquals(overridden.sig.ret, sig.ret))
  ) {
    L.unsupported(
      "SC1090",
      member.name,
      "overriding an accessor with a different type (the property type must match the base declaration exactly)",
    );
  }
  methods.set(mName, abstractAccessor ? { ...sig, abstract: true } : sig);
  // Abstract accessors stay OUT of accessorNodes: they are erased
  // at runtime (nothing shadows an inherited pair, nothing needs a
  // synthesized throwing setter) — the partial-override analysis
  // (synthesizeThrowingSetters) reasons about accessors that EXIST on the instance.
  if (!abstractAccessor) accessorNodes.set(mName, member);
}
