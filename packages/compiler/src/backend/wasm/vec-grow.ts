/* The growth rule of the generic vectors (arrays.ts) and of the dynamic
 * array's own growth (dyn-array.ts arrGrow): a new buffer's capacity is
 * max(2 * capacity | 4, need) — doubling, the empty case lifted to 4, a
 * large need met exactly.
 *
 * A vector over dyn slots (a dynamic array, an `any[]`) has a LIMIT
 * (GH #214 H2 review, SEMANTICS.md S152): no buffer longer than 2^26
 * slots is allocated, because past that the allocation is not reliable on
 * both lanes (it fails uncatchably, without a message). A need above the
 * limit ends the program by name instead, and the doubling is capped at
 * the limit, so an array may reach exactly 2^26 elements whatever its
 * capacity history. Every other vector keeps the plain rule. */
import type { Code } from "./code.js";

/** A vector's length limit: `max` elements, and the stop that ends the
 * program (a fence) when a growth would pass it. */
export interface VecGrowLimit {
  max: number;
  stop(c: Code): void;
}

/** Ends the program by `limit`'s stop when the i32 `pushNeed` pushes (a
 * length the vector must reach) exceeds the limit. Nothing without one. */
export function emitGrowNeedCheck(c: Code, limit: VecGrowLimit | undefined, pushNeed: (c: Code) => void): void {
  if (limit === undefined) return;
  pushNeed(c);
  c.i32Const(limit.max);
  c.i32GtU();
  c.ifVoid();
  limit.stop(c);
  c.end();
}

/** Pushes the i32 `pushCap` pushes, capped at `limit` (evaluated twice
 * where there is a limit: keep it a few loads). After emitGrowNeedCheck
 * the capped value still covers the need, which is at most the limit. */
export function emitCapClamp(c: Code, limit: VecGrowLimit | undefined, pushCap: (c: Code) => void): void {
  if (limit === undefined) {
    pushCap(c);
    return;
  }
  c.i32Const(limit.max);
  pushCap(c);
  pushCap(c);
  c.i32Const(limit.max);
  c.i32GtU();
  c.select();
}

/** Pushes the doubled capacity, `2 * capacity | 4`, from the i32 buffer
 * length `pushBufLen` pushes. */
export function emitDoubledCap(c: Code, pushBufLen: (c: Code) => void): void {
  pushBufLen(c);
  c.i32Const(1);
  c.i32Shl();
  c.i32Const(4);
  c.i32Or();
}
