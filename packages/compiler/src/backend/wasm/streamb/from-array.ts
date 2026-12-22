/* StreamBuilder part: Readable.from: an object-mode stream (object-mode.ts)
 * over an array's elements, read lazily by its `_read`, or over a single
 * string or Buffer.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { emitFlat } from "../stringsb/flat.js";
import { I32, type ValType } from "../module.js";
import { LEN, BUF } from "../vec/layout.js";
import {
  RS_HWM,
  RS_EMIT_CLOSE,
  RS_AUTO_DESTROY,
  RS_READ_CLOS,
  RS_READ_THUNK,
  RS_OBJECT_MODE,
  RS_SIDES,
} from "./state.js";
import { FIN_SIDE_R } from "./layout.js";
import { FAC_VEC, FAC_IDX } from "./from-array-fields.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbFromArrayPart = {
  /* ── PASS 2: Readable.from(array) ──────────────────────────────────────
   * A REAL lazy `_read`, reusing pass 1's own underscore-override slots
   * (RS_READ_CLOS/RS_READ_THUNK) with a synthetic closure this file
   * builds itself, rather than eager-pushing every element at
   * construction: Node reads the array as the stream is read, so an
   * element added to it meanwhile is delivered. */

  fromArrClosT(strings: boolean): number {
    return this.cached(`fromArrClosT:${strings}`, () => {
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.vecStruct(strings) };
      return this.mb.structType([
        { storage: vecRef, mutable: false }, // FAC_VEC
        { storage: I32, mutable: true }, // FAC_IDX
      ]);
    });
  },

  /** Pushes `vec[I]`, a whole element, leaving push's answer. */
  emitPushElement(c: Code, strings: boolean, rootLocal: number, closLocal: number, idxLocal: number): void {
    c.localGet(rootLocal);
    const element = (cc: Code): void => {
      cc.localGet(closLocal);
      cc.structGet(this.fromArrClosT(strings), FAC_VEC);
      cc.refAsNonNull();
      cc.structGet(this.deps.vecStruct(strings), BUF);
      cc.localGet(idxLocal);
      cc.arrayGet(this.deps.vecBufType(strings));
      cc.refAsNonNull();
      // A string[] element is a string VALUE; the queue holds it flat.
      if (strings) emitFlat(cc, this.deps.strType());
    };
    if (strings) this.emitStrChunk(c, element);
    else this.emitBytesChunk(c, element);
    c.i32Const(0); // front
    c.call(this.pushObjectCore());
  },

  /** `readThunkSig`-shaped: `(clos: eq, this: root, size: f64) -> void`,
   * Node's `nextSyncWithSyncValues`: pushes elements while push answers
   * that there is room (with the highWaterMark of 1, one of them), or
   * push(null) once the array, whose length is read anew each time, is
   * exhausted. The index moves on BEFORE the push, whose own tail can come
   * back here (a parked for-await waiter reads again). */
  fromArrReadThunk(strings: boolean): number {
    return this.cached(`fromArrReadThunk:${strings}`, () => {
      const idx = this.mb.declareFunc(this.readThunkSig(), `%w.rs.fromArrRead:${strings ? "str" : "bytes"}`);
      const c = new Code();
      const CLOS = 0, ROOT = 1, CL = 3, I = 4;
      const closT = this.fromArrClosT(strings);
      c.localGet(CLOS);
      c.refCast(closT);
      c.localSet(CL);
      c.loop();
      c.localGet(CL);
      c.structGet(closT, FAC_IDX);
      c.localTee(I);
      c.localGet(CL);
      c.structGet(closT, FAC_VEC);
      c.refAsNonNull();
      c.structGet(this.deps.vecStruct(strings), LEN);
      c.i32LtS();
      c.ifVoid();
      c.localGet(CL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(closT, FAC_IDX);
      this.emitPushElement(c, strings, ROOT, CL, I);
      c.brIf(1);
      c.else_();
      c.localGet(ROOT);
      c.call(this.pushNullCore());
      c.drop();
      c.end();
      c.end();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: closT }, I32], c.bytes());
      return idx;
    });
  },

  /** `readThunkSig`-shaped, for a single string or Buffer (`vec`'s one
   * element): push(it), then push(null), in one `_read`. */
  fromOneReadThunk(strings: boolean): number {
    return this.cached(`fromOneReadThunk:${strings}`, () => {
      const idx = this.mb.declareFunc(this.readThunkSig(), `%w.rs.fromOneRead:${strings ? "str" : "bytes"}`);
      const c = new Code();
      const CLOS = 0, ROOT = 1, CL = 3, I = 4;
      const closT = this.fromArrClosT(strings);
      c.localGet(CLOS);
      c.refCast(closT);
      c.localSet(CL);
      this.emitPushElement(c, strings, ROOT, CL, I);
      c.drop();
      c.localGet(ROOT);
      c.call(this.pushNullCore());
      c.drop();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: closT }, I32], c.bytes());
      return idx;
    });
  },

  /** `(root, vec) -> void` — `readable.fromArr`, and `readable.fromOne`
   * where `single`: a fresh %Readable in object mode, autoDestroy and
   * emitClose true (`Readable.from`'s options have no lowering), its
   * `_read` wired to the thunk above through a freshly built closure
   * `{vec, idx:0}`. Node gives the array form `highWaterMark: 1` and
   * leaves the single form the object-mode default, 16. The RECEIVER (the
   * fresh instance) is built by the emitter's own allocation dance
   * (classInfo/emitAlloc — the SAME one `readable.new` uses), not here —
   * this function starts from an ALREADY-ALLOCATED root, mirroring
   * `readable.init`'s own split. */
  fromArrCore(strings: boolean, single: boolean): number {
    return this.cached(`fromArrCore:${strings}:${single}`, () => {
      const root = this.deps.rootRef();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.vecStruct(strings) };
      const idx = this.mb.declareFunc(
        this.mb.funcType([root, vecRef], []),
        `%w.rs.${single ? "fromOne" : "fromArr"}:${strings ? "str" : "bytes"}`,
      );
      const readThunk = single ? this.fromOneReadThunk(strings) : this.fromArrReadThunk(strings);
      const c = new Code();
      const ROOT = 0, VEC = 1, ST = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.f64Const(single ? 16 : 1);
      c.structSet(this.stateT(), RS_HWM);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_OBJECT_MODE);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_AUTO_DESTROY);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_EMIT_CLOSE);
      // STAGE D: RS_SIDES — Readable.from always produces a readable-only
      // object (Node's own contract; RS_SIDES's own header). fromArrCore
      // mints its OWN state directly (never routes through readable.new's
      // emitter.ts block), so it needs this stamp too.
      c.localGet(ST);
      c.i32Const(FIN_SIDE_R);
      c.structSet(this.stateT(), RS_SIDES);
      c.localGet(ST);
      c.localGet(VEC);
      c.i32Const(0);
      c.structNew(this.fromArrClosT(strings));
      c.structSet(this.stateT(), RS_READ_CLOS);
      c.localGet(ST);
      this.mb.declareFuncRef(readThunk);
      c.refFunc(readThunk);
      c.structSet(this.stateT(), RS_READ_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    fromArrClosT: (typeof sbFromArrayPart)["fromArrClosT"];
    emitPushElement: (typeof sbFromArrayPart)["emitPushElement"];
    fromOneReadThunk: (typeof sbFromArrayPart)["fromOneReadThunk"];
    fromArrReadThunk: (typeof sbFromArrayPart)["fromArrReadThunk"];
    fromArrCore: (typeof sbFromArrayPart)["fromArrCore"];
  }
}
