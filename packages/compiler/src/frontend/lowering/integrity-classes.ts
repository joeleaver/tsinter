/* `Object.freeze` / `seal` / `preventExtensions` and `Object.isFrozen` /
 * `isSealed` / `isExtensible` on a program class itself or on its
 * prototype (SEMANTICS.md S156). The operand must BE the class exactly
 * (`exactClassOfReceiver`: its name, or a const holding the class
 * expression or name), or `X.prototype` of such an X. A class value that
 * could hold a subclass, and plain functions, keep GH #383's stop
 * (lower-integrity.ts refuseFunctionLike).
 *
 * Each class has two integrity levels, its static side (the class object)
 * and its prototype side (0 extensible, 1 not extensible, 2 sealed, 3
 * frozen), stored in an f64 module global per side, allocated only when
 * the program both changes that side and queries it (the program scan
 * below). Otherwise a mutator is the evaluation of its operand alone,
 * which is exact: nothing the program can express observes the level.
 *
 *   - Nothing else reads a class's own attributes: adding a static,
 *     writing a method, defineProperty and every crossing of a class into
 *     dynamic code refuse already. A write to an existing static FIELD is
 *     the one exception, and Node rejects it only after freeze; its
 *     TypeError quotes the class's type-stripped source text, which a
 *     compiled program does not carry. So a static write to any class the
 *     program freezes refuses at compile time, by name (Joe's ruling 3(i),
 *     2026-12-15). A seal or preventExtensions lets that write through, as
 *     Node does.
 *   - A static field is DEFINED on the class while the class body runs:
 *     a mutator that runs before the last static field is defined makes
 *     Node throw. Only code inside the class's own body can reach the
 *     class then (outside it the binding is still in its TDZ), so a
 *     mutator inside the body of a class with static fields refuses.
 *   - A class a loop evaluates is a new class object each time: where it
 *     would need a stored level, the mutator and the query refuse.
 *
 * The queries answer as Node does over a class's own properties:
 *   static side   isExtensible = lv == 0; isSealed = lv >= 2 (`length`
 *                 and `name` stay configurable at 1); isFrozen = lv == 3,
 *                 or lv == 2 when the class has no writable data property
 *                 (no public static field, `declare` ones excepted, and no
 *                 public static method; accessors do not count).
 *   prototype     isExtensible = lv == 0; isSealed = lv >= 2 (`constructor`
 *                 is configurable); isFrozen = lv == 3 (it is writable). */
import * as ts from "../ts7/adapter.js";
import { BOOL, F64, type IrExpr, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../program.js";
import type { ClassInfo } from "./classes/class-info.js";
import { objectStaticMember } from "../types/static-alias.js";
import { evaluatedOnce } from "./fn-box-facts.js";
import type { Lowerer } from "./lowerer.js";

type Side = "static" | "prototype";
type ClassNode = ts.ClassLikeDeclaration;

const MUTATORS: Readonly<Record<string, 1 | 2 | 3>> = { preventExtensions: 1, seal: 2, freeze: 3 };
const QUERIES = new Set(["isFrozen", "isSealed", "isExtensible"]);

/** What the whole program does to classes, by the scan below. */
interface ClassIntegrityFacts {
  /** The sides some mutator changes. */
  mutated: Map<ClassNode, Set<Side>>;
  /** The sides some query reads. */
  observed: Map<ClassNode, Set<Side>>;
  /** The classes some `Object.freeze` freezes (their static side). */
  frozen: Set<ClassNode>;
}

const factsByLowerer = new WeakMap<Lowerer, ClassIntegrityFacts>();
const levelGlobals = new WeakMap<Lowerer, Map<string, string>>();

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
const cmp = (op: "===" | ">=" | "<", left: IrExpr, n: number, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right: num(n, loc), type: BOOL, loc });

const strip = (e: ts.Expression): ts.Expression => {
  let inner = e;
  while (ts.isParenthesizedExpression(inner) || ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isNonNullExpression(inner)) inner = inner.expression;
  return inner;
};

