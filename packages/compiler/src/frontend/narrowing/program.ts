/* What the whole program declares and does that a call may reach (design
 * §5.1 "Calls" and "Implicit calls"): the functions stored under each
 * property name, the accessors by name, which function values escape, and
 * the constructs that make the analysis give up on the whole program
 * (`with`, `eval`, `Function`, `Proxy`, accessors defined by reflection,
 * writes to the library's own objects). One preorder sweep of every file. */
import * as ts from "../ts7/adapter.js";
import { type Cx, isAwaitUsing, isClassLike, isCodeFunction, scopeOf, skipOuter } from "./context.js";
import { nameOf } from "./local.js";
import { literalKey, refOf, variableOf } from "./refs.js";
import type { Unit, Units } from "./units.js";

/** Library classes whose subclassing changes what the library's own array
 * and collection methods call (species constructors, overridden methods). */
const SPECIES_CLASSES = new Set([
  "Array", "Map", "Set", "WeakMap", "WeakSet", "Promise", "RegExp", "ArrayBuffer", "SharedArrayBuffer",
  "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array",
  "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array",
]);

/** Library globals whose use hides code or accessors from the analysis. */
const GIVE_UP_GLOBALS = new Set(["eval", "Function", "Proxy", "Reflect"]);
/** Library functions that define accessors, or read a property's accessor
 * function out of its object. */
const REFLECTIVE = new Set([
  "defineProperty", "defineProperties", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "create",
]);
/** Library functions that hand a function stored in an object back as a
 * value, without naming it: a call through that value reaches any function. */
const EXTRACTING = new Set(["values", "entries", "fromEntries", "getPrototypeOf"]);

export class ProgramIndex {
  /** Getters and setters by name; those with a computed name that may be a
   * string are under every name. */
  readonly getters = new Map<string, Unit[]>();
  readonly setters = new Map<string, Unit[]>();
  readonly anyNameGetters: Unit[] = [];
  readonly anyNameSetters: Unit[] = [];
  /** Getters whose name is a symbol (`Symbol.toPrimitive`): reached by
   * conversions and by reads under a key the program does not spell. */
  readonly symbolGetters: Unit[] = [];
  /** Functions declared or stored under a property name. */
  readonly methods = new Map<string, Unit[]>();
  /** Methods whose name is computed (well-known symbols among them:
   * `Symbol.toPrimitive`, `Symbol.iterator`, `Symbol.hasInstance`). */
  readonly computedMethods: Unit[] = [];
  /** Names that may hold a function the analysis did not see stored there:
   * a method call of such a name may reach any escaped function. */
  readonly looseNames = new Set<string>();
  /** Some function value is stored under a key the program does not spell. */
  dynamicFunctionStores = false;
  /** A library function is used as a value: a call through a value may be
   * library code, which may call back anything. */
  libraryFunctionValues = false;
  /** Functions stored in objects come back as values without their names
   * (`Object.values`, `Reflect`): every function counts as escaped. */
  extracting = false;
  /** Why the whole program is beyond the analysis, or null. */
  giveUp: string | null = null;
  /** A library class whose species matters is subclassed, or `constructor`
   * is written: the library's array and collection methods may run code of
   * the program. */
  builtinSubclass = false;
  /** Member names written outside a constructor (an aliased condition on a
   * readonly member of this name may be stale). */
  readonly writtenOutsideCtor = new Set<string>();
  /** A member of a name the program does not spell is written somewhere. */
  dynamicMemberWrites = false;
  /** A module may be evaluated while the program runs (`import()`,
   * `require`): a file's top level counts as resumable. */
  dynamicModules = false;
  /** Variables written anywhere other than their declaration (or declared
   * with `var`). */
  readonly reassigned = new Set<number>();
  /** Functions that use `arguments` (whose parameters it may write). */
  readonly usesArguments = new Set<ts.Node>();
  /** Member paths read in a `const` initializer: a condition aliased
   * there (`const ok = o.s !== null`) narrows them where `ok` is tested,
   * however long after (design §5.1, the aliased-condition reference). */
  readonly aliasedKeys = new Set<string>();

