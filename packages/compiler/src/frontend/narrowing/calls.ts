/* What a call or `new` may run (design §5.1 "Calls"): a program function by
 * symbol, a method by name, any escaped function through a value, and the
 * library's code, which runs the program's code only through what it is
 * given. The library is described by a table of what its functions do with
 * their arguments; anything not in it may call back everything. */
import * as ts from "../ts7/adapter.js";
import { type Cx, isClassLike, skipOuter } from "./context.js";
import { ALL, ESCAPED, type Effect, TO_PRIMITIVE } from "./effect.js";
import type { ProgramIndex } from "./program.js";
import { memberName } from "./refs.js";

/** What a library function does beyond returning a value:
 * - `convert`: converts non-primitive arguments (ToPrimitive);
 * - `cb`: calls its function arguments now;
 * - `iterate`: iterates its first argument;
 * - `elements`: writes the receiver array's elements or `length`;
 * - `size`: changes the receiver collection's `size`;
 * - `lastIndex`: writes a RegExp's `lastIndex`;
 * - `getters`: reads every property of its object arguments;
 * - `members`: writes members of any name of its first argument;
 * - `toJSON`: calls `toJSON` methods;
 * - `then`: reads `then` of its argument;
 * - `cause`: reads `cause` of its second argument;
 * - `escape`: calls the receiver function through a value;
 * - `all`: anything. */
type Behavior =
  | "convert" | "cb" | "iterate" | "elements" | "size" | "lastIndex" | "getters" | "members" | "toJSON" | "then"
  | "cause" | "escape" | "all";

const T: Behavior[] = ["convert"];
const NONE: Behavior[] = [];
const CB: Behavior[] = ["cb"];

/** Methods of arrays, by name. */
const ARRAY: Record<string, Behavior[]> = {
  at: NONE, entries: NONE, flat: NONE, includes: NONE, indexOf: NONE, keys: NONE, lastIndexOf: NONE,
  slice: NONE, toReversed: NONE, toSpliced: NONE, values: NONE, with: NONE,
  every: CB, filter: CB, find: CB, findIndex: CB, findLast: CB, findLastIndex: CB,
  flatMap: CB, forEach: CB, map: CB, reduce: CB, reduceRight: CB, some: CB,
  join: T, toString: T, toSorted: ["cb", "convert"],
  concat: ["getters"],
  copyWithin: ["elements"], fill: ["elements"], pop: ["elements"], push: ["elements"], reverse: ["elements"],
  shift: ["elements"], splice: ["elements"], unshift: ["elements"], sort: ["elements", "cb", "convert"],
};
const MAP: Record<string, Behavior[]> = {
  get: NONE, has: NONE, keys: NONE, values: NONE, entries: NONE, forEach: CB,
  set: ["size"], delete: ["size"], clear: ["size"], add: ["size"],
};
const REGEXP: Record<string, Behavior[]> = { test: ["lastIndex", "convert"], exec: ["lastIndex", "convert"], toString: NONE };
const STRING: Record<string, Behavior[]> = {
  replace: ["cb", "lastIndex", "convert"], replaceAll: ["cb", "lastIndex", "convert"], match: ["lastIndex", "convert"],
  matchAll: ["lastIndex", "convert"], search: ["lastIndex", "convert"], split: ["lastIndex", "convert"],
};
const FUNCTION: Record<string, Behavior[]> = { call: ["escape"], apply: ["escape"], bind: NONE, toString: NONE };

/** Functions of the library's namespace objects and free functions, by
 * `Owner.name` (free functions by name alone). */
