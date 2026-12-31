/* TRIAL (GH #1177, not for merging): a function whose result is a generic
 * function. `const over = (min) => <T>(list: T[]) => …` is known by name; its
 * call gives a hidden record of closures, one per instance the calls of `far`
 * (`const far = over(3)`) ask for. The factory's body is lowered after all
 * else, the literal once per instance in its open frame; the frame is opened
 * again for an instance asked for later. The type stays
 * unmapped: any other use is refused as ever. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { type FnCtx, newFnCtx } from "../fn-ctx.js";
import { PoisonError } from "../lower-errors.js";
import { enforceLibBoundary } from "../lib-boundary.js";
import { funcTypeOfShapes, type ParamShape } from "./params.js";
import { type GenericFnInfo, type GenericInstance, genericCallInstance, withInstanceDepth } from "./generic-instances.js";
import { fenceGenericSignatureResult } from "./signatures.js";

type Rec = IrType & { kind: "record" };
interface Factory {
  fn: ts.ArrowFunction;
  lit: ts.ArrowFunction | ts.FunctionExpression;
  name: string;
  info: GenericFnInfo;
  shape: IrRecordShape;
  type: Rec;
  insts: GenericInstance[];
  /** Null until the first call of the factory. */
  params: ParamShape[] | null;
  /** Where its body returns the literal, once lowered: the record's fields and
   * the frame, in which further instances are lowered later. */
  site: { fields: { name: string; value: IrExpr }[]; ctx: FnCtx; scopes: FnCtx["scopes"]; lower: () => IrExpr } | null;
  /** Its body was lowered, or refused. */
  done: boolean;
}
/** `const far = over(3)`: its record is a global, or a local under `key`. */
interface Binding { factory: Factory; call: ts.CallExpression; key: ts.Symbol; global: string | null }

class Factories {
  readonly bySymbol = new Map<ts.Symbol, Factory | null>();
  readonly bindings = new Map<ts.Symbol, Binding | null>();
  readonly byInfo = new Map<GenericFnInfo, Factory>();
  /** The factory whose body is being lowered. */
  open: Factory | null = null;
  /** The literal lowered for an instance right now. */
  readonly inLiteral = new Set<ts.Node>();
}
const states = new WeakMap<Lowerer, Factories>();
function stateOf(L: Lowerer): Factories {
  let s = states.get(L);
  if (s === undefined) states.set(L, (s = new Factories()));
  return s;
}

