/* Where the lists of borrowed slices go (GH #961): their elements, the
 * variables, properties, parameters and results they pass through, by an
 * over-approximating walk of the program that ends when nothing new is
 * reached. A property is its name; a function called through a value the
 * checker cannot name stands for every function that is used as a value.
 *
 * Two answers. `operators` are the operators over such a value, which
 * compute as Node's do (exprs/binary-dynamic.ts, unary.ts): elsewhere in
 * JavaScript an `any` operand is checked to be a number (S015). `misfits`
 * are the places a value enters that are typed too narrowly for it
 * (fits.ts): there the set-up types a further empty list, or leaves the
 * call unclaimed.
 *
 * Most of a program holds no such value, and a question to the checker costs
 * far more than the walk. So it is asked only where a value is known to be,
 * and about one node once: its answers do not change from round to round. */
import * as ts from "../ts7/adapter.js";
import { isAssignmentOperator, isCalleePosition, isDeclarationName, isLogicalAssignment, propertyNameText } from "../narrowing/syntax.js";
import { fits, holdsAny } from "./fits.js";
import { holed, mappedTyped } from "./holes.js";

/** The slices a value may come from: the calls themselves. */
export type From = ReadonlySet<ts.CallExpression>;
const NONE: From = new Set();

export interface Misfit {
  readonly from: From;
  /** An expression whose own empty lists may be what makes the place narrow. */
  readonly narrow: readonly ts.Expression[];
}

export interface FlowResult {
  readonly operators: ReadonlySet<ts.Node>;
  readonly misfits: readonly Misfit[];
  /** The bitwise operators among `operators`. */
  readonly bitwise: readonly Misfit[];
  /** The slices whose list may be the receiver of a `map` with a typed
   * result: a typed list has no holes to keep (holes.ts). */
  readonly mapped: From;
  /** Those of them whose list may get a hole after the slice. */
  readonly gaps: From;
  /** Every expression such a value was seen in. */
  readonly touched: ReadonlyMap<ts.Node, ReadonlySet<ts.CallExpression>>;
}

/** What a call runs: one of the program's functions, a library's, or a value
 * the checker cannot name. `args` are what its parameters get. */
interface Target {
  readonly fn: ts.SignatureDeclaration | null;
  readonly library: boolean;
  readonly args: readonly ts.Expression[];
}

const UPDATES: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken]);
const CONVERTING: ReadonlySet<string> = new Set(["parseInt", "parseFloat", "isNaN", "isFinite"]);
const BITWISE: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AmpersandToken, ts.SyntaxKind.BarToken, ts.SyntaxKind.CaretToken, ts.SyntaxKind.LessThanLessThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanToken, ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
]);
const LOOSE: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
const JOINED: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken]);

export function flowOf(program: ts.Program, files: readonly ts.SourceFile[], slices: ReadonlySet<ts.CallExpression>): FlowResult {
  return new Flow(program, files, slices).run();
}

class Flow {
  readonly checker: ts.TypeChecker;
  /** Variables, parameters and functions (their results). */
  private readonly symbols = new Map<ts.Symbol, Set<ts.CallExpression>>();
  private readonly results = new Map<ts.Node, Set<ts.CallExpression>>();
  private readonly names = new Map<string, Set<ts.CallExpression>>();
  /** What calls of unnamed functions pass, and what those return. */
  private readonly passed = new Set<ts.CallExpression>();
  private readonly returned = new Set<ts.CallExpression>();
  private readonly operators = new Set<ts.Node>();
  private misfits: Misfit[] = [];
  private bitwise: Misfit[] = [];
  /** What each `map` with a typed result is called on. */
  private mapped: From[] = [];
  private readonly holed = new Set<ts.CallExpression>();
  private readonly touched = new Map<ts.Node, From>();
  /** The names read as values, not only called. */
  private readonly asValues = new Set<string>();
  /** The type of a value that fits wherever the checker itself put it. */
  private readonly own: ts.Type;
  private grew = false;
  /** Counts the sets' growth: `of` answers again only after some. */
  private version = 0;
  private readonly answered = new Map<ts.Node, { readonly version: number; readonly from: From }>();
  /** How the identifiers that hold a value are spelled, and the names of the
   * imports, which are spelled as they please. */
  private readonly spelledAs = new Set<string>();
  private readonly symbolAt = new Map<ts.Node, ts.Symbol | undefined>();
  private readonly targets = new Map<ts.Node, Target>();