const STATIC: Record<string, Behavior[]> = {
  "Array.isArray": NONE, "Array.of": NONE, "Array.from": ["iterate", "cb"],
  "Object.keys": NONE, "Object.getOwnPropertyNames": NONE, "Object.freeze": NONE, "Object.isFrozen": NONE,
  "Object.seal": NONE, "Object.isSealed": NONE, "Object.preventExtensions": NONE, "Object.is": NONE,
  "Object.create": NONE, "Object.getPrototypeOf": NONE, "Object.hasOwn": ["convert"],
  "Object.values": ["getters"], "Object.entries": ["getters"], "Object.fromEntries": ["iterate"],
  "Object.assign": ["getters", "members"], "Object.setPrototypeOf": ["members"],
  "JSON.parse": ["convert", "cb"], "JSON.stringify": ["getters", "toJSON", "convert", "cb"],
  "Promise.resolve": ["then"], "Promise.reject": NONE,
  "Number.isInteger": NONE, "Number.isFinite": NONE, "Number.isNaN": NONE, "Number.isSafeInteger": NONE,
  "Number.parseFloat": T, "Number.parseInt": T, "String.fromCharCode": T, "String.fromCodePoint": T, "String.raw": T,
  "Symbol.for": T, "Symbol.keyFor": NONE, "Date.now": NONE, "Date.UTC": T, "Date.parse": T,
  "BigInt.asIntN": T, "BigInt.asUintN": T,
  "performance.now": NONE, "process.exit": T, "process.hrtime": NONE, "process.cwd": NONE, "process.uptime": NONE,
  "process.memoryUsage": NONE,
  "process.stdout.write": T, "process.stderr.write": T,
  parseInt: T, parseFloat: T, isNaN: T, isFinite: T, Number: T, String: T, Boolean: NONE, BigInt: T, Symbol: T,
  encodeURIComponent: T, decodeURIComponent: T, encodeURI: T, decodeURI: T, escape: T, unescape: T,
  atob: T, btoa: T, structuredClone: ["getters"], fetch: T,
};
/** Every function of these namespaces converts its arguments and nothing more. */
const CONVERTING_NAMESPACES = new Set(["Math", "console"]);

/** Library classes `new` may construct, by what the constructor does. */
const NEW: Record<string, Behavior[]> = {
  Map: ["iterate"], Set: ["iterate"], WeakMap: ["iterate"], WeakSet: ["iterate"], Array: NONE, Object: NONE,
  Date: T, RegExp: T, URL: T, URLSearchParams: T, Promise: CB, WeakRef: NONE, ArrayBuffer: T, DataView: NONE,
  Error: ["convert", "cause"], TypeError: ["convert", "cause"], RangeError: ["convert", "cause"],
  SyntaxError: ["convert", "cause"], ReferenceError: ["convert", "cause"], EvalError: ["convert", "cause"],
  URIError: ["convert", "cause"], AggregateError: ["iterate", "convert", "cause"],
  TextEncoder: NONE, TextDecoder: T, AbortController: NONE,
  Int8Array: ["iterate"], Uint8Array: ["iterate"], Uint8ClampedArray: ["iterate"], Int16Array: ["iterate"],
  Uint16Array: ["iterate"], Int32Array: ["iterate"], Uint32Array: ["iterate"], Float32Array: ["iterate"],
  Float64Array: ["iterate"], BigInt64Array: ["iterate"], BigUint64Array: ["iterate"],
};

