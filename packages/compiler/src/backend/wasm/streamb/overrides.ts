/* StreamBuilder part: binding the underscore overrides (`_destroy`,
 * `_read`, `_write`, `_final`) to a stream.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import {
  RS_READ_CLOS,
  RS_READ_THUNK,
  WS_WRITE_CLOS,
  WS_WRITE_THUNK,
  WS_FINAL_CLOS,
  WS_FINAL_THUNK,
  RS_DESTROY_CLOS,
  RS_DESTROY_THUNK,
} from "./state.js";
import { EQ_REF } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbOverridesPart = {
  /** `(root) -> void` — sets the `_destroy` override/option binding
   * (construction, `stream.setDestroy` underscore-assign). */
  setDestroyCore(): number {
    return this.cached("setDestroyCore", () => {
      const root = this.deps.rootRef();
      const destroyThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.destroyThunkSig() };
      const idx = this.mb.declareFunc(this.mb.funcType([root, EQ_REF, destroyThunkRef], []), "%w.rs.setDestroy");
      const c = new Code();
      const ROOT = 0, CLOS = 1, THUNK = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(CLOS);
      c.structSet(this.stateT(), RS_DESTROY_CLOS);
      c.localGet(ST);
      c.localGet(THUNK);
      c.structSet(this.stateT(), RS_DESTROY_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /* ── underscore-assign setters (stream.setRead/setWrite/setFinal/...) ── */

  setReadCore(): number {
    return this.cached("setReadCore", () => {
      const root = this.deps.rootRef();
      const readThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.readThunkSig() };
      const idx = this.mb.declareFunc(this.mb.funcType([root, EQ_REF, readThunkRef], []), "%w.rs.setRead");
      const c = new Code();
      const ROOT = 0, CLOS = 1, THUNK = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(CLOS);
      c.structSet(this.stateT(), RS_READ_CLOS);
      c.localGet(ST);
      c.localGet(THUNK);
      c.structSet(this.stateT(), RS_READ_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  setWriteCore(): number {
    return this.cached("setWriteCore", () => {
      const root = this.deps.rootRef();
      const writeThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.writeThunkSig() };
      const idx = this.mb.declareFunc(this.mb.funcType([root, EQ_REF, writeThunkRef], []), "%w.ws.setWrite");
      const c = new Code();
      const ROOT = 0, CLOS = 1, THUNK = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(CLOS);
      c.structSet(this.stateT(), WS_WRITE_CLOS);
      c.localGet(ST);
      c.localGet(THUNK);
      c.structSet(this.stateT(), WS_WRITE_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  setFinalCore(): number {
    return this.cached("setFinalCore", () => {
      const root = this.deps.rootRef();
      const finalThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.finalThunkSig() };
      const idx = this.mb.declareFunc(this.mb.funcType([root, EQ_REF, finalThunkRef], []), "%w.ws.setFinal");
      const c = new Code();
      const ROOT = 0, CLOS = 1, THUNK = 2, ST = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(CLOS);
      c.structSet(this.stateT(), WS_FINAL_CLOS);
      c.localGet(ST);
      c.localGet(THUNK);
      c.structSet(this.stateT(), WS_FINAL_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    setDestroyCore: (typeof sbOverridesPart)["setDestroyCore"];
    setReadCore: (typeof sbOverridesPart)["setReadCore"];
    setWriteCore: (typeof sbOverridesPart)["setWriteCore"];
    setFinalCore: (typeof sbOverridesPart)["setFinalCore"];
  }
}