/** The operand's class identifier and side, or null when it is neither a
 * bare identifier nor `identifier.prototype`. */
function operandOf(arg: ts.Expression): { target: ts.Identifier; side: Side } | null {
  const inner = strip(arg);
  if (ts.isIdentifier(inner)) return { target: inner, side: "static" };
  if (ts.isPropertyAccessExpression(inner) && !inner.questionDotToken && inner.name.text === "prototype" && ts.isIdentifier(inner.expression)) {
    return { target: inner.expression, side: "prototype" };
  }
  return null;
}

/** The class declaration an identifier names exactly, by symbols alone
 * (the scan runs before every class expression has its ClassInfo): the
 * class's own name, or a const whose initializer is a class expression or
 * a class's name. exactClassOfReceiver's rule, which decides what lowers;
 * the scan may answer more (a decorated name), never less. */
function exactClassNodeOf(L: Lowerer, id: ts.Identifier): ClassNode | null {
  const symbol = L.resolveValueSymbol(id);
  if (!symbol) return null;
  const direct = L.classBySymbol.get(symbol);
  if (direct?.decl) return direct.decl;
  const decl = L.checker.valueDeclarationOf(symbol);
  if (decl === undefined) return null;
  if (ts.isClassDeclaration(decl) || ts.isClassExpression(decl)) return decl;
  if (!ts.isVariableDeclaration(decl) || decl.initializer === undefined || !ts.isVariableDeclarationList(decl.parent) || (decl.parent.flags & ts.NodeFlags.Const) === 0) return null;
  let init: ts.Expression = decl.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (ts.isClassExpression(init)) return init;
  if (!ts.isIdentifier(init)) return null;
  const initSym = L.resolveValueSymbol(init);
  const aliased = initSym ? L.classBySymbol.get(initSym) : undefined;
  if (aliased?.decl) return aliased.decl;
  const initDecl = initSym ? L.checker.valueDeclarationOf(initSym) : undefined;
  return initDecl !== undefined && ts.isClassDeclaration(initDecl) ? initDecl : null;
}

/** A call through a constant of a JavaScript module (static-alias.ts). Such
 * a call over a class is refused where it lowers (classOperand), and left
 * out of the scan: the module's code may never run (the program exits
 * first), and a class it alone freezes must keep its writes. */
function jsAliasCall(L: Lowerer, call: ts.CallExpression): boolean {
  const alias = L.staticAliases.ofCallee(call.expression);
  return alias !== null && isJsSourceFile(alias.decl.getSourceFile());
}

/** The program's class mutators and queries, scanned once per build, and
 * only when some lowering asks (a program that never touches a class's
 * integrity pays nothing). */
function factsOf(L: Lowerer): ClassIntegrityFacts {
  const known = factsByLowerer.get(L);
  if (known !== undefined) return known;
  const facts: ClassIntegrityFacts = { mutated: new Map(), observed: new Map(), frozen: new Set() };
  const add = (map: Map<ClassNode, Set<Side>>, node: ClassNode, side: Side): void => {
    const sides = map.get(node) ?? new Set<Side>();
    sides.add(side);
    map.set(node, sides);
  };
  const visit = (n: ts.Node): void => {
    if (!ts.isCallExpression(n) || n.arguments.length === 0) return;
    if (ts.isPropertyAccessExpression(n.expression) && MUTATORS[n.expression.name.text] === undefined && !QUERIES.has(n.expression.name.text)) return;
    const member = objectStaticMember(L.staticAliases, n, (e) => L.isStdlibGlobal(e, "Object"));
    if (member === null || jsAliasCall(L, n)) return;
    const mutator = MUTATORS[member];
    if (mutator === undefined && !QUERIES.has(member)) return;
    const operand = operandOf(n.arguments[0]!);
    const node = operand === null ? null : exactClassNodeOf(L, operand.target);
    if (operand === null || node === null) return;
    if (mutator === undefined) {
      add(facts.observed, node, operand.side);
      return;
    }
    add(facts.mutated, node, operand.side);
    if (mutator === 3 && operand.side === "static") facts.frozen.add(node);
  };
  for (const sf of L.program.getSourceFiles()) {
    if (!sf.isDeclarationFile && !sf.fileName.endsWith(".json")) ts.walkPreorder(sf, visit);
  }
  factsByLowerer.set(L, facts);
  return facts;
}