/** Library classes whose iteration runs only the library's code. */
const SAFE_ITERABLES = new Set([
  "Map", "Set", "ReadonlyMap", "ReadonlySet", "MapIterator", "SetIterator", "ArrayIterator", "StringIterator",
  "RegExpStringIterator", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array",
  "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "String",
]);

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
    if (ts.isIdentifier(callee)) {
      const s = this.cx.symbolAt(callee);
      if (s !== undefined && this.cx.isLibrary(s)) {
        this.library(STATIC[s.name], null, args, e);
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
    const s = ts.isIdentifier(c) ? this.cx.symbolAt(c) : ts.isPropertyAccessExpression(c) ? this.cx.symbolAt(c.name) : undefined;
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
      this.library(NEW[s.name], null, args, e);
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

  /** `o.m(…)`: the program's methods named m, the library's method, or both. */
  private methodCall(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression, args: ts.Expression[], e: Effect): void {
    const name = memberName(callee);
    const recvType = this.cx.checker.getTypeAtLocation(callee.expression);
    const s = ts.isPropertyAccessExpression(callee)
      ? this.cx.symbolAt(callee.name)
      : name === null
        ? undefined
        : this.cx.checker.getPropertyOfType(recvType, name);
    if (this.cx.dynamicType(recvType)) {
      e.targets.push(ALL);
      return;
    }
    // A namespace import's function: the function itself.
    if (ts.isPropertyAccessExpression(callee) && s !== undefined && ts.isIdentifier(callee.expression)) {
      const owner = this.cx.symbolAt(callee.expression);
      if (owner !== undefined && (owner.flags & ts.SymbolFlags.ValueModule) !== 0 && !this.cx.isLibrary(owner)) {
        this.callValue(callee, e);
        return;
      }
    }
    const decls = s === undefined ? [] : this.cx.declarations(s);
    const lib = decls.some((d) => d.getSourceFile().isDeclarationFile);
    const user = decls.length === 0 || decls.some((d) => !d.getSourceFile().isDeclarationFile);
    if (user) {
      e.targets.push(name === null ? { kind: "anyMethod" } : { kind: "method", name });
      // The program's functions stored under this name are its methods of
      // that name, plus any escaped one when a store the analysis could not
      // follow put a function there (looseNames: a field's or parameter
      // property's value, `o.m = f`). A member that is not a method
      // declaration — an interface's member, an array or tuple element, an
      // index signature — may also hold a function stored through a path
      // that spells no name (`[w]`, `o[k] = w`, a library copy): any
      // escaped function.
      if (decls.length === 0 || !decls.every((d) => ts.isMethodDeclaration(d))) e.targets.push(ESCAPED);
    }
    if (!lib) return;
    if (name === null) {
      e.targets.push(ALL);
      return;
    }
    this.library(this.libraryMethod(callee, recvType, name), callee.expression, args, e);
  }

  /** The table entry for a library method: by its receiver's library
   * class, or `Owner.name` for a namespace object's function. */
  private libraryMethod(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression, recv: ts.Type, name: string): Behavior[] | undefined {
    const owner = ownerPath(skipOuter(callee.expression));
    if (owner !== null) {
      const rootSym = this.cx.symbolAt(rootOf(skipOuter(callee.expression)));
      if (rootSym !== undefined && this.cx.isLibrary(rootSym)) {
        if (CONVERTING_NAMESPACES.has(owner)) return owner === "console" ? ["convert", "getters"] : T;
        const entry = STATIC[`${owner}.${name}`];
        if (entry !== undefined) return entry;
      }
    }
    if (this.cx.primitiveType(recv)) {
      if ((recv.flags & (ts.TypeFlags.StringLike)) !== 0) return STRING[name] ?? T;
      return T;
    }
    if (this.ix.builtinSubclass) return undefined;
    const cls = this.cx.libraryClassName(recv);
    if (cls === "Array" || cls === "ReadonlyArray") return ARRAY[name];
    if (cls === "Map" || cls === "Set" || cls === "WeakMap" || cls === "WeakSet" || cls === "ReadonlyMap" || cls === "ReadonlySet") return MAP[name];
    if (cls === "RegExp") return REGEXP[name];
    if (cls === "Date") return T;
    if (cls === "Promise") return name === "then" || name === "catch" || name === "finally" ? NONE : undefined;
    if (cls === "Function" || cls === "CallableFunction" || cls === "NewableFunction" || this.cx.checker.getCallSignatures(recv).length > 0) {
      return FUNCTION[name];
    }
    return undefined;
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

function rootOf(e: ts.Node): ts.Node {
  while (ts.isPropertyAccessExpression(e)) e = skipOuter(e.expression);
  return e;
}

