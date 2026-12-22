/* A generic function as an `any` caller sees it (GH #870): the value an
 * `any` or `unknown` slot takes is ONE instance of the function, its type
 * parameters bound to the dynamic value. Every such slot shares it, so the
 * function is `===` itself wherever it is stored.
 *
 * Its body may not lower over dynamic values where every typed instance
 * does, and a program that only holds the function must build. So lowerToIr
 * lowers again with the functions behind such a refusal STOPPED
 * (nextGenericStops): the value is still a function with its own name and
 * length, and a call of it stops by name. */
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { DYN, FN_PROTO_STUB, JSVAL, type IrExpr, type IrFunction, type IrParam, type IrType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { stubByDefinition } from "../island/marshal-in.js";
import type { LowerResult } from "../lower-api.js";
import { PoisonError } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import type { GenericFnInfo, GenericInstance } from "./generic-instances.js";
import { funcTypeOfShapes, type ParamShape } from "./params.js";
import { adapterBody, takesClassBox } from "../class-func-box.js";
import { noteGenericTwinValue } from "./generic-twins.js";

/** Why a call of each stopped function stops, by its declaration. */
export type GenericStops = ReadonlyMap<ts.Node, string>;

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
 * equality test against such a value (which asks for its identity)? */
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

/** Is `node` a generic function literal whose value an `any` slot takes? */
export function isGenericAnyLiteral(L: Lowerer, node: ts.Node): node is FnLiteral {
  const fn = genericFnLiteralOf(node);
  if (fn === null || fn !== node) return false;
  if (L.genericAnySlots.has(fn)) return true;
  if (!ts.isMethodDeclaration(fn)) return entersAnySlot(L, fn);
  if (!ts.isObjectLiteralExpression(fn.parent)) return false;
  if (anySlot(L, fn.parent)) return true;
  const holder = L.checker.getContextualType(fn.parent);
  if (holder === undefined) return false;
  const name = ts.isIdentifier(fn.name) || ts.isStringLiteral(fn.name) ? L.checker.getPropertyOfType(holder, fn.name.text) : undefined;
  return name !== undefined && anyOrUnknown(L.checker.getTypeOfSymbol(name));
}

/** `at` reads the generic function `decl` as an `any` slot's value. */
function noteValue(L: Lowerer, decl: ts.Node, at: ts.Node): void {
  const reads = L.genericAnyValues.get(decl);
  if (reads === undefined) L.genericAnyValues.set(decl, new Set([at]));
  else reads.add(at);
}

/** Runs `lower` over a generic function literal with its type parameters
 * bound to the dynamic value (isGenericAnyLiteral's). */
export function withDynamicTypeParams<T>(L: Lowerer, fn: FnLiteral, lower: () => T): T {
  noteValue(L, fn, fn);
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

/** The parameters of a stopped function: dynamic values, as many as the
 * declaration has (its rest left out: a call stops whatever it passes). */
export function stoppedParams(L: Lowerer, decl: ts.SignatureDeclaration): ParamShape[] {
  const t = dynamicTypeArg(L);
  return decl.parameters
    .filter((p) => p.dotDotDotToken === undefined && !(ts.isIdentifier(p.name) && p.name.text === "this"))
    .map((p): ParamShape => p.initializer !== undefined ? { type: t, mode: "omittable", bodyType: t } : { type: t, mode: p.questionToken !== undefined ? "omittable" : "required" });
}

/** The function a stopped value is: a call stops by name with `why`. */
export function stoppedFunction(L: Lowerer, name: string, decl: ts.Node, shapes: readonly ParamShape[], why: string): IrFunction {
  const loc = locOf(decl);
  const params: IrParam[] = shapes.map((s, i) => ({ localId: `%pf${i}`, name: `%pf${i}`, type: s.type }));
  return {
    name,
    params,
    returnType: dynamicTypeArg(L),
    locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true })),
    body: [{ kind: "runtimeFence", code: "SC1090", message: why, loc }],
    loc,
  };
}

/** The value of a stopped function literal. */
export function stoppedLiteral(L: Lowerer, fn: FnLiteral, why: string): IrExpr {
  const shapes = stoppedParams(L, fn);
  const name = `%fn${L.lambdaCounter++}_genericstop`;
  L.liftedFns.push({ ...stoppedFunction(L, name, fn, shapes, why), captures: [] });
  return { kind: "closure", fnName: name, captures: [], type: { kind: "func", params: shapes.map((s) => s.type), ret: dynamicTypeArg(L) }, loc: locOf(fn) };
}

/** The instance of `info` an `any` slot takes: `make`'s (over the dynamic
 * bindings), or the stopped one where a pass before this one, or the
 * signature itself, showed it cannot lower. */
