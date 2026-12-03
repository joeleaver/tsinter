/* What a call or `new` may run (design §5.1 "Calls"): a program function by
 * symbol, a method by name, any escaped function through a value, and the
 * library's code, which runs the program's code only through what it is
 * given. The library is described by a table of what its functions do with
 * their arguments (library.ts); anything not in it may call back
 * everything.
 *
 * A member call `o.m()` runs whatever function stands behind m in the
 * object o is at run time. Static types are trusted (a lying cast is a
 * run-time fence), but they are structural: a value of type M is any object
 * with M's members, the program's or the library's. So, for each part of
 * o's type: a primitive's m is its wrapper's method; an object's m is any
 * function the program stored under the name m (the `method` target:
 * program.ts records those stores, and the names a store it cannot follow
 * may have filled), or any library function under m on a library object
 * that may be a value of that part (library-types.ts). An `any` receiver,
 * or a key the program does not spell, may run anything. */
import * as ts from "../ts7/adapter.js";
import { type Cx, isClassLike, skipOuter } from "./context.js";
import { ALL, ESCAPED, type Effect, TO_PRIMITIVE } from "./effect.js";
import type { ProgramIndex } from "./program.js";
import { type Behavior, construction, namespaceFunction, primitiveMethod, SAFE_ITERABLES, staticFunction } from "./library.js";
import { memberName, memberSymbol } from "./refs.js";

export class Calls {
  constructor(private readonly ix: ProgramIndex) {}

  private get cx(): Cx {
    return this.ix.cx;
  }

  /** What iterating a value of this type runs: nothing of the program's for
   * arrays, strings and the library's collections; anything otherwise (a
   * generator resumes, an iterator is the program's). */
  iteration(t: ts.Type, e: Effect): void {
    if (!this.safeIterable(t, 0)) e.targets.push(ALL);
  }

