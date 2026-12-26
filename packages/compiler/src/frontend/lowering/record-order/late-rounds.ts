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
 * A program that builds must not come to that by this, so a pass with known
 * fields is kept only if
 * - it builds what the pass before it built, and stops by name nowhere else;
 * - the runtime makes no record of their shapes without noting its keys
 *   (makers.ts);
 * - it asks no record for a key order that may be missing at run time, and
 *   asks for no field, and throws, at no place where the pass before did not
 *   (held.ts);
 * - what both passes do at their places in a function comes in one order.
 * Where only some shapes fail the third, their fields alone are given up. Else
 * the pass is dropped for the one before it, and no other is tried. A field
 * can so stay late: a lowering with closed slots is then not taken
 * (closed-slot-choice.ts), any other keeps the gap S091 names. */
import type { Lowerer } from "../lowerer.js";
import type { LowerResult, RuntimeFacts } from "../lower-api.js";
import { passValidBeside } from "../pass-valid.js";
import { heldRecords, type Held } from "./held.js";
import { unnotedShapes } from "./makers.js";
import { lateFieldKeys } from "./undecided.js";
import { completeTypes, optionalFieldKey, ShapeNames } from "../../types/known-optional.js";

/** One finished pass. */
export interface LatePass {
  readonly emit: Lowerer;
  readonly result: LowerResult;
}

/** Every round adds a field or gives one up, so this is only a guard. */
const MAX_ROUNDS = 8;

export class LateRounds {
  /** The fields the next pass knows as optional (LowererMode.optionalLive). */
  live: ReadonlySet<string> = new Set();
  private rounds = 0;
  private stopped = false;
  /** The fields given up. */
  private readonly left = new Set<string>();
  /** Set where `next` says "again" for a pass that takes the place of the
   * one it was given, not one that follows it. */
  instead = false;

  constructor(private readonly facts?: RuntimeFacts) {}

  /** After pass `now`; `before` is the pass it repeats with more fields
   * known, if it does. Says to lower again (`live` has grown), or which of
   * the two to go on with. */
  next(now: LatePass, before: LatePass | null): "again" | LatePass {
    this.instead = false;
    if (before !== null) {
      const drop = !asWhole(now.result, before.result) || !allNoted(now) ? null : unprovenFields(now, before, this.facts);
      if (drop === null || drop.length > 0) {
        for (const k of drop ?? []) this.left.add(k);
        const live = [...this.live].filter((k) => !this.left.has(k));
        if (drop !== null && this.rounds < MAX_ROUNDS && live.some((k) => !before.emit.optionalLive.has(k))) {
          this.live = new Set(live);
          this.rounds++;
          this.instead = true;
          return "again";
        }
        this.live = before.emit.optionalLive;
        this.stopped = true;
        return before;
      }
    }
    if (this.stopped || now.result.module === null || this.rounds >= MAX_ROUNDS) return now;
    const found = lateFieldKeys(now.emit, now.result.module).filter((k) => !this.live.has(k) && !this.left.has(k));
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

/** The names of the fields given to `now` whose shapes it may ask while the
 * record is missing, where `before` did not; null: all of them, for an ask
 * that none of them accounts for. */
function unprovenFields(now: LatePass, before: LatePass, facts: RuntimeFacts | undefined): string[] | null {
  const given = now.emit.shapes.knownOptional?.given;
  if (given === undefined || now.result.module === null || before.result.module === null) return [];
  const [n, b] = [heldRecords(now.result.module, facts?.throws), heldRecords(before.result.module, facts?.throws)];
  if (n === null || b === null || !sameOrder(n, b)) return null;
  // With such a gap in the module, `undef.fieldAbsent` can stop it by name at
  // places both have (S119 (i)).
  if (facts === undefined || (facts.canLackKey(now.result.module) && !facts.canLackKey(before.result.module))) return null;
  const names = new ShapeNames(completeTypes(now.emit));
  // A place can ask more than once: `before` answers for as many as it has.
  const known = new Map<string, number>();
  const at = (a: Held["asks"][number], of: ShapeNames): string => `${a.what}\0${a.place}\0${a.field}\0${of.of(a.shapeId)}`;
  const old = new ShapeNames(completeTypes(before.emit));
  for (const a of b.asks) known.set(at(a, old), (known.get(at(a, old)) ?? 0) + 1);
  const out = new Set<string>();
  for (const a of n.asks) {
    const left = known.get(at(a, names)) ?? 0;
    known.set(at(a, names), left - 1);
    const fields = given.get(a.shapeId);
    // (a stop `before` has for a given shape is a new one all the same: it
    // had no such key to lose)
    if (left > 0 && (a.what === "member" || fields === undefined)) continue;
    if (fields === undefined) return null;
    for (const f of fields) out.add(optionalFieldKey(names.of(a.shapeId)!, f));
  }
  return [...out];
}

/** Does each function do what it did, in one order? (What only `now` asks is
 * unprovenFields' to judge.) */
function sameOrder(now: Held, before: Held): boolean {
  for (const [fn, list] of now.effects) {
    const was = before.effects.get(fn) ?? new Set<string>();
    if ([...list].some((x) => !was.has(x) && !x.startsWith("ask"))) return false;
    const both = [...was].filter((x) => list.has(x));
    if ([...list].filter((x) => was.has(x)).some((x, i) => x !== both[i])) return false;
  }
  return true;
}
