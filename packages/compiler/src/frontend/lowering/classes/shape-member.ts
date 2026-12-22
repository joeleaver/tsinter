/* One class member at shape collection (classes/shape-inner.ts's member loop):
 * static members, the per-name fences, and the dispatch to the instance member
 * collectors (shape-fields.ts, shape-methods.ts). */
import { voidHeld } from "../../types/void-slot.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { STREAM_API_MEMBERS, STREAM_PROP_MEMBERS, UNDERSCORE_METHODS, streamCtorShape } from "../stream/shared.js";
import { emitOverrideShapeReason } from "../events/emit-overrides.js";
import { EMITTER_API_MEMBERS } from "./builtin-bases.js";
import { findGenericMethodOn } from "./hierarchy.js";
import type { ClassShapeBuild } from "./shape-build.js";
import { collectPropertyMember, collectConstructorMember } from "./shape-fields.js";
import { collectAccessorMember, collectMethodMember } from "./shape-methods.js";

/** One member of the class body (collectClassShapeInner's member loop): the
 * static forms, the per-name fences every instance member meets, then the
 * collector for its kind. */
export function collectClassMember(L: Lowerer, cx: ClassShapeBuild, member: ts.ClassElement): void {
  const { inst, mixin, familyMode, base } = cx;
  if (ts.isClassStaticBlockDeclaration(member)) {
    collectStaticBlock(L, cx, member);
    return;
  }
  const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
  if (modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
    collectStaticMember(L, cx, member, modifiers);
    return;
  }
  // INSTANCE members of a generic class collect per instantiation
  // (`inst` set, the type-parameter bindings threaded through every
  // mapType) — the family declares none.
  if (familyMode) return;
  // 7's ClassElement base carries no `name`; read it structurally
  // (every named member kind stores a PropertyName there).
  const memberName = (member as { name?: ts.PropertyName }).name;
  // #PRIVATE members compile: their names ('#m') are unspellable by
  // any public identifier, so they ride the ordinary fields/methods
  // maps collision-free — with the base-chain walks doubling as
  // LEXICAL resolution because a subclass re-declaring an inherited
  // private NAME is fenced here (JS would give the two classes
  // DISTINCT private slots under one spelling; one name, one slot is
  // the static story — rename one). tsc guarantees every access site
  // sits inside the declaring class's body, and privates never
  // enter vtables (no redeclaration below ⇒ overrideBelow is false
  // ⇒ every call devirtualizes), which is exactly JS's semantics:
  // lexically bound, no dynamic dispatch, a subclass cannot
  // override.
  if (memberName && ts.isPrivateIdentifier(memberName)) {
    const pname = memberName.text;
    if (
      base !== null &&
      (base.fields.has(pname) ||
        L.findMethodOn(base, pname) !== null ||
        L.findMethodOn(base, `get:${pname}`) !== null ||
        L.findMethodOn(base, `set:${pname}`) !== null ||
        findGenericMethodOn(L, base, pname) !== null)
    ) {
      L.unsupported(
        "SC1090",
        memberName,
        `redeclaring the private name '${pname}' of a base class (JS gives each class its own distinct '${pname}' slot; these layouts have one slot per name — rename one)`,
      );
    }
  }
  // The EventEmitter API surface is runtime-provided: a subclass
  // member with one of its names would shadow behavior the runtime
  // dispatches internally (meta events, once removal), so the
  // override is fenced rather than silently split-brained — with ONE
  // exception: `emit` in the forwarding shape on a plain (non-
  // stream) emitter-rooted class monomorphizes per event name
  // (events/emit-overrides.ts's emit-overrides block). Stream-rooted classes
  // keep the fence for emit too: the runtime stream machinery emits
  // 'data'/'end'/... internally, which could never route through
  // the override.
  if (
    memberName && ts.isIdentifier(memberName) &&
    EMITTER_API_MEMBERS.has(memberName.text) &&
    (() => {
      for (let c = base; c; c = c.base) if (c.builtinEmitter) return true;
      return false;
    })()
  ) {
    const streamRooted = (() => {
      for (let c = base; c; c = c.base) if (c.builtinStream !== undefined) return true;
      return false;
    })();
    if (
      memberName.text === "emit" && !streamRooted && !inst && !mixin &&
      ts.isMethodDeclaration(member) &&
      !member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
    ) {
      const reason = emitOverrideShapeReason(L, member);
      if (reason === null) {
        const eventSym = L.checker.getSymbolAtLocation(member.parameters[0]!.name);
        const restSym = L.checker.getSymbolAtLocation(member.parameters[1]!.name);
        if (eventSym && restSym) {
          cx.emitOverride = { decl: member, eventSym, restSym };
          return;
        }
      }
      L.unsupported(
        "SC1090",
        memberName,
        `overriding EventEmitter's 'emit' outside the forwarding shape (${reason ?? "its parameters do not resolve statically"}; the compiled form is \`emit(event: string, ...args: unknown[]): boolean\`)`,
      );
    }
    L.unsupported(
      "SC1090",
      memberName,
      `overriding the EventEmitter member '${memberName.text}' (the runtime owns the emitter surface)`,
    );
  }
  // The stream surface is likewise runtime-provided on stream-rooted
  // subclasses: API members (push/read/write/...) and the property
  // family (readableEnded/destroyed/...) dispatch into the runtime
  // state, so an override or shadowing field would split-brain.
  // Underscore methods are the SUPPORTED override form — but only
  // the ones the class's own base consumes (a `_read` on a
  // Transform, or `_writev`/`_construct` anywhere, would be consumed
  // by Node machinery that has no lowering here).
  if (memberName && ts.isIdentifier(memberName)) {
    const streamBase = (() => {
      for (let c = base; c; c = c.base) if (c.builtinStream) return c;
      return null;
    })();
    if (streamBase) {
      const name = memberName.text;
      if (STREAM_API_MEMBERS.has(name) || STREAM_PROP_MEMBERS.has(name)) {
        L.unsupported(
          "SC1090",
          memberName,
          `overriding the stream member '${name}' (the runtime owns the stream surface)`,
        );
      }
      if (name === "_writev" || name === "_construct") {
        L.unsupported(
          "SC1090",
          memberName,
          `declaring '${name}' on a stream subclass (${name === "_writev" ? "batched writes are" : "deferred construction is"} not lowered — writes deliver one chunk at a time)`,
        );
      }
      const accepted = streamCtorShape(streamBase.def.name).accepted;
      for (const [option, methodName] of UNDERSCORE_METHODS) {
        if (name === methodName && !accepted.includes(option)) {
          L.unsupported(
            "SC1090",
            memberName,
            `declaring '${name}' on a ${streamBase.def.name.slice(1)} subclass (its constructor consumes ${accepted.map((a) => `'${UNDERSCORE_METHODS.get(a)}'`).join("/")})`,
          );
        }
      }
    }
  }
  if (ts.isPropertyDeclaration(member)) {
    collectPropertyMember(L, cx, member, modifiers);
  } else if (ts.isConstructorDeclaration(member)) {
    collectConstructorMember(L, cx, member);
  } else if (ts.isMethodDeclaration(member)) {
    collectMethodMember(L, cx, member);
  } else if (ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
    collectAccessorMember(L, cx, member);
  } else if (ts.isIndexSignatureDeclaration(member)) {
    L.unsupported("SC1090", member, "index signatures");
  } else if (!ts.isSemicolonClassElement(member)) {
    L.unsupported("SC1090", member, `syntax '${ts.SyntaxKind[member.kind]}'`);
  }
}