export function genericAnyInstance(L: Lowerer, ref: ts.Expression, info: GenericFnInfo, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): GenericInstance {
  noteValue(L, info.decl, ref);
  return anyInstance(L, info, make);
}

function anyInstance(L: Lowerer, info: GenericFnInfo, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): GenericInstance {
  const why = L.genericStops.get(info.decl);
  if (why !== undefined) return stoppedInstance(L, info, why);
  const before = L.diags.length;
  try {
    const inst = make(new Map(info.typeParams.map((tp) => [tp, dynamicTypeArg(L)])));
    return L.sharedDynamic && takesClassBox(L, funcTypeOfShapes(inst.params, inst.returnType)) ? adapterInstance(L, info, inst) : inst;
  } catch (e) {
    if (!(e instanceof PoisonError) || L.diagSink !== null || L.diags.length <= before || L.diags.slice(before).some((d) => d.code === "SC9001")) throw e;
    const captured = L.diags.splice(before);
    L.runtimeFences.record("rejected", ...captured);
    return stoppedInstance(L, info, stopText(L.program, info.decl, captured[0]!));
  }
}

/** The value of `inst`, a typed instance of a function that an `any` slot
 * holds too (genericTwins): an adapter around the slot's instance, calling
 * `inst`. The two are one function in the program, and identity questions
 * ask the function under an adapter (IrFunction.adapterOf). Null where no
 * `any` slot takes the function, or `inst` is the slot's own. */
export function sameFunctionValue(L: Lowerer, info: GenericFnInfo, inst: GenericInstance, value: IrExpr, make: (bindings: Map<ts.Symbol, IrType>) => GenericInstance): IrExpr | null {
  L.genericTypedValues.add(info.decl);
  if (!L.genericTwins.has(info.decl) || value.type.kind !== "func" || inst.params.some((p) => p.mode === "dynRest")) return null;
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

function stoppedInstance(L: Lowerer, info: GenericFnInfo, why: string): GenericInstance {
  return builtInstance(L, info, "@stopped", stoppedParams(L, info.decl), { stopped: why });
}

/** `inst` taking and answering dynamic values, where the box of its own
 * signature would be a new adapter at every read (class-func-box.ts): one
 * function, so every slot holds the same one. */
function adapterInstance(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): GenericInstance {
  return builtInstance(L, info, "@dynamic", inst.params.map((p): ParamShape => ({ type: JSVAL, mode: p.mode, ...(p.mode === "omittable" ? { bodyType: JSVAL } : {}) })), { adapts: inst });
}

/** An instance whose body is built here, not lowered from the declaration. */
function builtInstance(L: Lowerer, info: GenericFnInfo, key: string, params: ParamShape[], body: Pick<GenericInstance, "stopped" | "adapts">): GenericInstance {
  let inst = info.instances.get(key);
  if (inst === undefined) {
    inst = {
      name: `${info.qualifiedName}%${info.instances.size}`,
      ordinal: info.instances.size,
      params,
      returnType: dynamicTypeArg(L),
      bindings: new Map(),
      typeArgsText: "<any>",
      ...body,
    };
    info.instances.set(key, inst);
    L.instantiationQueue.push({ info, inst });
  }
  return inst;
}

/** The function of an instance builtInstance made, or null for any other. */
export function lowerBuiltInstance(L: Lowerer, info: GenericFnInfo, inst: GenericInstance): IrFunction | null {
  if (inst.stopped !== undefined) return stoppedFunction(L, inst.name, info.decl, inst.params, inst.stopped);
  const target = inst.adapts;
  if (target === undefined) return null;
  const loc = locOf(info.decl);
  L.noteEdge(target.name);
  const ft = funcTypeOfShapes(target.params, target.returnType);
  const body = adapterBody(L, ft, (args) => ({ kind: "call", callee: target.name, args, type: ft.ret, loc }), loc);
  if (body === null) {
    return stoppedFunction(L, inst.name, info.decl, inst.params, `${STOP_LEAD}: a parameter of '${L.fmt(ft)}' has no conversion from a dynamic value [SC1090]`);
  }
  const params: IrParam[] = inst.params.map((p, i) => ({ localId: `a.${i}`, name: `a${i}`, type: p.type }));
  return { name: inst.name, params, returnType: inst.returnType, locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: true })), body, loc };
}

/** The value of an object literal's member that no static slot can hold, in
 * a literal built for a dynamic slot: `lower`'s, or, for a reference this
 * build cannot lower (a library function), a function that stops by name
 * when it is called or asked its name. TypeScript sources only reach the
 * stand-in; a program that never uses the member must build. */
