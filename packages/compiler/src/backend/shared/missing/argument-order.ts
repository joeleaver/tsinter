/* Where the test of an argument stands: Node looks at one inside the call, once
 * every argument has run, while the member is read off the receiver before
 * them (GH #1199, SEMANTICS.md S119). Used by add-presence.ts. */
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";

type AnyNode = Record<string, unknown> & { kind: string };
type Present = Extract<IrExpr, { kind: "present" }>;

/** Makes a local for `value`: the statement that sets it, and a read of it
 * (`isThere`: known to hold a value). */
export type Held = (value: IrExpr, isThere: boolean) => { stmt: IrStmt; read: IrExpr };

/** What the lowering puts around an argument before the call gets it. */
const AROUND: ReadonlySet<string> = new Set(["ab.asView", "buffer.fromStr"]);

/** The test in the operand `e` whose error Node throws in the call. */
function errorIn(e: IrExpr): Present | null {
  if (e.kind === "present") return "arg" in e.why || "after" in e.why ? e : null;
  return e.kind === "libCall" && AROUND.has(e.fn) ? errorIn(e.args[0]!) : null;
}

/** `e` with `value` in the place of what its test looks at. */
function testing(e: IrExpr, value: IrExpr): IrExpr {
  if (e.kind === "libCall") return { ...e, args: [testing(e.args[0]!, value), ...e.args.slice(1)] };
  return { ...(e as Present), value };
}

/** Can nothing tell when `e` runs? */
const quiet = (e: IrExpr): boolean => e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit";

/** `node`, its operands held in locals where one that Node looks at last has
 * another behind it that does something. */
export function errorsLast(node: AnyNode, hold: Held, proven: (e: IrExpr) => boolean): unknown {
  if (node.kind !== "bytesIntrinsic" && node.kind !== "libCall") return node;
  const args = node["args"] as IrExpr[];
  const operands = node.kind === "libCall" ? args : [node["receiver"] as IrExpr, ...args];
  const at = operands.findIndex((e) => errorIn(e) !== null);
  if (at < 0 || operands.slice(at + 1).every(quiet)) return node;
  const stmts: IrStmt[] = [];
  const now = operands.map((e) => {
    if (quiet(e)) return e;
    const test = errorIn(e);
    const held = hold(test === null ? e : test.value, test === null && proven(e));
    stmts.push(held.stmt);
    return test === null ? held.read : testing(e, held.read);
  });
  const result = (node.kind === "libCall" ? { ...node, args: now } : { ...node, receiver: now[0], args: now.slice(1) }) as unknown as IrExpr;
  return { kind: "seqExpr", stmts, result, type: result.type, loc: result.loc } satisfies IrExpr;
}

/** Does `n` read the local `id`? */
function reads(n: unknown, id: string): boolean {
  if (n === null || typeof n !== "object") return false;
  return Object.entries(n).some(([key, v]) => key !== "type" && key !== "loc" && (v === id || reads(v, id)));
}

/** The same where the lowering has the operands in locals already (`new
 * DataView(buffer, offset, length)`): the value stays in its place, its test
 * goes behind the statements that follow. */
export function testsLast(node: AnyNode, hold: Held): AnyNode {
  if (node.kind !== "seqExpr") return node;
  const stmts = node["stmts"] as IrStmt[];
  const at = stmts.findIndex((s) => s.kind === "varDecl" && s.init !== null && s.init !== undefined && errorIn(s.init) !== null);
  const tested = stmts[at];
  if (tested === undefined || tested.kind !== "varDecl" || at === stmts.length - 1 || reads(stmts.slice(at + 1), tested.localId)) return node;
  const held = hold(errorIn(tested.init!)!.value, false);
  return { ...node, stmts: [...stmts.slice(0, at), held.stmt, ...stmts.slice(at + 1), { ...tested, init: testing(tested.init!, held.read) }] };
}

const WITHOUT_BASE = { "url.newBase": "url.new", "url.parseBase": "url.parse", "url.canParseBase": "url.canParse" } as const;

/** `new URL(input, base)` and its like where the URL `base` may be missing:
 * then there is none. Both run first, in order. */
export function withoutBase(node: AnyNode, hold: Held): AnyNode {
  const fn = WITHOUT_BASE[node["fn"] as keyof typeof WITHOUT_BASE];
  if (node.kind !== "libCall" || fn === undefined) return node;
  const call = node as unknown as Extract<IrExpr, { kind: "libCall" }>;
  const href = call.args[1]!;
  if (href.kind !== "libCall" || href.fn !== "url.href") return node;
  const tested = href.args[0]!;
  if (tested.kind !== "present" || !("noBase" in tested.why)) return node;
  const { type, loc } = call;
  const input = hold(call.args[0]!, false);
  const base = hold(tested.value, false);
  const result: IrExpr = {
    kind: "ternary",
    cond: { kind: "isUndef", operand: base.read, type: { kind: "bool" }, loc },
    then: { ...call, fn, args: [input.read] },
    else_: { ...call, args: [input.read, { ...href, args: [{ ...base.read, known: true } as IrExpr] }] },
    type,
    loc,
  };
  return { kind: "seqExpr", stmts: [input.stmt, base.stmt], result, type, loc };
}