// A `static { … }` block: collected for %init lowering, `this` fenced.
function collectStaticBlock(L: Lowerer, cx: ClassShapeBuild, member: ts.ClassStaticBlockDeclaration): void {
  const { inst, staticBlocks } = cx;
  // Statics live on the FAMILY (JS has one class, one static
  // storage, however many instantiations exist) — instantiations
  // skip them.
  if (inst) return;
  // A static block is declaration-time CODE — Node runs it when the
  // class statement evaluates, referenced or not — so it collects
  // for %init lowering (lowerStaticFieldInits) instead of fencing.
  // `this` (and super) inside the block means the class constructor
  // value, which has no value form here: fenced at the reference,
  // with arrow functions transparent (they inherit the block's
  // `this`) and this-binding function forms opaque (their `this` is
  // their own).
  const checkThis = (n: ts.Node): void => {
    if (
      ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) ||
      ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) ||
      ts.isGetAccessor(n) || ts.isSetAccessor(n) ||
      ts.isClassDeclaration(n) || ts.isClassExpression(n)
    ) {
      return;
    }
    if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
      L.unsupported("SC1090", n, "'this' in class static blocks (it names the class — reference the class by name instead)");
    }
    n.forEachChild(checkThis);
  };
  member.body.forEachChild(checkThis);
  staticBlocks.push(member);
}

