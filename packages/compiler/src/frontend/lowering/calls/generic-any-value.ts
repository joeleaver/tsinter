/* A generic function as an `any` caller sees it (GH #870): the value an
 * `any` or `unknown` slot takes is ONE instance of the function, its type
 * parameters bound to the dynamic value. Every such slot shares it, so the
 * function is `===` itself wherever it is stored.
 *
 * It may have no such instance where every typed one lowers. The program is
 * then what it is without these values (generic-lowering.ts). */
import * as ts from "../../ts7/adapter.js";
import { DYN, JSVAL, type IrExpr, type IrFunction, type IrParam, type IrType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { PoisonError } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import type { GenericFnInfo, GenericInstance } from "./generic-instances.js";
import { funcTypeOfShapes, type ParamShape } from "./params.js";
import { adapterBody, takesClassBox } from "../class-func-box.js";
import { genericValuesOn } from "./generic-lowering.js";
import { noteGenericTwinValue } from "./generic-twins.js";

type FnLiteral = ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;

/** What a type parameter is to an `any` caller. */
export function dynamicTypeArg(L: Lowerer): IrType {
  return L.sharedDynamic ? JSVAL : DYN;
}

export function stripParens(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

function anyOrUnknown(t: ts.Type | undefined): boolean {
  return t !== undefined && (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}

/** Is the slot `e` fills an `any` or `unknown` one? The checker gives the
 * members of a literal in such a slot no contextual type of their own. */
export function anySlot(L: Lowerer, e: ts.Expression): boolean {
  if (L.genericAnySlots.has(e)) return true;
  if (L.typedSlotLiterals.has(e)) return false;
  const context = L.checker.getContextualType(e);
  if (context !== undefined) return anyOrUnknown(context);
  const p = e.parent;
  if (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p)) return anySlot(L, p);
  if (ts.isConditionalExpression(p)) return p.condition !== e && anySlot(L, p);
  return (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isObjectLiteralExpression(p.parent) && anySlot(L, p.parent);
}

/** Does the value of `ref` flow into an `any` or `unknown` slot, or into an
 * equality test against such a value (which asks for its identity)? (Only a
 * JavaScript statement gets as far as such a test: elsewhere it refuses the
 * program.) */
export function entersAnySlot(L: Lowerer, ref: ts.Expression): boolean {
  if (anySlot(L, ref)) return true;
  let child: ts.Node = ref;
  while (ts.isParenthesizedExpression(child.parent)) child = child.parent;
  const p = child.parent;
  if (!ts.isBinaryExpression(p)) return false;
  const K = ts.SyntaxKind;
  const op = p.operatorToken.kind;
  if (op !== K.EqualsEqualsEqualsToken && op !== K.ExclamationEqualsEqualsToken && op !== K.EqualsEqualsToken && op !== K.ExclamationEqualsToken) return false;
  return anyOrUnknown(L.typeOf(p.left === child ? p.right : p.left));
}

/** The generic function literal a member or an expression writes in place:
 * a method, or an arrow or function expression with type parameters. */
export function genericFnLiteralOf(node: ts.Node): FnLiteral | null {
  let n: ts.Node = node;
  if (ts.isPropertyAssignment(n)) n = n.initializer;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) && n.typeParameters !== undefined ? n : null;
}

/** Is `node` a generic function literal whose value an `any` slot takes, in
 * a lowering that gives it one? */
export function isGenericAnyLiteral(L: Lowerer, node: ts.Node): node is FnLiteral {
  const fn = genericFnLiteralOf(node);
  return fn !== null && fn === node && literalEntersAnySlot(L, fn) && genericValuesOn(L, fn);
}

function literalEntersAnySlot(L: Lowerer, fn: FnLiteral): boolean {
  if (L.genericAnySlots.has(fn)) return true;
  if (!ts.isMethodDeclaration(fn)) return entersAnySlot(L, fn);
  if (!ts.isObjectLiteralExpression(fn.parent)) return false;
  if (anySlot(L, fn.parent)) return true;
  const holder = L.checker.getContextualType(fn.parent);
  if (holder === undefined) return false;
  const name = ts.isIdentifier(fn.name) || ts.isStringLiteral(fn.name) ? L.checker.getPropertyOfType(holder, fn.name.text) : undefined;
  return name !== undefined && anyOrUnknown(L.checker.getTypeOfSymbol(name));
}

/** Runs `lower` over a generic function literal with its type parameters
 * bound to the dynamic value (isGenericAnyLiteral's). */
export function withDynamicTypeParams<T>(L: Lowerer, fn: FnLiteral, lower: () => T): T {
  L.genericAnyValues.add(fn);
  const saved = L.typeParamBindings;
  const bindings = new Map(saved ?? []);
  for (const tp of fn.typeParameters ?? []) {
    const sym = L.checker.getSymbolAtLocation(tp.name);
    if (sym !== undefined) bindings.set(sym, dynamicTypeArg(L));
  }
  L.typeParamBindings = bindings;
  try {
    return lower();
  } finally {
    L.typeParamBindings = saved;
  }
}

/** Members the program gives the function `ref` names (`f.x = 1`, a namespace
 * of its name) are globals of their own (lower-expando.ts), not the value's:
 * what takes or prints the function does without them. */
export function noteOwnMembers(L: Lowerer, ref: ts.Expression): void {
  if (L.checker.getPropertiesOfType(L.typeOf(ref)).length > 0) L.generics.lost = true;
}

/** The instance of `info` an `any` slot takes: `make`'s, over the dynamic
 * bindings. */
export function genericAnyInstance(L: Lowerer, ref: ts.Expression, info: GenericFnInfo, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): GenericInstance {
  L.genericAnyValues.add(info.decl);
  noteOwnMembers(L, ref);
  return anyInstance(L, info, make);
}

function anyInstance(L: Lowerer, info: GenericFnInfo, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): GenericInstance {
  try {
    const inst = make(new Map(info.typeParams.map((tp) => [tp, dynamicTypeArg(L)])));
    return L.sharedDynamic && takesClassBox(L, funcTypeOfShapes(inst.params, inst.returnType)) ? adapterInstance(L, info, inst) : inst;
  } catch (e) {
    // A signature with no lowering over dynamic values. The refusal may end
    // here as a stop of one JavaScript statement (stmts/dispatch.ts), in a
    // module that builds.
    if (e instanceof PoisonError && L.diagSink === null) L.generics.lost = true;
    throw e;
  }
}

/** The value of `inst`, a typed instance of a function that an `any` slot
 * holds too (genericTwins): an adapter around the slot's instance, calling
 * `inst`. The two are one function in the program, and identity questions
 * ask the function under an adapter (IrFunction.adapterOf). Null where no
 * `any` slot takes the function, or `inst` is the slot's own. */
export function sameFunctionValue(L: Lowerer, info: GenericFnInfo, inst: GenericInstance, value: IrExpr, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): IrExpr | null {
  L.genericTypedValues.add(info.decl);
  if (!L.generics.twins.has(info.decl) || value.type.kind !== "func" || inst.params.some((p) => p.mode === "dynRest")) return null;
  const any = anyInstance(L, info, make);
  if (any === inst) {
    noteGenericTwinValue(L, any.name, value);
    return null;
  }
  const loc = value.loc;
  const wrapped = funcTypeOfShapes(any.params, any.returnType);
  const key = `gensame:${inst.name}`;
  let name = L.jsinHelpers.get(key);
  if (name === undefined) {
    name = `%gensame.${L.jsinHelpers.size}`;
    L.jsinHelpers.set(key, name);
    const cap = { localId: "f.0", name: "f", type: wrapped };
    const capLocal = { id: "f.0", name: "f", type: wrapped, mutable: false, boxed: true as const };
    const params: IrParam[] = inst.params.map((p, i) => ({ localId: `a.${i}`, name: `a${i}`, type: p.type }));
    const call: IrExpr = { kind: "call", callee: inst.name, args: params.map((p) => ({ kind: "varRef", localId: p.localId, type: p.type, loc })), type: inst.returnType, loc };
    L.liftedFns.push({
      name: `${name}.fn`,
      params,
      returnType: inst.returnType,
      captures: [cap],
      adapterOf: "f.0",
      locals: [capLocal, ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false }))],
      body: inst.returnType.kind === "void" ? [{ kind: "exprStmt", expr: call, loc }, { kind: "return", value: null, loc }] : [{ kind: "return", value: call, loc }],
      loc,
    });
    L.liftedFns.push({
      name,
      params: [cap],
      returnType: value.type,
      locals: [capLocal],
      body: [{ kind: "return", value: { kind: "closure", fnName: `${name}.fn`, captures: ["f.0"], type: value.type, loc }, loc }],
      loc,
    });
  }
  L.noteEdge(any.name);
  const shared: IrExpr = { kind: "closure", fnName: any.name, captures: [], type: wrapped, loc };
  noteGenericTwinValue(L, any.name, shared);
  return { kind: "call", callee: name, args: [shared], type: value.type, loc };
}

