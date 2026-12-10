/* DynBuilder part: the named members of an array-extending interface's
 * value (frontend array-extras/) seen through a VIEW. A view's token is
 * the static value, whose core may carry an extras table (a `$dyn`
 * object holding exactly the named members): the view's keyed read,
 * keyed write, own-key walk and own-key test consult it after the
 * elements, so dynamic code sees the same object Node has — indices,
 * then the named members in the order they were added. A write goes to
 * the table through the object model's [[Set]] (the table's integrity
 * level is the core's: assembler/extras/ raises them together). Where no
 * core carries a table (deps.extras absent) nothing here is emitted and
 * every module keeps its bytes.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import type { Code } from "../code.js";
import { VIEW_TOKEN } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../assembler/install-part.js";

export const dynViewExtrasPart = {
  /** Some core carries an extras table in this module. */
  viewExtrasOn(): boolean {
    return this.viewsLive && this.deps.extras !== undefined;
  },

  /** Pushes (ref null $dyn): the extras table of the view the `$dyn`
   * `pushDyn` pushes, null when it is no view or its value has none.
   * With `ensure`, a value of a core that carries a table and has none
   * yet gets an empty one (assembler/extras/ extrasEnsure). */
  viewExtras(c: Code, pushDyn: (c: Code) => void, ensure = false): void {
    const extras = this.deps.extras;
    if (extras === undefined) throw new Error("emitter bug: viewExtras where no core carries extras");
    this.isView(c, pushDyn);
    c.ifResult(this.dynRef());
    this.viewField(c, pushDyn, VIEW_TOKEN);
    c.call(ensure ? extras.ensure() : extras.of());
    c.else_();
    c.refNull(this.dynT());
    c.end();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    viewExtrasOn: (typeof dynViewExtrasPart)["viewExtrasOn"];
    viewExtras: (typeof dynViewExtrasPart)["viewExtras"];
  }
}
