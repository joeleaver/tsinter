/* Phantom fields (GH #1166): optional fields typed by a type parameter that
 * nothing in the program writes, as in
 *
 *   interface Tag<V> { readonly kind: string; readonly ghost?: V }
 *
 * Such a field holds only undefined. So where the lift "phantom field" is on
 * (lowering/refusal-lifts.ts) it gets the slot of undefined alone in every
 * instantiation, and Tag<number> and Tag<boolean> are one shape
 * (record-type.ts). A key that only the run knows can still come in through a
 * dynamic value: phantom-crossings.ts has the rule for those.
 *
 * BY NAME, not by symbol: an object of another type flows into Tag by its
 * structure. One mention of the name that is not known to be harmless, anywhere
 * in the program, and no field of that name is a phantom. */
import { dirname } from "node:path";
import * as ts from "../ts7/adapter.js";
import { ambientDtsPath } from "../shared.js";
import { walkPreorder } from "../ts7/ast.js";

/** What every object inherits and the default libs do not declare (those they
 * do, `toString` and the like, count as real through declaresReal): a read of
 * such a name answers a member of Object.prototype, not undefined. */
const INHERITED = new Set(["__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);

/** The name `d` gives an optional member typed by a type parameter of the type
 * it is declared in. */
function candidate(d: ts.Node): string | null {
  if (!ts.isPropertySignature(d) || d.postfixToken?.kind !== ts.SyntaxKind.QuestionToken || d.type === undefined || !ts.isIdentifier(d.name) || INHERITED.has(d.name.text)) return null;
  const params = new Set<string>();
  for (let p: ts.Node | undefined = d.parent; p !== undefined && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) for (const t of p.typeParameters ?? []) params.add(t.name.text);
  }
  let uses = false;
  walkPreorder(d.type, (n) => {
    if (ts.isIdentifier(n) && params.has(n.text)) uses = true;
  });
  return uses ? d.name.text : null;
}

/** May the access `e` be written to? True for every place that is not known to
 * read only. */
const isWriteTarget = (e: ts.Node): boolean => {
  const p = e.parent;
  if (ts.isBinaryExpression(p)) return p.left === e && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  return !(ts.isVariableDeclaration(p) || ts.isPropertyAccessExpression(p) || ts.isCallExpression(p) || ts.isIfStatement(p) || ts.isTypeOfExpression(p) || ts.isReturnStatement(p) || ts.isTemplateSpan(p));
};

/** Is the variable that `d` declares, itself or in a pattern, exported (from a
 * module or a namespace)? Then it is a property of the namespace object. */
function isExported(d: ts.Node): boolean {
  let p: ts.Node = d;
  while (ts.isBindingElement(p) || ts.isObjectBindingPattern(p) || ts.isArrayBindingPattern(p) || ts.isVariableDeclaration(p) || ts.isVariableDeclarationList(p)) p = p.parent;
  return ts.isVariableStatement(p) && (p.modifiers?.length ?? 0) > 0;
}

/** Does this mention of a candidate's name leave it a phantom? Only what is
 * shown to give no object a property of the name; each line says why. */
function harmless(n: ts.Node): boolean {
  const p = n.parent;
  // It declares a phantom too, with the same slot. A property of any other
  // type is a real one: a parsed value cast to it may hold the key.
  if (ts.isPropertySignature(p)) return p.name === n && candidate(p) !== null;
  // `ghost.x` names a variable; `t.ghost` only reads.
  if (ts.isPropertyAccessExpression(p)) return p.expression === n || !isWriteTarget(p);
  // `Tag["ghost"]` reads the type of a property declared elsewhere. Any other
  // literal type can make one: `Record<"ghost", number>`.
  if (ts.isLiteralTypeNode(p)) return ts.isIndexedAccessTypeNode(p.parent) && p.parent.indexType === p;
  // `{ ghost: x } = t` reads, whichever way the name is written.
  if (ts.isBindingElement(p) && p.propertyName === n) return true;
  // `"ghost" in t` only asks.
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword) return true;
  // Another string may become a key.
  if (!ts.isIdentifier(n)) return false;
  // From here on `n` names a variable, which is no property of an object
  // unless it is exported.
  if (ts.isBindingElement(p) || ts.isVariableDeclaration(p)) return p.name !== n || !isExported(p);
  // A parameter; a parameter property is a field.
  if (ts.isParameter(p)) return (p.modifiers?.length ?? 0) === 0;
  // The variable's value read, or the variable set: `ghost = 7`, `{ a: ghost }`,
  // `f(ghost)`, `return ghost`, `${ghost}`.
  if (ts.isPropertyAssignment(p)) return p.initializer === n;
  return ts.isBinaryExpression(p) || ts.isCallExpression(p) || ts.isReturnStatement(p) || ts.isTemplateSpan(p);
}