  constructor(program: ts.Program, private readonly files: readonly ts.SourceFile[], private readonly slices: ReadonlySet<ts.CallExpression>) {
    this.checker = program.getTypeChecker();
    this.own = this.checker.getNumberType();
    const visit = (n: ts.Node): void => {
      ts.forEachChild(n, visit);
      if (ts.isIdentifier(n) && !isDeclarationName(n) && !isCalleePosition(n)) this.asValues.add(n.text);
      if (ts.isImportSpecifier(n) || ts.isImportClause(n) || ts.isNamespaceImport(n)) {
        if (n.name !== undefined) this.spelledAs.add(n.name.text);
      }
    };
    for (const f of files) visit(f);
  }

  run(): FlowResult {
    do {
      this.grew = false;
      this.misfits = [];
      this.bitwise = [];
      this.mapped = [];
      for (const f of this.files) this.visit(f);
    } while (this.grew);
    return { operators: this.operators, misfits: this.misfits, bitwise: this.bitwise, touched: this.touched,
      mapped: this.either(...this.mapped),
      gaps: this.either(...this.mapped.filter((from) => [...from].some((s) => this.holed.has(s)))) };
  }

  // ── the sets ──────────────────────────────────────────────────────────

  private add(to: Set<ts.CallExpression>, from: From): void {
    for (const s of from) {
      if (to.has(s)) continue;
      to.add(s);
      this.grew = true;
      this.version++;
    }
  }

  private addAt<K>(map: Map<K, Set<ts.CallExpression>>, key: K, from: From): void {
    if (from.size === 0) return;
    let set = map.get(key);
    if (set === undefined) map.set(key, (set = new Set()));
    this.add(set, from);
  }

  /** The variable `id` names holds `from`. */
  private addTo(id: ts.Identifier, from: From): void {
    if (from.size === 0) return;
    const sym = this.symbolOf(id);
    if (sym === undefined) return;
    if (!this.spelledAs.has(id.text)) {
      this.spelledAs.add(id.text);
      this.version++;
    }
    this.addAt(this.symbols, sym, from);
  }

  private symbolOf(id: ts.Node): ts.Symbol | undefined {
    if (this.symbolAt.has(id)) return this.symbolAt.get(id);
    const sym = this.askSymbol(id);
    this.symbolAt.set(id, sym);
    return sym;
  }

  private askSymbol(id: ts.Node): ts.Symbol | undefined {
    const s = ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
      ? this.checker.getShorthandAssignmentValueSymbol(id.parent) : this.checker.getSymbolAtLocation(id);
    return s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? this.checker.getAliasedSymbol(s) : s;
  }

  // ── places ────────────────────────────────────────────────────────────

  /** `from` enters a place of type `dest`, as a value of type `src`. */
  private enter(from: From, dest: ts.Type, src: ts.Type, narrow: readonly (ts.Expression | undefined)[]): void {
    if (from.size === 0 || fits(this.checker, dest, src)) return;
    this.misfits.push({ from, narrow: narrow.filter((n) => n !== undefined) });
  }

  /** A binding takes a value of type `src`. */
  private bind(name: ts.BindingName, from: From, src: ts.Type, narrow: readonly (ts.Expression | undefined)[]): void {
    if (from.size === 0) return;
    if (ts.isIdentifier(name)) {
      this.addTo(name, from);
      this.enter(from, this.checker.getTypeAtLocation(name), src, narrow);
      return;
    }
    for (const el of name.elements) {
      if (!ts.isBindingElement(el) || el.name === undefined) continue;
      // The element's own type is already the checker's reading of `src`.
      this.bind(el.name, from, this.own, []);
    }
  }

