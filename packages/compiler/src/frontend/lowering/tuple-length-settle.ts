/* Settles what the lowering could not know while it built the functions:
 * whether a tuple's shape opens (tuple-open-pass.ts), so that an array may
 * resize the tuple.
 *
 * The lowering never took a tuple's length for a constant (tuple-length.ts
 * lengthConstant). Here the length of a shape that opens stays the live
 * read it is; that of every other shape becomes the arity, and what the
 * lowering builds around a literal is built around it now: `-t.length` and
 * `BigInt(t.length)` fold, an index names the member it reads, and a
 * length held ahead of something with effects (holdLengths) goes back to
 * its place. A program whose tuples never open so compiles as if the
 * length had been a literal all along.
 *
 * The checks ahead of answers taken from the type (tupleCheck) go the same
 * way: they stay on a shape that opens and are gone from the others. */
import { STRING, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, typeEquals } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { pureReemittable } from "./exprs/operands.js";
import { bigLitOf, bigLitValue } from "./lower-bigint.js";
import { isLengthConstant, lengthConstant, readsLength, type SettledRecv } from "./tuple-length.js";
import { openedAs } from "../../ir/tuple-pairs.js";

type Node = Record<string, unknown>;

/** Visits every node once: `enter` ahead of its children, `leave` after. */
function walkNodes(fn: IrFunction, enter: (node: Node) => void, leave: (node: Node) => void, seen: Set<object>): void {
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    enter(node as Node);
    for (const [k, v] of Object.entries(node)) if (k !== "type" && k !== "loc") walk(v);
    leave(node as Node);
  };
  walk(fn.body);
}

/** Calls `f` on every node once, a node's children after it. */
export function eachNode(functions: IrFunction[], f: (node: Node, fn: IrFunction) => void): void {
  const seen = new Set<object>();
  for (const fn of functions) walkNodes(fn, (node) => f(node, fn), () => {}, seen);
}

/** Makes `node` the node `now`, for everything that holds it. */
export function become(node: Node, now: IrExpr): void {
  const next = { ...now };
  for (const k of Object.keys(node)) delete node[k];
  Object.assign(node, next);
}

/** Removes the items of `list` that `gone` names; whether there were any. */
function drop(list: unknown[], gone: (item: unknown) => boolean): boolean {
  const before = list.length;
  for (let i = before - 1; i >= 0; i--) if (gone(list[i])) list.splice(i, 1);
  return list.length < before;
}

function dropLocal(fn: IrFunction, id: string): void {
  const at = fn.locals.findIndex((l) => l.id === id);
  if (at < 0) throw new Error(`lowerer bug: no local ${id} in ${fn.name}`);
  fn.locals.splice(at, 1);
}

const lists = (node: Node): unknown[][] => Object.values(node).filter((v): v is unknown[] => Array.isArray(v));

/** The constant `e` settled to from the tuple `tupleOf`'s length, or null. */
const settledOf = (e: IrExpr | undefined): { value: number; tupleOf: IrExpr } | null =>
  e?.kind === "numLit" && e.tupleOf !== undefined ? { value: e.value, tupleOf: e.tupleOf } : null;

/** The operand of `node` that `folded` leaves out, with the read of the
 * tuple in it, where the tuple's shape does not open; or null. The bigint or
 * the text it folds to keeps no trace of the length. So a read in there does
 * not stand for the source's: the lowering places the check of a module
 * binding that may not be initialized yet, as for any read it folds away
 * itself (module-tdz.ts owedChecks). The other reads that settling drops
 * are of a helper's own locals: a module binding's `tupleCheck` is around an
 * undefined test, which is evaluated and so stays (`idle`). */
export function leftOut(node: Node): IrExpr | null {
  const e = node as unknown as IrExpr;
  if (e.kind !== "libCall") return null;
  if (e.fn === "big.fromNum") return isLengthConstant(e.args[0]!) ? e.args[0]! : null;
  return e.fn === "big.toStrRadix" && lengthConstant(e.args[1]!) === 10 ? e.args[1]! : null;
}