const COMPILER = dirname(dirname(ambientDtsPath())).replace(/\\/g, "/") + "/";
const isDefaultLib = (sf: ts.SourceFile): boolean => /\/lib\.[^/]*\.d\.ts$/.test(sf.fileName.replace(/\\/g, "/"));

/** A declaration file of the program's or of a package it uses: its phantom
 * types count. Not the default libs, Node's types and the compiler's own. */
const ownDeclarations = (sf: ts.SourceFile): boolean => {
  const f = sf.fileName.replace(/\\/g, "/");
  return !isDefaultLib(sf) && !f.includes("/@types/") && !f.startsWith(COMPILER);
};

const MEMBERS = new Set([ts.SyntaxKind.MethodSignature, ts.SyntaxKind.MethodDeclaration, ts.SyntaxKind.PropertyDeclaration, ts.SyntaxKind.GetAccessor, ts.SyntaxKind.SetAccessor, ts.SyntaxKind.EnumMember]);

/** What a module exports by these is a property of its namespace object. The
 * default libs export nothing. */
const EXPORTS = new Set([ts.SyntaxKind.VariableDeclaration, ts.SyntaxKind.FunctionDeclaration, ts.SyntaxKind.ClassDeclaration, ts.SyntaxKind.EnumDeclaration, ts.SyntaxKind.ModuleDeclaration, ts.SyntaxKind.ExportSpecifier]);

/** In a declaration file: does this member say that a value from outside the
 * program holds the name? No code that writes it is there to be seen. */
function declaresReal(n: ts.Node, own: boolean): boolean {
  const p = n.parent as ts.Node & { readonly name?: ts.Node };
  if (p.name !== n) return false;
  if (ts.isPropertySignature(p)) return !own || candidate(p) === null;
  return MEMBERS.has(p.kind) || (EXPORTS.has(p.kind) && !isDefaultLib(n.getSourceFile()));
}

/** The candidates' names that no code spells a write of. It asks the checker
 * nothing: the first lowerings of a program need it, and the order of
 * questions can show in the unions of a later one. */
function unspelledNames(program: ts.Program): ReadonlySet<string> {
  const files = program.getSourceFiles();
  const names = new Set<string>();
  for (const sf of files) {
    if (sf.isDeclarationFile && !ownDeclarations(sf)) continue;
    walkPreorder(sf, (n) => {
      const name = candidate(n);
      if (name !== null) names.add(name);
    });
  }
  for (const sf of files) {
    if (names.size === 0) break;
    if (sf.isDeclarationFile && ![...names].some((n) => sf.text.includes(n))) continue;
    const own = ownDeclarations(sf);
    walkPreorder(sf, (n) => {
      if (!(ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isPrivateIdentifier(n)) || !names.has(n.text)) return;
      if (sf.isDeclarationFile ? declaresReal(n, own) : !harmless(n)) names.delete(n.text);
    });
  }
  return names;
}

/** `unspelled` without the names that a key known at run time only may write
 * into an object of a static type: any field of the object, or what the key's
 * type says. */
function withoutRuntimeKeys(program: ts.Program, unspelled: ReadonlySet<string>): ReadonlySet<string> {
  const names = new Set(unspelled);
  if (names.size === 0) return names;
  const checker = program.getTypeChecker();
  const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
  for (const sf of program.getSourceFiles()) {
    if (!sf.isDeclarationFile) walkPreorder(sf, (n) => {
      if (ts.isElementAccessExpression(n) && !ts.isStringLiteralLike(n.argumentExpression) && isWriteTarget(n)) {
        for (const part of partsOf(checker.getNonNullableType(checker.getTypeAtLocation(n.expression)))) for (const m of checker.getPropertiesOfType(part)) names.delete(m.name);
      }
      // `{ [k]: 7 }`, and a class's member.
      if (ts.isComputedPropertyName(n) && !ts.isStringLiteralLike(n.expression)) {
        for (const part of partsOf(checker.getTypeAtLocation(n.expression))) names.delete(String((part as { readonly value?: unknown }).value));
      }
    });
  }
  return names;
}

/** A Set's or a Map's methods that hand out no element or key: `has` and
 * `delete` answer a boolean, a Map's `get` a VALUE (only the key's crossing is
 * let pass), and `add` and `set` the collection (ANSWERS_ITSELF). */
const HANDS_OUT_NOTHING: Readonly<Record<string, ReadonlySet<string>>> = { Set: new Set(["add", "has", "delete"]), Map: new Set(["get", "set", "has", "delete"]) };
/** Those of them that answer the collection. */
const ANSWERS_ITSELF = new Set(["add", "set"]);

