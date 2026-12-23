/* The options of a stream constructor that a `const` holds (`const o =
 * { highWaterMark: f() }; new Readable(o)`). The construction follows the
 * binding to its literal (followOptionsArg) to learn which options there
 * are, but Node evaluated each value once, where the literal stands (GH
 * #833, #840). So an option whose expression may answer otherwise the
 * second time (not `settled`) is kept where the literal evaluates it: its
 * value also goes into a hidden slot beside the binding, and the
 * constructions read the slot (keptOption).
 *
 * The slot, not the object, because the object is only as readable as its
 * representation. A JavaScript module's options object often has no static
 * type, and then no storage a function or a class can reach; and a read of
 * a typed one is one more use of the record for S125 to weigh, which
 * refuses programs that run without it. The slot is a primitive or a
 * function in storage of its own: the object is built exactly as it was.
 * A function is kept at its own type, and boxed only where a construction
 * needs it so: S125 weighs every boxed one.
 *
 *   - A module's own literal: a hidden global.
 *   - A function's: a hidden `const` declared right after the binding, a
 *     fresh one per call and per iteration, which nested functions capture
 *     as they capture the binding. A function that comes ahead of the
 *     literal captures an empty box instead (predeclareForwardCapture's
 *     TDZ box), and a construction that runs before the literal throws
 *     Node's ReferenceError.
 *
 * Where no slot can serve, the construction evaluates the expression again
 * if it uses the option: a literal in a loop's head or a switch clause, a
 * generator's, a value typed `any` or `unknown` (Node ignores or rejects
 * one of the wrong kind, where a check of the kept value would end the
 * program) or of another type, and an object that other code may hold and
 * write a member of that name, whose value the slot would not follow. The
 * encodings are not kept: construct.ts reads `encoding` off the binding.
 *
 * The scan that finds them (optionFacts) walks the whole program, code that
 * never runs included, so it only looks: it asks the checker and
 * peekValueSymbol, never the lowering's own resolution or type mapping,
 * which report what such code may not do and register the types it names.
 * What needs a mapped type (`isKept`) waits until the literal or a
 * construction of it is lowered. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { DYN, canBoxFuncIntoDyn, isUnitType, typeEquals, type IrExpr, type IrLocal, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { dynFallbackType, dynUndefinedExpr } from "../binding-types.js";
import { stripValueWrappers } from "../calls/nullish-bindings.js";
import { builtinStreamInfoOf } from "../classes/builtin-bases.js";
import { capturedValues } from "../exprs/assign-capture.js";
import { constantValueOf, symbolOf, written } from "../exprs/literal-key.js";
import { keepsValue } from "../exprs/operand-hold.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import type { FnCtx } from "../fn-ctx.js";
import { canonicalBuiltinModule } from "../../shared.js";
import { isCheckerPanic } from "../../../diagnostics/registry/process.js";
import { followOptionsArg, propWrites } from "./option-writes.js";

/** The options a construction evaluates: numbers, switches, functions. */
const MARKS: ReadonlySet<string> = new Set(["highWaterMark", "readableHighWaterMark", "writableHighWaterMark"]);
const SWITCHES: ReadonlySet<string> = new Set(["autoDestroy", "emitClose", "allowHalfOpen"]);
const CALLBACKS: ReadonlySet<string> = new Set(["read", "write", "final", "destroy", "transform", "flush"]);

/** One option kept where its literal evaluates it. */
interface KeptOption {
  /** The value's expression (a shorthand's name). */
  node: ts.Expression;
  /** The option's name. */
  name: string;
  /** The declaration whose initializer is the literal. */
  decl: ts.VariableDeclaration;
  /** A module's literal: the hidden global's id. */
  global: string | null;
  /** A function's literal: what its hidden local is registered under in
   * the scopes (the THIS_BINDING precedent), so that nested functions
   * capture it like any binding. */
  key: ts.Symbol;
  /** isKept's answer, once asked. */
  kept?: boolean;
  /** The slot's type, once a lowering needed it: a function's own, or DYN. */
  type?: IrType;
  /** A construction lowered ahead of the literal reads the slot. */
  read: boolean;
}

interface OptionFacts {
  /** The options a slot may keep (isKept decides). */
  byNode: Map<ts.Node, KeptOption>;
  byDecl: Map<ts.VariableDeclaration, KeptOption[]>;
}

/* ── which options to keep ───────────────────────────────────────────── */

const PRIMITIVE = ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null;

