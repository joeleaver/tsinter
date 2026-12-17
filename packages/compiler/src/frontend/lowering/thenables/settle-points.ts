/* Where a promise is resolved with a value that may have a `then` its stored
 * type is no PromiseLike slot for.
 *
 * JavaScript asks the object, not its type: `const b: Base = new Derived()`
 * with a `then` only in Derived is a thenable to `await b`. Such a value is
 * caught at the points a promise is resolved with it, listed here over the
 * lowered functions:
 *
 *   cb()               a finally callback's, an async void body's
 *   await v            the awaited value's own local (exprs/expr-await.ts)
 *   return v           in an async function, a then callback's helper too
 *   resolve(v)         over the executor, or the record withResolvers gives
 *   Promise.resolve(v)
 *
 * A class instance is asked its class at run time, and a field that may hold
 * a function what it holds; a `then` to call ends the program by name (`settlePointPass`). An object copied into a
 * record slot without `then` has lost it, so the copy is refused where its
 * type is one a promise is resolved with (`settledTypes`,
 * judge-width-sites.ts). */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, typeEquals, typeKey, VOID } from "../../../ir/nodes.js";
import { defineHelper } from "./helper-fn.js";
import { whenArm } from "./settle.js";
import { hiddenThens, maybeThen, whenThen } from "./stored-then.js";

type FuncT = IrType & { kind: "func" };
export type Node = Record<string, unknown>;

/** Every node under `root` once, parents first. */
export function eachNode(root: unknown, visit: (n: Node) => void): void {
  const seen = new Set<object>();
  const go = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach(go);
    const r = n as Node;
    if ("kind" in r) visit(r);
    for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") go(r[key]);
  };
  go(root);
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** Whether `e` was settled by a promise already. */
function settledAlready(e: IrExpr): boolean {
  return e.kind === "seqExpr" ? settledAlready(e.result) : e.kind === "awaitExpr" || e.kind === "asyncDelegate";
}

/** The value a promise is resolved with at `n`, as the node and key that
 * hold it. */
function settledAt(n: Node, fn: IrFunction): { at: Node; key: string; value: IrExpr } | null {
  const e = n as unknown as IrExpr | IrStmt;
  const found = (at: unknown, key: string): { at: Node; key: string; value: IrExpr } | null => {
    const value = (at as Node)[key] as IrExpr | null;
    return value === null || settledAlready(value) ? null : { at: at as Node, key, value };
  };
  if (e.kind === "return") return fn.async === true ? found(e, "value") : null;
  if (e.kind === "exprStmt") return fn.async === true && e.gives && e.expr.type.kind !== "void" ? found(e, "expr") : null;
  if (e.kind === "intrinsic" && e.name === "promise.resolve" && e.args.length === 1) return found(e.args, "0");
  if (e.kind !== "seqExpr") return null;
  const [held, hop] = e.stmts;
  return held?.kind === "varDecl" && hop?.kind === "exprStmt" && hop.expr.kind === "libCall" && hop.expr.fn === "async.hop" ? found(held, "init") : null;
}

/** Whether a value stored as `t` is asked for its `then`: not one that
 * always has it, which only a slot or a refused program holds. */
const asks = (L: Lowerer, t: IrType): boolean => armsOf(L, t).some((a) => maybeThen(L, a) !== null || hiddenThens(L, a).length > 0);

/** `v`, or the end of the program where it has a `then` to call. */
function plain(L: Lowerer, v: IrExpr): IrExpr {
  const { type, loc } = v;
  if (!asks(L, type)) return v;
  const callee = defineHelper(L, `thenable.plain:${typeKey(type)}`, loc, { params: [type], ret: type }, (_, held) => [
    ...armsOf(L, type).filter((arm) => asks(L, arm)).flatMap((arm) => whenArm(L, held!, arm, (value) => whenThen(L, value, (own) => [{
      kind: "runtimeFence",
      code: "SC1090",
      message: `resolving a promise with a '${L.fmt(own)}'${typeEquals(own, type) ? "" : ` held as '${L.fmt(type)}'`}, an object with a 'then' method not typed PromiseLike, is not supported yet [SC1090]`,
      loc,
    }]))),
    { kind: "return", value: held!, loc },
  ]);
  return { kind: "call", callee, args: [v], type, loc };
}

/** A promise's `resolve` that asks its value first. */
function plainResolve(L: Lowerer, resolve: IrExpr): IrExpr {
  const type = resolve.type as FuncT;
  const { loc } = resolve;
  const callee = defineHelper(L, `thenable.plainResolve:${typeKey(type)}`, loc, { params: [type], ret: type }, (fn, held) => [{
    kind: "return",
    value: fn.closure([held!], type, (_, ...args) => [
      { kind: "exprStmt", expr: { kind: "callValue", callee: held!, args: args.map((a) => plain(L, a)), type: VOID, loc }, loc },
      { kind: "return", value: null, loc },
    ]),
    loc,
  }]);
  return { kind: "call", callee, args: [resolve], type, loc };
}