function unparen(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** A `const` of one name in TypeScript, not exported, that is only ever called. */
function calledOnlyConst(L: Lowerer, sym: ts.Symbol): { decl: ts.VariableDeclaration; init: ts.Expression } | null {
  const decl = L.checker.valueDeclarationOf(sym);
  if (decl === undefined || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return null;
  const sf = decl.getSourceFile();
  if (sf.isDeclarationFile || isJsSourceFile(sf) || (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return null;
  if (!ts.isVariableDeclarationList(decl.parent) || !ts.isVariableStatement(decl.parent.parent)) return null;
  if ((ts.getCombinedModifierFlags(decl) & (ts.ModifierFlags.Export | ts.ModifierFlags.Ambient)) !== 0) return null;
  const text = decl.name.text;
  let ok = true;
  ts.walkPreorder(sf, (n) => {
    if (!ts.isIdentifier(n) || n.text !== text || n === decl.name) return undefined;
    const p = n.parent;
    if (ts.isCallExpression(p) && p.expression === n && p.questionDotToken === undefined) return undefined;
    // A shorthand's own symbol is the property: any of this name counts.
    if (ts.isShorthandPropertyAssignment(p) || L.resolveValueSymbol(n) === sym) {
      ok = false;
      return "stop";
    }
    return undefined;
  });
  return ok ? { decl, init: unparen(decl.initializer) } : null;
}

function factoryOf(L: Lowerer, sym: ts.Symbol): Factory | null {
  const s = stateOf(L);
  const known = s.bySymbol.get(sym);
  if (known !== undefined) return known;
  s.bySymbol.set(sym, null);
  // Cheap first: calledOnlyConst reads the whole file.
  const vd = L.checker.valueDeclarationOf(sym);
  if (vd === undefined || !ts.isVariableDeclaration(vd) || vd.initializer === undefined) return null;
  const fn = unparen(vd.initializer);
  if (!ts.isArrowFunction(fn)) return null;
  if (fn.typeParameters !== undefined || fn.modifiers !== undefined) return null;
  // Exactly one `return`, of a generic literal.
  const given: ts.Expression[] = [];
  let plain = true;
  if (!ts.isBlock(fn.body)) given.push(unparen(fn.body));
  ts.walkPreorder(fn.body, (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(n) && n.text === "arguments")) plain = false;
    return undefined;
  });
  if (ts.isBlock(fn.body)) {
    ts.walkPreorder(fn.body, (n) => {
      if (ts.isFunctionLike(n)) return "skip";
      if (ts.isReturnStatement(n)) {
        if (n.expression === undefined) plain = false;
        else given.push(unparen(n.expression));
      }
      return undefined;
    });
  }
  const lit = given[0];
  if (!plain || given.length !== 1 || lit === undefined || !(ts.isArrowFunction(lit) || ts.isFunctionExpression(lit))) return null;
  if (lit.modifiers !== undefined || lit.asteriskToken !== undefined || (lit.typeParameters !== undefined) === (fn.type !== undefined)) return null;
  const sig = L.checker.getSignatureFromDeclaration(fn);
  const made = sig === undefined ? [] : L.checker.getCallSignatures(L.checker.getReturnTypeOfSignature(sig));
  if (made.length !== 1 || made[0]!.getTypeParameters().length === 0) return null;
  const found = calledOnlyConst(L, sym);
  if (found === null || !ts.isSourceFile(found.decl.parent.parent.parent)) return null;
  const typeParams: ts.Symbol[] = [];
  for (const tp of made[0]!.getTypeParameters()) {
    const tpSym: ts.Symbol | undefined = tp.getSymbol();
    if (tpSym === undefined) return null;
    typeParams.push(tpSym);
  }
  const baseName = (found.decl.name as ts.Identifier).text;
  const name = L.qualify(fn.getSourceFile(), baseName);
  const info: GenericFnInfo = { decl: lit, baseName: `${baseName}(…)`, qualifiedName: `${name}%made`, typeParams, instances: new Map(), factory: true };
  const shape = L.shapes.mintOpen();
  const f: Factory = { fn, lit, name, info, shape, type: { kind: "record", shapeId: shape.id }, insts: [], params: null, site: null, done: false };
  s.bySymbol.set(sym, f);
  s.byInfo.set(info, f);
  return f;
}

/** The factory `e` calls by name, or null. */
function factoryCalled(L: Lowerer, e: ts.Expression): Factory | null {
  if (!ts.isCallExpression(e) || e.questionDotToken !== undefined || !ts.isIdentifier(e.expression)) return null;
  const sym = L.resolveValueSymbol(e.expression);
  return sym ? factoryOf(L, sym) : null;
}

function bindingOf(L: Lowerer, sym: ts.Symbol): Binding | null {
  const s = stateOf(L);
  const known = s.bindings.get(sym);
  if (known !== undefined) return known;
  s.bindings.set(sym, null);
  const decl = L.checker.valueDeclarationOf(sym);
  // Cheap first: only a `const` set by a call can be one.
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return null;
  const call = unparen(decl.initializer);
  const factory = factoryCalled(L, call);
  if (factory === null || calledOnlyConst(L, sym) === null) return null;
  const name = `${(decl.name as ts.Identifier).text}%made`;
  let global: string | null = null;
  const holder = decl.parent.parent.parent;
  if (ts.isSourceFile(holder)) {
    global = `%g.${(L.fileTag.get(holder) ?? "").replace(/^%/, "") || "e."}${name}`;
    L.globalsList.push({ id: global, name, type: factory.type, mutable: true });
  }
  const b: Binding = { factory, call: call as ts.CallExpression, key: { escapedName: `%${name}` } as unknown as ts.Symbol, global };
  s.bindings.set(sym, b);
  return b;
}

/** Is `sym` a factory, or what one gave (a const with no storage of its own)? */
export function isFactorySymbol(L: Lowerer, sym: ts.Symbol): boolean {
  return factoryOf(L, sym) !== null || bindingOf(L, sym) !== null;
}

export function isFactoryDecl(L: Lowerer, decl: ts.VariableDeclaration): boolean {
  const sym = ts.isIdentifier(decl.name) ? L.checker.getSymbolAtLocation(decl.name) : undefined;
  return sym !== undefined && isFactorySymbol(L, sym);
}

/** The declaration of a factory (null: nothing to run) or of what one gave;
 * undefined for any other. */
export function lowerFactoryDecl(L: Lowerer, decl: ts.VariableDeclaration): IrStmt | null | undefined {
  const sym = ts.isIdentifier(decl.name) ? L.checker.getSymbolAtLocation(decl.name) : undefined;
  if (sym === undefined) return undefined;
  if (factoryOf(L, sym) !== null) return null;
  const b = bindingOf(L, sym);
  if (b === null) return undefined;
  const loc = locOf(decl);
  const value = callFactory(L, b.factory, b.call);
  if (b.global !== null) return { kind: "assign", localId: b.global, value, loc };
  const local = L.declareHiddenLocal(b.key.escapedName as string, b.factory.type);
  L.ctx.scopes[L.ctx.scopes.length - 1]!.set(b.key, local);
  return { kind: "varDecl", localId: local.id, init: value, loc };
}

function callFactory(L: Lowerer, f: Factory, call: ts.CallExpression): IrExpr {
  const loc = locOf(call);
  f.params ??= L.paramShapes(f.fn.parameters);
  return { kind: "call", callee: f.name, args: L.completeArgs(call.arguments, f.params, loc, call), type: f.type, loc };
}

/** `far(list)` and `over(3)(list)`; undefined for any other call. A call of a
 * factory anywhere else is refused as ever. */
export function lowerFactoryMadeCall(L: Lowerer, expr: ts.CallExpression): IrExpr | undefined {
  const callee = unparen(expr.expression);
  const loc = locOf(expr);
  let f: Factory;
  let made: () => IrExpr;
  if (ts.isIdentifier(callee)) {
    const sym = L.resolveValueSymbol(callee);
    if (!sym) return undefined;
    if (factoryOf(L, sym) !== null) {
      fenceGenericSignatureResult(L, expr, L.typeOf(expr));
      L.unsupported("SC1090", expr, "this use of a function that returns a generic function");
    }
    const b = bindingOf(L, sym);
    if (b === null) return undefined;
    f = b.factory;
    const id = b.global ?? L.resolveKey(b.key)?.id;
    if (id === undefined) L.unsupported("SC1090", expr, `calls of '${callee.text}' in code written before its declaration`);
    made = () => ({ kind: "varRef", localId: id, type: f.type, loc });
  } else {
    const direct = factoryCalled(L, callee);
    if (direct === null || expr.questionDotToken !== undefined) return undefined;
    f = direct;
    made = () => callFactory(L, f, callee as ts.CallExpression);
  }
  const inst = genericCallInstance(L, expr, f.info);
  const at = f.insts.indexOf(inst);
  const type = funcTypeOfShapes(inst.params, inst.returnType);
  const value = made();
  const args = L.completeArgs(expr.arguments, inst.params, loc, expr);
  return { kind: "callValue", callee: { kind: "recordGet", obj: value, shapeId: f.shape.id, field: fieldName(at), type, loc }, args, type: inst.returnType, loc };
}

const fieldName = (i: number): string => `i${String(i).padStart(4, "0")}`;

/** internGenericInstance's queue for a factory's literal: a field of the record. */
export function askFactory(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): void {
  const f = stateOf(L).byInfo.get(info)!;
  f.shape.fields.push({ name: fieldName(f.insts.length), type: funcTypeOfShapes(inst.params, inst.returnType) });
  f.insts.push(inst);
}

/** The record for the literal the open factory returns; null for any other
 * function. */
export function lowerFactoryLiteral(L: Lowerer, node: ts.Node, lower: () => IrExpr): IrExpr | null {
  const s = stateOf(L);
  const f = s.open;
  if (f === null || f.lit !== node || s.inLiteral.has(node)) return null;
  if (f.site !== null) L.unsupported("SC1090", node, "a returned generic function lowered twice");
  f.site = { fields: [], ctx: L.ctx, scopes: [...L.ctx.scopes], lower };
  fill(L, f, f.site);
  return { kind: "recordLit", fields: f.site.fields, type: f.type, loc: locOf(node) };
}

/** Lowers the literal for each instance the record lacks, in the factory's
 * frame. The list can grow meanwhile. */
function fill(L: Lowerer, f: Factory, site: NonNullable<Factory["site"]>): void {
  const s = stateOf(L);
  const saved = [L.typeParamBindings, L.typeParamTsBindings, L.instantiationContext, L.suppressStats] as const;
  s.inLiteral.add(f.lit);
  try {
    for (let i = site.fields.length; i < f.insts.length; i++) {
      const inst = f.insts[i]!;
      L.typeParamBindings = inst.bindings;
      L.typeParamTsBindings = inst.tsBindings ?? null;
      L.instantiationContext = `instantiating '${f.info.baseName}' with ${inst.typeArgsText}`;
      L.suppressStats = saved[3] || i > 0;
      L.lambdaRetOverrides.set(f.lit, inst.returnType);
      const value = withInstanceDepth(f.info, inst, site.lower);
      const want = f.shape.fields[i]!.type;
      if (!typeEquals(value.type, want)) L.unsupported("SC1090", f.lit, `a returned generic function whose instance is '${L.fmt(value.type)}' where its calls take '${L.fmt(want)}'`);
      site.fields.push({ name: fieldName(i), value });
    }
  } finally {
    s.inLiteral.delete(f.lit);
    L.lambdaRetOverrides.delete(f.lit);
    [L.typeParamBindings, L.typeParamTsBindings, L.instantiationContext, L.suppressStats] = saved;
  }
}

export function inFactoryLiteral(L: Lowerer, node: ts.Node): boolean {
  return stateOf(L).inLiteral.has(node);
}

/** The called factories not lowered yet, or whose record lacks an instance. */
function dueFactories(L: Lowerer): Factory[] {
  return [...stateOf(L).bySymbol.values()].filter((f): f is Factory => f !== null && f.params !== null && (!f.done || (f.site !== null && f.site.fields.length < f.insts.length)));
}

export function factoriesDue(L: Lowerer): boolean {
  return dueFactories(L).length > 0;
}

/** Lowers what dueFactories tells: the body once, and in its frame, opened
 * again, each instance asked for since. */
export function lowerDueFactories(L: Lowerer): IrFunction[] {
  return dueFactories(L).flatMap((f) => {
    try {
      if (!f.done) return [lowerFactory(L, f)];
      const site = f.site!;
      const scopes = site.ctx.scopes;
      site.ctx.scopes = [...site.scopes];
      L.fnStack.push(site.ctx);
      try {
        fill(L, f, site);
      } finally {
        L.fnStack.pop();
        site.ctx.scopes = scopes;
      }
      return [];
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      f.site = null; // refused, and the program with it: not to be tried for ever
      return [];
    } finally {
      f.done = true;
    }
  });
}

function lowerFactory(L: Lowerer, f: Factory): IrFunction {
  const s = stateOf(L);
  const ctx = newFnCtx(false, null, null, f.type);
  const saved = s.open;
  s.open = f;
  L.fnStack.push(ctx);
  try {
    const { params, prologue } = L.declareParams(f.fn.parameters, f.params!);
    const body = [...prologue];
    if (ts.isBlock(f.fn.body)) body.push(...L.lowerStmts(f.fn.body.statements));
    else body.push({ kind: "return", value: L.lowerExprExpecting(f.fn.body, f.type), loc: locOf(f.fn.body) });
    enforceLibBoundary(L, body, true);
    return { name: f.name, params, returnType: f.type, locals: ctx.locals, body, loc: locOf(f.fn) };
  } finally {
    L.fnStack.pop();
    s.open = saved;
  }
}
