/* DateBuilder part: the build-once memo of the `%w.date.*` functions and
 * the module's string type.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import type { ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateSupportPart = {
  strRef(): ValType {
    return this.deps.strRef();
  },

  strType(): number {
    return this.deps.strType();
  },

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.date.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    strRef: (typeof dateSupportPart)["strRef"];
    strType: (typeof dateSupportPart)["strType"];
    cached: (typeof dateSupportPart)["cached"];
  }
}