/** The folds of a literal operand, for an operand that has just become
 * one: exprs/unary.ts (`-n`) and lower-bigint.ts (`BigInt(n)`, `-b`, `~b`,
 * `b.toString(10)`). Null where `e` has none. (The lowering folds `-b` and
 * `~b` of every other bigint literal, so one met here has just settled.) */
function folded(e: IrExpr): IrExpr | null {
  if (e.kind === "unary" && e.op === "-") {
    const n = settledOf(e.operand);
    return n === null ? null : { kind: "numLit", value: -n.value, tupleOf: n.tupleOf, type: e.type, loc: e.loc };
  }
  if (e.kind !== "libCall") return null;
  const arg = e.args[0]!;
  switch (e.fn) {
    case "big.fromNum": {
      const n = settledOf(arg);
      return n === null || !Number.isInteger(n.value) ? null : bigLitOf(BigInt(n.value), e.loc);
    }
    case "big.neg":
    case "big.not": {
      const v = bigLitValue(arg);
      return v === null ? null : bigLitOf(e.fn === "big.neg" ? -v : ~v, e.loc);
    }
    case "big.toStrRadix":
      return settledOf(e.args[1])?.value === 10 ? { kind: "libCall", fn: "big.toStr", args: [arg], type: STRING, loc: e.loc } : null;
    default:
      return null;
  }
}

/** The test ahead of the constant `e` settled to, where it is all that `e`
 * evaluates (tuple-length.ts lowerTupleLength); or null. */
function testedOf(e: IrExpr | undefined): { value: number; test: IrStmt & { kind: "exprStmt" } } | null {
  if (e?.kind !== "seqExpr" || e.result.kind !== "numLit" || e.stmts.length !== 1) return null;
  const test = e.stmts[0]!;
  return test.kind === "exprStmt" && test.expr.kind === "present" && test.expr.only !== undefined ? { value: e.result.value, test } : null;
}

/** As `folded`, for a length with a test ahead of it: the test stays, and is
 * no read of the tuple (leftOut). */
function foldedAfterTest(e: IrExpr): IrExpr | null {
  if (e.kind !== "libCall" || (e.fn !== "big.fromNum" && e.fn !== "big.toStrRadix")) return null;
  const n = testedOf(e.args[e.fn === "big.fromNum" ? 0 : 1]);
  if (n === null || (e.fn === "big.toStrRadix" ? n.value !== 10 : !Number.isInteger(n.value))) return null;
  const test: IrStmt = { ...n.test, expr: { ...n.test.expr, only: "test" } as IrExpr };
  if (e.fn === "big.fromNum") return { kind: "seqExpr", stmts: [test], result: bigLitOf(BigInt(n.value), e.loc), type: e.type, loc: e.loc };
  const radix = e.args[1] as IrExpr & { kind: "seqExpr" };
  return { ...e, args: [e.args[0]!, { ...radix, stmts: [test] }] };
}

/** A receiver indexed by a length (undef-guards.ts lengthIndexRecv): it
 * names the constant its index settled to, as beside a literal index. */
function settleRecv(node: Node): void {
  const settled = node["settledRecv"] as SettledRecv | undefined;
  if (settled === undefined) return;
  delete node["settledRecv"];
  if (settled.index.kind !== "numLit") return;
  if ("member" in settled) {
    if (node["undefRecv"] !== undefined) node["undefRecv"] = settled.member;
    return;
  }
  const recv = { ...node } as unknown as IrExpr;
  become(node, { kind: "call", callee: settled.guard, args: [recv], type: recv.type, loc: recv.loc });
}