const allOf = (t: ts.Type, flags: number): boolean =>
  (t.isUnionType() ? t.getTypes() : [t]).every((m) => (m.flags & flags) !== 0);

/** Does `decl` declare an exported variable of a namespace? That is a
 * property of an object, which `N.x = v` writes; TypeScript objects for a
 * `const`, but a suppressed error leaves a write that runs. */
function namespaceExport(decl: ts.Node): boolean {
  let root = decl;
  while (ts.isBindingElement(root)) root = root.parent.parent;
  return ts.isVariableDeclaration(root) && ts.isVariableStatement(root.parent.parent) && ts.isModuleBlock(root.parent.parent.parent) &&
    (ts.getCombinedModifierFlags(root) & ts.ModifierFlags.Export) !== 0;
}

/** Does evaluating `node` again, anywhere its bindings are visible, give
 * the value it gave, with no effect: a constant, a binding that keepsValue,
 * or an operator over those? Anything else gets a slot: where the text does
 * not show that a value stays, the one read at the literal counts. */
export function settled(L: Lowerer, node: ts.Expression): boolean {
  const e = stripValueWrappers(node);
  if (constantValueOf(L, e) !== null) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isIdentifier(e)) {
    const sym = L.peekValueSymbol(e);
    const decls = sym ? L.checker.declarationsOf(sym) : [];
    // `undefined`, NaN, Infinity: no declaration of the program's.
    if (!sym || decls.length === 0) return e.text === "undefined";
    if (decls.every((d) => d.getSourceFile().isDeclarationFile)) return e.text === "undefined" || e.text === "NaN" || e.text === "Infinity";
    return keepsValue(L, sym) && !decls.some(namespaceExport);
  }
  // An operator converts an object by calling into it: primitives only.
  const plain = (x: ts.Expression): boolean => allOf(L.checker.getTypeAtLocation(x), PRIMITIVE) && settled(L, x);
  if (ts.isPrefixUnaryExpression(e)) {
    return e.operator !== ts.SyntaxKind.PlusPlusToken && e.operator !== ts.SyntaxKind.MinusMinusToken && plain(e.operand);
  }
  if (ts.isVoidExpression(e)) return settled(L, e.expression);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    return (op < ts.SyntaxKind.FirstAssignment || op > ts.SyntaxKind.LastAssignment) && plain(e.left) && plain(e.right);
  }
  return ts.isConditionalExpression(e) && plain(e.condition) && settled(L, e.whenTrue) && settled(L, e.whenFalse);
}

/** Is `node`'s value typed `any` or `unknown`: itself, or what an
 * assertion or a narrowing gave another type, in any arm? */
function untyped(L: Lowerer, node: ts.Expression): boolean {
  const loose = (t: ts.Type): boolean => (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  const e = stripValueWrappers(node);
  if (loose(L.checker.getTypeAtLocation(node)) || loose(L.checker.getTypeAtLocation(e))) return true;
  if (ts.isIdentifier(e)) {
    const sym = L.peekValueSymbol(e);
    return sym !== null && loose(L.checker.getTypeOfSymbol(sym));
  }
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
    if (untyped(L, e.expression)) return true;
    const member = ts.isPropertyAccessExpression(e) ? symbolOf(L, e.name) : null;
    return member != null && loose(L.checker.getTypeOfSymbol(member));
  }
  if (ts.isConditionalExpression(e)) return untyped(L, e.whenTrue) || untyped(L, e.whenFalse);
  return ts.isBinaryExpression(e) && (untyped(L, e.right) || (LOGICAL.has(e.operatorToken.kind) && untyped(L, e.left)));
}

/** The operators that may answer their left operand. */
const LOGICAL: ReadonlySet<ts.SyntaxKind> = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken]);

/** May a slot keep the option `name` with the value `node`, as far as the
 * checker's types say? A switch of any primitive kind; a highWaterMark
 * only where no check of the kept value can fail. */
function mayKeep(L: Lowerer, name: string, node: ts.Expression): boolean {
  if (untyped(L, node)) return false;
  const number = ts.TypeFlags.NumberLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null;
  return CALLBACKS.has(name) || allOf(L.checker.getTypeAtLocation(node), MARKS.has(name) ? number : PRIMITIVE);
}

/** Does a slot keep `o`: is it a scalar, or a callback whose function type
 * boxes? Asked only while the literal or a construction of it is lowered,
 * because mapping a type registers what it names. One answer for every use,
 * so it is found without the type arguments of the instance that asks
 * first, and a refusal of the mapping is only a no: the lowering reports
 * its own. */