  private safeIterable(t: ts.Type, depth: number): boolean {
    if (this.ix.builtinSubclass || depth > 4) return false;
    if (t.isUnionType()) return t.getTypes().every((u) => this.safeIterable(u, depth + 1));
    if ((t.flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral)) !== 0) return true;
    if (this.cx.checker.isArrayType(t) || this.cx.checker.isTupleType(t)) return true;
    const name = this.cx.libraryClassName(t);
    return name !== null && SAFE_ITERABLES.has(name);
  }

  /** What a call runs (the callee's own evaluation is not included). */
  call(call: ts.CallExpression | ts.TaggedTemplateExpression | ts.Decorator, e: Effect): void {
    if (ts.isDecorator(call)) {
      e.targets.push(ALL);
      return;
    }
    const callee = skipOuter(ts.isCallExpression(call) ? call.expression : call.tag);
    const args = ts.isCallExpression(call) ? [...call.arguments] : [];
    if (callee.kind === ts.SyntaxKind.ImportKeyword) {
      e.targets.push(ALL);
      return;
    }
    if (callee.kind === ts.SyntaxKind.SuperKeyword) {
      this.superCall(callee, e);
      return;
    }
    if (ts.isTaggedTemplateExpression(call)) {
      // The tag gets the substitutions unconverted.
      this.callValue(callee, e);
      return;
    }
    if (ts.isFunctionExpression(callee) || ts.isArrowFunction(callee)) {
      // Called where it is written (`(() => put())()`): that unit runs.
      this.callValue(callee, e);
      return;
    }
    if (ts.isIdentifier(callee)) {
      const s = this.cx.symbolAt(callee);
      if (s !== undefined && this.cx.isLibrary(s)) {
        this.library(staticFunction(s.name), null, args, e);
        return;
      }
      this.callValue(callee, e);
      return;
    }
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
      this.methodCall(callee, args, e);
      return;
    }
    e.targets.push(ESCAPED);
  }

  /** A call of a value: a program function the name always holds, or any
   * escaped function. */
  private callValue(callee: ts.Node, e: Effect): void {
    const c = skipOuter(callee);
    if (ts.isFunctionExpression(c) || ts.isArrowFunction(c)) {
      const u = this.ix.units.ofFunction(c);
      if (u !== undefined) {
        if (c.asteriskToken === undefined) e.targets.push({ kind: "unit", unit: u });
        return;
      }
    }
    const s = ts.isIdentifier(c) ? this.cx.symbolAt(c) : ts.isPropertyAccessExpression(c) || ts.isElementAccessExpression(c) ? memberSymbol(this.cx, c) : undefined;
    // A library function called through a value (`Array.prototype.includes
    // .call(o, x)`) runs on whatever receiver and arguments it is given:
    // the program's getters, conversions and callbacks among them.
    if (s !== undefined && this.cx.isLibrary(s)) {
      e.targets.push(ALL);
      return;
    }
    const u = s === undefined ? undefined : this.ix.functionOf(s);
    if (u !== undefined) {
      // A generator's body runs when it is iterated, not when it is called.
      if ((u.node as ts.FunctionLikeDeclaration).asteriskToken === undefined) e.targets.push({ kind: "unit", unit: u });
      return;
    }
    e.targets.push(ESCAPED);
  }

  /** `super(…)`: the base class' construction. */
  private superCall(at: ts.Node, e: Effect): void {
    let cls: ts.Node | undefined = at.parent;
    while (cls !== undefined && !isClassLike(cls)) cls = cls.parent;
    if (cls === undefined) {
      e.targets.push(ALL);
      return;
    }
    this.baseConstruct(cls as ts.ClassLikeDeclaration, e, [...(at.parent as ts.CallExpression).arguments]);
  }

  /** A derived class' construction of its base (an implicit constructor
   * passes its arguments on unconverted). */
  baseConstruct(cls: ts.ClassLikeDeclaration, e: Effect, args: ts.Expression[] = []): void {
    const ext = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (ext !== undefined) this.construct(ext.expression, args, e);
  }

  /** `new C(…)`. */
  newExpr(n: ts.NewExpression, e: Effect): void {
    this.construct(n.expression, [...(n.arguments ?? [])], e);
  }

  private construct(classExpr: ts.Expression, args: ts.Expression[], e: Effect): void {
    const c = skipOuter(classExpr);
    const s = ts.isIdentifier(c) ? this.cx.symbolAt(c) : ts.isPropertyAccessExpression(c) ? this.cx.symbolAt(c.name) : undefined;
    if (s !== undefined && this.cx.isLibrary(s)) {
      this.library(construction(s.name), null, args, e);
      return;
    }
    const cls = s === undefined ? undefined : this.classOf(s);
    if (cls !== undefined) {
      const u = this.ix.units.construct(cls);
      if (u !== undefined) {
        e.targets.push({ kind: "unit", unit: u });
        return;
      }
    }
    const fn = s === undefined ? undefined : this.ix.functionOf(s);
    if (fn !== undefined) {
      e.targets.push({ kind: "unit", unit: fn });
      return;
    }
    e.targets.push({ kind: "construct" }, ESCAPED);
  }

  /** The class a symbol always names: a class declaration, or a `const`
   * initialized with a class expression. */
  classOf(s: ts.Symbol): ts.ClassLikeDeclaration | undefined {
    const decls = this.cx.declarations(s);
    const cls = decls.filter((d) => ts.isClassDeclaration(d));
    if (cls.length === 1) return cls[0] as ts.ClassDeclaration;
    if (decls.length === 1) {
      const d = decls[0]!;
      if (ts.isVariableDeclaration(d) && d.initializer !== undefined && (d.parent.flags & ts.NodeFlags.Const) !== 0) {
        const init = skipOuter(d.initializer);
        if (ts.isClassExpression(init)) return init;
      }
    }
    return undefined;
  }

  /** `o.m(…)`: what may stand behind m on o (see the file's comment). */
  private methodCall(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression, args: ts.Expression[], e: Effect): void {
    const cx = this.cx;
    const name = memberName(callee);
    const recv = skipOuter(callee.expression);
    const recvType = cx.checker.getTypeAtLocation(callee.expression);
    if (cx.dynamicType(recvType)) {
      e.targets.push(ALL);
      return;
    }
    // A namespace import's function: the function itself.
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(recv)) {
      const owner = cx.symbolAt(recv);
      if (owner !== undefined && (owner.flags & ts.SymbolFlags.ValueModule) !== 0 && !cx.isLibrary(owner)) {
        this.callValue(callee, e);
        return;
      }
    }
    // One of the library's own objects, by the path the program spells
    // (`Math.max`, `process.stdout.write`): the program never writes them.
    const path = this.libraryPath(recv);
    if (path !== null && name !== null) {
      const entry = namespaceFunction(path, name);
      if (entry !== undefined) {
        this.library(entry, callee.expression, args, e);
        return;
      }
    }
    const parts = recvType.isUnionType() ? recvType.getTypes() : [recvType];
    if (name === null) {
      // Any function stored under any name; any library function, unless
      // the receiver is an array, a tuple or a string and the key a number
      // (an element: a value the program stored) or a symbol (the library's
      // native iterator; a program subclass's override is a method).
      e.targets.push({ kind: "anyMethod" });
      const key = cx.checker.getTypeAtLocation((callee as ts.ElementAccessExpression).argumentExpression);
      const keyKinds = ts.TypeFlags.NumberLike | ts.TypeFlags.ESSymbolLike;
      const native = (key.flags & keyKinds) !== 0 && parts.every((p) => this.indexedValue(p));
      if (!native) e.targets.push(ALL);
      return;
    }
    const behaviors = new Set<Behavior[] | undefined>();
    let objects = false;
    let escaped = false;
    for (const p of parts) {
      if ((p.flags & NULLISH) !== 0) continue;
      if (cx.primitiveType(p)) {
        behaviors.add(primitiveMethod((p.flags & ts.TypeFlags.StringLike) !== 0, name));
        continue;
      }
      objects = true;
      const answer = this.ix.library.member(name, p);
      for (const b of answer.behaviors) behaviors.add(b);
      escaped ||= answer.escaped;
    }
    if (objects) e.targets.push({ kind: "method", name });
    if (escaped) e.targets.push(ESCAPED);
    for (const b of behaviors) this.library(b, callee.expression, args, e);
  }

  /** An array, a tuple or a string: indexed by number, its elements are
   * values (the `method` target of an index name reaches them). */
  private indexedValue(t: ts.Type): boolean {
    if ((t.flags & NULLISH) !== 0) return true;
    if ((t.flags & ts.TypeFlags.StringLike) !== 0) return true;
    return this.cx.checker.isArrayType(t) || this.cx.checker.isTupleType(t);
  }

  /** `Math`, `process.stdout`: the dotted path of a receiver that is one of
   * the library's own objects, reached through the library's names. */
  private libraryPath(e: ts.Node): string | null {
    const path = ownerPath(e);
    if (path === null) return null;
    const root = this.cx.symbolAt(rootOf(e));
    return root !== undefined && this.cx.isLibrary(root) && (root.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.ValueModule)) !== 0 ? path : null;
  }

  /** Apply a library function's behavior; undefined (not in the table,
   * `require` among them) means anything. */
  private library(behavior: Behavior[] | undefined, recv: ts.Expression | null, args: ts.Expression[], e: Effect): void {
    if (behavior === undefined || behavior.includes("all")) {
      e.targets.push(ALL);
      return;
    }
    const b = new Set(behavior);
    for (const a of args) {
      const v = skipOuter(ts.isSpreadElement(a) ? a.expression : a);
      if (ts.isSpreadElement(a)) this.iteration(this.cx.checker.getTypeAtLocation(a.expression), e);
      const t = this.cx.checker.getTypeAtLocation(v);
      if (this.cx.inertValueType(t)) continue;
      if (this.ix.mayBeFunction(v) && !this.objectOnly(t)) {
        if (!b.has("cb")) {
          // A function the table does not expect to call: the library may
          // still call it (a getter it reads, a callback it stores).
          if (!b.has("getters") && !b.has("convert")) e.targets.push(ALL);
          else e.targets.push(ESCAPED);
          continue;
        }
        this.callbackTarget(v, e);
        continue;
      }
      if (b.has("convert")) e.targets.push(TO_PRIMITIVE);
      if (b.has("getters")) e.targets.push({ kind: "getter", name: null });
      if (b.has("toJSON")) e.targets.push({ kind: "method", name: "toJSON" });
      if (b.has("then")) e.targets.push({ kind: "getter", name: "then" });
    }
    if (b.has("iterate") && args.length > 0) this.iteration(this.cx.checker.getTypeAtLocation(args[0]!), e);
    if (b.has("cause") && args.length > 1) e.targets.push({ kind: "getter", name: "cause" });
    if (b.has("members")) e.anyMember = true;
    if (b.has("elements")) e.elements = true;
    if (b.has("size")) e.names.push("size");
    if (b.has("lastIndex")) e.names.push("lastIndex");
    if (b.has("escape") && recv !== null) this.callValue(recv, e);
    // Array methods convert or compare the receiver's elements.
    if (recv !== null && b.has("convert") && !this.cx.inertValueType(this.cx.checker.getTypeAtLocation(recv))) {
      e.targets.push(TO_PRIMITIVE);
    }
  }

  /** A type that is certainly an object without call signatures. */
  private objectOnly(t: ts.Type): boolean {
    return (t.flags & ts.TypeFlags.Object) !== 0 && this.cx.checker.getCallSignatures(t).length === 0 && this.cx.checker.getPropertiesOfType(t).length > 0;
  }

  /** A function argument the library calls now. */
  private callbackTarget(arg: ts.Node, e: Effect): void {
    const v = skipOuter(arg);
    if (ts.isFunctionExpression(v) || ts.isArrowFunction(v)) {
      const u = this.ix.units.ofFunction(v);
      if (u !== undefined && v.asteriskToken === undefined) e.targets.push({ kind: "unit", unit: u });
      return;
    }
    const s = ts.isIdentifier(v) ? this.cx.symbolAt(v) : undefined;
    if (s !== undefined && this.cx.isLibrary(s)) {
      e.targets.push(ALL);
      return;
    }
    this.callValue(v, e);
  }
}

/** `Math`, `process.stdout`: the dotted path of a namespace-like receiver. */
function ownerPath(e: ts.Node): string | null {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) {
    const base = ownerPath(skipOuter(e.expression));
    return base === null ? null : `${base}.${e.name.text}`;
  }
  return null;
}

const NULLISH = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never;

function rootOf(e: ts.Node): ts.Node {
  while (ts.isPropertyAccessExpression(e)) e = skipOuter(e.expression);
  return e;
}

