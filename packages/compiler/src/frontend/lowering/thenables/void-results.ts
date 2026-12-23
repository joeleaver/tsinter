/* What a `() => void` function really returned, for the promise operations
 * that adopt it.
 *
 * `const f: () => void = async () => { … }` type-checks, and the call's
 * value is the promise all the same: `await f()`, `return f()` in an async
 * function, and a then, catch or finally callback each wait for it. A void
 * function returns nothing here, so in a module where the difference can
 * show its result travels beside it, in a module global that works like a
 * return register:
 *
 *   a function   writes `%given` right before each of its returns: what the
 *   returns      `gives` statement returned, what the call it returns gave,
 *                or undefined
 *   an adopter   reads `%given` right after the call
 *
 * The frontend marks the places (exprStmt's `gives`, unionWrap's `given`,
 * seqExpr's `awaitsGiven`, and a void `return f()`); unmarked, they mean
 * the same with the value dropped. This pass, last over the lowered
 * functions, follows the calls the adopters make, and leaves the module
 * alone unless a function they can reach returns something a promise
 * adopts. Only the functions they can reach write the register.
 *
 * In void mode (void-mode.ts) a used void call's value is read from the
 * register too, and the register holds the value itself (void-kept.ts): any
 * function that returns something writes it. */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, JSVAL, type SrcLoc, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { pureReemittable } from "../exprs/operands.js";
import { unitEffects } from "../unit-values.js";
import { thenableSlotOf } from "../../types/thenable-slot.js";
import { defineHelper } from "./helper-fn.js";
import { asGiven, givenInto, givenIntoDynamic, givenType, mayBeThenable } from "./given-value.js";
import { eachNode, type Node } from "./settle-points.js";
import { asKept, isDropHelper, keptDrop, keptGiven, keptNothing, keptType, keptValue, noteValueRead, readsValues, voidModeOn } from "./void-kept.js";
import { delegateExpr, promiseOfGiven, undefinedLit, whenArm, wrapArm } from "./settle.js";
import { droppedGiven, refuseLostVoid } from "./lost-void.js";
import { done, isNullMarker, isReturns, nullMarker, resultOf, taskOf } from "./void-marks.js";

type UnionT = IrType & { kind: "union" };

/** The register, and where a call under an optional chain or a ternary
 * leaves what it read for the adopter around it. */
export const GIVEN = "%g.%given";
const HELD = "%g.%given.held";

/** The names of the values this pass binds, each read once: a call's
 * operands, the register's value (width-collect.ts asks). */
export const CALL_OPERAND = /^%given\d+$/;

const isExpr = (n: Node): n is IrExpr & Node => "type" in n && "kind" in n;
const isVoid = (e: IrExpr): boolean => e.type.kind === "void";
const bareReturn = (loc: SrcLoc): IrStmt => ({ kind: "return", value: null, loc });

/** The expressions whose value is `e`'s, a call at each end. */
export function tails(e: IrExpr, at: (call: IrExpr) => void): void {
  switch (e.kind) {
    case "call":
    case "callValue":
    case "virtualCall":
      return at(e);
    case "ternary":
      tails(e.then, at);
      return tails(e.else_, at);
    case "optChain":
      return tails(e.body, at);
    case "seqExpr":
      return tails(e.result, at);
  }
}

/** A void function that runs to its return when called: its result is the
 * register's, where an async one has its promise. */
const returnsVoid = (fn: IrFunction): boolean => fn.returnType.kind === "void" && fn.async !== true && fn.generator === undefined;

export const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";

/** The void call whose result `n` adopts, or null. */
function adopted(n: Node, fn: IrFunction): IrExpr | null {
  const e = n as unknown as IrExpr | IrStmt;
  if (e.kind === "seqExpr" && e.awaitsGiven) return (e.stmts[0] as IrStmt & { kind: "exprStmt" }).expr;
  if (e.kind === "unionWrap" && e.given) return e.value;
  // Into dynamic code (`const g: () => unknown = f`), which may adopt it.
  if (e.kind === "exprStmt" && e.gives && isVoid(e.expr) && fn.async !== true && isDynamic(fn.returnType)) return e.expr;
  if (fn.async !== true || fn.returnType.kind !== "void") return null;
  const given = e.kind === "return" ? e.value : e.kind === "exprStmt" && e.gives ? e.expr : null;
  return given !== null && isVoid(given) && endsInCall(given) ? given : null;
}