  constructor(
    readonly cx: Cx,
    readonly units: Units,
  ) {
    const methodValueReads = new Set<string>();
    for (const sf of cx.files) {
      ts.walkPreorder(sf, (n) => {
        if (this.giveUp !== null) return "stop";
        if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return "skip";
        if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return "skip";
        this.visit(n, methodValueReads);
        return undefined;
      });
      if (this.giveUp !== null) return;
    }
    // A method read as a value (`const f = o.m`) escapes.
    for (const name of methodValueReads) for (const u of this.methods.get(name) ?? []) u.escaped = true;
    if (this.extracting) for (const u of units.all) if (u.kind === "function") u.escaped = true;
    // A file whose evaluation can be entered again while the program runs.
    for (const u of units.all) {
      if (u.kind === "file" && (this.dynamicModules || hasTopLevelAwait(u.node as ts.SourceFile))) u.resumable = true;
    }
  }

  private visit(n: ts.Node, methodValueReads: Set<string>): void {
    switch (n.kind) {
      case ts.SyntaxKind.WithStatement:
        this.giveUp = "a `with` statement";
        return;
      case ts.SyntaxKind.ModuleDeclaration:
        if ((n as ts.ModuleDeclaration).body !== undefined && !isAmbient(n)) this.giveUp = "a namespace with code";
        return;
      case ts.SyntaxKind.ImportEqualsDeclaration:
        if (ts.isExternalModuleReference((n as ts.ImportEqualsDeclaration).moduleReference)) this.dynamicModules = true;
        return;
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) this.dynamicModules = true;
    if (ts.isIdentifier(n)) {
      this.identifier(n);
      return;
    }
    if (isCodeFunction(n)) {
      this.declareFunction(n);
      return;
    }
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      this.declareClass(n);
      return;
    }
    if (ts.isPropertyAssignment(n)) {
      this.store(propertyNameText(n.name as ts.PropertyName), n.initializer);
      return;
    }
    if (ts.isShorthandPropertyAssignment(n)) {
      this.store((n.name as ts.Identifier).text, n.name as ts.Identifier);
      return;
    }
    if (ts.isPropertyDeclaration(n)) {
      this.fieldStore(n);
      return;
    }
    if (ts.isParameter(n)) {
      this.parameterPropertyStore(n);
      return;
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      this.memberUse(n, methodValueReads);
      return;
    }
    if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      // `const { m } = o` reads o.m as a value.
      const key: ts.Node | undefined = n.propertyName ?? n.name;
      const name = key !== undefined && (ts.isIdentifier(key) || ts.isStringLiteral(key) || ts.isNumericLiteral(key)) ? key.text : null;
      if (n.dotDotDotToken !== undefined || name === null) this.extracting = true;
      else methodValueReads.add(name);
      return;
    }
    if (ts.isVariableDeclarationList(n)) {
      if ((n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0) {
        for (const d of n.declarations) this.markAll(d.name);
      }
      if ((n.flags & ts.NodeFlags.Const) !== 0) {
        for (const d of n.declarations) if (d.initializer !== undefined) this.aliasable(d.initializer);
      }
      return;
    }
    if (ts.isBinaryExpression(n) && isAssignmentOperator(n.operatorToken.kind)) {
      this.assignmentTarget(n.left, n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? n.right : null, n);
      return;
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && isUpdate(n.operator)) {
      this.assignmentTarget(n.operand, null, n);
      return;
    }
    if (ts.isForInStatement(n) || ts.isForOfStatement(n)) {
      if (!ts.isVariableDeclarationList(n.initializer)) this.assignmentTarget(n.initializer, null, n);
      return;
    }
    if (ts.isDeleteExpression(n)) {
      this.assignmentTarget(n.expression, null, n);
      return;
    }
    if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier !== undefined)) return;
  }

  /** A name: give-up globals, `arguments`, a library function or a
   * program function used as a value. */
  private identifier(id: ts.Identifier): void {
    const cx = this.cx;
    if (isDeclarationName(id)) return;
    if (id.text === "arguments") {
      const fn = scopeOf(id);
      if (isCodeFunction(fn) && !ts.isArrowFunction(fn)) this.usesArguments.add(fn);
      else this.giveUp = "`arguments` outside a function";
      return;
    }
    const s = cx.symbolAt(id);
    if (s === undefined) return;
    if (cx.isLibrary(s)) {
      if (GIVE_UP_GLOBALS.has(s.name) && (s.name !== "eval" || !isPropertyName(id))) {
        this.giveUp = `the program uses \`${s.name}\``;
        return;
      }
      if (isValueUse(id) && (s.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Method)) !== 0) this.libraryFunctionValues = true;
      return;
    }
    if (!isValueUse(id)) return;
    if (ts.isShorthandPropertyAssignment(id.parent)) return; // store() covers it
    const u = this.functionOf(s);
    if (u !== undefined) u.escaped = true;
  }

  /** The unit a symbol always names: a function declaration, or a `const`
   * initialized with a function. */
  functionOf(s: ts.Symbol): Unit | undefined {
    const decls = this.cx.declarations(s);
    const bodies = decls.filter((d) => isCodeFunction(d) && ts.isFunctionDeclaration(d));
    if (bodies.length === 1) return this.units.ofFunction(bodies[0]!);
    if (decls.length === 1) {
      const d = decls[0]!;
      if (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.initializer !== undefined) {
        const list = d.parent;
        if (ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0) {
          const init = skipOuter(d.initializer);
          if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return this.units.ofFunction(init);
        }
      }
    }
    return undefined;
  }

  private declareFunction(fn: ts.FunctionLikeDeclaration): void {
    const u = this.units.ofFunction(fn);
    if (u === undefined) return;
    if (ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) {
      const table = ts.isGetAccessorDeclaration(fn) ? this.getters : this.setters;
      const name = this.staticName(fn.name);
      if (name === undefined) {
        if (ts.isGetAccessorDeclaration(fn)) this.symbolGetters.push(u);
      } else if (name === null) (ts.isGetAccessorDeclaration(fn) ? this.anyNameGetters : this.anyNameSetters).push(u);
      else push(table, name, u);
      return;
    }
    if (ts.isMethodDeclaration(fn)) {
      const name = this.staticName(fn.name);
      if (name === null || name === undefined) this.computedMethods.push(u);
      else push(this.methods, name, u);
      return;
    }
    if (ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) {
      // Where the value goes: called at once, bound to a `const` (its uses
      // decide), stored under a name (a method), or anywhere else (escaped).
      const { node: outer, parent } = climb(fn);
      if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === outer) return;
      if (ts.isVariableDeclaration(parent) && parent.initializer === outer && this.functionOfDecl(parent) === u) return;
      if (ts.isPropertyAssignment(parent) && parent.initializer === outer) return; // store()
      if (ts.isPropertyDeclaration(parent) && parent.initializer === outer) {
        const name = this.staticName(parent.name);
        if (name === null || name === undefined) this.computedMethods.push(u);
        else push(this.methods, name, u);
        return;
      }
      if (ts.isBinaryExpression(parent) && parent.right === outer && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const t = skipOuter(parent.left);
        if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) {
          const name = ts.isPropertyAccessExpression(t) ? t.name.text : literalKey(t.argumentExpression);
          if (name !== null) {
            push(this.methods, name, u);
            return;
          }
        }
      }
      u.escaped = true;
    }
  }

  private functionOfDecl(d: ts.VariableDeclaration): Unit | undefined {
    const s = ts.isIdentifier(d.name) ? this.cx.symbolAt(d.name) : undefined;
    return s === undefined ? undefined : this.functionOf(s);
  }

  private declareClass(cls: ts.ClassLikeDeclaration): void {
    for (const h of cls.heritageClauses ?? []) {
      if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const t of h.types) {
        const e = skipOuter(t.expression);
        const s = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? this.cx.symbolAt(ts.isIdentifier(e) ? e : e.name) : undefined;
        if (s === undefined) this.builtinSubclass = true;
        else if (this.cx.isLibrary(s) && SPECIES_CLASSES.has(s.name)) this.builtinSubclass = true;
      }
    }
    // A class value used other than through `new`/`extends`/static calls
    // reaches its constructor through `new` on a value: counted by the
    // construct target, which reaches every construction.
  }

  /** A property name's text; null when computed from a value that may be a
   * string; undefined when it is certainly a symbol (no string name). */
  staticName(name: ts.PropertyName | undefined): string | null | undefined {
    if (name === undefined) return null;
    if (ts.isComputedPropertyName(name)) {
      const lit = literalKey(name.expression);
      if (lit !== null) return lit;
      const t = this.cx.checker.getTypeAtLocation(name.expression);
      if ((t.flags & (ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol)) !== 0) return undefined;
      return null;
    }
    return propertyNameText(name);
  }

  /** A value stored under a property name in an object literal. */
  private store(name: string | null, value: ts.Expression): void {
    const v = skipOuter(value);
    if (ts.isFunctionExpression(v) || ts.isArrowFunction(v)) {
      const u = this.units.ofFunction(v);
      if (u !== undefined) {
        if (name === null) {
          this.computedMethods.push(u);
          u.escaped = true;
        } else push(this.methods, name, u);
      }
      return;
    }
    if (!this.mayBeFunction(v)) return;
    if (name === null) this.dynamicFunctionStores = true;
    else this.looseNames.add(name);
  }

  /** A class field's initializer is stored under the field's name when the
   * object is built (a function expression there is declared by
   * declareFunction): a field may hold a function under the name of a
   * method another class declares (`class S extends M { m = w; }`). */
  private fieldStore(n: ts.PropertyDeclaration): void {
    if (n.initializer === undefined) return;
    const v = skipOuter(n.initializer);
    if (ts.isFunctionExpression(v) || ts.isArrowFunction(v) || !this.mayBeFunction(v)) return;
    const name = this.staticName(n.name);
    if (name === null) this.dynamicFunctionStores = true;
    else if (name !== undefined) this.looseNames.add(name);
  }

  /** A parameter property (`constructor(public m: () => void)`) stores its
   * argument under its name: whatever function the caller passed. */
  private parameterPropertyStore(p: ts.ParameterDeclaration): void {
    if (!ts.isConstructorDeclaration(p.parent) || !ts.isIdentifier(p.name)) return;
    const property = ts.ModifierFlags.Public | ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly | ts.ModifierFlags.Override;
    if ((ts.getCombinedModifierFlags(p) & property) === 0) return;
    if (this.mayBeFunction(p)) this.looseNames.add(p.name.text);
  }

  /** `o.m` / `o[k]`: a method read as a value, or a write of a member. */
  private memberUse(n: ts.PropertyAccessExpression | ts.ElementAccessExpression, methodValueReads: Set<string>): void {
    const name = ts.isPropertyAccessExpression(n) ? n.name.text : literalKey(n.argumentExpression);
    // Writes to the library's own objects (`Array.prototype.x = …`).
    if (isWriteTarget(n)) {
      const root = rootIdentifier(n.expression);
      if (root !== null) {
        const s = this.cx.symbolAt(root);
        if (s !== undefined && this.cx.isLibrary(s) && (s.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Function | ts.SymbolFlags.Class)) !== 0) {
          if (!(ts.isIdentifier(root) && (root.text === "module" || root.text === "exports"))) {
            this.giveUp = `a write to the library's \`${root.text}\``;
            return;
          }
        }
      }
      return;
    }
    if (isCalleePosition(n)) {
      if (name !== null && REFLECTIVE.has(name) && this.isLibraryMember(n)) this.reflective(n);
      if (name !== null && EXTRACTING.has(name) && this.isLibraryMember(n)) this.extracting = true;
      return;
    }
    if (name !== null && (REFLECTIVE.has(name) || EXTRACTING.has(name)) && this.isLibraryMember(n)) {
      // The reflective function itself as a value: anything may call it.
      this.giveUp = `the library's \`${name}\` used as a value`;
      return;
    }
    if (ts.isPropertyAccessExpression(n) && this.isLibraryMember(n)) {
      const s = this.cx.symbolAt(n.name);
      if (s !== undefined && (s.flags & (ts.SymbolFlags.Method | ts.SymbolFlags.Function)) !== 0 && isValueUse(n)) {
        this.libraryFunctionValues = true;
      }
      return;
    }
    if (!this.mayBeFunction(n)) return;
    if (name !== null) methodValueReads.add(name);
    else this.extracting = true;
  }

  private isLibraryMember(n: ts.PropertyAccessExpression | ts.ElementAccessExpression): boolean {
    if (!ts.isPropertyAccessExpression(n)) return false;
    const s = this.cx.symbolAt(n.name);
    return s !== undefined && this.cx.isLibrary(s);
  }

  /** `Object.defineProperty(o, "k", { value })` writes a member; with `get`
   * or `set`, or a key or descriptor the program does not spell, it defines
   * accessors the analysis cannot name. */
  private reflective(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression): void {
    const { parent: call } = climb(callee);
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
    if (name === "defineProperty" && ts.isCallExpression(call) && call.arguments.length >= 3) {
      const key = literalKey(call.arguments[1]!);
      const desc = skipOuter(call.arguments[2]!);
      if (key !== null && ts.isObjectLiteralExpression(desc)) {
        const plain = desc.properties.every(
          (p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && !["get", "set"].includes(p.name.text),
        );
        if (plain) {
          this.writtenOutsideCtor.add(key);
          const value = desc.properties.find((p) => {
            const pn = nameOf(p);
            return pn !== undefined && ts.isIdentifier(pn) && pn.text === "value";
          });
          if (value !== undefined && ts.isPropertyAssignment(value)) this.store(key, value.initializer);
          return;
        }
      }
    }
    if (name === "create" && ts.isCallExpression(call) && call.arguments.length < 2) return; // Object.create(proto)
    this.giveUp = `\`${name}\` with accessors or keys the program does not spell`;
  }

  /** Record a write's target: reassigned variables, member names written
   * outside constructors, dynamic member writes, function values stored. */
  private assignmentTarget(target: ts.Node, value: ts.Expression | null, at: ts.Node): void {
    const t = skipOuter(target);
    if (ts.isIdentifier(t)) {
      const v = variableOf(this.cx, t);
      if (v !== null) this.reassigned.add(v);
      return;
    }
    if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) {
      const name = ts.isPropertyAccessExpression(t) ? t.name.text : literalKey(t.argumentExpression);
      if (name === null) {
        this.dynamicMemberWrites = true;
        if (value !== null && this.mayBeFunction(value)) this.dynamicFunctionStores = true;
        return;
      }
      if (name === "constructor") this.builtinSubclass = true;
      const u = this.units.of(at);
      if (u === undefined || u.kind !== "construct") this.writtenOutsideCtor.add(name);
      if (value !== null) {
        const v = skipOuter(value);
        if (!ts.isFunctionExpression(v) && !ts.isArrowFunction(v) && this.mayBeFunction(v)) this.looseNames.add(name);
      }
      return;
    }
    if (ts.isObjectLiteralExpression(t) || ts.isArrayLiteralExpression(t)) {
      for (const el of ts.isObjectLiteralExpression(t) ? t.properties : t.elements) {
        if (ts.isPropertyAssignment(el)) this.assignmentTarget(el.initializer, null, at);
        else if (ts.isShorthandPropertyAssignment(el)) this.assignmentTarget(el.name, null, at);
        else if (ts.isSpreadAssignment(el) || ts.isSpreadElement(el)) this.assignmentTarget(el.expression, null, at);
        else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) this.assignmentTarget(el.left, null, at);
        else this.assignmentTarget(el, null, at);
      }
      // Destructured values may be functions stored under other names.
      this.dynamicFunctionStores = true;
    }
  }

  private aliasable(init: ts.Expression): void {
    ts.walkPreorder(init, (n) => {
      if (isCodeFunction(n) || isClassLike(n)) return "skip";
      if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
        const r = refOf(this.cx, n);
        if (r !== null) this.aliasedKeys.add(r.key);
      }
      return undefined;
    });
  }

  private markAll(name: ts.BindingName): void {
    if (ts.isIdentifier(name)) {
      const v = variableOf(this.cx, name);
      if (v !== null) this.reassigned.add(v);
      return;
    }
    for (const el of name.elements) if (ts.isBindingElement(el) && el.name !== undefined) this.markAll(el.name);
  }

  /** May a value of this expression's type be a function? */
  mayBeFunction(e: ts.Node): boolean {
    return mayBeFunctionType(this.cx, this.cx.checker.getTypeAtLocation(e), 0);
  }
}

