/* ChildAsyncBuilder part: the lazily defined array and struct types read
 * as getters: the exit and error listener lists, a stream's 'data' and
 * 'end' entries and lists, the chunks held for a resume_, and the
 * handle table.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { I32 } from "../module.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const cpaTypeAccessorsPart = {
  /* ── types ─────────────────────────────────────────────────────────── */

  get exitArrT(): number {
    this.exitArrField ??= this.mb.arrayType({ kind: "ref", nullable: true, typeIndex: this.deps.exitClos().clos }, true);
    return this.exitArrField;
  },

  get errArrT(): number {
    this.errArrField ??= this.mb.arrayType({ kind: "ref", nullable: true, typeIndex: this.deps.errorClos().clos }, true);
    return this.errArrField;
  },

  /* ── INC-28 U3: the ChildStream types ──────────────────────────────── */
  /** A 'data' listener entry: its closure and a once flag (0 = on, 1 =
   * once and not yet fired, 2 = once and fired — removed). */
  get dataEntT(): number {
    this.dataEntField ??= this.mb.structType([
      { storage: { kind: "ref", nullable: true, typeIndex: this.deps.dataClos().clos }, mutable: false },
      { storage: I32, mutable: true },
    ]);
    return this.dataEntField;
  },

  get endEntT(): number {
    this.endEntField ??= this.mb.structType([
      { storage: { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }, mutable: false },
      { storage: I32, mutable: true },
    ]);
    return this.endEntField;
  },

  get dataArrT(): number {
    this.dataArrField ??= this.mb.arrayType({ kind: "ref", nullable: true, typeIndex: this.dataEntT }, true);
    return this.dataArrField;
  },

  /** The chunks held for a pending resume_ (fresh Buffers). */
  get heldArrT(): number {
    this.heldArrField ??= this.mb.arrayType({ kind: "ref", nullable: true, typeIndex: this.deps.bytesType() }, true);
    return this.heldArrField;
  },

  get endArrT(): number {
    this.endArrField ??= this.mb.arrayType({ kind: "ref", nullable: true, typeIndex: this.endEntT }, true);
    return this.endArrField;
  },

  get tableT(): number {
    this.tableTField ??= this.mb.arrayType(this.childRef(), true);
    return this.tableTField;
  },
} satisfies ThisType<ChildAsyncBuilder> & PartAccessors;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    readonly exitArrT: (typeof cpaTypeAccessorsPart)["exitArrT"];
    readonly errArrT: (typeof cpaTypeAccessorsPart)["errArrT"];
    readonly dataEntT: (typeof cpaTypeAccessorsPart)["dataEntT"];
    readonly endEntT: (typeof cpaTypeAccessorsPart)["endEntT"];
    readonly dataArrT: (typeof cpaTypeAccessorsPart)["dataArrT"];
    readonly heldArrT: (typeof cpaTypeAccessorsPart)["heldArrT"];
    readonly endArrT: (typeof cpaTypeAccessorsPart)["endArrT"];
    readonly tableT: (typeof cpaTypeAccessorsPart)["tableT"];
  }
}