export function settleTupleLengths(L: Lowerer, functions: IrFunction[]): void {
  const opens = (t: IrExpr): IrRecordShape | null => {
    const shape = t.type.kind === "record" ? L.shapes.get(t.type.shapeId) : undefined;
    return shape?.opens === undefined ? null : shape;
  };
  /** Is `s` the check of a tuple that never opens, reading it for nothing
   * else? */
  const idle = (s: unknown): boolean => {
    const x = s as IrStmt;
    return x?.kind === "exprStmt" && x.expr.kind === "tupleCheck" && opens(x.expr.tuple) === null && pureReemittable(x.expr.tuple);
  };
  const settleLength = (node: Node, e: IrExpr & { kind: "tupleLength" }): void => {
    const { tuple, arity, dropped, fromType, type, loc } = e;
    if (arity === undefined) throw new Error("lowerer bug: a tuple's length without its arity");
    if (opens(tuple) !== null) become(node, { kind: "tupleLength", tuple, type, loc });
    else if (dropped === true) become(node, { kind: "numLit", value: arity, ...(fromType !== true && { tupleOf: tuple }), type, loc });
    else {
      const value: IrExpr = { kind: "numLit", value: arity, type, loc };
      become(node, { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: tuple, loc: tuple.loc }], result: value, type, loc });
    }
  };
  const seen = new Set<object>();
  for (const fn of functions) {
    drop(fn.body, idle);
    /** The held locals that stay: a length in them is live. */
    const live = new Set<string>();
    const isLive = (value: unknown): boolean => readsLength(value) || readsLocal(value, live);
    const settledHold = (s: unknown): boolean => {
      const x = s as IrStmt;
      if (x?.kind !== "varDecl" || x.held === undefined) return false;
      if (isLive(x.init)) {
        delete x.held;
        return false;
      }
      dropLocal(fn, x.localId);
      return true;
    };
    walkNodes(fn, (node) => {
      const emptied = lists(node).map((list) => drop(list, idle)).includes(true);
      const e = node as unknown as IrExpr;
      if (emptied && e.kind === "seqExpr" && e.stmts.length === 0) become(node, e.result);
    }, (node) => {
      const e = node as unknown as IrExpr;
      if (lists(node).map((list) => drop(list, settledHold)).includes(true) && e.kind === "seqExpr" && e.stmts.length === 0) {
        become(node, e.result);
        return;
      }
      if (e.kind === "seqExpr" && e.beforeLengths === true) {
        // The value was held only for the lengths read after it.
        delete e.beforeLengths;
        const first = e.stmts[0]!;
        if (e.stmts.length === 1 && first.kind === "varDecl") {
          dropLocal(fn, first.localId);
          become(node, first.init!);
        }
        return;
      }
      const now = folded(e) ?? foldedAfterTest(e);
      if (now !== null) become(node, now);
      switch (e.kind) {
        case "tupleLength":
          settleLength(node, e);
          break;
        case "lengthHeld":
          if (isLive(e.value)) {
            live.add(e.localId);
            become(node, { kind: "varRef", localId: e.localId, type: e.type, loc: e.loc });
          } else become(node, e.value);
          break;
        case "strIntrinsic":
          if (e.wholeIndex?.kind === "numLit") e.undefOob = "at";
          delete e.wholeIndex;
          break;
        case "arrayLit": {
          if (e.sameTuple === undefined) break;
          const t = e.sameTuple;
          const array = openedAs(opens(t) ?? undefined);
          if (array !== null && typeEquals(array, e.type)) become(node, { kind: "tupleOpen", tuple: t, type: e.type, loc: e.loc });
          else delete e.sameTuple;
          break;
        }
        case "typedLevel":
          // Whether a tuple is frozen can depend on its having elements.
          if (e.value.kind !== "tupleCheck" && opens(e.value) !== null) e.value = { kind: "tupleCheck", tuple: e.value, type: e.value.type, loc: e.loc };
          break;
        case "tupleCheck":
          if (opens(e.tuple) === null) become(node, e.tuple);
          break;
        default:
      }
      settleRecv(node);
    }, seen);
    drop(fn.body, settledHold);
  }
}

/** Does `e` read one of `locals`? */
function readsLocal(e: unknown, locals: ReadonlySet<string>): boolean {
  if (locals.size === 0 || e === null || typeof e !== "object") return false;
  if (Array.isArray(e)) return e.some((x) => readsLocal(x, locals));
  const node = e as Node;
  if (node["kind"] === "varRef" && locals.has(node["localId"] as string)) return true;
  return Object.entries(node).some(([k, v]) => k !== "type" && k !== "loc" && readsLocal(v, locals));
}