/** The functions a pass gave both an `any` slot and a typed one, or null
 * when `known` has them all: the next pass makes the two one function. */
export function nextGenericTwins(L: Lowerer, known: ReadonlySet<ts.Node>): ReadonlySet<ts.Node> | null {
  const both = [...L.genericTypedValues].filter((d) => L.genericAnyValues.has(d) && !known.has(d));
  return both.length === 0 ? null : new Set([...known, ...both]);
}

/** `inst` taking and answering dynamic values, where the box of its own
 * signature would be a new adapter at every read (class-func-box.ts): one
 * function, so every slot holds the same one. */
function adapterInstance(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): GenericInstance {
  const key = "@dynamic";
  let adapter = info.instances.get(key);
  if (adapter === undefined) {
    adapter = {
      name: `${info.qualifiedName}%${info.instances.size}`,
      ordinal: info.instances.size,
      params: inst.params.map((p): ParamShape => ({ type: JSVAL, mode: p.mode, ...(p.mode === "omittable" ? { bodyType: JSVAL } : {}) })),
      returnType: JSVAL,
      bindings: new Map(),
      typeArgsText: "<any>",
      adapts: inst,
    };
    info.instances.set(key, adapter);
    L.instantiationQueue.push({ info, inst: adapter });
  }
  return adapter;
}

