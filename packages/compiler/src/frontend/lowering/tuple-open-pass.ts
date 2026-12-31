/* A tuple that flows into an array slot of its own element type IS that
 * array (backend record/tuple-open.ts): this pass finds every such flow in
 * the finished function list and makes it a `tupleOpen`, the same object,
 * in place of the copy the conversions build (%tup.arr.N,
 * lowererb/width-helpers.ts tupleArrayWidthHelper).
 *
 * One pass over the finished functions, not a choice at each conversion:
 * the conversions are many (coercions, function adapters), and every one of
 * them builds its copy by calling that helper.
 *
 * What stays a copy, judged by S125 as before:
 *   - a tuple whose elements are stored otherwise in the array;
 *   - a tuple literal written in place, which nothing else can hold;
 *   - a tuple inside another value being converted (a list of tuples, a
 *     record's field): the outer value is rebuilt there, so opening the
 *     inner one would share only half of it;
 *   - a tuple in a union's arm, in the lowering that only finds those
 *     (tuple-arms.ts); a union has no identity, so the other one opens it;
 *   - a tuple spread into another array, whose elements are only read.
 * The other way in is through dynamic code (openViews, below).
 * A shape no flow names is left as it was, so a program without one
 * compiles to what it always did.
 *
 * Where a shape opens, its length is no longer a constant: the length is
 * read live, and a reader that takes the arity from the type checks it
 * first (SEMANTICS.md S164). tuple-length-settle.ts makes both so, and
 * makes the lengths of every other shape the constants they are.
 *
 * It runs before every pass that asks what a type's values share: the
 * integrity pass and S125's judgement read the shapes' `opens`. */
import { type IrExpr, type IrFunction, type IrRecordShape, type IrType, typeEquals, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { settleMapFills } from "./containers/map-fills.js";
import { comparesDeepByArm } from "./tuple-arm-compares.js";
import { become, eachNode, settleTupleLengths } from "./tuple-length-settle.js";
import { tupleOverArray } from "./tuple-pairs.js";
import { isCopyHelper, spreadSources } from "./width-copy-tables.js";

const TUPLE_COPY = /^%tup\.arr\.\d+$/;
/** The helpers that rebuild a value around the part they convert. */
const RETAG_HELPER = /^%(union|nullish|narrow)\./;

/** The tuple shape a copy helper rebuilds with nothing converted, or null. */
function sameElements(L: Lowerer, f: IrFunction): IrRecordShape | null {
  const from = f.params[0]?.type;
  const to = f.returnType;
  if (from === undefined || to.kind !== "array") return null;
  const tuple = tupleOverArray(L, from);
  return tuple !== null && typeEquals(tuple.elem, to.elem) ? tuple.shape : null;
}

export function tupleOpenPass(L: Lowerer, functions: IrFunction[]): void {
  // Where the program lost an operand's effects, no tuple opens: a length
  // it should have changed would be read (exprs/not-evaluated.ts).
  if (!L.losesEffects) openTuples(L, functions);
  else if (L.tupleArms.share) L.tupleArms.lost = true;
  if (L.tupleArms.share && comparesDeepByArm(L, functions)) L.tupleArms.lost = true;
  settleMapFills(L, functions);
  settleTupleLengths(L, functions);
}

function openTuples(L: Lowerer, functions: IrFunction[]): void {
  const helpers = new Map<string, IrRecordShape>();
  for (const f of functions) {
    if (!TUPLE_COPY.test(f.name)) continue;
    const shape = sameElements(L, f);
    if (shape !== null) helpers.set(f.name, shape);
  }
  if (helpers.size > 0) openFlows(L, functions, helpers);
  openViews(L, functions);
}

function openFlows(L: Lowerer, functions: IrFunction[], helpers: ReadonlyMap<string, IrRecordShape>): void {
  const kept = new Set<string>();
  /** The operands seen so far that a union arm takes, and that a spread. */
  const armed = new Set<unknown>();
  const spread = new Set<unknown>();
  const inCopies = retagsInCopies(functions);
  eachNode(functions, (node, fn) => {
    const e = node as unknown as IrExpr;
    if (e.kind === "unionWrap") armed.add(e.value);
    for (const source of spreadSources(e)) spread.add(source);
    if (e.kind !== "call" || !helpers.has(e.callee)) return;
    const tuple = e.args[0]!;
    const inArm = armed.has(e) || RETAG_HELPER.test(fn.name);
    const copy = tuple.kind === "recordLit" || spread.has(e) || isCopyHelper(fn.name) || inCopies.has(fn.name);
    if (inArm && !copy) L.tupleArms.found = true;
    if (copy || (inArm && !L.tupleArms.share)) {
      kept.add(e.callee);
      return;
    }
    if (inArm) L.tupleArms.acted = true;
    helpers.get(e.callee)!.opens = "tuple";
    become(node, { kind: "tupleOpen", tuple, type: e.type, loc: e.loc });
  });
  for (let i = functions.length - 1; i >= 0; i--) {
    const name = functions[i]!.name;
    if (helpers.has(name) && !kept.has(name)) functions.splice(i, 1);
  }
}

/** The union retags a copy helper calls, itself or through another: they
 * convert a part of the value it rebuilds. */
function retagsInCopies(functions: IrFunction[]): ReadonlySet<string> {
  const calls = new Map<string, string[]>();
  eachNode(functions.filter((f) => isCopyHelper(f.name) || RETAG_HELPER.test(f.name)), (node, fn) => {
    const e = node as unknown as IrExpr;
    if (e.kind === "call" && RETAG_HELPER.test(e.callee)) calls.set(fn.name, [...(calls.get(fn.name) ?? []), e.callee]);
  });
  const out = new Set<string>();
  const reach = (from: string): void => {
    for (const callee of calls.get(from) ?? []) {
      if (out.has(callee)) continue;
      out.add(callee);
      reach(callee);
    }
  };
  for (const name of calls.keys()) if (isCopyHelper(name)) reach(name);
  return out;
}

/** The flows through dynamic code. A typed value there is a view of itself
 * (S115), and a typed slot takes its own type's view by reference. The
 * view of a tuple also fits a slot of its array type, which opens it; the
 * view of an array fits a slot of a tuple type over it, whose slots then
 * hold plain arrays as well (`opens: "either"`, GH #727). Which value
 * reaches which slot is a run-time matter, so a shape opens when the
 * program has both ends: something viewed as the one type, and an exit into
 * the other (backend expr/js-exit-undef.ts, `jsUnview`). */
function openViews(L: Lowerer, functions: IrFunction[]): void {
  const viewed = new Map<string, IrType>();
  const taken = new Map<string, IrType>();
  eachNode(functions, (node) => {
    const e = node as unknown as IrExpr;
    if (e.kind === "jsView") viewed.set(typeKey(e.value.type), e.value.type);
    else if (e.kind === "jsUnview" && e.classTest !== true) taken.set(typeKey(e.type), e.type);
  });
  const arrayKey = (elem: IrType): string => typeKey({ kind: "array", elem });
  for (const t of viewed.values()) {
    const tuple = tupleOverArray(L, t);
    if (tuple !== null && taken.has(arrayKey(tuple.elem))) tuple.shape.opens ??= "tuple";
  }
  for (const t of taken.values()) {
    const tuple = tupleOverArray(L, t);
    if (tuple !== null && viewed.has(arrayKey(tuple.elem))) tuple.shape.opens = "either";
  }
}