const has = (map: Map<ClassNode, Set<Side>>, node: ClassNode, side: Side): boolean => map.get(node)?.has(side) === true;

const modifierKinds = (m: ts.ClassElement): ts.SyntaxKind[] => (ts.canHaveModifiers(m) ? (ts.getModifiers(m) ?? []) : []).map((k) => k.kind);

/** A static property declaration Node defines on the class (`declare`
 * ones are erased with the types). */
function isDefinedStaticField(m: ts.ClassElement): boolean {
  const kinds = modifierKinds(m);
  return ts.isPropertyDeclaration(m) && kinds.includes(ts.SyntaxKind.StaticKeyword) && !kinds.includes(ts.SyntaxKind.DeclareKeyword);
}

/** Whether the class object has a writable own data property past
 * `length`, `name` and `prototype` (none of which is writable): a public
 * static field (an auto-accessor is an accessor) or a public static
 * method. */
function hasWritableStatic(decl: ClassNode): boolean {
  return decl.members.some((m) => {
    if ((ts.isPropertyDeclaration(m) || ts.isMethodDeclaration(m)) && ts.isPrivateIdentifier(m.name)) return false;
    const kinds = modifierKinds(m);
    if (!kinds.includes(ts.SyntaxKind.StaticKeyword)) return false;
    if (ts.isMethodDeclaration(m)) return m.body !== undefined;
    return isDefinedStaticField(m) && !kinds.includes(ts.SyntaxKind.AccessorKeyword);
  });
}

/** The module global holding `info`'s level on `side`, registered on
 * first use. One global is one class object: a class evaluated more than
 * once (in a loop) is a new object each time in Node, with its own level,
 * so a level it needs stops by name at `blame`. */
function levelGlobal(L: Lowerer, info: ClassInfo, decl: ClassNode, side: Side, blame: ts.CallExpression, member: string): string {
  if (!evaluatedOnce(decl)) {
    L.unsupported("SC1090", blame, `Object.${member} of the class '${info.def.jsName ?? info.def.name}', which may be evaluated more than once (each evaluation, as in a loop, is a new class with its own integrity level)`);
  }
  let byKey = levelGlobals.get(L);
  if (byKey === undefined) levelGlobals.set(L, (byKey = new Map()));
  const key = `${L.classNamer(decl)}.${side}`;
  let id = byKey.get(key);
  if (id === undefined) {
    id = `%g.lv.${key}`;
    byKey.set(key, id);
    L.globalsList.push({ id, name: `${info.def.jsName ?? info.def.name}.%integrity.${side}`, type: F64, mutable: true });
  }
  return id;
}

function within(node: ts.Node, ancestor: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) if (n === ancestor) return true;
  return false;
}

/** The exact class the operand of `call` names, with its side, or null. */
function classOperand(L: Lowerer, call: ts.CallExpression, arg: ts.Expression): { info: ClassInfo; decl: ClassNode; side: Side; target: ts.Identifier } | null {
  const operand = operandOf(arg);
  if (operand === null) return null;
  const info = L.exactClassOfReceiver(operand.target);
  const decl = info?.decl ?? null;
  if (info === null || decl === null || info.def.runtime === true) return null;
  if (jsAliasCall(L, call)) {
    L.unsupported("SC1090", call, `${call.expression.getText()}(…) on the class '${info.def.jsName ?? info.def.name}' through a constant of a JavaScript module (call the Object static itself)`);
  }
  return { info, decl, side: operand.side, target: operand.target };
}

/** Mutator `member` (one of the three) of an exact class operand: the
 * statements raising its level, after its stops. */
