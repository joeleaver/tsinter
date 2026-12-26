/* Lowering again for the fields that got their `?` late (GH #1066,
 * SEMANTICS.md S091 (b)).
 *
 * A pass that took a field for a key of every record, and then met a type
 * that makes it optional, may lose the key where it holds undefined
 * (undecided.ts). It is lowered again with those fields optional from the
 * start (types/known-optional.ts), and again while a pass finds more: the set
 * only grows. A pass without such a field, and one that refuses the program,
 * asks for nothing.
 *
 * Some code is refused, or stops at run time, only beside an optional field.
 * A program that builds must not come to that by this: such a pass is dropped
 * for the one before it, and no other is tried. A trap is no stop, and cannot
 * be compared: the one the order brings, reading it of a record that is
 * missing at run time, is a stop by name in the backend
 * (IrModule.lateOptional), behind a test at each place that reads one. A field
 * is not made known early either where the runtime may make records of its
 * shape, which have no note of their keys (makers.ts). So a field can stay
 * late: a lowering with closed slots is then not taken (closed-slot-choice.ts),
 * any other keeps the gap S091 names. */
import type { Lowerer } from "../lowerer.js";
import type { LowerResult } from "../lower-api.js";
import { passValidBeside } from "../pass-valid.js";
import { unnotedShapes } from "./makers.js";
import { lateFieldKeys } from "./undecided.js";

/** One finished pass. */
export interface LatePass {
  readonly emit: Lowerer;
  readonly result: LowerResult;
}

/** Every round adds a field, so this is only a guard. */
const MAX_ROUNDS = 8;

export class LateRounds {
  /** The fields the next pass knows as optional (LowererMode.optionalLive). */
  live: ReadonlySet<string> = new Set();
  private rounds = 0;
  private stopped = false;

  /** After pass `now`; `before` is the pass it repeats with more fields
   * known, if it does. Says to lower again (`live` has grown), or which of
   * the two to go on with. */
  next(now: LatePass, before: LatePass | null): "again" | LatePass {
    if (before !== null && (!asWhole(now.result, before.result) || !allNoted(now))) {
      this.live = before.emit.optionalLive;
      this.stopped = true;
      return before;
    }
    if (this.stopped || now.result.module === null || this.rounds >= MAX_ROUNDS) return now;
    const found = lateFieldKeys(now.emit, now.result.module).filter((k) => !this.live.has(k));
    if (found.length === 0) return now;
    this.live = new Set([...this.live, ...found]);
    this.rounds++;
    return "again";
  }
}

/** Is every record that has a field the pass was given as optional one whose
 * keys are noted? The pass before said so of its own module; this one may make
 * records that one did not. */
function allNoted(now: LatePass): boolean {
  const given = now.emit.shapes.knownOptional?.given;
  return given === undefined || now.result.module === null || unnotedShapes(now.emit, now.result.module, given).size === 0;
}

/** Does `now` build all that `before` built, with no stop at a new place?
 * (A stop's text may name the type, which now shows the `?`.) */
function asWhole(now: LowerResult, before: LowerResult): boolean {
  if (!passValidBeside(now, before)) return false;
  const place = (d: LowerResult["runtimeFences"][number]): string => `${d.code}\0${d.loc?.file}\0${d.loc?.start}`;
  const known = new Set(before.runtimeFences.map(place));
  return now.runtimeFences.every((d) => known.has(place(d)));
}