function mayBeFunctionType(cx: Cx, t: ts.Type, depth: number): boolean {
  if (depth > 8) return true;
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter | ts.TypeFlags.NonPrimitive)) !== 0) return true;
  if ((t.flags & ts.TypeFlags.UnionOrIntersection) !== 0) {
    return (t as ts.UnionOrIntersectionType).getTypes().some((u) => mayBeFunctionType(cx, u, depth + 1));
  }
  if (cx.primitiveType(t)) return false;
  if ((t.flags & ts.TypeFlags.Object) === 0) return true;
  if (cx.checker.getCallSignatures(t).length > 0 || cx.checker.getConstructSignatures(t).length > 0) return true;
  const s = t.getSymbol();
  // `Function`, `Object`, `{}`: anything.
  if (s !== undefined && cx.isLibrary(s) && (s.name === "Function" || s.name === "Object" || s.name === "CallableFunction")) return true;
  // `{}` holds anything but null and undefined.
  return cx.checker.getPropertiesOfType(t).length === 0 && cx.checker.getIndexInfosOfType(t).length === 0;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const a = m.get(k);
  if (a === undefined) m.set(k, [v]);
  else a.push(v);
}

export function propertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isNumericLiteral(name)) return String(Number(name.text));
  if (ts.isComputedPropertyName(name)) return literalKey(name.expression);
  return null;
}

