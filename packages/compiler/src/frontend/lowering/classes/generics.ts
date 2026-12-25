/* Generic classes and generic methods: instantiation on demand
 * (genericClassInstanceType), lowering under an instantiation's
 * bindings, and statically dispatched generic method calls with their
 * `return this` narrowing. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { IrExpr, IrType } from "../../../ir/nodes.js";
import { MAX_GENERIC_INSTANCES, genericCallInstance, type GenericFnInfo } from "../calls/generic-instances.js";
import { implicitCallInstance } from "../calls/implicit-instances.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { typeKey } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import type { ClassInfo } from "./class-info.js";
import type { ClassInstance } from "../record-identity.js";
import { genericOverrideBelow, exactInstanceClassOf, findGenericMethodOn, isSubclassOf, upcastTo } from "./hierarchy.js";

/** mapType's generic-class hook: the INSTANTIATION a concrete type
   * reference (`Box<number>`) names — registered on first demand. The
   * instance's NAME reserves its key before the shape collects, so
   * self-referential layouts (`next: Box<T> | null`) re-enter here and
   * take the name without recursing; a poisoned collection (a field type
   * with no lowering under these bindings — the diagnostic carries the
   * instantiation context) leaves the entry poisoned and the type
   * unmapped, the fenced-JS-class story. Null answers (unmappable type
   * arguments, the instance cap, an uncollected family) make the whole
   * reference unmappable — per-site diagnostics own the fence. */
  export function genericClassInstanceType(L: Lowerer, decl: ts.ClassLikeDeclaration, ref: ts.Type): IrType | null {
    const gci = L.genericClassByDecl.get(decl);
    if (!gci) {
      // The family never collected (a deferred/poisoned declaration): the
      // pre-generics answer — the class's own name, unregistered, so dead
      // storage prunes (typeNamesUnregisteredClass) and live references
      // flush the declaration's deferred diagnostics (moduleArtifacts /
      // the validator backstop). Exactly the fenced-class story.
      return { kind: "object", className: L.classNamer(decl) };
    }
    // A degenerate reference collapses to the FAMILY's object type instead
    // of going unmapped: `Box<any>` under a static build, wilder arguments
    // no instantiation can carry (`X<<T>() => T>`), and the instance cap.
    // The family is nominal Box-ness with only the INHERITED layout: no
    // value can be CONSTRUCTED at such a type (construction resolves
    // instantiations and fences), real instantiations may UPCAST into its
    // slots (the ancestor rule — `let b: Box<any> = new Box(1)`), interval
    // instanceof answers for the whole family, inherited concrete fields
    // read through the shared prefix, and every per-instantiation member
    // keeps a named per-site fence.
    const familyT: IrType = { kind: "object", className: gci.family.def.name };
    // The checker appends `this` (and outer type parameters) to
    // getTypeArguments — only the declaration's own count participates.
    const args = L.checker.getTypeArguments(ref as ts.TypeReference).slice(0, gci.typeParams.length);
    const mapped: IrType[] = [];
    if (args.length === gci.typeParams.length) {
      for (const a of args) {
        const m = L.mapTypeOf(a);
        if (!m || m.kind === "void") {
          // An UNBOUND type parameter argument (`Box<T>` outside any
          // instantiation) stays honestly unmapped — nothing concrete is
          // being named; everything else degrades to the family.
          return a.flags & ts.TypeFlags.TypeParameter ? null : familyT;
        }
        mapped.push(m);
      }
    } else {
      // No argument list — the `this` TYPE inside the generic class's own
      // body (`this.v = v` types the receiver as `this`, not a reference).
      // Inside an instantiation the CURRENT bindings are the arguments;
      // anywhere else the reference is honestly unmappable.
      for (const tp of gci.typeParams) {
        const b = L.typeParamBindings?.get(tp);
        if (!b) return null;
        mapped.push(b);
      }
    }
    const key = mapped.map(typeKey).join(",");
    const existing = gci.instances.get(key);
    if (existing) {
      return existing.poisoned ? null : { kind: "object", className: existing.name };
    }
    // The generic-fn cap, same rationale (polymorphic recursion through
    // class fields would mint instances forever). mapType has no
    // diagnostic channel — the family answer keeps the site compilable
    // where the OBJECT itself is never touched; touched members fence.
    if (gci.instances.size >= MAX_GENERIC_INSTANCES) return familyT;
    const ordinal = gci.instances.size;
    const name = `${gci.family.def.name}%${ordinal}`;
    const entry: { name: string; args: readonly IrType[]; info: ClassInfo | null; poisoned?: boolean } = { name, args: mapped, info: null };
    gci.instances.set(key, entry);
    const bindings = new Map<ts.Symbol, IrType>();
    gci.typeParams.forEach((tp, i) => bindings.set(tp, mapped[i]!));
    const rendered = mapped.map((m) => L.fmt(m)).join(", ");
    const typeArgsText = `<${rendered.length > 80 ? rendered.slice(0, 77) + "..." : rendered}>`;
    const prevBindings = L.typeParamBindings;
    const prevContext = L.instantiationContext;
    L.typeParamBindings = bindings;
    L.instantiationContext = `instantiating class '${gci.baseName}' with ${typeArgsText}`;
    try {
      L.collectClassShapeInner(decl, undefined, { family: gci.family, name, bindings, typeArgsText, ordinal });
    } catch (e) {
      // Collection fenced under THESE bindings: the diagnostic (with the
      // instantiation context) is recorded; the type stays unmapped.
      if (!(e instanceof PoisonError)) throw e;
      entry.poisoned = true;
      return null;
    } finally {
      L.typeParamBindings = prevBindings;
      L.instantiationContext = prevContext;
    }
    const info = L.classes.get(name);
    if (!info) {
      entry.poisoned = true;
      return null;
    }
    entry.info = info;
    L.genericClassInstances.push(info);
    L.onLateClassCollected?.(info);
    return { kind: "object", className: name };
  }

