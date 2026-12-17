/* A dynamic literal checked into typed storage (GH #633).
 *
 * `console.log(on ? { ...rec, w: 1 } : 0)`, or `h({ w: { ...rec } })` with
 * `h<X extends { w: any }>(x: X): X`: the slot the checker names is `any`,
 * so the literal is built as Node's dynamic object, and the value it is used
 * as is a typed record. The record is the literal (nothing else holds it),
 * so its keys are the literal's: where they are not the shape's, the shape
 * needs the per-record order slot, as it does for a spread literal built
 * there directly. Read from the finished pass, so a literal that went on to
 * a dynamic slot after all (island-views/forwarded.ts) notes nothing. */
import type { IrExpr, IrModule, IrType } from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { isIslandLit } from "../width-copy-tables.js";
import { canKeepOrder, noteNeedsOrder, noteOrderFlow } from "./live.js";
import { orderFields, orderedShape } from "./shape.js";

interface Keys {
  names: string[];
  /** The shapes whose records a spread reads. */
  from: string[];
  /** Some key's place is known only to the run. */
  run: boolean;
}

/** The keys a dynamic object literal creates, in Node's order. */
function literalKeys(L: Lowerer, e: IrExpr, out: Keys): Keys {
  if (e.kind === "seqExpr") return literalKeys(L, e.result, out);
  if (e.kind === "jsOp" && e.op === "objSpread") {
    for (const a of e.args) literalKeys(L, a, out);
  } else if (e.kind === "jsOp" && e.op === "objLit") {
    for (let i = 0; i < e.args.length; i += 2) {
      const k = e.args[i]!;
      if (k.kind === "jsMarshal" && k.value.kind === "strLit") out.names.push(k.value.value);
      else out.run = true;
    }
  } else {
    const t = e.kind === "call" && /^%view\.\d+$/.test(e.callee) ? e.args[0]?.type : undefined;
    const shape = t?.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
    if (shape === undefined || orderedShape(L, shape.id) !== null) out.run = true;
    else {
      out.from.push(shape.id);
      out.names.push(...orderFields(shape).map((f) => f.name));
    }
  }
  return out;
}

/** The value of `e` becomes a record of (an arm of) `to`. */
function noteInto(L: Lowerer, e: IrExpr, to: IrType): void {
  if (to.kind === "union") {
    for (const a of L.unions.get(to.unionId)?.arms ?? []) noteInto(L, e, a);
    return;
  }
  if (e.kind === "ternary") {
    noteInto(L, e.then, to);
    noteInto(L, e.else_, to);
    return;
  }
  if (e.kind === "logical" || e.kind === "nullish") {
    noteInto(L, e.left, to);
    noteInto(L, e.right, to);
    return;
  }
  if (!isIslandLit(e)) return;
  if (to.kind === "array") {
    if (e.kind === "jsOp" && e.op === "arrLit") for (const a of e.args) noteInto(L, a, to.elem);
    return;
  }
  const shape = to.kind === "record" ? L.shapes.get(to.shapeId) : undefined;
  if (shape === undefined) return;
  noteMembers(L, e, new Map(shape.fields.map((f) => [f.name, f.type])));
  if (!canKeepOrder(shape)) return;
  const keys = literalKeys(L, e, { names: [], from: [], run: false });
  for (const id of keys.from) noteOrderFlow(L, L.shapes.get(id)!, shape, "spread");
  const own = orderFields(shape).map((f) => f.name);
  const built = [...new Set(keys.names)].filter((k) => own.includes(k));
  if (keys.run || built.some((k, i) => own.indexOf(k) < own.indexOf(built[i - 1] ?? k))) noteNeedsOrder(L, shape);
}

/** The literals a literal's own members are. */
function noteMembers(L: Lowerer, e: IrExpr, types: ReadonlyMap<string, IrType>): void {
  if (e.kind !== "jsOp") return;
  if (e.op === "objSpread") for (const a of e.args) noteMembers(L, a, types);
  if (e.op !== "objLit") return;
  for (let i = 0; i + 1 < e.args.length; i += 2) {
    const k = e.args[i]!;
    const t = k.kind === "jsMarshal" && k.value.kind === "strLit" ? types.get(k.value.value) : undefined;
    if (t !== undefined) noteInto(L, e.args[i + 1]!, t);
  }
}

/** Notes every dynamic literal the module checks into typed storage. */
export function noteLiteralExits(L: Lowerer, module: IrModule): void {
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const e = n as IrExpr;
    if (e.kind === "jsExit" || e.kind === "dynCheck") noteInto(L, e.value.kind === "dynFromJsval" ? e.value.value : e.value, e.type);
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") visit(v);
  };
  for (const f of module.functions) visit(f.body);
}