/** Whether a void expression's value can be what a function gave. A void
 * promise's cannot (`return p`, `return await p`): a promise is fulfilled
 * with nothing left to adopt. */
function endsInCall(e: IrExpr): boolean {
  let calls = false;
  tails(e, () => (calls = true));
  return calls;
}

/** A void call's value kept in a union by its undefined arm alone
 * (`{ r: f() }` where `r` keeps undefined): what the function gave is
 * dropped there (lost-void.ts). */
const dropped = (n: Node): IrExpr | null => {
  const e = n as unknown as IrExpr;
  if (e.kind === "call" && isDropHelper(e.callee)) {
    const kept = e.args[0]!;
    return kept.kind === "unionWrap" && isVoid(kept.value) ? kept.value : null;
  }
  return e.kind === "unionWrap" && e.given !== true && isVoid(e.value) ? e.value : null;
};

/** Whether a value of type `t` a void function returned is one the register
 * has to hold: what a promise adopts, or with `any` anything at all. */
const isGiven = (L: Lowerer, t: IrType, any: boolean): boolean => (any ? t.kind !== "undefinedT" : mayBeThenable(L, t));

/** The void calls the program adopts and drops, and which void functions
 * the calls at their ends can reach (`reach`): with whether one of those
 * returns something the register holds (`gives`: with `any`, as in void mode,
 * anything but undefined), and something a promise adopts (`adoptable`). */
export function voidReach(L: Lowerer, functions: readonly IrFunction[], any = voidModeOn(L)) {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const closures = new Set<string>();
  const adopters: IrExpr[] = [];
  const drops: IrExpr[] = [];
  let fromDynamic = false;
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      if (n["kind"] === "closure") closures.add(n["fnName"] as string);
      fromDynamic ||= entersAsVoid(L, n);
      const e = adopted(n, fn);
      if (e !== null) adopters.push(e);
      const d = dropped(n);
      if (d !== null) drops.push(d);
    });
  }
  const reach = (starts: readonly IrExpr[]): { reached: Set<IrFunction>; gives: boolean; adoptable: boolean } => {
    const reached = new Set<IrFunction>();
    const methods = new Set<string>();
    const pending: IrFunction[] = [];
    let anyClosure = false;
    let gives = false;
    let adoptable = false;
    const add = (fn: IrFunction | undefined): void => {
      if (fn === undefined || !returnsVoid(fn) || reached.has(fn)) return;
      reached.add(fn);
      pending.push(fn);
    };
    const follow = (e: IrExpr): void => tails(e, (call) => {
      if (call.kind === "call") add(byName.get(call.callee));
      if (call.kind === "callValue" && !anyClosure) {
        anyClosure = true;
        for (const name of closures) add(byName.get(name));
      }
      if (call.kind === "virtualCall" && !methods.has(call.method)) {
        methods.add(call.method);
        for (const fn of functions) if (fn.name.endsWith(`.${call.method}`)) add(fn);
      }
    });
    starts.forEach(follow);
    for (let fn = pending.pop(); fn !== undefined; fn = pending.pop()) {
      eachNode(fn.body, (n) => {
        const s = n as unknown as IrStmt;
        gives ||= any && isNullMarker(s);
        const e = s.kind === "return" ? s.value : s.kind === "exprStmt" && (s.gives || (any && isReturns(s))) ? s.expr : null;
        if (e === null) return;
        if (isVoid(e)) follow(e);
        else {
          gives ||= isGiven(L, e.type, any);
          adoptable ||= mayBeThenable(L, e.type);
        }
      });
    }
    const dynamic = fromDynamic && anyClosure;
    return { reached, gives: gives || dynamic, adoptable: adoptable || dynamic };
  };
  return { adopters, drops, reach };
}

