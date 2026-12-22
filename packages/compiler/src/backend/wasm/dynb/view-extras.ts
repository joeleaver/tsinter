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
import { I32 } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";
import { argKeyText } from "./bytes-proto-text.js";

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

  /** Stops by name (SEMANTICS.md S159) when the `$dyn` in local `L` is a
   * view whose value has named members: an algorithm that walks a
   * dynamic array's elements only (deep equality) would answer without
   * them, where Node's compares them too. Nothing where no core carries
   * a table. */
  viewExtrasFence(c: Code, L: number, what: string): void {
    const extras = this.deps.extras;
    if (!this.viewExtrasOn() || extras === undefined) return;
    this.viewExtras(c, (x) => x.localGet(L));
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.viewField(c, (x) => x.localGet(L), VIEW_TOKEN);
    c.call(extras.count());
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} over an array with named members is not supported yet (SEMANTICS.md S159)`));
    c.end();
    c.end();
  },

  /** In viewKeySet's table arm: a write to a read-only named member (an
   * Object.defineProperty without `writable`, or a frozen value's) is
   * rejected here with Node's receiver, the ARRAY ("... of object
   * '[object Array]'"), where the table's own [[Set]] would name the
   * table ('#<Object>'); a TypeError in strict code, nothing in sloppy
   * code (om.set's rule: the write's strictness flag, cleared after).
   * Returns from the setter when it rejects. `T` holds the table, `K` the
   * key. Nothing without the object model: no member can be read-only. */
  viewExtrasReadOnly(c: Code, T: number, K: number): void {
    if (!this.objModelLive) return;
    c.localGet(T);
    c.localGet(K);
    c.call(this.hasOwn());
    c.ifResult(I32);
    c.localGet(T);
    c.localGet(K);
    c.call(this.om.ownDesc());
    this.deps.lit(c, "writable");
    c.i32Const(0);
    c.call(this.keyGet());
    c.call(this.truthy());
    c.i32Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    const concat = this.deps.concat();
    this.om.reject(c, (x) => {
      this.deps.lit(x, "Cannot assign to read only property '");
      x.localGet(K);
      this.keyText(x);
      x.call(concat);
      this.deps.lit(x, "' of object '[object Array]'");
      x.call(concat);
    });
    c.i32Const(0);
    c.globalSet(this.om.sloppyGlobal());
    c.return_();
    c.end();
  },

  /** Does `invoke:<method>` on an array view answer through the view
   * itself rather than its element snapshot (which has no table)? The
   * own-key tests only, where some core carries a table. */
  viewOwnTestMethod(method: string): boolean {
    return this.viewExtrasOn() && (method === "hasOwnProperty" || method === "propertyIsEnumerable");
  },

  /** In invoke's array-view arm, for a viewOwnTestMethod: when the view's
   * value has a table, answers `recv.<method>(args[0])` from the view's
   * own keys (hasOwn sees the indices, `length` and the table; an index
   * is enumerable, `length` is not, and a named member is as its table
   * entry says: Object.defineProperty may have hidden it) and returns;
   * else falls through to the snapshot. Params 0 (the view) and 1 (the
   * args); `K` is a string local. */
  viewOwnTest(c: Code, method: string, K: number): void {
    const dynT = this.dynT();
    this.viewExtras(c, (x) => x.localGet(0));
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    // ToPropertyKey(args[0]), undefined when absent
    c.i32Const(0);
    this.arrLen(c, (x) => x.localGet(1));
    c.i32LtU();
    c.ifResult(this.dynRef());
    this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
    c.else_();
    c.globalGet(this.undefinedGlobal());
    c.end();
    c.call(argKeyText(this));
    c.localSet(K);
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.refNull(dynT);
    c.return_();
    c.end();
    const viewKeyTest = (x: Code): void => {
      x.localGet(0);
      x.localGet(K);
      x.call(this.hasOwn());
      if (method === "propertyIsEnumerable") {
        this.pushIsLength(x, (y) => y.localGet(K));
        x.i32Eqz();
        x.i32And();
      }
    };
    this.boxBool(c, (x) => {
      if (method !== "propertyIsEnumerable" || !this.objModelLive) {
        viewKeyTest(x);
        return;
      }
      // a named member answers its own enumerable attribute
      this.viewExtras(x, (y) => y.localGet(0));
      x.localGet(K);
      x.call(this.hasOwn());
      x.ifResult(I32);
      this.viewExtras(x, (y) => y.localGet(0));
      x.localGet(K);
      x.call(this.om.ownDesc());
      this.deps.lit(x, "enumerable");
      x.i32Const(0);
      x.call(this.keyGet());
      x.call(this.truthy());
      x.else_();
      viewKeyTest(x);
      x.end();
    });
    c.return_();
    c.end();
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    viewExtrasOn: (typeof dynViewExtrasPart)["viewExtrasOn"];
    viewExtras: (typeof dynViewExtrasPart)["viewExtras"];
    viewExtrasFence: (typeof dynViewExtrasPart)["viewExtrasFence"];
    viewOwnTestMethod: (typeof dynViewExtrasPart)["viewOwnTestMethod"];
    viewExtrasReadOnly: (typeof dynViewExtrasPart)["viewExtrasReadOnly"];
    viewOwnTest: (typeof dynViewExtrasPart)["viewOwnTest"];
  }
}
