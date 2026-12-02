/* What the whole program declares and does that a call may reach (design
 * §5.1 "Calls" and "Implicit calls"): the functions stored under each
 * property name, the accessors by name, which function values escape, and
 * the constructs that make the analysis give up on the whole program
 * (`with`, `eval`, `Function`, `Proxy`, `Reflect`, accessors defined by
 * reflection, writes to the library's own objects). One preorder sweep of
 * every file.
 *
 * Stores by name. A member call `o.m()` runs whatever function is stored
 * under m in some object (calls.ts). The program puts a function there in
 * one of these ways, and each is recorded here:
 * - a function written in place under the name (a method, `m: () => …`,
 *   `m = function …` in a field, `o.m = () => …`), or a function the name
 *   `m` always holds (`{ m }`, `o.m ??= w`, `export { w as m }`): `methods`;
 * - any other value that may be a function, stored under a name it spells
 *   (`o.m = f`, a field, a parameter property, `for (o.m of fs)`, a getter
 *   named m returning a function, a `var` or export holding a function):
 *   the name is loose — any escaped function may be there. A store whose
 *   value the sweep does not see (destructuring, `for…of`) is judged by the
 *   type of the member written;
 * - under a key the program does not spell (`o[k] = f`, `{ [k]: f }`,
 *   `Object.fromEntries`, a JSON reviver): every name is loose
 *   (`dynamicFunctionStores`); array elements always are (calls.ts);
 * - by the language: a script's globals, a module's exports (exposure.ts);
 * - by the library: its own objects' functions, and those the program
 *   copies into its objects (spread, `Object.assign`, a prototype, a base
 *   class: `LibraryTypes.force`); library-types.ts.
 * Whatever reaches a store as a value escaped where it was read (an
 * identifier used as a value, a method read as a value), or is a library
 * function (`libraryFunctionValues`). Reflection that could store under a
 * name unseen (`Reflect`, `defineProperty` with accessors) gives up. */
import * as ts from "../ts7/adapter.js";
import { type Cx, isClassLike, isCodeFunction, scopeOf, skipOuter } from "./context.js";
import { exposeModuleExports, exposeScriptGlobals } from "./exposure.js";
import { LibraryTypes } from "./library-types.js";
import { LibraryUses, MODULE_OBJECTS } from "./library-uses.js";
import { literalKey, refOf, variableOf } from "./refs.js";
import {
  climb, hasTopLevelAwait, isAmbient, isAssignmentOperator, isCalleePosition, isDeclarationName, isLogicalAssignment,
  isPropertyName, isReceiver, isUpdate, isValueUse, propertyNameText,
} from "./syntax.js";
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
/** How a write stores: the value written, a value the sweep does not see
 * (judged by the target's type), or no function at all (`+=`, `++`,
 * `delete`, a `for…in` key). */
type Stored = { readonly value: ts.Expression } | "unseen" | "none";

export class ProgramIndex {
  /** The library's objects and what their functions do. */
  readonly library: LibraryTypes;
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
  /** A module's namespace object may be a value somewhere (exposure.ts). */
  namespacesEscape = false;
  /** Variables written anywhere other than their declaration (or declared
   * with `var`). */
  readonly reassigned = new Set<number>();
  /** Functions that use `arguments` (whose parameters it may write). */
  readonly usesArguments = new Set<ts.Node>();
  /** Member paths read in a `const` initializer: a condition aliased
   * there (`const ok = o.s !== null`) narrows them where `ok` is tested,
   * however long after (design §5.1, the aliased-condition reference). */
  readonly aliasedKeys = new Set<string>();

  private readonly uses = new LibraryUses(this);

