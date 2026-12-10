/* CheckerFacade's batch querying (checker.ts): the array-overload
 * chunking, the bisecting panic fence a batch runs behind, and the
 * prefetch sweep's walk of a whole file, with its depth floor. */
import type { Node, SourceFile } from "typescript/unstable/ast";
import { walkPreorder } from "./ast.js";

/** Array-overload chunk size: large enough that per-request overhead
 * vanishes, small enough to keep any single JSON-RPC payload modest. */
export const BATCH_CHUNK = 2048;

/** The bisecting panic fence for batch queries. The prefetch sweeps query
 * nodes/symbols the lowering itself may never ask about, and tsgo can PANIC
 * on some of them (a server-side failure the sync channel surfaces as a
 * thrown Error, server intact). A batch must not turn a node nobody needs
 * into a build crash: on failure, bisect — healthy items keep their real
 * answers, and the panicking ITEM alone memoizes undefined (anyType through
 * the facade), which is exactly what the pinned type-position finding maps
 * such answers to. */
export function withPanicFence<I, O>(
  chunk: readonly I[],
  call: (chunk: I[]) => readonly (O | undefined)[],
): (O | undefined)[] {
  try {
    return [...call(chunk as I[])];
  } catch {
    if (chunk.length === 1) return [undefined];
    const mid = chunk.length >> 1;
    return [
      ...withPanicFence(chunk.slice(0, mid), call),
      ...withPanicFence(chunk.slice(mid), call),
    ];
  }
}

export function chunked<T, R>(items: readonly T[], fetch: (chunk: readonly T[]) => readonly R[]): R[] {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += BATCH_CHUNK) {
    out.push(...fetch(items.slice(i, i + BATCH_CHUNK)));
  }
  return out;
}

/** The prefetch sweep's depth floor. The lowering fences expressions at 200
 * nesting levels (SC1090) and never queries below its fence, so nodes much
 * deeper than that can only belong to a program the build is about to
 * refuse — and batch-querying them is where a pathological file's cost
 * lives (the ~6500-term binderBinaryExpressionStress chains spent minutes
 * in server-side per-node queries). Skipped subtrees stay CORRECT: any
 * query the lowering does make below the floor falls through to a direct,
 * memoized per-node call. */
export const PREFETCH_MAX_DEPTH = 512;

/** Preorder sweep of the whole file, ITERATIVE (walkPreorder): the obvious
 * recursive forEachChild walk overflowed the stack HERE, in the prefetch
 * sweep, on the binderBinaryExpressionStress chains — before lowering could
 * answer with its SC1090 nesting fence. */
export function collectNodes(sf: SourceFile): Node[] {
  const nodes: Node[] = [];
  walkPreorder(sf, (n, depth) => {
    nodes.push(n);
    if (depth >= PREFETCH_MAX_DEPTH) return "skip";
    return undefined;
  });
  return nodes;
}
