/* NetBuilder part: the lazily defined types read as properties: the
 * string, error and bytes refs, the entry, chunk, write-request,
 * error-closure, string, i32 and attempt arrays, the tick and
 * multi-callback environments, and the handle table's type.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32, type ValType } from "../module.js";
import { EQ_REF } from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const netbTypeAccessorsPart = {
  get strRef(): ValType {
    return this.deps.strRef();
  },

  get errRef(): ValType {
    return this.ref(this.deps.errType());
  },

  get bytesRef(): ValType {
    return this.ref(this.deps.bytesType());
  },

  /* ── types ─────────────────────────────────────────────────────────── */

  get entT(): number {
    this.entTField ??= this.mb.structType([
      { storage: EQ_REF, mutable: false }, // the listener closure
      { storage: I32, mutable: false }, // once
      { storage: I32, mutable: true }, // fired (a once listener already taken)
    ]);
    return this.entTField;
  },

  get entArrT(): number {
    this.entArrTField ??= this.mb.arrayType(this.ref(this.entT), true);
    return this.entArrTField;
  },

  get chunkArrT(): number {
    this.chunkArrTField ??= this.mb.arrayType(this.bytesRef, true);
    return this.chunkArrTField;
  },

  /** One buffered write: the chunk's bytes, its length in Node's units,
   * and its callback (null = nop). */
  get wreqT(): number {
    this.wreqTField ??= this.mb.structType([
      { storage: this.bytesRef, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.eclosRef(), mutable: false },
    ]);
    return this.wreqTField;
  },

  get wreqArrT(): number {
    this.wreqArrTField ??= this.mb.arrayType(this.ref(this.wreqT), true);
    return this.wreqArrTField;
  },

  get ecArrT(): number {
    this.ecArrTField ??= this.mb.arrayType(this.eclosRef(), true);
    return this.ecArrTField;
  },

  get strArrT(): number {
    this.strArrTField ??= this.mb.arrayType(this.strRef, true);
    return this.strArrTField;
  },

  get i32ArrT(): number {
    this.i32ArrTField ??= this.mb.arrayType(I32, true);
    return this.i32ArrTField;
  },

  /** afterWriteTickInfo: { count, cb }. */
  get atiT(): number {
    this.atiTField ??= this.mb.structType([
      { storage: I32, mutable: true },
      { storage: this.eclosRef(), mutable: false },
    ]);
    return this.atiTField;
  },

  /** The environment of every tick and internal listener the machine
   * queues: a subtype of the void closure struct. */
  get tickEnvT(): number {
    if (this.tickEnvTField === null) {
      const pair = this.deps.voidClos();
      this.tickEnvTField = this.mb.subStructType(
        "%w.net.tickEnv",
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: this.sockRef(), mutable: false },
          { storage: this.srvRef(), mutable: false },
          { storage: this.errRef, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: I32, mutable: false },
        ],
        pair.clos,
      );
    }
    return this.tickEnvTField;
  },

  /** The writev callback: an error-closure subtype holding the buffered
   * requests it answers for, [from, to). */
  get multiCbEnvT(): number {
    if (this.multiCbEnvTField === null) {
      const pair = this.deps.errClos();
      this.multiCbEnvTField = this.mb.subStructType(
        "%w.net.multiCbEnv",
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: this.ref(this.wreqArrT), mutable: false },
          { storage: I32, mutable: false },
          { storage: I32, mutable: false },
        ],
        pair.clos,
      );
    }
    return this.multiCbEnvTField;
  },

  get tableT(): number {
    this.tableTField ??= this.mb.arrayType(EQ_REF, true);
    return this.tableTField;
  },
} satisfies ThisType<NetBuilder> & PartAccessors;

declare module "../net.js" {
  interface NetBuilder {
    readonly strRef: (typeof netbTypeAccessorsPart)["strRef"];
    readonly errRef: (typeof netbTypeAccessorsPart)["errRef"];
    readonly bytesRef: (typeof netbTypeAccessorsPart)["bytesRef"];
    readonly entT: (typeof netbTypeAccessorsPart)["entT"];
    readonly entArrT: (typeof netbTypeAccessorsPart)["entArrT"];
    readonly chunkArrT: (typeof netbTypeAccessorsPart)["chunkArrT"];
    readonly wreqT: (typeof netbTypeAccessorsPart)["wreqT"];
    readonly wreqArrT: (typeof netbTypeAccessorsPart)["wreqArrT"];
    readonly ecArrT: (typeof netbTypeAccessorsPart)["ecArrT"];
    readonly strArrT: (typeof netbTypeAccessorsPart)["strArrT"];
    readonly i32ArrT: (typeof netbTypeAccessorsPart)["i32ArrT"];
    readonly atiT: (typeof netbTypeAccessorsPart)["atiT"];
    readonly tickEnvT: (typeof netbTypeAccessorsPart)["tickEnvT"];
    readonly multiCbEnvT: (typeof netbTypeAccessorsPart)["multiCbEnvT"];
    readonly tableT: (typeof netbTypeAccessorsPart)["tableT"];
  }
}