const isKept = (L: Lowerer, o: KeptOption): boolean => (o.kept ??= !CALLBACKS.has(o.name) || mappedCallback(L, o.node) !== null);

/** Gives `o`'s slot its type; a module's gets its storage. */
function setType(L: Lowerer, o: KeptOption, type: IrType): IrType {
  o.type = type;
  if (o.global !== null) L.globalsList.push({ id: o.global, name: o.key.name, type, mutable: true });
  return type;
}

/** What the type of the callback value `node` maps to, where a slot can
 * hold it. */
function mappedCallback(L: Lowerer, node: ts.Expression): IrType | null {
  const { diagSink, typeParamBindings, typeParamTsBindings } = L;
  L.diagSink = [];
  L.typeParamBindings = null;
  L.typeParamTsBindings = null;
  try {
    const t = L.checker.getTypeAtLocation(node);
    return callbackSlot(L, L.mapTypeOf(t) ?? dynFallbackType(L, node, t));
  } catch {
    return null;
  } finally {
    L.diagSink = diagSink;
    L.typeParamBindings = typeParamBindings;
    L.typeParamTsBindings = typeParamTsBindings;
  }
}

/** The type of the slot that keeps a callback value of type `t`: its own,
 * where a construction can box it; null where none can. */
function callbackSlot(L: Lowerer, t: IrType | null): IrType | null {
  if (t?.kind === "dyn" || t?.kind === "jsval") return DYN;
  return t !== null && canBoxFuncIntoDyn(t, (id) => L.shapes.get(id), (id) => L.unions.get(id)) ? t : null;
}

/** The stream class `new X(...)` or `super(...)` constructs, if one. */
function constructsStream(L: Lowerer, call: ts.NewExpression | ts.CallExpression): boolean {
  let callee: ts.Expression = call.expression;
  if (callee.kind === ts.SyntaxKind.SuperKeyword) {
    let cls: ts.Node = call;
    while (cls !== undefined && !ts.isClassDeclaration(cls) && !ts.isClassExpression(cls)) cls = cls.parent;
    const base = cls?.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (base === undefined) return false;
    callee = base.expression;
  }
  callee = stripValueWrappers(callee);
  const sym = ts.isIdentifier(callee) ? L.peekValueSymbol(callee) : ts.isPropertyAccessExpression(callee) ? symbolOf(L, callee.name) : null;
  return builtinStreamInfoOf(L, sym) !== null;
}

/** Can code that does not name the options binding hold its object: is one
 * of the bindings `syms` exported, or named other than as a stream
 * construction's argument (`args`), as the receiver of a member's read, or
 * as the initializer of another of them? */
function escapes(L: Lowerer, syms: ReadonlySet<ts.Symbol>, args: ReadonlySet<ts.Node>): boolean {
  const names = new Set<string>();
  for (const s of syms) {
    const decl = L.checker.valueDeclarationOf(s);
    if (decl === undefined || !ts.isVariableDeclaration(decl) || (ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Export) !== 0) return true;
    names.add(s.name);
  }
  const heldBy = (d: ts.Node): boolean => {
    if (!ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name)) return false;
    const sym = L.checker.getSymbolAtLocation(d.name);
    return sym !== undefined && syms.has(sym);
  };
  let out = false;
  const visit = (n: ts.Node): void => {
    if (out || ts.isTypeQueryNode(n)) return;
    ts.forEachChild(n, visit);
    if (!ts.isIdentifier(n) || !names.has(n.text) || args.has(n)) return;
    const p = n.parent;
    // A property's or a member's name, not the binding.
    if ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isMethodDeclaration(p)) return;
    const sym = ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p)
      : ts.isExportSpecifier(p) ? null : L.peekValueSymbol(n);
    if (sym !== null && (sym === undefined || !syms.has(sym))) return;
    if (ts.isVariableDeclaration(p) && p.name === n) return;
    let e: ts.Node = n;
    while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent) || ts.isAsExpression(e.parent)) e = e.parent;
    if (args.has(e) || (ts.isVariableDeclaration(e.parent) && e.parent.initializer === e && heldBy(e.parent))) return;
    if (ts.isPropertyAccessExpression(e.parent) && e.parent.expression === e && !written(e.parent)) {
      // A method called on the object gets it as `this`.
      const up = e.parent.parent;
      if (!((ts.isCallExpression(up) || ts.isTaggedTemplateExpression(up)) && (ts.isCallExpression(up) ? up.expression : up.tag) === e.parent)) return;
    }
    out = true;
  };
  for (const sf of L.program.getSourceFiles()) if (!sf.isDeclarationFile) visit(sf);
  return out;
}