// A `static` member: a module global, a module function, or a generic static.
function collectStaticMember(
  L: Lowerer,
  cx: ClassShapeBuild,
  member: ts.ClassElement,
  modifiers: readonly ts.Modifier[],
): void {
  const { decl, inst, staticFields, staticMethods, collectGenericMember } = cx;
  // Statics live on the FAMILY (one storage location for every
  // instantiation — JS's one class); instantiations skip them and
  // reach them through the base chain (findStaticOn).
  if (inst) return;
  // The honest static subset: a field WITH an initializer is a
  // module global (mutable when not readonly) assigned once at
  // the class statement's position in module init and read as
  // `C.name` anywhere; a static METHOD is an ordinary module
  // function `%C.static:m`. No per-class runtime property table
  // exists, so the members that would need one — accessors, and
  // initializer-less fields (undefined until someone assigns
  // them) — keep the fence, each named at its use site.
  // #PRIVATE statics ride along under their spelled names
  // ('#count' → the module global %g.s.C.#count, '#make' → the
  // module function %C.static:#make): tsc confines every access
  // to the declaring class's body, and the resolution guard in
  // findStaticOn's callers keeps a SUBCLASS-named receiver
  // (`D.#s` — Node's brand TypeError) from resolving up the
  // chain. Class-VALUE receivers fence for privates (a classval
  // slot can hold a descendant at runtime, and only the declaring
  // class object carries the brand in JS).
  if (
    ts.isPropertyDeclaration(member) &&
    (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
    member.initializer &&
    member.postfixToken?.kind !== ts.SyntaxKind.QuestionToken
  ) {
    const type = voidHeld(L.typeCtx, L.irTypeOf(member.name));
    if (type.kind === "void") L.badType(member.name, L.typeOf(member.name));
    if (type.kind === "dyn") {
      L.unsupported("SC1090", member.name, "'unknown'-typed static fields");
    }
    staticFields.push({
      name: member.name.text,
      type,
      initializer: member.initializer,
      globalId: `%g.s.${L.classNamer(decl)}.${member.name.text}`,
      readonly: modifiers.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
    });
  }
  // Async statics collect like any static method: the module
  // function `%C.static:m` is an async IrFunction (fiber spawn
  // wrapper), no vtable in sight — statics never dispatch.
  if (
    ts.isMethodDeclaration(member) &&
    (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
    member.body &&
    member.typeParameters === undefined &&
    member.asteriskToken === undefined
  ) {
    const { shapes, funcType: ft } = L.lambdaSignature(member);
    staticMethods.set(member.name.text, { params: shapes, ret: ft.ret, member });
  }
  // GENERIC static methods monomorphize like top-level generic
  // functions (`%C.static:m%n`), async ones included — a generic
  // async instance is an async module function entered through its
  // own spawn wrapper (the async-static precedent above, per
  // instantiation).
  if (
    ts.isMethodDeclaration(member) &&
    (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
    member.body &&
    member.typeParameters !== undefined
  ) {
    collectGenericMember(member, true);
  }
  // Statics that don't qualify for the module-global/module-
  // function treatment (accessors, initializer-less fields,
  // async/generic methods) never live on instances, so they must
  // not poison the class either — constructions and instance
  // members stay compilable, and each USE of an unsupported
  // static fences at its own site.
}