  /** `target = value` (also a destructuring's parts and a loop's head). */
  private assign(target: ts.Expression, from: From, src: ts.Type, narrow: readonly (ts.Expression | undefined)[]): void {
    if (from.size === 0) return;
    if (ts.isParenthesizedExpression(target)) return this.assign(target.expression, from, src, narrow);
    if (ts.isArrayLiteralExpression(target)) {
      for (const e of target.elements) this.assign(ts.isSpreadElement(e) ? e.expression : e, from, this.checker.getAnyType(), []);
      return;
    }
    if (ts.isObjectLiteralExpression(target)) {
      for (const p of target.properties) {
        if (ts.isPropertyAssignment(p)) this.assign(p.initializer, from, this.checker.getAnyType(), []);
        else if (ts.isShorthandPropertyAssignment(p)) this.assign(p.name as ts.Identifier, from, this.checker.getAnyType(), []);
        else if (ts.isSpreadAssignment(p)) this.assign(p.expression, from, src, []);
      }
      return;
    }
    if (ts.isBinaryExpression(target)) return this.assign(target.left, from, src, [target.right]);
    if (ts.isOmittedExpression(target)) return;
    this.hold(target, from);
    this.enter(from, this.checker.getTypeAtLocation(target), src, [target, ...narrow]);
  }

