/* StreamBuilder part: Readable.from(array), a lazy `_read` over the
 * array's elements.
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
   * construction — MEASURED necessary directly (two live Node probes,
   * chunking.mjs): a plain Readable with pre-buffered chunks MERGES them
   * under a bare `for await`'s absent-n read() (howMuchToRead's
   * not-flowing whole-buffer branch), but `Readable.from([Buffer,
   * Buffer])` does NOT — only ONE array element is EVER buffered at
   * read() time in real Node, because `_read` pulls exactly one per
   * cycle. Reusing the existing RS_READ_CLOS/RS_READ_THUNK protocol
   * (rather than inventing a parallel one, cf. RS_ENCODING's chunk-list
   * reuse above) means every OTHER piece of this file — read/flow/pause/
   * resume/destroy — needs zero changes to serve a from()'d stream. */

  fromArrClosT(strings: boolean): number {
    return this.cached(`fromArrClosT:${strings}`, () => {
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.vecStruct(strings) };
      return this.mb.structType([
        { storage: vecRef, mutable: false }, // FAC_VEC
        { storage: I32, mutable: true }, // FAC_IDX
      ]);
    });
  },

  /** `readThunkSig`-shaped: `(clos: eq, this: root, size: f64) -> void`.
   * Pushes array[idx] (one whole element — Node's own "one chunk per
   * array element" special case, already the ONLY shape `readable.
   * fromArr` is called with: `Readable.from(str)`/`Readable.from(buf)`
   * arrive here pre-wrapped as a one-element array by lowering/stream/module-calls.ts
   * itself, so this function needs no separate single-value path) and
   * advances the index, or push(null) once exhausted. */
  fromArrReadThunk(strings: boolean): number {
    return this.cached(`fromArrReadThunk:${strings}`, () => {
      const idx = this.mb.declareFunc(this.readThunkSig(), `%w.rs.fromArrRead:${strings ? "str" : "bytes"}`);
      const c = new Code();
      const CLOS = 0, ROOT = 1, CL = 3, N = 4, I = 5, ELEM = 6;
      const closT = this.fromArrClosT(strings);
      const vecStructT = this.deps.vecStruct(strings);
      const vecBufT = this.deps.vecBufType(strings);
      c.localGet(CLOS);
      c.refCast(closT);
      c.localSet(CL);
      c.localGet(CL);
      c.structGet(closT, FAC_VEC);
      c.refAsNonNull();
      c.structGet(vecStructT, LEN);
      c.localSet(N);
      c.localGet(CL);
      c.structGet(closT, FAC_IDX);
      c.localSet(I);
      c.localGet(I);
      c.localGet(N);
      c.i32LtS();
      c.ifVoid();
      c.localGet(CL);
      c.structGet(closT, FAC_VEC);
      c.refAsNonNull();
      c.structGet(vecStructT, BUF);
      c.localGet(I);
      c.arrayGet(vecBufT);
      c.refAsNonNull();
      c.localSet(ELEM);
      c.localGet(ROOT);
      c.localGet(ELEM);
      // A string[] element is a string VALUE; the queue holds it flat.
      if (strings) emitFlat(c, this.deps.strType());
      c.i32Const(0); // front
      c.call(strings ? this.pushStrCore() : this.pushCore());
      c.drop();
      c.localGet(CL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(closT, FAC_IDX);
      c.else_();
      c.localGet(ROOT);
      c.call(this.pushNullCore());
      c.drop();
      c.end();
      this.mb.setBody(
        idx,
        [{ kind: "ref", nullable: true, typeIndex: closT }, I32, I32, this.deps.vecElemVal(strings)],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(vec, front-facing) -> root` — `readable.fromArr`: a fresh
   * %Readable over the DEFAULT construction options (hwm 65536,
   * autoDestroy/emitClose true — `Readable.from` takes no options
   * object), its `_read` wired to `fromArrReadThunk` via a freshly built
   * closure `{vec, idx:0}`. The RECEIVER (the fresh instance) is built
   * by the emitter's own allocation dance (classInfo/emitAlloc — the
   * SAME one `readable.new` uses), not here — this function starts from
   * an ALREADY-ALLOCATED, state-ensured root, mirroring `readable.init`'s
   * own split. */
  fromArrCore(strings: boolean): number {
    return this.cached(`fromArrCore:${strings}`, () => {
      const root = this.deps.rootRef();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.vecStruct(strings) };
      const idx = this.mb.declareFunc(
        this.mb.funcType([root, vecRef], []),
        `%w.rs.fromArr:${strings ? "str" : "bytes"}`,
      );
      const c = new Code();
      const ROOT = 0, VEC = 1, ST = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      // Node's real `Readable.from`: always `{objectMode:true,
      // highWaterMark:1}` regardless of source, oracle-measured (this
      // file's RS_OBJECT_MODE header has the full rationale + the scoped-
      // safety argument for why this tier's byte/char-length hwm
      // machinery does not need object-mode's real count-by-entry
      // semantics to answer this correctly for for-await consumption).
      c.f64Const(1);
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
      this.mb.declareFuncRef(this.fromArrReadThunk(strings));
      c.refFunc(this.fromArrReadThunk(strings));
      c.structSet(this.stateT(), RS_READ_THUNK);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    fromArrClosT: (typeof sbFromArrayPart)["fromArrClosT"];
    fromArrReadThunk: (typeof sbFromArrayPart)["fromArrReadThunk"];
    fromArrCore: (typeof sbFromArrayPart)["fromArrCore"];
  }
}