/** The expression's position once parentheses and type assertions around
 * it are left: the outermost wrapper and its parent. */
export function climb(n: ts.Node): { node: ts.Node; parent: ts.Node } {
  let child = n;
  let p = n.parent;
  while (
    p !== undefined &&
    (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p) || ts.isTypeAssertion(p))
  ) {
    child = p;
    p = p.parent;
  }
  return { node: child, parent: p };
}

export function isCalleePosition(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  return (
    ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node) ||
    (ts.isTaggedTemplateExpression(parent) && parent.tag === node)
  );
}

/** Is the node's value used as a value (not called, not a receiver, not a
 * `typeof` operand, not a declaration)? */
function isValueUse(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  if (isCalleePosition(n)) return false;
  if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node) return false;
  if (ts.isTypeOfExpression(parent)) return false;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node) return false;
  if (ts.isExpressionWithTypeArguments(parent) || ts.isHeritageClause(parent)) return false;
  if (ts.isExportSpecifier(parent)) return false;
  return true;
}

function isWriteTarget(n: ts.Node): boolean {
  const { node, parent } = climb(n);
  if (ts.isBinaryExpression(parent) && isAssignmentOperator(parent.operatorToken.kind) && parent.left === node) return true;
  if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && isUpdate(parent.operator)) return true;
  if (ts.isDeleteExpression(parent)) return true;
  return false;
}