export function genericMemberValue(L: Lowerer, member: FnMember, lower: () => IrExpr): IrExpr {
  const ref = ts.isShorthandPropertyAssignment(member) ? member.name
    : ts.isPropertyAssignment(member) ? stripParens(member.initializer) : null;
  L.genericAnySlots.add(ref ?? member);
  const before = L.diags.length;
  try {
    return lower();
  } catch (e) {
    if (ref === null || !ts.isIdentifier(ref) || !(e instanceof PoisonError) || L.diagSink !== null ||
        L.diags.length <= before || L.diags.slice(before).some((d) => d.code === "SC9001")) throw e;
    const sym = ts.isShorthandPropertyAssignment(member) ? L.checker.getShorthandAssignmentValueSymbol(member) : L.checker.getSymbolAtLocation(ref);
    const def = sym !== undefined ? L.checker.declarationsOf(sym)[0] : undefined;
    if (def === undefined) throw e;
    const captured = L.diags.splice(before);
    L.runtimeFences.record("rejected", ...captured);
    const stubs = stubByDefinition(L);
    let fnName = stubs.get(def);
    if (fnName === undefined) {
      fnName = `%fn${L.lambdaCounter++}_genericstop`;
      stubs.set(def, fnName);
      L.liftedFns.push({ ...stoppedFunction(L, fnName, ref, [], stopText(L.program, ref, captured[0]!)), captures: [] });
    }
    const loc = locOf(ref);
    const closure: IrExpr = { kind: "closure", fnName, captures: [], type: { kind: "func", params: [], ret: dynamicTypeArg(L) }, loc };
    return { kind: "dynFrom", value: closure, fnProto: FN_PROTO_STUB, type: DYN, loc };
  }
}

export type FnMember = ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration;

/** `member`, when its value is a generic function (so the literal's own
 * record shape leaves it out), or null. */
export function genericMember(L: Lowerer, member: ts.ObjectLiteralElementLike): FnMember | null {
  if (!ts.isPropertyAssignment(member) && !ts.isShorthandPropertyAssignment(member) && !ts.isMethodDeclaration(member)) return null;
  const sym = L.checker.getSymbolAtLocation(member.name);
  return sym !== undefined && isGenericCallableMemberType(L.checker.getTypeOfSymbol(sym), L.checker) ? member : null;
}

const STOP_LEAD = "calling a generic function through an 'any' or 'unknown' value, where its type parameters are dynamic values";

function stopText(program: ts.Program, at: ts.Node, d: ScrDiagnostic): string {
  const sf = program.getSourceFile(d.loc.file) ?? at.getSourceFile();
  const line = ts.getLineAndCharacterOfPosition(sf, d.loc.start).line + 1;
  return `${STOP_LEAD}: ${d.message} [${d.code} at ${d.loc.file}:${line}]`;
}

/** Does this pass's program hold a generic function over dynamic values
 * that is not stopped, or a literal with one that its static type leaves
 * out? */
export function holdsGenericAnyValues(L: Lowerer, stops: GenericStops): boolean {
  return L.genericLiterals.size > 0 || [...L.genericAnyValues.keys()].some((d) => !stops.has(d));
}

/** The functions with a refusal of a lowering in their own text or at a read
 * of them, beside `stops`; or null when there is no other. */
export function locatedStops(L: Lowerer, result: LowerResult, stops: GenericStops): GenericStops | null {
  const left = [...L.genericAnyValues.keys()].filter((d) => !stops.has(d));
  const next = new Map(stops);
  for (const decl of left) {
    const own = result.diagnostics.find((d) => [decl, ...L.genericAnyValues.get(decl)!].some((n) =>
      n.getSourceFile().fileName === d.loc.file && d.loc.start >= n.pos && d.loc.start < n.end));
    if (own !== undefined) next.set(decl, stopText(L.program, decl, own));
  }
  return next.size > stops.size ? next : null;
}

/** Every function an `any` slot took, or those read in `within`, stopped
 * beside `stops`; or null when all are. */
export function addStops(L: Lowerer, result: LowerResult, stops: GenericStops, within?: ReadonlySet<ts.Node>): GenericStops | null {
  const inside = (read: ts.Node): boolean => {
    for (let n: ts.Node | undefined = read; n !== undefined; n = n.parent) if (within!.has(n)) return true;
    return false;
  };
  const left = [...L.genericAnyValues].filter(([d, reads]) => !stops.has(d) && (within === undefined || [...reads].some(inside)));
  if (left.length === 0) return null;
  const next = new Map(stops);
  const first = result.diagnostics[0];
  for (const [decl] of left) {
    next.set(decl, first !== undefined ? stopText(L.program, decl, first) : `${STOP_LEAD}: code it uses does not compile over them [SC1090]`);
  }
  return next;
}
