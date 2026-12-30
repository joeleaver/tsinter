/* The parts of mapRecursiveGroup (types/map-type.ts) that assign none of
 * mapType's counters or flags: the mapper-hook depth, group eligibility
 * and order, the strongly connected component of a record graph, the
 * discovery caps, and the signals the walk throws. */
import * as ts from "../ts7/adapter.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { RoundTable } from "./pass-memory.js";

/** Thrown at a back-reference to an interface on the stack; its own frame
 * catches it (mapRecordType). Not an Error: control flow only. */
export class GroupSignal {
  constructor(readonly target: ts.Type) {}
}

/** Interfaces whose group could not map as one: they walk per path. */
export const groupFallback = new RoundTable<ts.Type>("record group mapped per path");

/** Lowerer hook frames active (withMapperHook), and the depth each
 * record frame on the stack entered at. A GroupSignal never crosses a
 * hook frame (the hook's own state — a half-registered generic class
 * instantiation — would be left behind): it is thrown only when its
 * target's frame entered at the current hook depth; otherwise the walk
 * takes the per-path answer. */
export let hookDepth = 0;

export const frameHookDepth = new Map<ts.Type, number>();

/** Runs a Lowerer hook the type mapper calls (lowerer.ts typeCtx). */
export function withMapperHook<T>(f: () => T): T {
  hookDepth++;
  try {
    return f();
  } finally {
    hookDepth--;
  }
}

/** The members of the group being mapped (placeholders minted). */
export const groupPending = new Set<ts.Type>();

/** May `t` (on the stack) start a recursive group? */
export function groupEligible(ctx: TypeMapperCtx, t: ts.Type): boolean {
  return !ctx.shapes.recursivePending(t) && !groupFallback.has(t) && !groupPending.has(t) && isInterfaceRecord(ctx, t);
}

export function isInterfaceRecord(ctx: TypeMapperCtx, t: ts.Type): boolean {
  const sym = t.getSymbol();
  return sym !== undefined && (sym.flags & ts.SymbolFlags.Interface) !== 0 && ctx.checker.declarationsOf(sym).length > 0;
}

/** Declaration order (file, then position): the knot order is the same
 * every run, never an object-identity order. */
export function declOrderKey(ctx: TypeMapperCtx, t: ts.Type): [string, number] {
  const sym = t.getSymbol();
  const decl = sym === undefined ? undefined : ctx.checker.declarationsOf(sym)[0];
  return decl === undefined ? ["", 0] : [decl.getSourceFile().fileName, decl.pos];
}

/** Tarjan's strongly-connected component of `root` (iterative). */
export function strongComponentOf(root: ts.Type, graph: ReadonlyMap<ts.Type, readonly ts.Type[]>): ts.Type[] {
  const index = new Map<ts.Type, number>();
  const low = new Map<ts.Type, number>();
  const onStack = new Set<ts.Type>();
  const stack: ts.Type[] = [];
  let next = 0;
  let found: ts.Type[] = [root];
  const work: { v: ts.Type; i: number }[] = [{ v: root, i: 0 }];
  index.set(root, next);
  low.set(root, next++);
  stack.push(root);
  onStack.add(root);
  while (work.length > 0) {
    const frame = work[work.length - 1]!;
    const succ = graph.get(frame.v) ?? [];
    if (frame.i < succ.length) {
      const w = succ[frame.i++]!;
      if (!index.has(w)) {
        index.set(w, next);
        low.set(w, next++);
        stack.push(w);
        onStack.add(w);
        work.push({ v: w, i: 0 });
      } else if (onStack.has(w)) {
        low.set(frame.v, Math.min(low.get(frame.v)!, index.get(w)!));
      }
      continue;
    }
    work.pop();
    if (work.length > 0) {
      const parent = work[work.length - 1]!.v;
      low.set(parent, Math.min(low.get(parent)!, low.get(frame.v)!));
    }
    if (low.get(frame.v) === index.get(frame.v)) {
      const comp: ts.Type[] = [];
      let w: ts.Type;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== frame.v);
      if (comp.includes(root)) found = comp;
    }
  }
  return found;
}

/* Discovery: the record-type edges the mapper's own descent follows from
 * each type, with every reached record answered by a stand-in (no walk
 * into it), throwaway shape/union registries, and every Lowerer hook that
 * could register or resolve anything replaced. Nothing the real mapping
 * reads changes: the module counters and the step budget are restored,
 * the memo is never written (discovery returns before it). A hook that
 * would resolve through CONTEXT (a generic body's type parameter, a JS
 * arm's result) marks the discovery context-sensitive: no group. */
export const DISCOVER_NODE_CAP = 5000;

export const DISCOVER_STEP_CAP = 2_000_000;

export class DiscoverAbort {}
