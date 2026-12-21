/* The ONE accessor for a record's fields in the wasm backend: reading,
 * writing and allocating a record struct by field NAME.
 *
 * A tuple's element slots live only here. `TupleRecordInfo` (state.ts)
 * has no `fieldIndex`, so code outside this module cannot name a tuple
 * element's struct slot: `info.fieldIndex` on a `RecordInfo` that may be a
 * tuple fails to type-check, and only a narrowed `PlainRecordInfo` (a
 * record that is not a tuple) still has one. `TupleElems` keeps the slot
 * map in an ES private field, so the slots are unreachable at run time
 * too. A tuple's layout (where its elements sit, how a new one is
 * allocated) can then change in this one module.
 *
 * Every emitter below consumes and produces exactly what the matching
 * raw `struct.get` / `struct.set` / `struct.new_default` does. */
import type { IrRecordShape } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import type { RecordInfo } from "../state.js";

/** The element access of a tuple laid out over its array type
 * (record/tuple-open.ts), which the accessor hands over to: each emits a
 * call of the element's helper. A function body being lowered reads and
 * writes through emitTupleGetInline and emitTupleSetInline instead. */
export interface OpenTupleAccess {
  get(c: Code, name: string): void;
  set(c: Code, name: string): void;
  init(c: Code, name: string): void;
  alloc(c: Code): void;
}

/** A tuple's element slots, by element name ("0".."n-1"). */
export class TupleElems {
  readonly #open: OpenTupleAccess | null;
  readonly #struct: number;
  readonly #slot: ReadonlyMap<string, number>;

  constructor(shape: IrRecordShape, struct: number, open: OpenTupleAccess | null) {
    if (shape.tuple !== true) throw new Error(`wasm emitter bug: TupleElems for non-tuple shape ${shape.id}`);
    this.#struct = struct;
    this.#open = open;
    this.#slot = new Map(shape.fields.map((f, i) => [f.name, i]));
  }

  /** The tuple's arity. */
  get arity(): number {
    return this.#slot.size;
  }

  has(name: string): boolean {
    return this.#slot.has(name);
  }

  /** [tuple ref] → [element]. */
  get(c: Code, name: string): void {
    const slot = this.#slotOf(name);
    if (this.#open !== null) this.#open.get(c, name);
    else c.structGet(this.#struct, slot);
  }

  /** [tuple ref, element] → []. */
  set(c: Code, name: string): void {
    const slot = this.#slotOf(name);
    if (this.#open !== null) this.#open.set(c, name);
    else c.structSet(this.#struct, slot);
  }

  /** The struct a new tuple is allocated as; what `init` takes. */
  get allocated(): number {
    return this.#struct;
  }

  /** [tuple ref as `allocated`, element] → []: stores one in a tuple known
   * to be closed, with no test: one being built, which nothing else holds
   * yet, or one tuple-regions.ts tested. */
  init(c: Code, name: string): void {
    if (this.#open !== null) this.#open.init(c, name);
    else c.structSet(this.#struct, this.#slotOf(name));
  }

  /** [] → [new tuple ref], every element at its storage's default. */
  allocDefault(c: Code): void {
    if (this.#open !== null) this.#open.alloc(c);
    else c.structNewDefault(this.#struct);
  }

  #slotOf(name: string): number {
    const slot = this.#slot.get(name);
    if (slot === undefined) throw new Error(`wasm emitter bug: tuple element ${name} not on its shape`);
    return slot;
  }
}

/** Whether the record has a declared field (a tuple: an element) `name`. */
export function recordHasField(info: RecordInfo, name: string): boolean {
  return info.tuple ? info.elems.has(name) : info.fieldIndex.has(name);
}

/** [record ref] → [field `name`]. The field must exist (recordHasField). */
export function emitRecordFieldGet(c: Code, info: RecordInfo, name: string): void {
  if (info.tuple) {
    info.elems.get(c, name);
    return;
  }
  c.structGet(info.struct, plainSlot(info.fieldIndex, name));
}

/** [record ref, value] → []. The field must exist (recordHasField). */
export function emitRecordFieldSet(c: Code, info: RecordInfo, name: string): void {
  if (info.tuple) {
    info.elems.set(c, name);
    return;
  }
  c.structSet(info.struct, plainSlot(info.fieldIndex, name));
}

/** The struct type of a record just allocated (emitRecordNewDefault). */
export function recordAllocStruct(info: RecordInfo): number {
  return info.tuple ? info.elems.allocated : info.struct;
}

/** [record ref, value] → []: emitRecordFieldSet for a record still being
 * built or a tuple known to be closed, as recordAllocStruct types it. */
export function emitRecordFieldInit(c: Code, info: RecordInfo, name: string): void {
  if (info.tuple) info.elems.init(c, name);
  else emitRecordFieldSet(c, info, name);
}

/** [] → [record ref] with every slot at its default (a hybrid's overflow
 * map is the caller's to install, as before). */
export function emitRecordNewDefault(c: Code, info: RecordInfo): void {
  if (info.tuple) {
    info.elems.allocDefault(c);
    return;
  }
  c.structNewDefault(info.struct);
}

function plainSlot(fieldIndex: ReadonlyMap<string, number>, name: string): number {
  const slot = fieldIndex.get(name);
  if (slot === undefined) throw new Error(`wasm emitter bug: record field ${name} not on its shape`);
  return slot;
}
