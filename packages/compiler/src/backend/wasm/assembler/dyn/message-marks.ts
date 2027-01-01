/* Whether a class instance has its own `toString` or `constructor` yet
 * (GH #1317), which V8's messages about it ask (view-text.ts).
 *
 * A field is a slot from allocation, holding undefined, and in JavaScript a
 * property only once it is defined or first assigned. The slot can't tell the
 * two apart, as undefined can be what was written. So such a field is
 * followed by a mark of its own, an i32 that starts 0 and that every store
 * into the field sets, whatever it stores: the emitter's stores into class
 * fields all call markDefined below, and a define that stores nothing is a
 * node of its own (`typedDefined` with `member`).
 *
 * Only a module that prints such a message has marks. That is known once it
 * is built, so, as for bytes-marks.ts, emitWasmModule builds it again where
 * the first guess, none, was wrong. */
import type { ClassMeta } from "../../../shared/class-graph.js";
import type { ClassInfo } from "../../classes.js";
import type { Code } from "../../code.js";

export class MessageMarks {
  /** Some emitted code reads a mark. */
  read = false;

  /** `live`: is the module emitted with the marks? */
  constructor(readonly live: boolean) {}

  /** Was the module emitted without marks it reads? */
  get misjudged(): boolean {
    return this.read && !this.live;
  }
}

/** Does the class's field `name` have a mark? The class that introduces the
 * field says so for its whole subtree, whose layouts repeat its own. */
function hasMessageMark(meta: ClassMeta, name: string): boolean {
  if (name !== "toString" && name !== "constructor") return false;
  let owner = meta;
  while (owner.base?.def.fields.some((f) => f.name === name) === true) owner = owner.base;
  return owner.def.messageSteps?.some((s) => s.member === name && s.when === "defined") === true;
}

/** The struct slot of each of the class's fields, by name, and of its mark
 * where it has one, right after it. `slot` is field `i`'s in a class without
 * marks; `marked`: do this class's fields have them? */
export function fieldSlots(meta: ClassMeta, marked: boolean, slot: (i: number) => number): { fieldIndex: Map<string, number>; marks: Map<string, number> } {
  const fieldIndex = new Map<string, number>();
  const marks = new Map<string, number>();
  meta.def.fields.forEach((f, i) => {
    const at = slot(i) + marks.size;
    fieldIndex.set(f.name, at);
    if (marked && hasMessageMark(meta, f.name)) marks.set(f.name, at + 1);
  });
  return { fieldIndex, marks };
}

/** After a store into field `name` of the instance in local `obj`: the
 * instance has that property. */
export function markDefined(c: Code, info: ClassInfo, name: string, obj: number): void {
  const mark = info.marks?.get(name);
  if (mark === undefined) return;
  c.localGet(obj);
  c.i32Const(1);
  c.structSet(info.struct, mark);
}