/** The statements a void function's dropped unit result `value` becomes
 * (`() => null` seen as `() => void`): its effects. In void mode a null is
 * what the function gives, and round L notes it. */
export function droppedUnit(L: Lowerer, value: IrExpr, loc: SrcLoc): IrStmt[] {
  if (value.type.kind === "nullT" && voidModeOn(L)) return [{ kind: "exprStmt", expr: value, gives: true, loc }];
  const effects = unitEffects(value, loc);
  return value.type.kind === "nullT" && L.voidMarks ? [...effects, nullMarker(loc)] : effects;
}

/** A dynamic value entering a type that holds a `() => void`: that function
 * may be dynamic code's own. */
function entersAsVoid(L: Lowerer, n: Node): boolean {
  const from = (n["value"] as IrExpr | undefined)?.type;
  if (!L.sharedDynamic || from === undefined || !isDynamic(from)) return false;
  const seen = new Set<string>();
  const holds = (t: IrType | undefined): boolean => {
    if (t === undefined || seen.has(typeKey(t))) return false;
    seen.add(typeKey(t));
    switch (t.kind) {
      case "func":
        return t.ret.kind === "void";
      case "record": {
        const shape = L.shapes.get(t.shapeId);
        return shape !== undefined && (shape.fields.some((f) => holds(f.type)) || holds(shape.indexValue));
      }
      case "union":
        return (L.unions.get(t.unionId)?.arms ?? []).some(holds);
      case "array":
      case "set":
        return holds(t.elem);
      case "map":
        return holds(t.value);
      default:
        return false;
    }
  };
  return holds(n["type"] as IrType | undefined);
}

class Rewriter {
  /** The register's type: the given union, or void mode's kept type. */
  private readonly held: UnionT;
  private readonly keeps: boolean;
  private readonly seen = new Set<object>();
  private count = 0;

  constructor(private readonly L: Lowerer, private readonly fn: IrFunction, private readonly writes: boolean) {
    this.keeps = voidModeOn(L);
    this.held = this.keeps ? keptType(L) : givenType(L);
  }

  run(): void {
    this.visit(this.fn.body);
    const { body, loc } = this.fn;
    const last = body.at(-1);
    if (this.writes && last?.kind !== "return" && last?.kind !== "throw" && last?.kind !== "runtimeFence") body.push(this.set(GIVEN, this.nothing(loc)));
  }

  private nothing(loc: SrcLoc): IrExpr {
    return this.keeps ? keptNothing(this.L, loc) : wrapArm(this.L, undefinedLit(loc), this.held);
  }

  /** `value`, which the function returns, as the register holds it. */
  private returned(value: IrExpr): IrExpr {
    return this.keeps ? asKept(this.L, value, readsValues(this.L)) : asGiven(this.L, value);
  }

  /** What a promise adopts of the register's value `r`. */
  private given(r: IrExpr): IrExpr {
    return this.keeps ? keptGiven(this.L, r) : r;
  }

  private set(global: string, value: IrExpr): IrStmt {
    return { kind: "assign", localId: global, value, loc: value.loc };
  }

  private read(global: string, loc: SrcLoc): IrExpr {
    return { kind: "varRef", localId: global, type: this.held, loc };
  }

  private bind(init: IrExpr, out: IrStmt[]): IrExpr {
    const id = `%given${this.count++}`;
    this.fn.locals.push({ id, name: id, type: init.type, mutable: true });
    out.push({ kind: "varDecl", localId: id, init, loc: init.loc });
    return { kind: "varRef", localId: id, type: init.type, loc: init.loc };
  }