/** Does the program name the stream module: is one of its string literals
 * (an import's, a re-export's or a require's specifier) that name? A
 * program's own file must, or a package's declarations, for a stream class
 * to have a name to construct: the shipped declarations export the classes
 * from this module alone. Text is only a first look (a literal may spell
 * the name with any escape, `"str\eam"` too): a comment or another word is
 * no literal. */
function namesStreamModule(L: Lowerer): boolean {
  return L.program.getSourceFiles().some((sf) => {
    if (L.isStdlibFile(sf) || !/stream|\\/.test(sf.text)) return false;
    let found = false;
    ts.walkPreorder(sf, (n) => {
      if (!ts.isStringLiteralLike(n) || canonicalBuiltinModule(n.text) !== "stream") return;
      found = true;
      return "stop";
    });
    return found;
  });
}

const factsOf = new WeakMap<Lowerer, OptionFacts>();

/** The program's options a slot may keep. Found ahead of any lowering that
 * needs one, since a function's construction may lower before the literal
 * it reads, or after. Recorded once they are all found. */
function optionFacts(L: Lowerer): OptionFacts {
  const known = factsOf.get(L);
  if (known !== undefined) return known;
  const out: OptionFacts = { byNode: new Map(), byDecl: new Map() };
  if (namesStreamModule(L)) findOptions(L, out);
  factsOf.set(L, out);
  return out;
}

/** `ask`'s answer; `none` where the checker crashes on the question
 * (isCheckerPanic): the code asked about may never run. */
function asked<T>(ask: () => T, none: T): T {
  try {
    return ask();
  } catch (e) {
    if (isCheckerPanic(e)) return none;
    throw e;
  }
}

function findOptions(L: Lowerer, out: OptionFacts): void {
  const files = L.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile);
  // The literals constructions follow a binding to, with the bindings.
  const literals = new Map<ts.ObjectLiteralExpression, Set<ts.Symbol>>();
  const args = new Set<ts.Node>();
  for (const sf of files) {
    ts.walkPreorder(sf, (n) => {
      if (!ts.isNewExpression(n) && !(ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword)) return;
      const arg = n.arguments?.[0];
      if (arg === undefined || n.arguments!.length !== 1) return;
      let named: ts.Expression = arg;
      while (ts.isParenthesizedExpression(named)) named = named.expression;
      if (!ts.isIdentifier(named) || !asked(() => constructsStream(L, n), false)) return;
      args.add(named).add(arg);
      const holders: ts.Identifier[] = [];
      const lit = asked(() => followOptionsArg(L, named, holders, true), undefined);
      if (!lit || !ts.isObjectLiteralExpression(lit)) return;
      let syms = literals.get(lit);
      if (syms === undefined) literals.set(lit, (syms = new Set()));
      for (const h of holders) syms.add(L.peekValueSymbol(h)!);
    });
  }
  for (const [lit, syms] of literals) {
    let up: ts.Node = lit.parent;
    while (ts.isParenthesizedExpression(up)) up = up.parent;
    const decl = up as ts.VariableDeclaration;
    const home = decl.parent.parent;
    const list = ts.isVariableStatement(home) ? home.parent : null;
    const once = list !== null && (ts.isSourceFile(list) || L.nsBlocks.get(list) === "flattened");
    let escaped: boolean | undefined;
    for (const p of lit.properties) {
      if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) continue;
      const node = ts.isPropertyAssignment(p) ? p.initializer : p.name as ts.Identifier;
      const name = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null;
      if (name === null || (!MARKS.has(name) && !SWITCHES.has(name) && !CALLBACKS.has(name))) continue;
      const writes = propWrites(L);
      if ((writes.anyName || writes.names.has(name)) && (escaped ??= asked(() => escapes(L, syms, args), true))) continue;
      if (list === null || (!once && !ts.isBlock(list)) || asked(() => settled(L, node), true)) continue;
      if (!asked(() => mayKeep(L, name, node), false)) continue;
      const kept: KeptOption = {
        node, name, decl,
        global: once ? `%g.sopt.${out.byNode.size}` : null,
        key: { name: `%sopt.${name}` } as unknown as ts.Symbol,
        read: false,
      };
      out.byNode.set(node, kept);
      out.byDecl.set(decl, [...(out.byDecl.get(decl) ?? []), kept]);
    }
  }
}