/** What each generic instance's class name stands for (record-identity.ts).
   * Beyond the cap the family's own name stands for any further instance. */
  export function genericInstanceTable(L: Lowerer): Map<string, ClassInstance | null> {
    const out = new Map<string, ClassInstance | null>();
    for (const [decl, gci] of L.genericClassByDecl) {
      const declaration = `${decl.getSourceFile().fileName}\0${decl.getStart()}`;
      for (const { name, args } of gci.instances.values()) out.set(name, { declaration, args });
      if (gci.instances.size >= MAX_GENERIC_INSTANCES) out.set(gci.family.def.name, null);
    }
    return out;
  }

/** Runs a member-lowering thunk under an INSTANTIATION's type-parameter
   * bindings (the generic-fn typeParamResolver mechanism) — the checker
   * keeps reporting the unsubstituted `T`s inside the shared body AST.
   * Coverage counts a generic class's statements once: only the FIRST
   * instantiation contributes (the lowerGenericInstance rule). A no-op
   * for ordinary classes. */
  export function withInstanceBindings<T>(L: Lowerer, info: ClassInfo, fn: () => T): T {
    const gi = info.genericInstance;
    if (!gi) {
      // MIXIN instantiations ride the same mechanism: T (the base
      // parameter's type parameter) resolves to the argument's classval,
      // fences carry the instantiation context, and only the first
      // instantiation of a mixin's class counts toward coverage.
      const mi = info.mixinInstance;
      if (!mi) return fn();
      const prevBindings = L.typeParamBindings;
      const prevContext = L.instantiationContext;
      const prevSuppress = L.suppressStats;
      const prevMixinCtx = L.mixinTypeContext;
      L.typeParamBindings = mi.bindings;
      L.instantiationContext = mi.context;
      L.suppressStats = prevSuppress || mi.ordinal > 0;
      L.mixinTypeContext = { classNode: info.decl!, className: info.def.name };
      try {
        return fn();
      } finally {
        L.typeParamBindings = prevBindings;
        L.instantiationContext = prevContext;
        L.suppressStats = prevSuppress;
        L.mixinTypeContext = prevMixinCtx;
      }
    }
    const prevBindings = L.typeParamBindings;
    const prevContext = L.instantiationContext;
    const prevSuppress = L.suppressStats;
    L.typeParamBindings = gi.bindings;
    L.instantiationContext = `instantiating class '${gi.family.generic?.baseName ?? info.def.jsName ?? ""}' with ${gi.typeArgsText}`;
    L.suppressStats = prevSuppress || gi.ordinal > 0;
    try {
      return fn();
    } finally {
      L.typeParamBindings = prevBindings;
      L.instantiationContext = prevContext;
      L.suppressStats = prevSuppress;
    }
  }