  /** Runs the void expression `e`, and answers what it gave. */
  private take(e: IrExpr, out: IrStmt[]): IrExpr {
    const { loc } = e;
    if (e.kind === "seqExpr") {
      out.push(...e.stmts);
      return this.take(e.result, out);
    }
    if (e.kind === "call" || e.kind === "virtualCall" || e.kind === "callValue") {
      this.runCall(e, out);
      const r = this.bind(this.read(GIVEN, loc), out);
      out.push(this.set(GIVEN, this.nothing(loc)));
      return r;
    }
    out.push(this.set(HELD, this.nothing(loc)), { kind: "exprStmt", expr: this.holding(e), loc });
    const r = this.bind(this.read(HELD, loc), out);
    out.push(this.set(HELD, this.nothing(loc)));
    return r;
  }

  /** The call, the register holding what it gave. A function value may be
   * one the runtime made (a promise's `resolve`), which writes nothing: its
   * operands run first, then the register is cleared. */
  private runCall(e: IrExpr, out: IrStmt[]): void {
    if (e.kind === "callValue") {
      const operand = (x: IrExpr): IrExpr => (pureReemittable(x) || x.kind === "closure" || x.type.kind === "void" ? x : this.bind(x, out));
      const callee = operand(e.callee);
      e = { ...e, callee, args: e.args.map(operand) };
      out.push(this.set(GIVEN, this.nothing(e.loc)));
    }
    out.push({ kind: "exprStmt", expr: e, loc: e.loc });
  }

  /** `e` with each call at its ends leaving what it gave in HELD. */
  private holding(e: IrExpr): IrExpr {
    switch (e.kind) {
      case "call":
      case "callValue":
      case "virtualCall": {
        const stmts: IrStmt[] = [];
        this.runCall(e, stmts);
        const hold = defineHelper(this.L, "thenable.hold:void", e.loc, { params: [], ret: VOID }, () => [
          this.set(HELD, this.read(GIVEN, e.loc)),
          this.set(GIVEN, this.nothing(e.loc)),
          bareReturn(e.loc),
        ]);
        return { kind: "seqExpr", stmts, result: { kind: "call", callee: hold, args: [], type: VOID, loc: e.loc }, type: VOID, loc: e.loc };
      }
      case "ternary":
        return { ...e, then: this.holding(e.then), else_: this.holding(e.else_) };
      case "optChain":
        return { ...e, body: this.holding(e.body) };
      case "seqExpr":
        return { ...e, result: this.holding(e.result) };
      default:
        return e;
    }
  }