/* ── the literal's side ──────────────────────────────────────────────── */

/** `v` as the dynamic value a slot holds; null and undefined have no
 * standalone local, so they are their literals. */
function boxed(v: IrExpr): IrExpr {
  const d = asDynOperand(v);
  return d.type.kind === "dyn" ? d : { kind: "dynFrom", value: d, type: DYN, loc: v.loc };
}

/** `v` at the slot's `type`: boxed, or as the function type a construction
 * lowered ahead of the literal expected. */
const asSlot = (v: IrExpr, type: IrType): IrExpr =>
  type.kind === "dyn" ? boxed(v) : { kind: "dynCheck", value: boxed(v), type, loc: v.loc };

/** Does `root` (IR) store into the slot `id`? */
function stores(root: unknown, id: string): boolean {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const n = stack.pop();
    if (n === null || typeof n !== "object") continue;
    const rec = n as Record<string, unknown>;
    if (rec["kind"] === "assign" && rec["localId"] === id) return true;
    for (const k in rec) if (k !== "loc" && k !== "type") stack.push(rec[k]);
  }
  return false;
}

/** The statements of `const opts = <literal>` (`lower`), keeping the
 * options its constructions read. Statements as they are for any other
 * declaration. */
export function keepOptions(L: Lowerer, decl: ts.VariableDeclaration, lower: () => IrStmt[]): IrStmt[] {
  const kept = optionFacts(L).byDecl.get(decl)?.filter((o) => isKept(L, o)) ?? [];
  if (kept.length === 0) return lower();
  const loc = locOf(decl);
  const nodes: ts.Node[] = [];
  const before: IrStmt[] = [];
  const slots = kept.map((o) => {
    let local: IrLocal | null = null;
    const keep = (_: Lowerer, v: IrExpr): IrExpr => {
      const at = v.loc;
      const own = CALLBACKS.has(o.name) ? callbackSlot(L, v.type) : DYN;
      if (own === null) return v;
      const type = o.type ?? setType(L, o, own);
      const id = o.global ?? (local ??= L.declareHiddenMutableLocal("%sopt.v", type)).id;
      const into = (value: IrExpr): IrStmt => ({ kind: "assign", localId: id, value: typeEquals(value.type, type) ? value : asSlot(value, type), loc: at });
      if (v.type.kind === "void") return { kind: "seqExpr", stmts: [into(dynUndefinedExpr(at))], result: v, type: v.type, loc: at };
      if (isUnitType(v.type)) {
        const unit: IrExpr = { kind: "unitLit", unit: v.type.kind === "nullT" ? "null" : "undefined", type: v.type, loc: at };
        const run: IrStmt[] = v.kind === "unitLit" ? [] : [{ kind: "exprStmt", expr: v, loc: at }];
        return { kind: "seqExpr", stmts: [...run, into(unit)], result: unit, type: v.type, loc: at };
      }
      const t = L.declareHiddenLocal("%sopt.t", v.type);
      const ref = (): IrExpr => ({ kind: "varRef", localId: t.id, type: v.type, loc: at });
      return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: v, loc: at }, into(ref())], result: ref(), type: v.type, loc: at };
    };
    // The assertions around a value are lowered through or past: whichever
    // the literal's lowering reaches stores the value.
    for (let e = o.node; ; ) {
      capturedValues.set(e, keep);
      nodes.push(e);
      if (!ts.isParenthesizedExpression(e) && !ts.isAsExpression(e) && !ts.isNonNullExpression(e) && !ts.isSatisfiesExpression(e) && !ts.isTypeAssertion(e)) break;
      e = e.expression;
    }
    return { o, slot: () => local };
  });
  let stmts: IrStmt[];
  try {
    stmts = lower();
  } finally {
    for (const n of nodes) capturedValues.delete(n);
  }
  const after: IrStmt[] = [];
  for (const { o, slot: made } of slots) {
    const local = made();
    const id = o.global ?? local?.id;
    if (id === undefined || !stores(stmts, id)) {
      // The declaration does not evaluate the option (a member a JavaScript
      // literal drops): neither does this. Constructions lower it again.
      if (o.read) L.noLowering(`the stream option '${o.name}' of an options object that leaves it out`, o.node, "write the option in the options literal at the construction");
      o.kept = false;
      continue;
    }
    if (local === null) continue;
    const { type } = local;
    before.push({ kind: "varDecl", localId: id, init: type.kind === "dyn" ? dynUndefinedExpr(loc) : null, loc });
    const value: IrExpr = { kind: "varRef", localId: id, type, loc };
    const box = L.bindingIn(L.ctx, o.key);
    if (box !== null) {
      after.push({ kind: "assign", localId: box.id, value: { kind: "recordLit", fields: [{ name: "value", value }], type: box.type, loc }, loc });
      continue;
    }
    const slot = L.declareHiddenLocal("%sopt", type);
    L.scopes[L.scopes.length - 1]!.set(o.key, slot);
    after.push({ kind: "varDecl", localId: slot.id, init: value, loc });
  }
  return [...before, ...stmts, ...after];
}