/** The calls of those methods that nothing can get an element or a key back
 * from: the collection is made by `new Set(…)` or `new Map(…)` for a `const`
 * that is not exported, and EVERY mention of it is the receiver of such a call,
 * an `add` or `set` being a statement. So the collection is in no other
 * variable, field, collection, argument, result or cast: each of those would be
 * a mention that is no such receiver. A receiver that is itself a call
 * (`m.get("a")!.add(x)`) is no mention, so that call is not one of these. What
 * `new Set(xs)` puts in is no argument of such a call either. Each as
 * `quietKey` of the call. */
function buildQuietCalls(program: ts.Program): ReadonlySet<string> {
  const quiet = new Set<string>();
  const checker = program.getTypeChecker();
  const own = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile);
  const holders = new Map<ts.Symbol, { readonly methods: ReadonlySet<string>; readonly calls: string[]; out: boolean }>();
  const names = new Set<string>();
  for (const sf of own) walkPreorder(sf, (n) => {
    if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || n.initializer === undefined || !ts.isNewExpression(n.initializer) || !ts.isIdentifier(n.initializer.expression)) return;
    const list = n.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return;
    if (ts.isVariableStatement(list.parent) && (list.parent.modifiers?.length ?? 0) > 0) return;
    const { expression } = n.initializer;
    const methods = Object.hasOwn(HANDS_OUT_NOTHING, expression.text) ? HANDS_OUT_NOTHING[expression.text] : undefined;
    if (methods === undefined) return;
    const made = checker.getSymbolAtLocation(expression);
    // The global one, not a class of that name.
    if (made === undefined || !checker.declarationsOf(made).every((d) => d.getSourceFile().isDeclarationFile && !ownDeclarations(d.getSourceFile()))) return;
    const sym = checker.getSymbolAtLocation(n.name);
    if (sym === undefined) return;
    holders.set(sym, { methods, calls: [], out: false });
    names.add(n.name.text);
  });
  if (holders.size === 0) return quiet;
  for (const sf of own) walkPreorder(sf, (n) => {
    if (!ts.isIdentifier(n) || !names.has(n.text)) return;
    const p = n.parent;
    // The symbol here is the property's or the export's, not the variable's.
    if (ts.isShorthandPropertyAssignment(p) || ts.isExportSpecifier(p)) {
      for (const [s, h] of holders) if (s.name === n.text) h.out = true;
      return;
    }
    const sym = checker.getSymbolAtLocation(n);
    // Not known which variable it is.
    if (sym === undefined) for (const [s, h] of holders) if (s.name === n.text) h.out = true;
    const holder = sym === undefined ? undefined : holders.get(sym);
    if (holder === undefined || (ts.isVariableDeclaration(p) && p.name === n)) return;
    const access = ts.isPropertyAccessExpression(p) && p.expression === n && p.questionDotToken === undefined ? p : undefined;
    const call = access?.parent;
    if (
      access === undefined || call === undefined || !ts.isCallExpression(call) || call.expression !== access || !holder.methods.has(access.name.text) ||
      (ANSWERS_ITSELF.has(access.name.text) && !ts.isExpressionStatement(call.parent))
    ) {
      holder.out = true;
      return;
    }
    holder.calls.push(quietKey(sf.fileName, call.getStart(sf), call.getEnd()));
  });
  for (const h of holders.values()) if (!h.out) for (const c of h.calls) quiet.add(c);
  return quiet;
}

/** A call by its whole extent: no two calls of a file have the same. By the
 * start alone `m.get("a")` would be `m.get("a")!.add(x)` too. */
export const quietKey = (file: string, start: number, end: number): string => `${file}\0${start}\0${end}`;

/** What is known of the program's phantom fields. Each scan runs once, when it
 * is first asked for, and holds for all lowerings of the program. */
export class PhantomScan {
  private unspelledFound: ReadonlySet<string> | null = null;
  private namesFound: ReadonlySet<string> | null = null;
  private quietFound: ReadonlySet<string> | null = null;

  constructor(private readonly program: ts.Program) {}

  /** The names, and maybe more: those only a run-time key writes are in it
   * too. For the question whether the lift is worth a try. */
  get unspelled(): ReadonlySet<string> {
    return (this.unspelledFound ??= unspelledNames(this.program));
  }

  /** The names of the program's phantom fields. */
  get names(): ReadonlySet<string> {
    return (this.namesFound ??= withoutRuntimeKeys(this.program, this.unspelled));
  }

  /** buildQuietCalls. */
  get quietCalls(): ReadonlySet<string> {
    return (this.quietFound ??= buildQuietCalls(this.program));
  }
}