  private visit(node: unknown): void {
    if (node === null || typeof node !== "object" || this.seen.has(node)) return;
    this.seen.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const el = node[i] as Node | null;
        this.visit(el);
        if (el === null || typeof el !== "object" || !("kind" in el)) continue;
        if (isExpr(el)) node[i] = this.expr(el) ?? el;
        else {
          const next = node[i + 1] as IrStmt | undefined;
          const ends = next?.kind === "return";
          const rep = this.stmt(el as unknown as IrStmt);
          if (rep === null) continue;
          node.splice(i, (el["kind"] === "exprStmt" && ends) ? 2 : 1, ...rep);
          i += rep.length - 1;
        }
      }
      return;
    }
    const r = node as Node;
    for (const key of Object.keys(r)) {
      if (key === "type" || key === "loc") continue;
      const child = r[key] as Node | null;
      this.visit(child);
      if (child !== null && typeof child === "object" && !Array.isArray(child) && isExpr(child)) r[key] = this.expr(child) ?? child;
    }
  }

  private expr(e: IrExpr): IrExpr | null {
    const call = adopted(e as IrExpr & Node, this.fn);
    if (call === null) return null;
    const { loc } = e;
    const stmts: IrStmt[] = [];
    const r = this.take(call, stmts);
    if (e.kind === "unionWrap") {
      if (typeKey(e.type) === typeKey(this.held)) return { kind: "seqExpr", stmts, result: r, type: e.type, loc };
      if (this.keeps) stmts.push({ kind: "exprStmt", expr: keptDrop(this.L, r, "other"), loc });
      return { kind: "seqExpr", stmts, result: givenInto(this.L, this.given(r), e.type as UnionT), type: e.type, loc };
    }
    if (e.kind === "seqExpr") stmts.push(...e.stmts.slice(1));
    return { kind: "seqExpr", stmts, result: { kind: "awaitExpr", value: promiseOfGiven(this.L, this.given(r)), type: VOID, loc }, type: VOID, loc };
  }

  /** The statements `s` becomes, or null: itself. */
  private stmt(s: IrStmt): IrStmt[] | null {
    const { loc } = s;
    const call = adopted(s as unknown as Node, this.fn);
    if (call !== null) return this.adopts(call, loc);
    if (!this.writes) return null;
    if (s.kind === "tryCatch" && s.finallyBody !== null) {
      // The finally runs after a return wrote the register.
      const saved: IrStmt[] = [];
      const r = this.bind(this.read(GIVEN, loc), saved);
      s.finallyBody = [...saved, ...s.finallyBody, this.set(GIVEN, r)];
      return null;
    }
    const value = s.kind === "return" ? s.value : s.kind === "exprStmt" && s.gives ? s.expr : undefined;
    if (value === undefined) return null;
    if (value === null) return [this.set(GIVEN, this.nothing(loc)), s];
    const out: IrStmt[] = [];
    // (Round L's register: the void call wrote it, or the value does.)
    const noted = !isVoid(value) && taskOf(s) === "returns";
    if (taskOf(s) !== undefined) done(this.L, s);
    const r = isVoid(value) ? this.take(value, out) : this.returned(noted ? resultOf(this.L, value) : value);
    return [...out, this.set(GIVEN, r), bareReturn(loc)];
  }

  /** What the call gave, as the function's dynamic result, or what its
   * promise is resolved with. */
  private adopts(call: IrExpr, loc: SrcLoc): IrStmt[] {
    const out: IrStmt[] = [];
    const held = this.take(call, out);
    if (isDynamic(this.fn.returnType)) {
      const value = this.keeps ? this.L.coerceToExpected(keptValue(this.L, held), this.fn.returnType) : givenIntoDynamic(this.L, held, this.fn.returnType);
      return [...out, { kind: "return", value, loc }];
    }
    const r = this.keeps ? this.bind(this.given(held), out) : held;
    out.push(...whenArm(this.L, r, UNDEFINED_T, () => [bareReturn(loc)]));
    out.push({ kind: "return", value: delegateExpr(this.L, thenableSlotOf(this.L, r.type)!, r), loc });
    return out;
  }
}

function givesVoidCall(fn: IrFunction): boolean {
  let gives = false;
  eachNode(fn.body, (n) => {
    gives ||= n["kind"] === "exprStmt" && n["gives"] === true && isVoid(n["expr"] as IrExpr);
  });
  return gives;
}

/** Applies the pass to `functions`; the helpers it lifts land in
 * `L.liftedFns`. Answers the one the backend calls with what a dynamic
 * function returned (IrModule.dynamicGiven). */
export function voidResultsPass(L: Lowerer, functions: readonly IrFunction[]): string | null {
  const { adopters, drops, reach } = voidReach(L, functions);
  const adopt = reach(adopters);
  // (Before the register, which turns the drops into reads of it.)
  refuseLostVoid(L, reach(drops).adoptable || (adopt.adoptable && droppedGiven(L)));
  if (!adopt.gives) return null;
  const { reached } = adopt;
  const keeps = voidModeOn(L);
  const type = keeps ? keptType(L) : givenType(L);
  // (A dynamic function that returns a void call reads its value.)
  if (keeps && functions.some((fn) => fn.async !== true && isDynamic(fn.returnType) && givesVoidCall(fn))) noteValueRead(L);
  for (const id of [GIVEN, HELD]) L.globalsList.push({ id, name: id.slice(3), type, mutable: true });
  for (const fn of functions) new Rewriter(L, fn, reached.has(fn)).run();
  if (!L.sharedDynamic) return null;
  const { loc } = functions[0]!;
  return defineHelper(L, "thenable.dynamicGiven:void", loc, { params: [JSVAL], ret: VOID }, (_, v) => [
    { kind: "assign", localId: GIVEN, value: keeps ? asKept(L, v!) : asGiven(L, v!), loc },
    bareReturn(loc),
  ]);
}