/* ── the construction's side ─────────────────────────────────────────── */

/** The value kept for the option whose expression is `node`, or null where
 * none is or this place cannot reach it. */
export function keptOption(L: Lowerer, node: ts.Expression): IrExpr | null {
  const o = optionFacts(L).byNode.get(node);
  if (o === undefined || !isKept(L, o)) return null;
  const loc = locOf(node);
  const early = o.type === undefined;
  // A JavaScript literal drops a name that has no lowering: refused here.
  if (early && isJsSourceFile(node.getSourceFile()) && ts.isIdentifier(stripValueWrappers(node)) && probeLower(L, node) === null) return null;
  // Ahead of the literal, its type is what the checker's maps to.
  const type = o.type ?? (CALLBACKS.has(o.name) && !L.sharedDynamic ? mappedCallback(L, node)! : DYN);
  let value: IrExpr;
  if (o.global !== null) value = { kind: "varRef", localId: o.global, type, loc };
  else {
    const local = slotOf(L, o, type, loc);
    if (local === null) return null;
    const ref: IrExpr = { kind: "varRef", localId: local.id, type: local.type, loc };
    value = local.type.kind === "record" ? { kind: "recordGet", obj: ref, shapeId: local.type.shapeId, field: "value", type, loc } : ref;
  }
  if (early) {
    setType(L, o, type);
    o.read = true;
  }
  return value;
}

function slotOf(L: Lowerer, o: KeptOption, type: IrType, loc: SrcLoc): IrLocal | null {
  const own = L.bindingIn(L.ctx, o.key);
  if (own !== null) return own;
  let at = L.fnStack.length - 2;
  while (at >= 0 && L.bindingIn(L.fnStack[at]!, o.key) === null) at--;
  if (at >= 0) return reachable(L, L.fnStack[at]!) ? L.resolveKey(o.key) : null;
  // A function ahead of the literal: the box it will fill, empty.
  const stmt = o.decl.parent.parent;
  for (let i = L.activeStmtLists.length - 1; i >= 0; i--) {
    const entry = L.activeStmtLists[i]!;
    const idx = entry.stmts.indexOf(stmt as ts.Statement);
    if (idx < 0) continue;
    if (idx < entry.index || entry.ctx === L.ctx || !reachable(L, entry.ctx)) return null;
    // An async function's body has no box per iteration for a closure built
    // ahead of the declaration (smb/hoist.ts, planBoxes).
    if (entry.ctx.isAsync === true && inLoop(stmt)) return null;
    const { ctx } = entry;
    const name = (o.decl.name as ts.Identifier).text;
    const count = ctx.localCounters.get(name) ?? 0;
    ctx.localCounters.set(name, count + 1);
    const box: IrType = { kind: "record", shapeId: L.shapes.intern([{ name: "value", type }]) };
    const local: IrLocal = { id: `${name}.${count}`, name, type: box, mutable: false, boxed: true, tdz: true };
    ctx.locals.push(local);
    entry.frame.set(o.key, local);
    entry.out.push({ kind: "varDecl", localId: local.id, init: null, loc });
    return L.resolveKey(o.key);
  }
  return null;
}

/** Can the function being lowered capture a binding of `owner`: every
 * function between takes captures, and `owner` is no generator, whose
 * resumption keeps no box of a loop's (smb/hoist.ts, planBoxes)? */
function reachable(L: Lowerer, owner: FnCtx): boolean {
  const from = L.fnStack.indexOf(owner);
  return from >= 0 && owner.generator == null && L.fnStack.slice(from + 1).every((c) => c.captures !== null);
}

function inLoop(node: ts.Node): boolean {
  for (let n = node.parent; n !== undefined && !ts.isFunctionLike(n); n = n.parent) {
    if (ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) return true;
  }
  return false;
}
