/* HostEvBuilder part: the lazily defined types read as properties: the
 * signal entry and table types, the watcher table, the listener refs,
 * the stdin 'data' / 'end' entries and arrays, and the readline
 * Interface and its table.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { F64, I32, type ValType } from "../module.js";
import { REF_EQ } from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const hevTypeAccessorsPart = {
  /* ── types and globals ─────────────────────────────────────────────── */

  get voidRef(): ValType {
    return this.ref(this.deps.voidClos().clos);
  },

  get entT(): number {
    this.entTField ??= this.mb.structType([
      { storage: this.voidRef, mutable: false },
      { storage: I32, mutable: false },
      { storage: I32, mutable: true },
    ]);
    return this.entTField;
  },

  get entArrT(): number {
    this.entArrTField ??= this.mb.arrayType(this.ref(this.entT), true);
    return this.entArrTField;
  },

  get sigT(): number {
    this.sigTField ??= this.mb.structType([
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
      { storage: this.ref(this.entArrT), mutable: true },
    ]);
    return this.sigTField;
  },

  get sigTabT(): number {
    this.sigTabTField ??= this.mb.arrayType(this.ref(this.sigT), true);
    return this.sigTabTField;
  },

  get watchTabT(): number {
    this.watchTabTField ??= this.mb.arrayType(this.watcherRef(), true);
    return this.watchTabTField;
  },

  get dataRef(): ValType {
    return this.ref(this.deps.dataClos().clos);
  },

  get bytesRef(): ValType {
    return this.ref(this.deps.bytesType());
  },

  get strRef(): ValType {
    return this.deps.strRef();
  },

  get voidArrT(): number {
    this.voidArrTField ??= this.mb.arrayType(this.voidRef, true);
    return this.voidArrTField;
  },

  /** The readline Interface struct. */
  get rlT(): number {
    this.rlTField ??= this.mb.structType([
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
      { storage: this.strRef, mutable: true },
      { storage: this.strRef, mutable: true },
      { storage: REF_EQ, mutable: true },
      { storage: I32, mutable: true },
      { storage: this.strRef, mutable: true },
      { storage: I32, mutable: true },
      { storage: F64, mutable: true },
      { storage: this.ref(this.voidArrT), mutable: true },
      { storage: I32, mutable: true },
      { storage: I32, mutable: false },
      { storage: F64, mutable: false },
      { storage: F64, mutable: true },
    ]);
    return this.rlTField;
  },

  get rlRef(): ValType {
    return this.ref(this.rlT);
  },

  get dEntT(): number {
    this.dEntTField ??= this.mb.structType([
      { storage: this.dataRef, mutable: false },
      { storage: this.rlRef, mutable: false },
      { storage: I32, mutable: false },
      { storage: I32, mutable: true },
    ]);
    return this.dEntTField;
  },

  get eEntT(): number {
    this.eEntTField ??= this.mb.structType([
      { storage: this.voidRef, mutable: false },
      { storage: this.rlRef, mutable: false },
      { storage: I32, mutable: false },
      { storage: I32, mutable: true },
    ]);
    return this.eEntTField;
  },

  get dArrT(): number {
    this.dArrTField ??= this.mb.arrayType(this.ref(this.dEntT), true);
    return this.dArrTField;
  },

  get eArrT(): number {
    this.eArrTField ??= this.mb.arrayType(this.ref(this.eEntT), true);
    return this.eArrTField;
  },

  get rlTabT(): number {
    this.rlTabTField ??= this.mb.arrayType(this.rlRef, true);
    return this.rlTabTField;
  },

  get strArrT(): number {
    this.strArrTField ??= this.mb.arrayType(this.strRef, true);
    return this.strArrTField;
  },
} satisfies ThisType<HostEvBuilder> & PartAccessors;

declare module "../hostev.js" {
  interface HostEvBuilder {
    readonly voidRef: (typeof hevTypeAccessorsPart)["voidRef"];
    readonly entT: (typeof hevTypeAccessorsPart)["entT"];
    readonly entArrT: (typeof hevTypeAccessorsPart)["entArrT"];
    readonly sigT: (typeof hevTypeAccessorsPart)["sigT"];
    readonly sigTabT: (typeof hevTypeAccessorsPart)["sigTabT"];
    readonly watchTabT: (typeof hevTypeAccessorsPart)["watchTabT"];
    readonly dataRef: (typeof hevTypeAccessorsPart)["dataRef"];
    readonly bytesRef: (typeof hevTypeAccessorsPart)["bytesRef"];
    readonly strRef: (typeof hevTypeAccessorsPart)["strRef"];
    readonly voidArrT: (typeof hevTypeAccessorsPart)["voidArrT"];
    readonly rlT: (typeof hevTypeAccessorsPart)["rlT"];
    readonly rlRef: (typeof hevTypeAccessorsPart)["rlRef"];
    readonly dEntT: (typeof hevTypeAccessorsPart)["dEntT"];
    readonly eEntT: (typeof hevTypeAccessorsPart)["eEntT"];
    readonly dArrT: (typeof hevTypeAccessorsPart)["dArrT"];
    readonly eArrT: (typeof hevTypeAccessorsPart)["eArrT"];
    readonly rlTabT: (typeof hevTypeAccessorsPart)["rlTabT"];
    readonly strArrT: (typeof hevTypeAccessorsPart)["strArrT"];
  }
}