function rootIdentifier(e: ts.Node): ts.Identifier | null {
  let n = skipOuter(e);
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = skipOuter(n.expression);
  return ts.isIdentifier(n) ? n : null;
}

function isDeclarationName(id: ts.Identifier): boolean {
  const p = id.parent;
  if (p === undefined) return true;
  if ((p as { name?: ts.Node }).name === id) {
    // `{ x }` names a property and reads x.
    return !ts.isShorthandPropertyAssignment(p);
  }
  if (ts.isBindingElement(p) && p.propertyName === id) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return true;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return true;
  if (ts.isQualifiedName(p)) return true;
  return false;
}

function isPropertyName(id: ts.Identifier): boolean {
  return ts.isPropertyAccessExpression(id.parent) && id.parent.name === id;
}

function isAmbient(n: ts.Node): boolean {
  return (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Ambient) !== 0;
}

function hasTopLevelAwait(sf: ts.SourceFile): boolean {
  let found = false;
  ts.walkPreorder(sf, (n) => {
    if (isCodeFunction(n) || isClassLike(n)) return "skip";
    if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier !== undefined)) {
      found = true;
      return "stop";
    }
    if (ts.isVariableDeclarationList(n) && isAwaitUsing(n)) {
      found = true;
      return "stop";
    }
    return undefined;
  });
  return found;
}

export function isAssignmentOperator(k: ts.SyntaxKind): boolean {
  return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
}

export function isUpdate(op: ts.SyntaxKind): boolean {
  return op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken;
}