  constructor(
    readonly cx: Cx,
    readonly units: Units,
    declarationFiles: readonly ts.SourceFile[],
  ) {
    this.library = new LibraryTypes(cx, declarationFiles, this);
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
    if (this.dynamicModules) this.library.forceModules();
    for (const sf of cx.files) {
      if (!ts.isExternalModule(sf)) exposeScriptGlobals(this, sf);
      else if (this.namespacesEscape || this.dynamicModules) exposeModuleExports(this, sf);
    }
    this.uses.settle();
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
      case ts.SyntaxKind.NamespaceExport:
        // `export * as ns from "m"`: m's namespace object, as a member.
        this.namespacesEscape = true;
        this.library.forceModules();
        return;
      case ts.SyntaxKind.ThisKeyword:
        // CommonJS: a module's top-level `this` is its exports object.
        if (ts.isExternalModule(n.getSourceFile()) && ts.isSourceFile(thisScope(n))) this.namespacesEscape = true;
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
      const name = propertyNameText(n.name as ts.PropertyName);
      if (name === "__proto__" && !ts.isComputedPropertyName(n.name)) this.uses.copiesFrom(n.initializer);
      else this.store(name, { value: n.initializer });
      return;
    }
    if (ts.isShorthandPropertyAssignment(n)) {
      if (ts.isIdentifier(n.name)) this.storeBinding(n.name.text, n.name);
      return;
    }
    if (ts.isSpreadAssignment(n)) {
      this.uses.copiesFrom(n.expression);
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
    if (ts.isExportSpecifier(n)) {
      const s = this.cx.symbolAt(n.propertyName ?? n.name);
      if (s !== undefined && isProgramModule(this.cx, s)) this.namespacesEscape = true;
      return;
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      this.uses.memberUse(n, methodValueReads);
      return;
    }
    if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      // `const { m } = o` reads o.m as a value.
      const key: ts.Node | undefined = n.propertyName ?? n.name;
      const name = key !== undefined && (ts.isIdentifier(key) || ts.isStringLiteral(key) || ts.isNumericLiteral(key)) ? key.text : null;
      if (n.dotDotDotToken !== undefined || name === null) {
        this.extracting = true;
        this.libraryFunctionValues = true;
      } else {
        methodValueReads.add(name);
        this.uses.valueRead(name, this.cx.checker.getTypeAtLocation(n.parent));
      }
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
      const op = n.operatorToken.kind;
      this.assignmentTarget(n.left, op === ts.SyntaxKind.EqualsToken || isLogicalAssignment(op) ? { value: n.right } : "none", n);
      return;
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && isUpdate(n.operator)) {
      this.assignmentTarget(n.operand, "none", n);
      return;
    }
    if (ts.isForInStatement(n) || ts.isForOfStatement(n)) {
      if (!ts.isVariableDeclarationList(n.initializer)) this.assignmentTarget(n.initializer, ts.isForOfStatement(n) ? "unseen" : "none", n);
      return;
    }
    if (ts.isDeleteExpression(n)) {
      this.assignmentTarget(n.expression, "none", n);
    }
  }

  /** A name: give-up globals, `arguments`, module objects, a library
   * function or a program function used as a value. */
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
    if (s === undefined || cx.isLibrary(s)) {
      if (MODULE_OBJECTS.has(id.text) && !isPropertyName(id)) {
        // Any module's namespace object, the program's or the library's.
        this.namespacesEscape = true;
        this.library.forceModules();
      }
    }
    if (s === undefined) return;
    if (cx.isLibrary(s)) {
      if (GIVE_UP_GLOBALS.has(s.name) && (s.name !== "eval" || !isPropertyName(id))) {
        this.giveUp = `the program uses \`${s.name}\``;
        return;
      }
      if (isValueUse(id) && (s.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Method)) !== 0) this.libraryFunctionValues = true;
      // A library module's namespace object (an import) as a value.
      if ((s.flags & ts.SymbolFlags.ValueModule) !== 0 && isValueUse(id)) this.library.forceSymbol(s);
      return;
    }
    if (isProgramModule(cx, s) && !isPropertyName(id)) {
      // A namespace import anywhere but `ns.x` hands its exports on.
      const { node, parent } = climb(id);
      if (!(ts.isPropertyAccessExpression(parent) && parent.expression === node) && !ts.isTypeOfExpression(parent)) this.namespacesEscape = true;
    }
    const u = this.functionOf(s);
    if (u === undefined) return;
    if (isValueUse(id)) {
      // `{ m }` is a store under m: storeBinding records it.
      if (!ts.isShorthandPropertyAssignment(id.parent)) u.escaped = true;
    } else if (isReceiver(id) && !isCalleeOfCallOrApply(id)) {
      // `w.bind(t)` and the like hand the function on inside a library value.
      u.escaped = true;
    }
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
      const getter = ts.isGetAccessorDeclaration(fn);
      const name = this.staticName(fn.name);
      if (name === undefined) {
        if (getter) this.symbolGetters.push(u);
      } else if (name === null) (getter ? this.anyNameGetters : this.anyNameSetters).push(u);
      else push(getter ? this.getters : this.setters, name, u);
      // A getter stores what it returns under its name, at every read.
      if (getter && name !== undefined && this.returnsFunction(fn)) this.loose(name);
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
      if (ts.isPropertyAssignment(parent) && parent.initializer === outer && propertyNameText(parent.name) !== "__proto__") return; // store()
      if (ts.isPropertyDeclaration(parent) && parent.initializer === outer) {
        const name = this.staticName(parent.name);
        if (name === null || name === undefined) this.computedMethods.push(u);
        else push(this.methods, name, u);
        return;
      }
      if (ts.isBinaryExpression(parent) && parent.right === outer && storesRight(parent.operatorToken.kind)) {
        const t = skipOuter(parent.left);
        if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) return; // store()
      }
      u.escaped = true;
    }
  }

  private returnsFunction(fn: ts.GetAccessorDeclaration): boolean {
    const sig = this.cx.checker.getSignatureFromDeclaration(fn);
    return sig === undefined || this.cx.mayHoldFunctionType(this.cx.checker.getReturnTypeOfSignature(sig));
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
        // The library's members are the subclass's and its statics', under
        // their names, whatever the subclass is passed as.
        if (s === undefined || this.cx.isLibrary(s)) this.uses.copiesFrom(t.expression, true);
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

  /** A store under a name (null: a key the program does not spell). */
  private store(name: string | null, how: Stored, target?: ts.Node): void {
    if (how === "none") return;
    if (how === "unseen") {
      if (target === undefined || this.mayHoldFunction(target)) this.loose(name);
      return;
    }
    const v = skipOuter(how.value);
    if (ts.isFunctionExpression(v) || ts.isArrowFunction(v)) {
      const u = this.units.ofFunction(v);
      if (u === undefined) return;
      if (name !== null) push(this.methods, name, u);
      else {
        this.computedMethods.push(u);
        u.escaped = true;
      }
      return;
    }
    if (name !== null && ts.isIdentifier(v)) {
      const s = this.cx.symbolAt(v);
      const u = s === undefined ? undefined : this.functionOf(s);
      if (u !== undefined) {
        push(this.methods, name, u);
        return;
      }
    }
    if (this.mayHoldFunction(v)) this.loose(name);
  }

  /** The value a name always holds (a function declaration, a `const`
   * function) stored under `name`, or else whatever the binding holds. */
  storeBinding(name: string, binding: ts.Identifier): void {
    const s = this.cx.symbolAt(binding);
    const u = s === undefined ? undefined : this.functionOf(s);
    if (u !== undefined) push(this.methods, name, u);
    else if (this.mayHoldFunction(binding)) this.loose(name);
  }

  storeFunction(name: string, u: Unit): void {
    push(this.methods, name, u);
  }

  storeValue(name: string, value: ts.Expression): void {
    this.store(name, { value });
  }

  /** Whatever a symbol holds, stored under `name` (an export specifier). */
  storeSymbol(name: string, s: ts.Symbol): void {
    const cx = this.cx;
    if (cx.isLibrary(s)) {
      if ((s.flags & ts.SymbolFlags.ValueModule) !== 0) this.library.forceSymbol(s);
      else if (cx.mayHoldFunctionType(cx.checker.getTypeOfSymbol(s))) {
        this.libraryFunctionValues = true;
        this.loose(name);
      }
      return;
    }
    const u = this.functionOf(s);
    if (u !== undefined) push(this.methods, name, u);
    else if ((s.flags & ts.SymbolFlags.ValueModule) === 0 && cx.mayHoldFunctionType(cx.checker.getTypeOfSymbol(s))) this.loose(name);
  }

  /** A name holds something the sweep cannot resolve. */
  storeUnknown(name: string): void {
    this.libraryFunctionValues = true;
    this.loose(name);
  }

  /** `export * from` a library module: its functions under its names. */
  libraryModuleReexported(m: ts.Symbol | undefined): void {
    this.library.forceSymbol(m);
  }

  private loose(name: string | null): void {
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
    if (ts.isFunctionExpression(v) || ts.isArrowFunction(v)) return;
    const name = this.staticName(n.name);
    if (name !== undefined) this.store(name, { value: n.initializer });
  }

  /** A parameter property (`constructor(public m: () => void)`) stores its
   * argument under its name: whatever function the caller passed. */
  private parameterPropertyStore(p: ts.ParameterDeclaration): void {
    if (!ts.isConstructorDeclaration(p.parent) || !ts.isIdentifier(p.name)) return;
    const property = ts.ModifierFlags.Public | ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly | ts.ModifierFlags.Override;
    if ((ts.getCombinedModifierFlags(p) & property) === 0) return;
    if (this.mayHoldFunction(p)) this.looseNames.add(p.name.text);
  }

  /** Record a write's target: reassigned variables, member names written
   * outside constructors, dynamic member writes, function values stored. */
  private assignmentTarget(target: ts.Node, how: Stored, at: ts.Node): void {
    const t = skipOuter(target);
    if (ts.isIdentifier(t)) {
      const s = this.cx.symbolAt(t);
      if (s !== undefined && this.cx.isLibrary(s) && !MODULE_OBJECTS.has(t.text)) {
        this.giveUp = `a write to the library's \`${t.text}\``;
        return;
      }
      // A sloppy write to an undeclared name stores on the global object.
      if (s === undefined) this.store(t.text, how, t);
      const v = variableOf(this.cx, t);
      if (v !== null) this.reassigned.add(v);
      return;
    }
    if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) {
      const name = ts.isPropertyAccessExpression(t) ? t.name.text : literalKey(t.argumentExpression);
      if (name === null) this.dynamicMemberWrites = true;
      else {
        if (name === "constructor") this.builtinSubclass = true;
        const u = this.units.of(at);
        if (u === undefined || u.kind !== "construct") this.writtenOutsideCtor.add(name);
      }
      this.store(name, how, t);
      return;
    }
    if (ts.isObjectLiteralExpression(t) || ts.isArrayLiteralExpression(t)) {
      // Destructuring: each target gets a value the sweep does not see.
      const inner: Stored = how === "none" ? "none" : "unseen";
      for (const el of ts.isObjectLiteralExpression(t) ? t.properties : t.elements) {
        if (ts.isPropertyAssignment(el)) this.assignmentTarget(el.initializer, inner, at);
        else if (ts.isShorthandPropertyAssignment(el)) this.assignmentTarget(el.name, inner, at);
        else if (ts.isSpreadAssignment(el) || ts.isSpreadElement(el)) this.assignmentTarget(el.expression, inner, at);
        else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) this.assignmentTarget(el.left, inner, at);
        else this.assignmentTarget(el, inner, at);
      }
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
    return this.cx.mayBeFunctionType(this.cx.checker.getTypeAtLocation(e));
  }

  /** May a value stored from this expression hold a function (any object
   * type may: Cx.mayHoldFunctionType)? Every store under a name asks this. */
  mayHoldFunction(e: ts.Node): boolean {
    return this.cx.mayHoldFunctionType(this.cx.checker.getTypeAtLocation(e));
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const a = m.get(k);
  if (a === undefined) m.set(k, [v]);
  else a.push(v);
}

/** Operators whose result is the right side's value, stored in the target. */
function storesRight(op: ts.SyntaxKind): boolean {
  return op === ts.SyntaxKind.EqualsToken || isLogicalAssignment(op);
}

/** A module of the program (a namespace import, a re-exported namespace). */
function isProgramModule(cx: Cx, s: ts.Symbol): boolean {
  return (s.flags & ts.SymbolFlags.ValueModule) !== 0 && !cx.isLibrary(s);
}

/** `w.call(…)` / `w.apply(…)`: a direct call of w, not a hand-off. */
function isCalleeOfCallOrApply(id: ts.Identifier): boolean {
  const { node, parent } = climb(id);
  if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node) return false;
  return (parent.name.text === "call" || parent.name.text === "apply") && isCalleePosition(parent);
}

/** What `this` is bound by: the nearest non-arrow function, class, or the
 * file. */
function thisScope(n: ts.Node): ts.Node {
  let p = n.parent;
  while (p !== undefined && !ts.isSourceFile(p) && !isClassLike(p) && !(isCodeFunction(p) && !ts.isArrowFunction(p))) p = p.parent;
  return p ?? n.getSourceFile();
}
