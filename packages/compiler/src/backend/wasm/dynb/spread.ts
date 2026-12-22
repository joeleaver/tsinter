/* DynBuilder part: spread into an array or call, assignAll, and the kind
 * names the messages use.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitTypedNameReturn } from "../dyn-typed.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, BYTES_PAYLOAD_IS_BUFFER } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynSpreadPart = {
  /** %w.dyn.spreadPush(vec, src, what, iterPath) — one spread source
   * FLATTENED onto an argument vector (INC-27 U5): the call-side
   * `f(...xs)` and Object.assign's source pack both build through it.
   * Arrays push element by element (a hole as undefined), strings by
   * code POINT (a paired surrogate stays whole, a lone one is kept),
   * bytes by element value. Every other kind throws V8's spread TypeError
   * — and V8 has two families of text, chosen by the spread's SYNTACTIC
   * position, which the caller passes as `iterPath`:
   *   - 0, the single spread in the last argument position (V8's
   *     optimized apply path): a nullish source spells the spread
   *     expression, "<what> is not iterable (cannot read property
   *     undefined|null)", and every other kind is "Spread syntax requires
   *     ...iterable[Symbol.iterator] to be a function";
   *   - 1, every other position (the iterator protocol runs): the value-
   *     describing text iterFail already renders.
   * C's scr_dyn_arr_push_spread and scr_dyn_pack_push_spread_iter, one
   * for one. Leaves the TypeError in the cell; the caller checks. */
  spreadPush(): number {
    return this.cached("spreadPush", [this.arrRef(), this.dynRef(), this.deps.strRef(), I32], [], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 4;
      const A = 5;
      const N = 6;
      const I = 7;
      const S = 8;
      const CP = 9;
      const AT = 10;
      const BR = 11;
      const CUR = 12;
      const push = this.deps.arrPush();
      this.cursorWalk(c, 1, CUR, () => {
        // GH #655: an instance's own iterator, run to its end.
        c.localGet(CUR);
        c.localGet(0);
        c.i32Const(-1);
        c.call(this.cursorPush());
      }, () => {});
      this.emitIterSrc(c, 1);
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "spreading");
      this.symFence(c, K, "spreading");
      this.typedArm(c, 1, K, () => this.typedFence(c, "spreading", () => {})); // Unit I
      this.arm(c, K, [DK.ARR], () => {
        this.arrPayload(c, (x) => x.localGet(1));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(0);
        this.arrGet(c, (x) => x.localGet(A), (x) => x.localGet(I)); // a hole spreads as undefined
        c.call(push);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localTee(S);
        c.arrayLen();
        c.localSet(N);
        c.i32Const(0);
        c.localSet(AT);
        c.block();
        c.loop();
        c.localGet(AT);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(S);
        c.localGet(AT);
        c.f64ConvertI32U();
        c.call(this.deps.strCpAt());
        c.localSet(CP);
        c.localGet(AT);
        c.localGet(CP);
        c.arrayLen();
        c.i32Add();
        c.localSet(AT);
        c.localGet(0);
        this.boxStr(c, (x) => x.localGet(CP));
        c.call(push);
        c.br(0);
        c.end();
        c.end();
      });
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(1));
        c.localSet(BR);
        this.bytesLenI32(c, (x) => x.localGet(BR));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(0);
        this.boxSureNum(c, (x) => {
          x.localGet(BR);
          x.localGet(I);
          x.f64ConvertI32U();
          x.call(this.deps.bytesGet());
        });
        c.call(push);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      });
      // Unconstructible on this tier (the header): no guess at them.
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => this.handleFence(c, "spreading"));
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      this.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.OBJ, DK.FUNC, DK.PROMISE], () => {
        c.localGet(3);
        c.ifVoid();
        c.localGet(1);
        c.call(this.iterFail());
        c.else_();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.throwTypeError(c, (x) => {
          x.localGet(2);
          this.deps.lit(x, " is not iterable (cannot read property ");
          x.call(this.deps.concat());
          x.localGet(K);
          x.i32Const(DK.UNDEF);
          x.i32Eq();
          x.ifResult(this.deps.strRef());
          this.deps.lit(x, "undefined)");
          x.else_();
          this.deps.lit(x, "null)");
          x.end();
          x.call(this.deps.concat());
        });
        c.else_();
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Spread syntax requires ...iterable[Symbol.iterator] to be a function"));
        c.end();
        c.end();
      });
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32, this.arrRef(), I32, I32, this.deps.strRef(), this.deps.strRef(), I32, this.deps.bytesRefU8(),
          ...(this.iterCursorsLive ? [this.dynRef()] : []),
        ],
        c.bytes(),
      );
    });
  },

  /** %w.dyn.assignAll(target, pack) → target — variadic Object.assign
   * over the already-flattened source pack (INC-27 U5; C's
   * scr_dyn_assign_all): a nullish TARGET throws ToObject's TypeError
   * before any source is looked at, then each source copies through
   * `assign` left to right, and the TARGET itself answers (identity). A
   * plain object or an array (GH #214 H2 review: `assign`'s ARR arm,
   * nullish sources skipped) is a target; any other — a scalar, bytes, a
   * function — refuses by name: `assign` would answer a scalar unwrapped
   * where Node wraps it (board #193 keeps that answer for the
   * two-argument form). The libCall is may-throw, so the refusal is a
   * catchable Error at its site. Null with the error in the cell. */
  assignAll(): number {
    return this.cached("assignAll", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const A = 3;
      const N = 4;
      const I = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.pushToObjectFail(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "Object.assign onto a target that is neither a plain object nor an array is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(1));
      c.localSet(A);
      this.arrLen(c, (x) => x.localGet(A));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      this.arrOwn(c, (x) => x.localGet(A), (x) => x.localGet(I), "arg");
      c.call(this.assign());
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [I32, this.arrRef(), I32, I32], c.bytes());
    });
  },

  /** %w.dyn.kindName(d) → the noun a check failure reports, verbatim from
   * `scr_dyn_kind_name`. A NULL box is "undefined" — C's missing-object-
   * member case, which reaches this the same way. */
  kindName(): number {
    return this.cached("kindName", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined"); // a missing object member
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => this.deps.lit(c, "bigint"));
      this.symArm(c, K, () => this.deps.lit(c, "symbol"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.BOOL], () => this.deps.lit(c, "boolean"));
      this.arm(c, K, [DK.NUM], () => this.deps.lit(c, "number"));
      this.arm(c, K, [DK.STR], () => this.deps.lit(c, "string"));
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "array"));
      this.arm(c, K, [DK.OBJ], () => this.deps.lit(c, "object"));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      // This function's OWN consumer (keySet's "Cannot create property
      // 'x' on Y" fallthrough — a divergence to begin with, S016's
      // precedent: Node never throws there for a real Buffer OR a plain
      // Uint8Array, so there is nothing in Node to check either flavor's
      // wording against) still needs the RIGHT noun, not just A noun —
      // Node's broader convention of naming values by their EXACT
      // constructor (measured elsewhere: `Buffer.compare(a, new
      // Uint32Array(1))` → "...Received an instance of Uint32Array", a
      // DIFFERENT message family kindName does not feed today — board
      // #26) is what justifies making the flag decide "Buffer" vs
      // "Uint8Array" here too, not a fixed literal.
      this.arm(c, K, [DK.BYTES], () => {
        // Item 10: a DataView that entered as one (dyn-typed-ctor.ts).
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refTest(dataViewPayloadT(this));
        c.ifVoid();
        this.deps.lit(c, "DataView");
        c.return_();
        c.end();
        this.bytesPayload(c, (x) => x.localGet(0));
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "Buffer");
        c.else_();
        this.deps.lit(c, "Uint8Array");
        c.end();
      });
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "Promise"));
      // Item 10: a dynamic typed array is named by its constructor (a
      // failed exit's "got Uint32Array").
      this.typedArm(c, 0, K, () => emitTypedNameReturn(c, this, (x, s) => this.deps.lit(x, s)));
      this.arm(c, K, [DK.JSVAL], () => this.deps.lit(c, "an island value"));
      // HANDLE alone is left: C answers the handle's runtime class name
      // ("got IncomingMessage"), a registry lookup with no producer on
      // this tier. INC-29 U1: a node:net handle names its class.
      if (this.deps.handle !== undefined) {
        this.handleClassName(c, () => c.localGet(0), "");
      } else {
        c.unreachable();
      }
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    spreadPush: (typeof dynSpreadPart)["spreadPush"];
    assignAll: (typeof dynSpreadPart)["assignAll"];
    kindName: (typeof dynSpreadPart)["kindName"];
  }
}