function mutatorRaise(L: Lowerer, call: ts.CallExpression, member: string, op: NonNullable<ReturnType<typeof classOperand>>): IrStmt[] {
  const { info, decl, side } = op;
  const level = MUTATORS[member]!;
  const loc = locOf(call);
  const display = info.def.jsName ?? info.def.name;
  if (within(call, decl) && decl.members.some(isDefinedStaticField)) {
    L.unsupported("SC1090", call, `Object.${member} of the class '${display}' inside its own body (it may run before the class's static fields are all defined, where Node throws)`);
  }
  if (!has(factsOf(L).observed, decl, side)) return [];
  // Levels only rise: the mutator raises a lower level to its own.
  const id = levelGlobal(L, info, decl, side, call, member);
  const lv: IrExpr = { kind: "varRef", localId: id, type: F64, loc };
  return [{ kind: "if", cond: cmp("<", lv, level, loc), then: [{ kind: "assign", localId: id, value: num(level, loc), loc }], else_: null, loc }];
}

/** The single argument of `Object.<member>(arg)`, when `expr` is that call
 * on the global Object, or null. */
function objectCallArg(L: Lowerer, expr: ts.Expression): { call: ts.CallExpression; member: string; arg: ts.Expression } | null {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isCallExpression(e)) return null;
  if (e.arguments.length !== 1 || ts.isSpreadElement(e.arguments[0]!)) return null;
  const member = objectStaticMember(L.staticAliases, e, (r) => L.isStdlibGlobal(r, "Object"));
  return member === null ? null : { call: e, member, arg: e.arguments[0]! };
}

/** An expression statement that is a mutator of an exact class or its
 * prototype: only the raise, if anything observes the level (evaluating
 * the bare class name has no effect, and its TDZ check is owed to the
 * statement by the module-TDZ source coverage). Null for any other
 * statement. */
export function lowerClassIntegrityStatement(L: Lowerer, expr: ts.Expression): IrStmt | null {
  const c = objectCallArg(L, expr);
  if (c === null || MUTATORS[c.member] === undefined) return null;
  const op = classOperand(L, c.call, c.arg);
  if (op === null) return null;
  return { kind: "block", body: mutatorRaise(L, c.call, c.member, op), loc: locOf(expr) };
}

/** `Object.<member>(arg)` as a value, where `arg` is exactly a program class
 * or its prototype, or null when it is neither (the caller's fences
 * answer). */
export function lowerClassIntegrity(L: Lowerer, call: ts.CallExpression, member: string, arg: ts.Expression): IrExpr | null {
  const op = classOperand(L, call, arg);
  if (op === null) return null;
  const { info, decl, side } = op;
  const loc = locOf(call);
  if (MUTATORS[member] !== undefined) {
    if (side === "prototype") {
      L.unsupported("SC1090", call, `the value of Object.${member}(${info.def.jsName ?? info.def.name}.prototype) (a class's prototype has no value form)`);
    }
    const stmts = mutatorRaise(L, call, member, op);
    const result = L.lowerExpr(op.target);
    return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
  }
  if (!QUERIES.has(member)) return null;
  if (!has(factsOf(L).mutated, decl, side)) return bool(member === "isExtensible", loc);
  const lv: IrExpr = { kind: "varRef", localId: levelGlobal(L, info, decl, side, call, member), type: F64, loc };
  if (member === "isExtensible") return cmp("===", lv, 0, loc);
  if (member === "isSealed") return cmp(">=", lv, 2, loc);
  if (side === "static" && !hasWritableStatic(decl)) return cmp(">=", lv, 2, loc);
  return cmp("===", lv, 3, loc);
}

/** The compile-time refusal of a write to the static field `name` that
 * `declarer` declares, when the program freezes `declarer` (see the
 * header). */
export function refuseFrozenStaticWrite(L: Lowerer, declarer: ClassInfo, name: string, node: ts.Node): void {
  if (declarer.decl === null || !factsOf(L).frozen.has(declarer.decl)) return;
  const display = declarer.def.jsName ?? declarer.def.name;
  L.unsupported(
    "SC1090",
    node,
    `assigning the static '${name}' of '${display}' (the program freezes '${display}', and once it is frozen Node's TypeError for this write quotes the class's type-stripped source text, which a compiled program does not carry)`,
  );
}