/** The function of an instance adapterInstance made, whose body is built
 * here and not lowered from the declaration; null for any other. */
export function lowerAdapterInstance(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): IrFunction | null {
  const target = inst.adapts;
  if (target === undefined) return null;
  const loc = locOf(info.decl);
  L.noteEdge(target.name);
  const ft = funcTypeOfShapes(target.params, target.returnType);
  const body = adapterBody(L, ft, (args) => ({ kind: "call", callee: target.name, args, type: ft.ret, loc }), loc);
  if (body === null) L.unsupported("SC1090", info.decl, `a parameter of '${L.fmt(ft)}' has no conversion from a dynamic value`);
  const params: IrParam[] = inst.params.map((p, i) => ({ localId: `a.${i}`, name: `a${i}`, type: p.type }));
  return { name: inst.name, params, returnType: inst.returnType, locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true })), body, loc };
}

export type FnMember = ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration;

/** `member`, when its value is a generic function (so the literal's own
 * record shape leaves it out), or null. */
export function genericMember(L: Lowerer, member: ts.ObjectLiteralElementLike): FnMember | null {
  if (!ts.isPropertyAssignment(member) && !ts.isShorthandPropertyAssignment(member) && !ts.isMethodDeclaration(member)) return null;
  const sym = L.checker.getSymbolAtLocation(member.name);
  return sym !== undefined && isGenericCallableMemberType(L.checker.getTypeOfSymbol(sym), L.checker) ? member : null;
}
