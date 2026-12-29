/* Where a missing value ends a program built without the shared checks
 * (SEMANTICS.md S175, backend/wasm/stray-throws.ts).
 *
 * In Node `m.get(key())` throws before `key()` runs. In such a program the
 * error may have no taker: then the program ends by name, but not before
 * `key()` has run, which may throw something the program does catch, yield, or
 * exit. So the test of an operand with others after it is split. The first
 * part (`present.early`) raises the error where a `catch` takes it, else hands
 * on what it was given; the second, after the last operand, ends the program.
 *
 *   op(present(r), a, b)  →  op((t = early(r), t), a, (s = b, present(t), s))
 *
 * An operation that may refuse its other operands before it touches the
 * missing one has an early test only, and its emitter ends the program. */
import type { IrExpr, IrFunction, IrLocal, IrModule, IrStmt } from "../../../ir/nodes.js";

type Rec = Record<string, unknown>;
type Present = Extract<IrExpr, { kind: "present" }>;

export function splitTests(mod: IrModule): IrModule {
  return { ...mod, functions: mod.functions.map(splitIn) };
}

/** Does `node` refuse an operand after its first: a radix out of range, a
 * weak collection's key? */
function refusesFirst(node: Rec): boolean {
  if (node["kind"] === "libCall") return node["fn"] === "big.toStrRadix";
  if (node["method"] !== "set" && node["method"] !== "add") return false;
  const of = (node["receiver"] as IrExpr | undefined)?.type;
  const key = of?.kind === "map" ? of.key : of?.kind === "set" ? of.elem : undefined;
  return (of as { weak?: true } | undefined)?.weak === true && (key?.kind === "dyn" || key?.kind === "jsval");
}

function splitIn(fn: IrFunction): IrFunction {
  const added: IrLocal[] = [];
  let changed = false;
  const local = (e: IrExpr): { id: string; read: IrExpr } => {
    const id = `%late.${added.length}`;
    added.push({ id, name: id, type: e.type, mutable: true });
    return { id, read: { kind: "varRef", localId: id, type: e.type, loc: e.loc } };
  };
  const set = (id: string, init: IrExpr): IrStmt => ({ kind: "varDecl", localId: id, init, loc: init.loc });
  const seq = (stmts: IrStmt[], result: IrExpr): IrExpr => ({ kind: "seqExpr", stmts, result, type: result.type, loc: result.loc });

  const empty = new Set(fn.locals.filter((l) => l.tdz === true).map((l) => l.id));
  /** Can evaluating `e` do nothing but give its value? */
  const quiet = (e: IrExpr): boolean =>
    e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit" || e.kind === "closure" || (e.kind === "varRef" && !empty.has(e.localId));
  /** The test of `held` once `last` has run. */
  const after = (last: IrExpr, test: Present, held: IrExpr): IrExpr => {
    const s = local(last);
    return seq([set(s.id, last), { kind: "exprStmt", expr: { ...test, value: held }, loc: test.loc }], s.read);
  };

  /** `list` with the tests of its operands split; `list` itself where none is. */
  const split = (list: IrExpr[], refuses: boolean): IrExpr[] => {
    let out = list;
    if (refuses) {
      const [first, ...rest] = list;
      if (first?.kind !== "present") return list;
      changed = true;
      return [{ ...first, early: true }, ...rest];
    }
    for (let i = list.length - 2; i >= 0; i--) {
      const test = list[i]!;
      // (The lowering's own early test has no second part.)
      if (test.kind !== "present" || test.early === true || list.slice(i + 1).every(quiet)) continue;
      changed = true;
      const t = local(test);
      const early = seq([set(t.id, { ...test, early: true })], t.read);
      out = out.map((e, at) => (at === i ? early : at === out.length - 1 ? after(e, test, t.read) : e));
    }
    return out;
  };

  const rewrite = (n: unknown): unknown => {
    if (n === null || typeof n !== "object") return n;
    if (Array.isArray(n)) return n.map(rewrite);
    const node: Rec = Object.fromEntries(Object.entries(n).map(([key, v]) => [key, key === "type" || key === "loc" ? v : rewrite(v)]));
    const args = node["args"];
    if (Array.isArray(args) && args.length > 0) {
      const receiver = node["receiver"] as IrExpr | undefined;
      const all = split(receiver === undefined ? args : [receiver, ...args], refusesFirst(node));
      return receiver === undefined ? { ...node, args: all } : { ...node, receiver: all[0], args: all.slice(1) };
    }
    return node["kind"] === "seqExpr" ? splitChained(node as unknown as Extract<IrExpr, { kind: "seqExpr" }>) : node;
  };

  /** `m.set(k, v)` whose value is used: the lowering holds the tested receiver
   * in a local (containers/map.ts receiverResult), then calls. */
  const splitChained = (e: Extract<IrExpr, { kind: "seqExpr" }>): IrExpr => {
    const [first, second] = e.stmts;
    if (first?.kind !== "varDecl" || first.init?.kind !== "present" || second?.kind !== "exprStmt") return e;
    const op = second.expr;
    if ((op.kind !== "mapIntrinsic" && op.kind !== "setIntrinsic") || op.receiver.kind !== "varRef" || op.receiver.localId !== first.localId) return e;
    const refuses = refusesFirst(op as unknown as Rec);
    if (!refuses && op.args.every(quiet)) return e;
    changed = true;
    const args = refuses ? op.args : [...op.args.slice(0, -1), after(op.args.at(-1)!, first.init, op.receiver)];
    return { ...e, stmts: [{ ...first, init: { ...first.init, early: true } }, { ...second, expr: { ...op, args } }, ...e.stmts.slice(2)] };
  };

  const body = rewrite(fn.body) as IrStmt[];
  return !changed ? fn : { ...fn, body, locals: [...fn.locals, ...added] };
}
