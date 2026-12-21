/* JS arrays over WasmGC: a per-element-type VECTOR — (struct (mut len)
 * (mut buf)) over a growable (array (mut elem)) — because JS arrays
 * grow (arraySet at i == length appends, push exists) and GC arrays are
 * fixed-length. Capacity doubles on append; length is the observable
 * truth and buf.len the capacity.
 *
 * Index semantics are the register's: reads and writes validate that the
 * f64 index is an integer in bounds ([0, len) for reads, [0, len] for
 * writes — i == len appends) and TRAP otherwise (S003's stance — an
 * UNCATCHABLE abort on every tier, scr_trap's native parity; the
 * may-throw analysis counts runtime traps as aborts, so the exception
 * protocol deliberately does NOT catch these). Ref-element reads trap
 * on an absent (null) slot, SEMANTICS.md 46's arrayNewLen rule.
 *
 * Unit U (deps.undefSlots — every module compile() builds; SEMANTICS.md
 * S119): an element can hold its kind's undefined (f64: the signaling-NaN
 * pattern, bool: 2, ref: null). `getOrUndef` answers it for an index
 * naming no element, `set` grows the array past its end with the gap
 * holding it (and raises the module's holes flag), and an absent ref slot
 * reads as it — except in a union vector, whose undefined is an interned
 * instance the emitter maps at its arrayGet.
 *
 * Everything is keyed by the element's VALUE representation: one struct,
 * one buffer type, one helper family per distinct element type, interned.
 * The emitter injects what element formatting needs (strEq for string
 * equality, f64ToStr and literal pushing for join). */
import { Code } from "./code.js";
import { addNullTailType, addZeroTailType } from "./codeb/state.js";
import { I32, ModuleBuilder, type FieldType, type StorageType, type ValType } from "./module.js";
import { EQ_HEAP } from "./dynb/layout.js";
import type { DynElemHooks } from "./dyn-array.js";
import { installPart } from "../../partial-class/install-part.js";
import { vecReadPart } from "./vec/read.js";
import { vecWritePart } from "./vec/write.js";
import { vecJoinPart } from "./vec/join.js";
import { vecSearchPart } from "./vec/search.js";
import { vecCopyPart } from "./vec/copy.js";

export interface VecDeps {
  /** %w.strEq's index (content equality for string elements). */
  strEq: () => number;
  /** Flatten the string value on the stack to `$chars` (strings.ts
   * emitFlat) — string elements are stored as string VALUES. */
  flat: (c: Code) => void;
  /** Strings unit S3, a module with slice views: a string value's length
   * without flattening (ropes.ts %w.str.len) and its copy into a flat
   * array straight from its window (slices.ts %w.str.copyInto: dest,
   * pos, value → units copied) — join then never materialises a view. */
  strViews?: { len: () => number; copyInto: () => number };
  /** The flat string type `(ref null $chars)`. */
  strRef: () => ValType;
  /** %w.f64ToStr's index (join over number elements). */
  f64ToStr: () => number;
  /** BigInt elements (the "vec(bigint)" vector): `===` by value
   * (bigint.ts), for indexOf/includes. */
  bigEq?: () => number;
  /** %w.concat's index (join accumulates by concatenation). */
  concat: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** Builds a class-error instance and fills the exception cell — the
   * SAME emitSetCellError route typed/array-methods.ts's BytesBuilder.withHelper
   * uses for the array `with`'s catchable RangeError (INC-27 U2): the
   * caller pushes a dummy result and returns immediately;
   * the outer emitter call site does the pending-check-and-propagate
   * half via emitPendingCheck after the `call`, exactly as the bytes
   * `with` call site already does. */
  throwError: (
    c: Code,
    className: string,
    name: string,
    pushMessage: (c: Code) => void,
    codeLit: string | null,
  ) => void;
  /** End the program at a named run-time fence (SEMANTICS.md S122): the
   * message `pushMessage` leaves on the stack, then the trap. Absent, the
   * fence is a bare trap. */
  fence?: (c: Code, pushMessage: (c: Code) => void) => void;
  /** Unit U (SEMANTICS.md S119): elements can hold their kind's undefined
   * — a read past the end answers it, a write past the end grows the
   * array with holes, and an absent ref slot reads as undefined. */
  undefSlots?: boolean;
  /** Unit U: the module's "a hole was made" flag (an i32 global set by
   * the first write past an array's end). */
  holesFlag?: () => number;
  /** Unit U: every union's one undefined box (unions.ts), and a union
   * vector's hole. */
  unionUndefGlobal?: () => number;
  /** Object keys (docs/design/object-keys.md): vectors carry the
   * identity-hash slot (VEC_IDH). */
  idSlot?: boolean;
  /** GH #214: a dyn-slot vector's element reads and value-making copies,
   * by accessor class (dyn-array.ts); absent, every read is raw. */
  dynElems?: DynElemHooks;
  /** SEMANTICS.md S156: is the vector of `key` one that carries an
   * integrity level slot (assembler/integrity/live.ts: some array type of
   * this element representation is both frozen and observed)? Asked once
   * per key, when its types are first interned. Absent: none does. */
  levelLive?: (key: string) => boolean;
  /** Array-extending interfaces (assembler/extras/extras.ts): does the
   * vector of `key` carry an extras-table slot (some array type of this
   * element representation is given named properties)? Absent: none does. */
  extrasLive?: (key: string) => boolean;
}