  /** The variable or property `e` names now holds `from` (in part, where the
   * value went into the collection it holds). */
  private hold(e: ts.Expression, from: From): void {
    if (ts.isIdentifier(e)) this.addTo(e, from);
    else if (ts.isPropertyAccessExpression(e)) this.addAt(this.names, e.name.text, from);
    else if (ts.isElementAccessExpression(e)) {
      if (ts.isStringLiteralLike(e.argumentExpression)) this.addAt(this.names, e.argumentExpression.text, from);
      this.hold(e.expression, from);
    } else if (ts.isParenthesizedExpression(e)) this.hold(e.expression, from);
    else if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) this.hold(e.expression.expression, from);
  }

  // ── values ────────────────────────────────────────────────────────────

  /** The slices `e`'s value may come from; none where its type says it is
   * a plain value of its own. */
  of(e: ts.Expression | undefined): From {
    if (e === undefined) return NONE;
    const known = this.answered.get(e);
    if (known !== undefined && known.version === this.version) return known.from;
    const { version } = this;
    const from = this.source(e);
    const held = from.size === 0 || !holdsAny(this.checker, this.checker.getTypeAtLocation(e)) ? NONE : from;
    if (held.size > 0) this.touched.set(e, held);
    this.answered.set(e, { version, from: held });
    return held;
  }

  either(...parts: From[]): From {
    const some = parts.filter((p) => p.size > 0);
    return some.length <= 1 ? some[0] ?? NONE : new Set(some.flatMap((p) => [...p]));
  }

  private source(e: ts.Expression): From {
    if (ts.isIdentifier(e)) {
      if (!this.spelledAs.has(e.text)) return NONE;
      const sym = this.symbolOf(e);
      const held = (sym === undefined ? undefined : this.symbols.get(sym)) ?? NONE;
      // An import names what the module exports, not a variable of its own.
      const imported = sym !== undefined && sym !== this.checker.getSymbolAtLocation(e);
      return imported ? this.either(held, this.names.get("default") ?? NONE, this.names.get("exports") ?? NONE) : held;
    }
    if (ts.isPropertyAccessExpression(e)) return this.either(this.names.get(e.name.text) ?? NONE, this.of(e.expression));
    if (ts.isElementAccessExpression(e)) {
      const key = e.argumentExpression;
      return this.either(ts.isStringLiteralLike(key) ? this.names.get(key.text) ?? NONE : NONE, this.of(e.expression));
    }
    if (ts.isCallExpression(e)) return this.slices.has(e) ? new Set([e]) : this.resultOf(e);
    if (ts.isNewExpression(e)) return this.resultOf(e);
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) ||
      ts.isAwaitExpression(e) || ts.isSpreadElement(e) || ts.isTypeAssertion(e)) return this.of(e.expression);
    if (ts.isYieldExpression(e)) return this.returned;
    if (ts.isConditionalExpression(e)) return this.either(this.of(e.whenTrue), this.of(e.whenFalse));
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (JOINED.has(op) || isLogicalAssignment(op)) return this.either(this.of(e.left), this.of(e.right));
      if (op === ts.SyntaxKind.CommaToken || op === ts.SyntaxKind.EqualsToken) return this.of(e.right);
      return op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.PlusEqualsToken ? this.either(this.of(e.left), this.of(e.right)) : NONE;
    }
    if (ts.isArrayLiteralExpression(e)) return this.either(...e.elements.map((x) => this.of(x)));
    if (ts.isObjectLiteralExpression(e)) {
      return this.either(...e.properties.map((p) =>
        ts.isPropertyAssignment(p) ? this.of(p.initializer) : ts.isShorthandPropertyAssignment(p) ? this.of(p.name as ts.Identifier)
          : ts.isSpreadAssignment(p) ? this.of(p.expression) : NONE));
    }
    return NONE;
  }

  // ── calls ─────────────────────────────────────────────────────────────

  private static strip(e: ts.Expression): ts.Expression {
    let x = e;
    while (ts.isParenthesizedExpression(x)) x = x.expression;
    return x;
  }

  /** The program's own function a value names, or null (also for one a
   * declaration file declares: its body is not here). */
  private functionOf(value: ts.Expression): ts.SignatureDeclaration | null {
    const e = Flow.strip(value);
    if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) return e;
    if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return null;
    const sym = this.symbolOf(ts.isIdentifier(e) ? e : e.name);
    const decl = sym === undefined ? undefined : this.checker.valueDeclarationOf(sym);
    if (decl === undefined) return null;
    if (ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) return decl.body === undefined ? null : decl;
    const init = ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl) || ts.isPropertyDeclaration(decl) ? decl.initializer : undefined;
    if (init === undefined) return null;
    const f = Flow.strip(init);
    return ts.isFunctionExpression(f) || ts.isArrowFunction(f) ? f : null;
  }

  private target(call: ts.CallExpression | ts.NewExpression): Target {
    let target = this.targets.get(call);
    if (target === undefined) this.targets.set(call, (target = this.askTarget(call)));
    return target;
  }

  private askTarget(call: ts.CallExpression | ts.NewExpression): Target {
    const args = call.arguments ?? [];
    const callee = Flow.strip(call.expression);
    const direct = this.functionOf(callee);
    if (direct !== null) return { fn: direct, library: false, args };
    if (ts.isPropertyAccessExpression(callee) && ["call", "apply", "bind"].includes(callee.name.text)) {
      const fn = this.functionOf(callee.expression);
      const list = args[1] === undefined ? undefined : Flow.strip(args[1]);
      const rest = callee.name.text !== "apply" ? args.slice(1)
        : list !== undefined && ts.isArrayLiteralExpression(list) ? list.elements : args.slice(1);
      if (fn !== null) return { fn, library: false, args: rest };
    }
    const sig = this.checker.getResolvedSignature(call);
    const decl = sig === undefined ? undefined : this.checker.signatureDeclaration(sig);
    if (decl === undefined) return { fn: null, library: false, args };
    if (decl.getSourceFile().isDeclarationFile) return { fn: null, library: true, args };
    return { fn: ts.isFunctionLike(decl) && "body" in decl && decl.body !== undefined ? decl as ts.SignatureDeclaration : null, library: false, args };
  }

  private receiver(call: ts.CallExpression | ts.NewExpression): ts.Expression | undefined {
    const callee = Flow.strip(call.expression);
    return ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? callee.expression : undefined;
  }

  /** Does a call's receiver or an argument hold a value? */
  private isGiven(call: ts.CallExpression | ts.NewExpression): boolean {
    const listed = this.appliesList(call) && call.arguments?.[1] !== undefined ? Flow.strip(call.arguments[1]) : undefined;
    const parts = listed !== undefined && ts.isArrayLiteralExpression(listed) ? listed.elements : [];
    return [this.receiver(call), ...(call.arguments ?? []), ...parts].some((e) => this.of(e).size > 0);
  }

  private resultOf(call: ts.CallExpression | ts.NewExpression): From {
    if (ts.isIdentifier(call.expression) && call.expression.text === "require") return this.names.get("exports") ?? NONE;
    if (this.results.size === 0 && this.returned.size === 0 && this.passed.size === 0 && !this.isGiven(call)) return NONE;
    const { fn, library, args } = this.target(call);
    if (fn !== null) {
      const own = this.results.get(fn) ?? NONE;
      return ts.isNewExpression(call) ? this.either(own, ...args.map((a) => this.of(a))) : own;
    }
    const given = this.either(this.of(this.receiver(call)), ...args.map((a) => this.of(a)));
    if (!library) return this.either(given, this.returned);
    // A library function hands back what it was given and what its callbacks
    // answer.
    const answers = args.map((a) => this.functionOf(a)).map((f) => (f === null ? NONE : this.either(this.results.get(f) ?? NONE, this.passed)));
    return this.either(given, ...answers);
  }

  /** `from` is passed as the parameters of `fn` from the `at`th on: only
   * that one, or `all` that follow. */
  private pass(fn: ts.SignatureDeclaration, at: number, from: From, src: ts.Type, all: boolean): void {
    if (from.size === 0) return;
    fn.parameters.forEach((p, i) => {
      const rest = p.dotDotDotToken !== undefined;
      if (rest ? !all && i > at : all ? i < at : i !== at) return;
      this.param(p, from, rest ? this.own : src);
    });
    // `arguments` holds what is passed.
    this.addAt(this.names, "arguments", from);
  }

  private param(p: ts.ParameterDeclaration, from: From, src: ts.Type): void {
    this.bind(p.name, from, src, [p.initializer]);
    if (!ts.isIdentifier(p.name)) this.enter(from, this.checker.getTypeAtLocation(p), src, [p.initializer]);
  }

  /** A library function calls `fn`, its `at`th argument, with `from`. */
  private callback(fn: ts.SignatureDeclaration, from: From, call: ts.CallExpression | ts.NewExpression, at: number): void {
    const params = this.checker.getResolvedSignature(call)?.getParameters() ?? [];
    const place = params[at];
    const sigs = place === undefined ? [] : this.checker.getCallSignatures(this.checker.getTypeOfSymbolAtLocation(place, call));
    const given = sigs[0]?.getParameters() ?? [];
    fn.parameters.forEach((p, i) => {
      const sent = given[i];
      this.param(p, from, sent === undefined || p.dotDotDotToken !== undefined ? this.own : this.checker.getTypeOfSymbolAtLocation(sent, call));
    });
    this.addAt(this.names, "arguments", from);
  }

  private call(call: ts.CallExpression | ts.NewExpression): void {
    if (ts.isCallExpression(call) && this.slices.has(call)) return;
    if (!this.isGiven(call)) return;
    const { fn, library, args } = this.target(call);
    const any = this.checker.getAnyType();
    args.forEach((a, i) => {
      const from = this.of(a);
      if (fn !== null && from.size > 0) {
        const listed = ts.isSpreadElement(a) || (a === call.arguments?.[1] && this.appliesList(call));
        this.pass(fn, listed && !ts.isSpreadElement(a) ? 0 : i, from, listed ? any : this.checker.getTypeAtLocation(a), listed);
      }
    });
    if (fn !== null) return;
    const given = this.either(this.of(this.receiver(call)), ...args.map((a) => this.of(a)));
    if (given.size === 0) return;
    const receiver = this.receiver(call);
    this.places(call, args, receiver);
    if (!library) return this.add(this.passed, given);
    // The callbacks get it, and the collection it is called on may keep it.
    args.forEach((a, i) => {
      const callback = this.functionOf(a);
      if (callback !== null) this.callback(callback, given, call, i);
    });
    const into = this.either(...args.map((a) => this.of(a)));
    if (receiver !== undefined) this.hold(receiver, into);
    // (An emitter's listeners were handed over elsewhere.)
    const callee = Flow.strip(call.expression);
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "emit") this.add(this.passed, into);
  }

  private appliesList(call: ts.CallExpression | ts.NewExpression): boolean {
    const callee = Flow.strip(call.expression);
    return ts.isPropertyAccessExpression(callee) && callee.name.text === "apply";
  }

  /** The parameters of a function without a body here, as this call
   * instantiates them. */
  private places(call: ts.CallExpression | ts.NewExpression, args: readonly ts.Expression[], receiver: ts.Expression | undefined): void {
    // (These convert their text themselves.)
    if (ts.isIdentifier(call.expression) && CONVERTING.has(call.expression.text)) return;
    const params = this.checker.getResolvedSignature(call)?.getParameters() ?? [];
    args.forEach((a, i) => {
      const from = this.of(a);
      if (from.size === 0) return;
      const spread = ts.isSpreadElement(a);
      for (let k = i; k < Math.max(i + 1, spread ? params.length : 0); k++) {
        const param = params[Math.min(k, params.length - 1)];
        if (param === undefined) continue;
        const decl = this.checker.valueDeclarationOf(param);
        const rest = decl !== undefined && ts.isParameterDeclaration(decl) && decl.dotDotDotToken !== undefined;
        let dest = this.checker.getTypeOfSymbolAtLocation(param, call);
        if (rest) dest = this.checker.isArrayType(dest) ? this.checker.getTypeArguments(dest as ts.TypeReference)[0] ?? dest : this.checker.getAnyType();
        this.enter(from, dest, spread ? this.checker.getAnyType() : this.checker.getTypeAtLocation(a), [receiver, ...args]);
      }
    });
  }

  // ── the walk ──────────────────────────────────────────────────────────

  private visit(n: ts.Node): void {
    ts.forEachChild(n, (c) => { this.visit(c); });
    // (For `touched`: a value can be used where nothing below asks for it.)
    if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n)) this.of(n);
    this.add(this.holed, holed(this, n));
    if (ts.isCallExpression(n)) {
      const from = mappedTyped(this, n);
      if (from.size > 0) this.mapped.push(from);
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) this.call(n);
    else if (ts.isBinaryExpression(n)) this.binary(n);
    else if (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) this.unary(n);
    else if (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) this.declaration(n);
    else if (ts.isBindingElement(n) || ts.isParameterDeclaration(n)) this.defaulted(n);
    else if (ts.isPropertyAssignment(n)) this.property(n, n.name, n.initializer);
    else if (ts.isShorthandPropertyAssignment(n)) this.property(n, n.name, n.name as ts.Identifier);
    else if (ts.isExportAssignment(n)) this.addAt(this.names, "default", this.of(n.expression));
    else if (ts.isReturnStatement(n) || ts.isYieldExpression(n)) this.answer(n, n.expression);
    else if (ts.isForOfStatement(n)) this.loop(n);
    else if (ts.isConditionalExpression(n)) this.choice(n, [n.whenTrue, n.whenFalse]);
    else if (ts.isElementAccessExpression(n)) this.index(n);
    else if (ts.isArrayLiteralExpression(n)) this.elements(n);
    else if ((ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertion(n)) && this.of(n.expression).size > 0) {
      this.enter(this.of(n.expression), this.checker.getTypeAtLocation(n), this.checker.getTypeAtLocation(n.expression), []);
    }
    if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) this.answer(n.body, n.body, n);
    if (ts.isFunctionLike(n)) this.usedAsValue(n);
    if (ts.isMethodDeclaration(n) && (ts.isClassDeclaration(n.parent) || ts.isClassExpression(n.parent))) this.replaces(n, n.parent);
    if (ts.isIdentifier(n) && n.text === "arguments") {
      this.addTo(n, this.names.get("arguments") ?? NONE);
    }
  }

  private binary(n: ts.BinaryExpression): void {
    const op = n.operatorToken.kind;
    const left = this.of(n.left);
    const right = this.of(n.right);
    if (JOINED.has(op)) return this.choice(n, [n.left, n.right]);
    if (!isAssignmentOperator(op)) {
      if (left.size === 0 && right.size === 0) return;
      this.operators.add(n);
      if (LOOSE.has(op) && (this.isLoose(n.left, n.right) || this.isLoose(n.right, n.left))) this.misfits.push({ from: this.either(left, right), narrow: [] });
      if (BITWISE.has(op)) this.bitwise.push({ from: this.either(left, right), narrow: [] });
      return;
    }
    if (op === ts.SyntaxKind.EqualsToken || isLogicalAssignment(op)) {
      if (right.size === 0) return;
      return this.assign(n.left, right, this.checker.getTypeAtLocation(n.right), [n.right]);
    }
    // `x op= v` is stored where x is: as a number, or as text.
    const both = this.either(left, right);
    if (both.size === 0) return;
    this.hold(n.left, both);
    const place = this.checker.getTypeAtLocation(n.left);
    if ((place.flags & ts.TypeFlags.StringLike) !== 0 && op === ts.SyntaxKind.PlusEqualsToken) return;
    this.misfits.push({ from: both, narrow: [] });
  }

  /** Is `==` between `a`, a value of any kind, and `b` one the lowering
   * refuses (exprs/binary-static.ts)? Only null and undefined compare. Known
   * here, it needs no second lowering (setup.ts, `without`). */
  private isLoose(a: ts.Expression, b: ts.Expression): boolean {
    return (this.checker.getTypeAtLocation(a).flags & ts.TypeFlags.Any) !== 0 &&
      (this.checker.getTypeAtLocation(b).flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0;
  }

  private unary(n: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression): void {
    const from = this.of(n.operand);
    if (from.size === 0) return;
    if (UPDATES.has(n.operator)) this.misfits.push({ from, narrow: [] });
    else {
      this.operators.add(n);
      if (n.operator === ts.SyntaxKind.TildeToken) this.bitwise.push({ from, narrow: [] });
    }
  }

  private declaration(n: ts.VariableDeclaration | ts.PropertyDeclaration): void {
    const from = this.of(n.initializer);
    if (from.size === 0) return;
    const src = this.checker.getTypeAtLocation(n.initializer!);
    if (ts.isVariableDeclaration(n)) return this.bind(n.name, from, src, [n.initializer]);
    const name = propertyNameText(n.name);
    if (name !== null) this.addAt(this.names, name, from);
    this.enter(from, this.checker.getTypeAtLocation(n.name), src, []);
  }

  private defaulted(n: ts.BindingElement | ts.ParameterDeclaration): void {
    const from = this.of(n.initializer);
    if (from.size > 0 && n.name !== undefined) this.bind(n.name, from, this.checker.getTypeAtLocation(n.initializer!), []);
    if (!ts.isBindingElement(n)) return;
    // `{ a }` reads the property a, wherever the object came from.
    const key = n.propertyName ?? n.name;
    if (n.name === undefined || key === undefined || !ts.isIdentifier(key) || !ts.isObjectBindingPattern(n.parent)) return;
    this.bind(n.name, this.names.get(key.text) ?? NONE, this.own, []);
  }

  private property(at: ts.Node, key: ts.PropertyName, value: ts.Expression): void {
    const from = this.of(value);
    if (from.size === 0) return;
    const name = propertyNameText(key);
    if (name !== null) this.addAt(this.names, name, from);
    // The object is built as what its place asks for.
    const asked = this.checker.getContextualType(at.parent);
    const into = asked === undefined || name === null ? undefined : this.checker.getPropertyOfType(asked, name);
    if (into !== undefined) this.enter(from, this.checker.getTypeOfSymbol(into), this.checker.getTypeAtLocation(value), []);
  }

  /** The value of a return, a yield or an arrow's body. */
  private answer(at: ts.Node, value: ts.Expression | undefined, arrow?: ts.ArrowFunction): void {
    const from = this.of(value);
    if (from.size === 0) return;
    let fn: ts.Node | undefined = arrow ?? at.parent;
    while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
    if (fn === undefined) return;
    this.addAt(this.results, fn, from);
    if (ts.isGetAccessorDeclaration(fn)) {
      const name = propertyNameText(fn.name);
      if (name !== null) this.addAt(this.names, name, from);
    }
    const src = this.checker.getTypeAtLocation(value!);
    const asked = [fn as ts.SignatureDeclaration].map((f) => this.checker.getSignatureFromDeclaration(f));
    if (ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) {
      const place = this.checker.getContextualType(fn);
      if (place !== undefined) asked.push(...this.checker.getCallSignatures(place));
    }
    if (ts.isMethodDeclaration(fn) && (ts.isClassDeclaration(fn.parent) || ts.isClassExpression(fn.parent))) asked.push(...this.overridden(fn, fn.parent));
    for (const sig of asked) {
      if (sig === undefined) continue;
      const decl = this.checker.signatureDeclaration(sig);
      const others = decl === undefined || decl === fn || decl.getSourceFile().isDeclarationFile ? [] : this.returnedBy(decl);
      this.enter(from, this.result(sig, fn), src, [...this.returnedBy(fn), ...others]);
    }
  }

  /** What `return` hands over in a function of this signature. */
  private result(sig: ts.Signature, fn: ts.Node): ts.Type {
    const t = this.checker.getReturnTypeOfSignature(sig);
    const f = fn as ts.FunctionLikeDeclaration;
    if (f.asteriskToken !== undefined) return this.checker.getAnyType();
    const isAsync = ts.canHaveModifiers(fn) && (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    return isAsync ? this.checker.getAwaitedType(t) ?? t : t;
  }

  /** The methods a class's method replaces. */
  private overridden(fn: ts.MethodDeclaration, cls: ts.ClassDeclaration | ts.ClassExpression): ts.Signature[] {
    const name = propertyNameText(fn.name);
    if (name === null) return [];
    return (cls.heritageClauses ?? []).flatMap((h) => h.types).flatMap((t) => {
      const base = this.checker.getTypeAtLocation(t);
      const member = this.checker.getPropertyOfType(base, name);
      return member === undefined ? [] : [...this.checker.getCallSignatures(this.checker.getTypeOfSymbol(member))];
    });
  }

  /** A method stands for the one it replaces: where that one returns a
   * slice's list, its own result is read as one. */
  private replaces(fn: ts.MethodDeclaration, cls: ts.ClassDeclaration | ts.ClassExpression): void {
    if (this.results.size === 0) return;
    for (const base of this.overridden(fn, cls)) {
      const decl = this.checker.signatureDeclaration(base);
      const from = decl === undefined ? undefined : this.results.get(decl);
      const own = this.checker.getSignatureFromDeclaration(fn);
      if (from !== undefined && own !== undefined) this.enter(from, this.result(own, fn), this.result(base, fn), this.returnedBy(fn));
    }
  }

  /** The other results of `fn`: an empty list among them narrows it. */
  private returnedBy(fn: ts.Node): ts.Expression[] {
    const out: ts.Expression[] = [];
    const walk = (n: ts.Node): void => {
      if (ts.isReturnStatement(n) && n.expression !== undefined) out.push(n.expression);
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, walk);
    };
    ts.forEachChild(fn, walk);
    return out;
  }

  private loop(n: ts.ForOfStatement): void {
    const from = this.of(n.expression);
    if (from.size === 0) return;
    if (!ts.isVariableDeclarationList(n.initializer)) return this.assign(n.initializer as ts.Expression, from, this.checker.getAnyType(), []);
    for (const d of n.initializer.declarations) this.bind(d.name, from, this.own, []);
  }

  /** The parts of a value that is one of several. */
  private choice(n: ts.Expression, among: readonly ts.Expression[]): void {
    if (among.every((e) => this.of(e).size === 0)) return;
    const whole = this.checker.getTypeAtLocation(n);
    for (const e of among) this.enter(this.of(e), whole, this.checker.getTypeAtLocation(e), among);
  }

  private elements(n: ts.ArrayLiteralExpression): void {
    if (n.elements.every((e) => this.of(e).size === 0)) return;
    const t = this.checker.getTypeAtLocation(n);
    if (!this.checker.isArrayType(t)) return;
    const element = this.checker.getTypeArguments(t as ts.TypeReference)[0];
    if (element === undefined) return;
    for (const e of n.elements) {
      this.enter(this.of(e), element, ts.isSpreadElement(e) ? this.checker.getAnyType() : this.checker.getTypeAtLocation(e), n.elements);
    }
  }

  /** `list[v]`: a typed list is read by a number. */
  private index(n: ts.ElementAccessExpression): void {
    const from = this.of(n.argumentExpression);
    if (from.size === 0) return;
    const of = this.checker.getTypeAtLocation(n.expression);
    if (!(this.checker.isArrayLikeType(of) || (of.flags & ts.TypeFlags.StringLike) !== 0)) return;
    this.misfits.push({ from, narrow: [] });
  }

  /** A function that is not only called by its name takes what calls of
   * unnamed functions pass, and answers them. */
  private usedAsValue(n: ts.Node): void {
    const fn = n as ts.SignatureDeclaration;
    if ((this.results.get(fn)?.size ?? 0) === 0 && this.passed.size === 0) return;
    if (!this.isValue(fn)) return;
    this.add(this.returned, this.results.get(fn) ?? NONE);
    if (this.passed.size === 0) return;
    // A parameter typed by the function's place is judged where that place
    // is called.
    const placed = (ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) && this.checker.getContextualType(fn) !== undefined;
    for (const p of fn.parameters) {
      const typed = p.dotDotDotToken === undefined && (p.initializer !== undefined || !placed);
      this.param(p, this.passed, typed ? this.checker.getAnyType() : this.own);
    }
    this.addAt(this.names, "arguments", this.passed);
  }

  private isValue(fn: ts.SignatureDeclaration): boolean {
    if (ts.isFunctionDeclaration(fn)) return fn.name === undefined || this.asValues.has(fn.name.text);
    let at: ts.Node = fn;
    while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
    if (ts.isCallExpression(at.parent) && at.parent.expression === at) return false;
    // (An argument of a library call: callback() above.)
    if (ts.isCallExpression(at.parent) && this.target(at.parent).library) return false;
    return !ts.isVariableDeclaration(at.parent) || !ts.isIdentifier(at.parent.name) || this.asValues.has(at.parent.name.text);
  }
}
