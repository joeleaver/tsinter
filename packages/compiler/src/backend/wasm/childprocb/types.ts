/* ChildProcBuilder part: the string type, the build-once memo and the
 * spawnRes struct type and its ref.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { F64, I32, type ValType } from "../module.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpTypesPart = {
  strRef(): ValType {
    return this.deps.strRef();
  },

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.cp.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },

  /** type:spawnRes — an immutable struct: hasStatus (i32), status (f64),
   * signal (i32, the Linux number, 0 = none), errCode (i32, the record's
   * field), file (the program's file string, for messages), stdout and
   * stderr (decoded strings, "" when not captured). */
  spawnResType(): number {
    if (this.spawnResTypeCache !== undefined) return this.spawnResTypeCache;
    const s = this.strRef();
    const idx = this.mb.structType([
      { storage: I32, mutable: false },
      { storage: F64, mutable: false },
      { storage: I32, mutable: false },
      { storage: I32, mutable: false },
      { storage: s, mutable: false },
      { storage: s, mutable: false },
      { storage: s, mutable: false },
    ]);
    this.spawnResTypeCache = idx;
    return idx;
  },

  spawnResRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.spawnResType() };
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    strRef: (typeof cpTypesPart)["strRef"];
    cached: (typeof cpTypesPart)["cached"];
    spawnResType: (typeof cpTypesPart)["spawnResType"];
    spawnResRef: (typeof cpTypesPart)["spawnResRef"];
  }
}