/** How elements compare (===/SameValueZero) and format (join). */
export type ElemKind = "f64" | "bool" | "string" | "ref";

export interface VecInfo {
  key: string;
  struct: number;
  bufType: number;
  storage: StorageType;
  elemVal: ValType;
  elemKind: ElemKind;
  /** Ref-typed elements trap on absent-slot reads. */
  refElem: boolean;
  /** SEMANTICS.md S156: the integrity level slot's field (past VEC_IDH,
   * or at 2 without it), or null on a vector nothing both freezes and
   * observes. */
  level: number | null;
  /** The extras table's `(ref null eq)` field (the struct's last), or null
   * on a vector no array type gives named properties. */
  extras: number | null;
}

export class VecBuilder {
  readonly infos = new Map<string, VecInfo>();
  readonly fns = new Map<string, number>();
  /** Type indices reserved inside an open rec group for the vector structs
   * its tuples extend (record/layout.ts defineOpenTuples), by key. */
  readonly claims = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: VecDeps,
  ) {}

  /** The vector types for one element representation, interned. */
  info(key: string, elemVal: ValType, storage: StorageType, elemKind: ElemKind): VecInfo {
    const existing = this.infos.get(key);
    if (existing !== undefined) return existing;
    const level = this.deps.levelLive?.(key) === true;
    const extras = this.deps.extrasLive?.(key) === true;
    // Answering may have interned this very key (a function element's
    // vector names its signature's types).
    const interned = this.infos.get(key);
    if (interned !== undefined) return interned;
    const bufType = this.mb.arrayType(storage, true);
    const tail = (this.deps.idSlot === true ? 1 : 0) + (level ? 1 : 0);
    const fields: FieldType[] = [
      { storage: I32, mutable: true },
      { storage: { kind: "ref", nullable: false, typeIndex: bufType }, mutable: true },
      // Object keys: the identity-hash slot (VEC_IDH), then SEMANTICS.md
      // S156's integrity level slot, each zeroed at every struct.new by
      // codeb/gc.ts structNew's zero-tail rule.
      ...Array.from({ length: tail }, () => ({ storage: I32, mutable: true })),
      // The extras table (a dynamic object, null until the first named
      // property), last, null at every struct.new by the same rule.
      ...(extras ? [{ storage: { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP }, mutable: true }] : []),
    ];
    // Interned apart (module.ts idSlotStructType) so the zero tail rewrites
    // no other struct.new of an identical layout.
    const claim = this.claims.get(key);
    if (claim !== undefined) {
      this.claims.delete(key);
      this.mb.defineType(claim, { kind: "struct", fields });
    }
    const struct = claim !== undefined ? claim : tail > 0 || extras ? this.mb.idSlotStructType(fields, tail, extras) : this.mb.structType(fields);
    if (tail > 0) addZeroTailType(struct, tail);
    if (extras) addNullTailType(struct);
    const made: VecInfo = {
      key,
      struct,
      bufType,
      storage,
      elemVal,
      elemKind,
      refElem: elemVal.kind === "ref",
      level: level ? 2 + tail - 1 : null,
      extras: extras ? fields.length - 1 : null,
    };
    this.infos.set(key, made);
    return made;
  }

  vecRef(v: VecInfo): ValType {
    return { kind: "ref", nullable: true, typeIndex: v.struct };
  }

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }
}

/* VecBuilder's methods that live in part files (vec/, partial-class/install-part.ts). */
installPart(VecBuilder, vecReadPart);
installPart(VecBuilder, vecWritePart);
installPart(VecBuilder, vecJoinPart);
installPart(VecBuilder, vecSearchPart);
installPart(VecBuilder, vecCopyPart);
