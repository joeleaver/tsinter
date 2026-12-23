/* The `env` option of execSync and execFileSync where every option is
 * evaluated at its own place (OperandOrder.inOrder in
 * child-options/in-order.ts). Node reads the contents of the env object only when it starts the child, so
 * with `env: process.env` the child sees what a later option writes to the
 * environment (GH #987). `process.env` as a value is lowered as a copy of
 * the environment (process-env.ts): that copy is made at the call here.
 * Any other object is copied at the member's place. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";

/** Evaluates `pairs` (recordToEnvPairs's answer) into `pre`, whose end is
 * the member's place, and answers the pairs to pass to the call. What reads
 * `process.env` itself, or an arm of `? :` that does, is left in the answer
 * and so read at the call. */
export function envAtCall(L: Lowerer, pairs: IrExpr, pre: IrStmt[], loc: SrcLoc): IrExpr {
  const hold = (e: IrExpr, stmts: IrStmt[]): IrExpr => {
    const t = L.declareHiddenLocal("%execopt", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  // `build` makes the pairs from `e`: what is around it.
  const read = (e: IrExpr, build: (e: IrExpr) => IrExpr, stmts: IrStmt[]): IrExpr => {
    if (!readsEnv(e)) return hold(build(e), stmts);
    const around = wrapped(e);
    if (around !== null) return read(around.value, (v) => build(around.wrap(v)), stmts);
    if (e.kind !== "ternary") return build(e);
    const cond = hold(e.cond, stmts);
    const then: IrStmt[] = [];
    const else_: IrStmt[] = [];
    const out: IrExpr = { ...e, cond, then: read(e.then, build, then), else_: read(e.else_, build, else_), type: pairs.type };
    if (then.length + else_.length > 0) stmts.push({ kind: "if", cond, then, else_: else_.length > 0 ? else_ : null, loc });
    return out;
  };
  if (pairs.kind !== "call") throw new Error("lowerer bug: env pairs that are no helper call");
  return read(pairs.args[0]!, (e) => ({ ...pairs, args: [e] }), pre);
}

/** Is `e` the copy `process.env` lowers to, or a `? :` with an arm that is,
 * seen through what `!` or a cast puts around it? (A cast to another record
 * type leaves the copy as it is: a later option that deletes a variable the
 * type names stops nothing.) */
function readsEnv(e: IrExpr): boolean {
  if (e.kind === "ternary") return readsEnv(e.then) || readsEnv(e.else_);
  if (e.kind === "call" && e.callee.startsWith("%env.snapshot.")) return true;
  const around = wrapped(e);
  return around !== null && readsEnv(around.value);
}

/** The one value `e` wraps in a union or takes out of one, and how to do
 * that to another; null for any other expression. */
function wrapped(e: IrExpr): { value: IrExpr; wrap: (v: IrExpr) => IrExpr } | null {
  if (e.kind === "unionWrap") return { value: e.value, wrap: (value) => ({ ...e, value }) };
  if (e.kind === "call" && NARROW.test(e.callee)) return { value: e.args[0]!, wrap: (v) => ({ ...e, args: [v] }) };
  return null;
}

/** What `!` calls on a union (narrowedArmHelper). */
const NARROW = /^%union\.narrow\.\d+$/;
