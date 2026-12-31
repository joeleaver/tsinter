/* The one sanctioned crossing from a string value to the flat `$chars`
 * array (strings units S1-S3): the module's flatten crossing, set by
 * the Assembler, and emitFlat, emitFlatInline, emitIfFlat and
 * emitFlatCast, which every reader of code units goes through. */
import { Code } from "../code.js";
import { emission } from "../codeb/state.js";
import type { ValType } from "../module.js";

/** The module being emitted's flatten crossing (strings unit S2): the
 * flat array type and the rope-aware helpers (ropes.ts) behind emitFlat
 * and emitFlatCast. Set by the Assembler as it starts a module — one
 * module is emitted at a time, synchronously from construction to
 * finish (a field of codeb/state.ts's EmissionState) — and cleared when
 * it ends. A body built while a DIFFERENT string type's crossing is live
 * fails loudly instead of calling the wrong helper.
 *
 * With no crossing set the module is not the Assembler's (a helper
 * builder exercised on its own module, as the unit tests do): nothing in
 * such a module can build a concatenation node — %w.str.cat exists only
 * beside a registered crossing — so every string in it is flat, and the
 * crossing is the S1 cast. */
export interface FlatCrossing {
  strType: number;
  flat(): number;
  flatCast(): number;
}

export function setFlatCrossing(x: FlatCrossing | null): void {
  emission.flatCrossing = x;
}

export function crossingFor(strType: number): FlatCrossing | null {
  const crossing = emission.flatCrossing;
  if (crossing !== null && crossing.strType !== strType) {
    throw new Error(`wasm emitter bug: string flatten for $chars type ${strType} while type ${crossing.strType}'s module is being emitted`);
  }
  return crossing;
}

/** Flatten-if-needed (strings units S1/S2/S3): the string VALUE on top of
 * the stack (read from value storage typed `(ref null eq)`, or from
 * generic eqref/anyref storage, nullable) becomes the `(ref null $chars)`
 * flat array every reader of code units takes — a flat array answers
 * itself, a concatenation node (ropes.ts) is flattened once and caches
 * the result in place, a slice view (slices.ts) is materialised once
 * and re-pointed at its copy. EVERY site that turns a string value into code
 * units must come through here (a raw `$chars` use of value storage
 * fails validation; this is the one sanctioned crossing). */
export function emitFlat(c: Code, strType: number): void {
  const x = crossingFor(strType);
  if (x === null) c.castChars(strType, true);
  else c.call(x.flat());
}

/** emitFlat with its flat test inlined: `scratch` is an eqref local the
 * caller owns for the duration. A flat array (or null) is cast in place;
 * only a concatenation node takes the call. */
export function emitFlatInline(c: Code, strType: number, scratch: number): void {
  c.localTee(scratch);
  c.refTestNull(strType);
  c.ifResult({ kind: "ref", nullable: true, typeIndex: strType });
  c.localGet(scratch);
  c.castChars(strType, true);
  c.else_();
  c.localGet(scratch);
  emitFlat(c, strType);
  c.end();
}

/** Strings unit S3's inline fast path for a window reader: with the
 * string VALUE in local `x` (an eqref), `flatArm` runs with x as
 * `(ref $chars)` on the stack when it is flat, `nodeArm` with x itself
 * otherwise (a view or a rope, read by the window helper); both leave a
 * `result`. */
export function emitIfFlat(c: Code, strType: number, x: number, result: ValType, flatArm: () => void, nodeArm: () => void): void {
  c.localGet(x);
  c.refTest(strType);
  c.ifResult(result);
  c.localGet(x);
  c.castChars(strType, false);
  flatArm();
  c.else_();
  c.localGet(x);
  nodeArm();
  c.end();
}

/** emitFlat for a string recovered from GENERIC storage (an anyref/eqref
 * slot whose tag says it holds a string: a dyn box, the exception cell, a
 * promise payload, an event argument): flatten, and trap on null as the
 * `ref.cast $chars` it replaces always did (a string value may have
 * reached such a slot without passing walkExpr). */
export function emitFlatCast(c: Code, strType: number): void {
  const x = crossingFor(strType);
  if (x === null) c.castChars(strType, false);
  else c.call(x.flatCast());
}
