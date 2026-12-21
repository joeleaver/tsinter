/* Where a promise is resolved with a value that may have a `then` its stored
 * type is no PromiseLike slot for.
 *
 * JavaScript asks the object, not its type: `const b: Base = new Derived()`
 * with a `then` only in Derived is a thenable to `await b`. One helper a type
 * asks (`resolvedWith`: the value itself, or the end of the program by name
 * where there is a `then` to call), in two places:
 *
 *   the backend   at every place a program value is written into a promise
 *                 (backend/wasm/assembler/promise/settle-check.ts). It
 *                 looks the value's type up in IrModule.settleChecks, which
 *                 names the helper of every promise type in the module,
 *                 however the settle came about.
 *   here          where JavaScript resolves a promise and the module makes
 *                 none: `await v` of a non-promise (the awaited value's own
 *                 local, exprs/expr-await.ts), and a value dropped because
 *                 the promise is one of nothing (`() => v` in an async void
 *                 slot, exprStmt's `resolves`).
 *
 * A class instance is asked its class at run time, a field that may hold a
 * function what it holds, and a copy its original (copy-origins.ts). */
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrFunction, type IrModule, type IrStmt, type IrType, typeEquals, typeKey } from "../../../ir/nodes.js";
import { defineHelper } from "./helper-fn.js";
import { whenArm } from "./settle.js";
import { mayHaveThen, whenThen } from "./stored-then.js";

export type Node = Record<string, unknown>;
type SettleChecks = NonNullable<IrModule["settleChecks"]>;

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
const asks = (L: Lowerer, t: IrType): boolean => armsOf(L, t).some((a) => mayHaveThen(L, a));

/** The helper that answers its argument, of type `type`, or ends the program
 * where it has a `then` to call. Null where it can have none. */
function checkOf(L: Lowerer, type: IrType, loc: IrExpr["loc"]): string | null {
  if (!asks(L, type)) return null;
  return defineHelper(L, `thenable.plain:${typeKey(type)}`, loc, { params: [type], ret: type }, (_, held) => [
    ...armsOf(L, type).filter((arm) => mayHaveThen(L, arm)).flatMap((arm) => whenArm(L, held!, arm, (value) => whenThen(L, value, (own, lost) => [{
      kind: "runtimeFence",
      code: "SC1090",
      message: `resolving a promise with ${lost ? `a copy of an object with a 'then' method, held as '${L.fmt(type)}',` : `a '${L.fmt(own)}'${typeEquals(own, type) ? "" : ` held as '${L.fmt(type)}'`}, an object with a 'then' method not typed PromiseLike,`} is not supported yet [SC1090]`,
      loc,
    }]))),
    { kind: "return", value: held!, loc },
  ]);
}

/** `v`, as a promise is resolved with it. */
export function resolvedWith(L: Lowerer, v: IrExpr): IrExpr {
  const callee = checkOf(L, v.type, v.loc);
  return callee === null ? v : { kind: "call", callee, args: [v], type: v.type, loc: v.loc };
}

/** The value a promise is resolved with at `n` and nothing writes into one,
 * as the node and key that hold it. */
function unwrittenAt(n: Node, fn: IrFunction): { at: Node; key: string; value: IrExpr } | null {
  const e = n as unknown as IrExpr | IrStmt;
  if (e.kind === "exprStmt") return (e.resolves === true || (e.gives === true && fn.async === true)) && e.expr.type.kind !== "void" ? { at: n, key: "expr", value: e.expr } : null;
  if (e.kind !== "seqExpr") return null;
  const [held, hop] = e.stmts;
  return held?.kind === "varDecl" && held.init !== null && hop?.kind === "exprStmt" && hop.expr.kind === "libCall" && hop.expr.fn === "async.hop"
    ? { at: held as unknown as Node, key: "init", value: held.init } : null;
}

/** Puts the question at the settle points the backend has none for, and
 * answers what it asks at the others (IrModule.settleChecks); null where no
 * type of the module can hide a `then`. */
export function settlePointPass(L: Lowerer, functions: readonly IrFunction[]): SettleChecks | null {
  if (![...L.classes.keys()].some((className) => asks(L, { kind: "object", className })) &&
    !L.shapes.shapes.some((shape) => asks(L, { kind: "record", shapeId: shape.id }))) return null;
  for (const fn of functions) {
    const points: { at: Node; key: string; value: IrExpr }[] = [];
    eachNode(fn.body, (n) => {
      const point = unwrittenAt(n, fn);
      if (point !== null) points.push(point);
    });
    for (const { at, key, value } of points) at[key] = resolvedWith(L, value);
  }
  const checks: SettleChecks = {};
  noteSettledTypes(L, functions, checks);
  return checks;
}

/** Adds the types `functions` can resolve a promise with that `checks` does
 * not know: what every promise type in the module holds, and what every
 * async function returns. */
export function noteSettledTypes(L: Lowerer, functions: readonly IrFunction[], checks: SettleChecks): void {
  const note = (t: IrType, fn: IrFunction): void => {
    if (t.kind === "record" || t.kind === "object" || t.kind === "union") checks[typeKey(t)] ??= checkOf(L, t, fn.loc);
  };
  const seen = new Set<object>();
  const scan = (n: unknown, fn: IrFunction): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) return n.forEach((el) => scan(el, fn));
    const r = n as Node;
    if (r["kind"] === "promise" && "inner" in r) note(r["inner"] as IrType, fn);
    if (r["kind"] === "return" && fn.async === true && r["value"]) note((r["value"] as IrExpr).type, fn);
    for (const key of Object.keys(r)) if (key !== "loc") scan(r[key], fn);
  };
  for (const fn of [...functions]) {
    if (fn.async === true) note(fn.returnType, fn);
    scan(fn, fn);
  }
  // With no function lowered (analyze() of a module whose bodies it does not
  // lower), nothing can resolve a promise, so no check is needed.
  const at = functions[0];
  if (at === undefined) return;
  scan([L.shapes.shapes, L.unions.unions, [...L.classes.values()].map((c) => c.def.fields), L.globalsList], at);
}