/** `const r: Repo = new MemRepo()` where EVERY member of the annotation's
   * checker type is a generic-callable method (`interface Repo { get<T>(id:
   * string): T }`): the record shape maps EMPTY — generic members are
   * excluded (no closure slot can hold a generic function) — so the
   * copy-reshape width coercion would DROP the exact class the method
   * calls monomorphize against, and in JS the binding IS the instance (no
   * copy exists). The binding keeps the initializer's class
   * representation instead: generic-method calls resolve like class-typed
   * receivers (exactInstanceClassOf reads the same const+new discipline),
   * and uses that want the empty record width-coerce at the use site.
   * Const + direct `new` only — a reassignable binding or a produced
   * value keeps today's record story and its fences. */
  export function genericIfaceBindingKeepsClass(L: Lowerer, decl: ts.VariableDeclaration,
    declaredType: IrType,): boolean {
    if (declaredType.kind !== "record") return false;
    if (!ts.isIdentifier(decl.name) || decl.initializer === undefined || decl.type === undefined) return false;
    if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return false;
    let init: ts.Expression = decl.initializer;
    while (ts.isParenthesizedExpression(init)) init = init.expression;
    if (!ts.isNewExpression(init)) return false;
    const shape = L.shapes.get(declaredType.shapeId);
    if (!shape || shape.fields.length > 0 || shape.indexValue !== undefined || shape.tuple === true) return false;
    const annT = L.typeOf(decl.name);
    const props = L.checker.getPropertiesOfType(annT);
    if (props.length === 0) return false;
    return props.every((p) => isGenericCallableMemberType(L.checker.getTypeOfSymbol(p), L.checker));
  }

/** `recv.m<T>(args)` — a GENERIC method call, dispatched STATICALLY: the
   * checker's resolved signature (type arguments substituted, inferred or
   * explicit) keys one instantiation of the nearest declarer's body, and
   * the call is a direct `call` of `%C.m%n` over the (up/down)cast
   * receiver. No per-instantiation vtable slots exist, so a receiver whose
   * runtime class could OVERRIDE the method (genericOverrideBelow) must be
   * statically exact (exactInstanceClassOf) — the override set then
   * resolves at compile time — or fences by name. */
  export function lowerClassGenericMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    recvInfo: ClassInfo,
    found: { declarer: ClassInfo; info: GenericFnInfo },
    recvIr?: IrExpr,): IrExpr {
    const name = access.name.text;
    let { declarer, info } = found;
    if (genericOverrideBelow(L, recvInfo, name)) {
      const exact = exactInstanceClassOf(L, access.expression);
      const refound = exact ? findGenericMethodOn(L, exact, name) : null;
      if (!refound) {
        L.unsupported(
          "SC1090",
          call,
          `calling the generic method '${name}' through a receiver whose runtime class may override it (a subclass of '${recvInfo.def.name.replace(/^%|^%m\d+\./, "")}' redeclares it and generic methods dispatch statically — bind the receiver to a const initialized with its 'new' expression)`,
        );
      }
      ({ declarer, info } = refound);
    }
    // Implicit-any methods instantiate over the call's ARGUMENT types
    // (there is no resolved generic signature — the untyped params are the
    // type parameters); everything else about the dispatch — static
    // resolution, the exactness rule above — is the generic story.
    const instance = info.implicitParams
      ? implicitCallInstance(L, call, info)
      : genericCallInstance(L, call, info);
    const receiver = recvIr ?? L.lowerExpr(access.expression);
    const loc = locOf(call);
    // The declarer sits at/above the receiver's static class on the plain
    // path; the EXACT path can land below it (a base-typed const provably
    // holding the subclass) — that direction is the checker-grade downcast
    // (the exactness proof is static, stronger than an instanceof guard).
    const thisArg =
      receiver.type.kind === "object" && isSubclassOf(L, declarer.def.name, receiver.type.className)
        ? { kind: "downcast" as const, value: receiver, type: { kind: "object" as const, className: declarer.def.name }, loc }
        : upcastTo(L, receiver, declarer.def.name);
    const args = L.completeArgs(call.arguments, instance.params, loc, call);
    const built: IrExpr = { kind: "call", callee: instance.name, args: [thisArg, ...args], type: instance.returnType, loc };
    return thisReturnNarrow(L, declarer, name, receiver, built);
  }

