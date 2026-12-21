/* A tuple that flows into an array slot of its own element type IS that
 * array (backend record/tuple-open.ts): this pass finds every such flow in
 * the finished function list and makes it a `tupleOpen`, the same object,
 * in place of the copy the conversions build (%tup.arr.N,
 * lowererb/width-helpers.ts tupleArrayWidthHelper).
 *
 * One pass over the finished functions, not a choice at each conversion:
 * the conversions are many (coercions, union retags, function adapters,
 * per-element helpers), and every one of them builds its copy by calling
 * that helper.
 *
 * What stays a copy: a tuple whose elements are stored otherwise in the
 * array (S125 judges it, as before), and a tuple literal written in place,
 * which nothing else can hold. A shape no flow names is left as it was, so
 * a program without one compiles to what it always did.
 *
 * It runs before every pass that asks what a type's values share: the
 * integrity pass and S125's judgement read the shapes' `opens`. */
import { type IrExpr, type IrFunction, type IrRecordShape, type IrType, typeEquals } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

const TUPLE_COPY = /^%tup\.arr\.\d+$/;

/** The tuple shape a copy helper rebuilds with nothing converted, or null. */
function sameElements(L: Lowerer, f: IrFunction): IrRecordShape | null {
  const from = f.params[0]?.type;
  const to = f.returnType;
  if (from?.kind !== "record" || to.kind !== "array") return null;
  const shape = L.shapes.get(from.shapeId);
  if (shape?.tuple !== true || shape.fields.length === 0) return null;
  const elem: IrType = to.elem;
  return elem.kind !== "jsval" && shape.fields.every((x) => typeEquals(x.type, elem)) ? shape : null;
}

export function tupleOpenPass(L: Lowerer, functions: IrFunction[]): void {
  const helpers = new Map<string, IrRecordShape>();
  for (const f of functions) {
    if (!TUPLE_COPY.test(f.name)) continue;
    const shape = sameElements(L, f);
    if (shape !== null) helpers.set(f.name, shape);
  }
  if (helpers.size === 0) return;
  const kept = new Set<string>();
  const seen = new Set<object>();
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const e = node as IrExpr;
    if (e.kind === "call" && helpers.has(e.callee)) {
      const arg = e.args[0]!;
      if (arg.kind === "recordLit") kept.add(e.callee);
      else {
        helpers.get(e.callee)!.opens = "tuple";
        const opened: IrExpr = { kind: "tupleOpen", tuple: arg, type: e.type, loc: e.loc };
        const slot = node as Record<string, unknown>;
        for (const k of Object.keys(slot)) delete slot[k];
        Object.assign(slot, opened);
      }
    }
    for (const [k, v] of Object.entries(node)) if (k !== "type" && k !== "loc") walk(v);
  };
  for (const f of functions) walk(f.body);
  for (let i = functions.length - 1; i >= 0; i--) {
    const name = functions[i]!.name;
    if (helpers.has(name) && !kept.has(name)) functions.splice(i, 1);
  }
}