const resolveAsks = (L: Lowerer, resolve: IrType | undefined): boolean => resolve?.kind === "func" && resolve.params.some((p) => asks(L, p));

/** The executor over such a `resolve`. */
function plainExecutor(L: Lowerer, executor: IrExpr): IrExpr {
  const type = executor.type as FuncT;
  const { loc } = executor;
  const callee = defineHelper(L, `thenable.plainExecutor:${typeKey(type)}`, loc, { params: [type], ret: type }, (fn, held) => [{
    kind: "return",
    value: fn.closure([held!], type, (_, resolve, ...rest) => {
      const call: IrExpr = { kind: "callValue", callee: held!, args: [plainResolve(L, resolve!), ...rest], type: type.ret, loc };
      return type.ret.kind === "void" ? [{ kind: "exprStmt", expr: call, loc }, { kind: "return", value: null, loc }] : [{ kind: "return", value: call, loc }];
    }),
    loc,
  }]);
  return { kind: "call", callee, args: [executor], type, loc };
}

/** `Promise.withResolvers()`'s record over such a `resolve`. */
function plainResolvers(L: Lowerer, made: IrExpr): IrExpr {
  const type = made.type as IrType & { kind: "record" };
  const { loc } = made;
  const callee = defineHelper(L, `thenable.plainResolvers:${typeKey(type)}`, loc, { params: [type], ret: type }, (_, held) => [{
    kind: "return",
    value: {
      kind: "recordLit",
      fields: L.shapes.get(type.shapeId)!.fields.map((f) => {
        const value: IrExpr = { kind: "recordGet", obj: held!, shapeId: type.shapeId, field: f.name, type: f.type, loc };
        return { name: f.name, value: f.name === "resolve" ? plainResolve(L, value) : value };
      }),
      type,
      loc,
    },
    loc,
  }]);
  return { kind: "call", callee, args: [made], type, loc };
}

/** Puts the run-time question at every settle point whose value may have a
 * `then` to call. */
export function settlePointPass(L: Lowerer, functions: readonly IrFunction[]): void {
  if (![...L.classes.keys()].some((className) => asks(L, { kind: "object", className })) &&
    !L.shapes.shapes.some((shape) => asks(L, { kind: "record", shapeId: shape.id }))) return;
  for (const fn of functions) {
    const points: (() => void)[] = [];
    eachNode(fn.body, (n) => {
      const point = settledAt(n, fn);
      if (point !== null) points.push(() => { point.at[point.key] = plain(L, point.value); });
      const e = n as unknown as IrExpr;
      if (e.kind === "newPromise" && e.executor.type.kind === "func" && resolveAsks(L, e.executor.type.params[0])) {
        points.push(() => { e.executor = plainExecutor(L, e.executor); });
      }
      for (const key of Object.keys(n)) {
        const child = n[key] as IrExpr | null;
        if (typeof child !== "object" || child === null || child.kind !== "promiseWithResolvers" || child.type.kind !== "record") continue;
        if (resolveAsks(L, L.shapes.get(child.type.shapeId)?.fields.find((f) => f.name === "resolve")?.type)) points.push(() => { n[key] = plainResolvers(L, child); });
      }
    });
    for (const rewrite of points) rewrite();
  }
}

/** The types (by key) of the values promises are resolved with. */
export function settledTypes(L: Lowerer, functions: readonly IrFunction[]): ReadonlySet<string> {
  const out = new Set<string>();
  const add = (t: IrType): void => {
    for (const arm of armsOf(L, t)) out.add(typeKey(arm));
  };
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      const point = settledAt(n, fn);
      // (A literal is no copy.)
      if (point !== null && point.value.kind !== "recordLit" && point.value.kind !== "new") add(point.value.type);
      const e = n as unknown as IrExpr;
      if (e.kind === "newPromise" && e.type.kind === "promise") add(e.type.inner);
      if (e.kind === "promiseWithResolvers" && e.type.kind === "record") {
        const promise = L.shapes.get(e.type.shapeId)?.fields.find((f) => f.name === "promise")?.type;
        if (promise?.kind === "promise") add(promise.inner);
      }
      // (What a `() => void` function gave a promise: given-value.ts.)
      if (e.kind === "call" && e.callee.startsWith("%thenable.given.")) e.args.forEach((a) => add(a.type));
      const s = n as unknown as IrStmt;
      if (s.kind === "exprStmt" && s.gives) add(s.expr.type);
    });
  }
  return out;
}
