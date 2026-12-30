/* Lowering again for the fields that got their `?` late (GH #1066,
 * SEMANTICS.md S091 (b), S173).
 *
 * A pass that took a field for a key of every record, and then met a type
 * that makes it optional, may lose the key where it holds undefined
 * (undecided.ts). A lowering with closed slots that still has such a field is
 * not taken (closed-slot-choice.ts). But often no code of the program depends
 * on it. To find out, the program is lowered again with those fields optional
 * from the start (types/known-optional.ts), and again while a pass finds
 * more: the set only grows.
 *
 * The rule: a further pass is kept only if its module is, node for node, that
 * of the pass before it. The `?` then changed nothing that was lowered before
 * it came, so nothing was decided too early. The one difference let through is
 * the mark that makes a dynamic value checked into such a record keep its own
 * key order (IrRecordShape.literalKeys), which the known field brings and the
 * pass before can lack (in a further series it has the mark already). Whatever else differs drops the pass for the
 * one before it, which keeps its late field, and no other is tried.
 *
 * So no pass is kept that knew a field early and was not compared with one
 * made for the same reasons that did not. What asks for a pass for another
 * reason after that (restKeyRound: the keys of object rests, GH #307, and of
 * copies of a family's record) therefore starts a new series with no field
 * known, though its registries are those of the pass before: they forget the
 * `?`s until a type brings them again (ShapeRegistry.adopt). Without that the
 * further pass would have no late field and nothing to be compared with, and
 * could lose a key (GH #1140).
 *
 * Nothing is judged harmless here: a module that does something else is not
 * taken, whatever it does. A lowering without closed slots or record families
 * takes no further pass at all, so a program that builds without them is what it was; there
 * the key stays lost (GH #1066). */
import type { IrModule } from "../../../ir/nodes.js";
import { completeTypes, keepsUndefinedKeys, optionalFieldKey, ShapeNames } from "../../types/known-optional.js";
import type { Lowerer } from "../lowerer.js";
import type { LowerResult } from "../lower-api.js";
import { unnotedShapes } from "./makers.js";
import { testable } from "./shape.js";
import { lateFields } from "./undecided.js";

/** One finished pass. */
export interface LatePass {
  readonly emit: Lowerer;
  readonly result: LowerResult;
}

/** The late fields a further pass can know as optional from the start, by
 * their names in every pass (optionalFieldKey). None of a shape whose records
 * could not keep a key holding undefined all the same, and none of one that
 * something in `mod`, the pass's module, may make without noting its keys
 * (makers.ts). */
export function lateFieldKeys(L: Lowerer, mod: IrModule): string[] {
  const names = new ShapeNames(completeTypes(L));
  const late = lateFields(L).filter(({ shape }) =>
    keepsUndefinedKeys(shape) && !shape.fields.some((f) => f.optional === true && !testable(f.type)));
  const byShape = new Map<string, Set<string>>();
  for (const { shape, field } of late) byShape.set(shape.id, (byShape.get(shape.id) ?? new Set()).add(field));
  const unnoted = unnotedShapes(L, mod, byShape);
  return late.flatMap(({ shape, field }) => {
    if (unnoted.has(shape.id)) return [];
    const name = names.of(shape.id);
    return name === null ? [] : [optionalFieldKey(name, field)];
  });
}

/** Every round adds a field, so this is only a guard. */
const MAX_ROUNDS = 8;

export class LateRounds {
  /** The fields the next pass knows as optional (LowererMode.optionalLive). */
  live: ReadonlySet<string> = new Set();
  private rounds = 0;

  /** `on`: does the lowering have closed slots? */
  constructor(private readonly on: boolean) {}

  /** After pass `now`; `before` is the pass it repeats with more fields
   * known, if it does. Says to lower again (`live` has grown), or which of
   * the two to go on with. */
  next(now: LatePass, before: LatePass | null): "again" | LatePass {
    if (before !== null && !(allNoted(now) && sameModule(now.result.module, before.result.module))) return before;
    if (!this.on || now.result.module === null || this.rounds >= MAX_ROUNDS) return now;
    const found = lateFieldKeys(now.emit, now.result.module).filter((k) => !this.live.has(k));
    if (found.length === 0) return now;
    this.live = new Set([...this.live, ...found]);
    this.rounds++;
    return "again";
  }
}

/** Is every record that has a field the pass was given as optional one whose
 * keys are noted (makers.ts)? */
function allNoted({ emit, result }: LatePass): boolean {
  const given = emit.shapes.knownOptional?.given;
  return given === undefined || result.module === null || unnotedShapes(emit, result.module, given).size === 0;
}

/** Are the modules the same but for the shapes' `literalKeys`? */
export function sameModule(a: IrModule | null, b: IrModule | null): boolean {
  if (a === null || b === null) return false;
  const shapes = (m: IrModule): unknown => m.records?.map((shape) => ({ ...shape, literalKeys: undefined }));
  return sameValue({ ...a, records: shapes(a) }, { ...b, records: shapes(b) });
}

/** Structural equality. (Not recursive: a module can nest deeper than the
 * stack.) */
function sameValue(a: unknown, b: unknown): boolean {
  const left: [unknown, unknown][] = [[a, b]];
  for (let pair = left.pop(); pair !== undefined; pair = left.pop()) {
    const [x, y] = pair;
    if (Object.is(x, y)) continue;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
    // A module is plain data. Anything else in one is not looked into.
    const proto: unknown = Object.getPrototypeOf(x);
    if (proto !== Object.getPrototypeOf(y) || (proto !== Object.prototype && proto !== Array.prototype)) return false;
    const [xs, ys] = [Object.entries(x), Object.entries(y)];
    if (xs.length !== ys.length) return false;
    for (const [k, v] of xs) {
      if (!Object.hasOwn(y, k)) return false;
      left.push([v, (y as Record<string, unknown>)[k]]);
    }
  }
  return true;
}