/** A JavaScript method every return of which is `return this` (a builder
 * method: drizzle's `default(value) { …; return this; }`) yields the
 * receiver itself. Called on a receiver whose static class is a subclass of
 * the declarer, its result is that subclass: Node returns the very object,
 * so the narrowing is exact. Anything else is left as built. */
export function thisReturnNarrow(L: Lowerer, declarer: ClassInfo, method: string, receiver: IrExpr, result: IrExpr): IrExpr {
  if (receiver.type.kind !== "object" || result.type.kind !== "object") return result;
  if (receiver.type.className === result.type.className) return result;
  if (!isSubclassOf(L, receiver.type.className, result.type.className)) return result;
  const decl = declarer.decl;
  if (decl === null || !isJsSourceFile(decl.getSourceFile())) return result;
  const m = decl.members.find((x): x is ts.MethodDeclaration =>
    ts.isMethodDeclaration(x) && x.name !== undefined && ts.isIdentifier(x.name) && x.name.text === method && x.body !== undefined);
  if (m === undefined || m.body === undefined || !returnsOnlyThis(m.body)) return result;
  // Only when no class at or below the receiver's static class overrides
  // the method: an override may return anything (drizzle-shaped `Weird
  // extends DateBase { default(v) { return new Builder(...) } }`), and the
  // call's runtime receiver may be such a class. A class this lowering never
  // registered (a deferred declaration) leaves the set open: no narrowing.
  const recvClass = receiver.type.className;
  for (const c of L.classes.values()) {
    if (c === declarer) continue;
    if (c.def.name !== recvClass && !isSubclassOf(L, c.def.name, recvClass)) continue;
    if (L.findMethodOn(c, method)?.declarer === c || findGenericMethodOn(L, c, method)?.declarer === c) return result;
  }
  for (const [name, sym] of L.deferredClassByName) {
    if (L.classes.has(name)) continue;
    const d = L.checker.valueDeclarationOf(sym);
    if (d === undefined || !(ts.isClassDeclaration(d) || ts.isClassExpression(d))) return result;
    const declaresIt = d.members.some((x) => {
      const nm = (x as unknown as { name?: ts.Node }).name;
      return nm !== undefined && ts.isIdentifier(nm) && nm.text === method;
    });
    if (declaresIt && deferredExtends(L, d, recvClass)) return result;
  }
  return { kind: "downcast", value: result, type: receiver.type, loc: result.loc };
}

/** Does the class declaration `d` extend (through its heritage) the class
 * the IR names `target`? Unresolvable heritage answers true (open). */
function deferredExtends(L: Lowerer, d: ts.ClassLikeDeclaration, target: string): boolean {
  const seen = new Set<ts.Node>();
  let c: ts.ClassLikeDeclaration | undefined = d;
  while (c !== undefined && !seen.has(c)) {
    seen.add(c);
    if (L.classNamer(c) === target) return true;
    const ext = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (ext === undefined) return false;
    let sym: ts.Symbol | undefined;
    try {
      sym = L.checker.getSymbolAtLocation(ext.expression);
      if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = L.checker.getAliasedSymbol(sym);
    } catch {
      return true;
    }
    const nd = sym !== undefined ? L.checker.valueDeclarationOf(sym) : undefined;
    if (nd === undefined) return true;
    c = ts.isClassDeclaration(nd) || ts.isClassExpression(nd) ? nd : undefined;
    if (c === undefined) return true;
  }
  return false;
}

function returnsOnlyThis(body: ts.Block): boolean {
  const last = body.statements[body.statements.length - 1];
  if (last === undefined || !ts.isReturnStatement(last)) return false;
  let ok = true;
  const visit = (n: ts.Node): void => {
    if (!ok) return;
    if (ts.isFunctionLike(n)) return; // a nested function's returns are its own
    if (ts.isReturnStatement(n)) {
      let e = n.expression;
      while (e !== undefined && ts.isParenthesizedExpression(e)) e = e.expression;
      if (e === undefined || e.kind !== ts.SyntaxKind.ThisKeyword) ok = false;
      return;
    }
    ts.forEachChild(n, visit);
  };
  for (const st of body.statements) visit(st);
  return ok;
}
