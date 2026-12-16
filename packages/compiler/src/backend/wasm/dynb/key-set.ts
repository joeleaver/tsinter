/* DynBuilder part: keySetRaw: the keyed write %w.dyn.keySet.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitTypedKeySet } from "../dyn-typed.js";
import { arrGrow, arrTruncate } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { RE_F_LAST_INDEX } from "../regex-value.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, FN_CLOS } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynKeySetPart = {
  /** %w.dyn.keySet(d, k, v) — `d[k] = v`, `scr_dyn_key_set` ported. OBJ
   * writes through objPut (later duplicates win, the surviving entry
   * keeps its original key); an ARR takes CANONICAL INDEX writes, a write
   * past the end leaving holes as JS does (arrGrow, up to its limit,
   * SEMANTICS.md S152), and `length`. Every other
   * receiver THROWS Node's catchable TypeError — the nullish
   * "Cannot set properties of undefined (setting 'k')" and, for the rest,
   * strict mode's "Cannot create property 'k' on number '5'" (the
   * primitive kinds quote their own rendering after the kind word).
   *
   * SEMANTICS.md S016: a NON-INDEX key on a dyn array throws where Node
   * adds an expando (the ARR payload is a bare vector with no property
   * table beside it), and an index at or past 2^31 — where canonIdx bails
   * — throws where Node grows the array. Every OTHER receiver's refusal
   * is Node's own text. */
  keySetRaw(): number {
    return this.cached("keySet", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 3;
      const IDX = 4;
      const A = 5;
      const MSG = 6;
      const FP = 7;
      const LF = this.accessorsLive ? 9 : 8;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "assigning a member of");
      this.symFence(c, K, "assigning a member of");
      // Item 10: an index write stores into the shared `$bytes` (dyn-typed.ts).
      this.typedArm(c, 0, K, () => emitTypedKeySet({
        c, b: this, d: 0, key: 1, v: 2, ix: IDX, elemLocal: K,
        canonIdx: () => this.canonIdx(),
        bytesLen: () => this.deps.bytesLen(),
        toNumber: () => this.deps.jsToNumber(),
        f64ToStr: () => this.deps.f64ToStr(),
        strEq: () => this.deps.strEq(),
        lit: (x, s) => this.deps.lit(x, s),
        set: (elem) => this.deps.typed!.set(elem),
        fence: (what) => {
          this.typedFence(c, what, () => {});
          c.return_();
        },
      }));
      this.urlWriteFence(c, 0, K, () => {}); // Unit I
      this.tplWriteGuard(c);
      const SETM = 8;
      this.errProtoGuard(c, (x) => x.localGet(0), "assigning a member of");
      this.arm(c, K, [DK.OBJ], () => {
        if (this.regexLive) {
          // Unit F1: an island RegExp holds no own members (its readers —
          // the method ladder, inspect, the accessors — answer from the
          // compiled regex first), so a member write refuses by name —
          // except a number stored into lastIndex, the value's own field
          // (a RegExp shared into dynamic code is the typed value).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.ifVoid();
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.localGet(2);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.NUM);
          c.i32Eq();
          c.i32And();
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.refCast(this.objRegexT());
          c.structGet(this.objRegexT(), this.objPayloadSlot());
          c.refCast(this.deps.regex!.reType());
          c.localGet(2);
          c.structGet(dynT, DYN_NUM);
          c.structSet(this.deps.regex!.reType(), RE_F_LAST_INDEX);
          c.return_();
          c.end();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "assigning a member of an island RegExp (other than a number into lastIndex) is not supported yet"));
          c.return_();
          c.end();
        }
        if (this.objModelLive) {
          // Units U3 + U4: [[Set]] — attributes, setters, the chain.
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.call(this.om.set());
          c.return_();
        }
        if (this.accessorsLive) {
          // Unit A2: a write over a getter-only member — own or inherited
          // — throws in Node's strict code and is ignored in its sloppy
          // code; which one the writing code is cannot be told here, so
          // it refuses by name. (A plain inherited member is shadowed by
          // the own write below, as in Node.)
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.memberLookup());
          c.localTee(SETM);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(SETM);
          this.isAccessorCell(c);
          c.ifVoid();
          this.deps.fence(c, (x) => {
            this.deps.lit(x, "assigning to the getter-only property '");
            x.localGet(1);
            x.call(concat);
            this.deps.lit(x, "' of an island object is not supported yet");
            x.call(concat);
          });
          c.return_();
          c.end();
          c.end();
        }
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.localGet(2);
        // GH #137: through to the error when the object is its encoding.
        c.call(this.objPutW());
      });
      // An ARR takes index writes and FALLS THROUGH on any other key —
      // the one arm that is not a full dispatch, so `arm` cannot spell it.
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      // Past the end: the length grows to the index and the skipped slots
      // are holes, as in Node (arrGrow, GH #214 H2); at the end, an append.
      c.localGet(IDX);
      this.arrLen(c, (x) => x.localGet(A));
      c.i32GtU();
      c.ifVoid();
      c.localGet(A);
      c.localGet(IDX);
      c.f64ConvertI32U();
      c.f64Const(1);
      c.f64Add();
      c.call(arrGrow(this));
      c.end();
      c.localGet(IDX);
      this.arrLen(c, (x) => x.localGet(A));
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.localGet(2);
      c.call(this.deps.arrPush());
      c.return_();
      c.end();
      this.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(IDX),
        (x) => x.localGet(2),
      );
      c.return_();
      c.end();
      // `length` truncates, the vacated slots nulled, or grows, the new
      // slots holes (GH #214 H2) — Node's own answers both ways.
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      c.localGet(2);
      c.call(this.deps.jsToNumber());
      c.localTee(LF);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(LF);
      c.f64Const(4294967295);
      c.f64Le();
      c.i32And();
      c.localGet(LF);
      c.f64Trunc();
      c.localGet(LF);
      c.f64Eq();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Invalid array length"));
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      c.localGet(LF);
      this.arrLen(c, (x) => x.localGet(A));
      c.f64ConvertI32U();
      c.f64Gt();
      c.ifVoid();
      c.localGet(A);
      c.localGet(LF);
      c.call(arrGrow(this));
      c.return_();
      c.end();
      c.localGet(A);
      c.localGet(LF);
      c.i32TruncF64U();
      c.call(arrTruncate(this)); // the vacated slots nulled (GH #214 H1)
      c.return_();
      c.end();
      c.end();
      // BYTES takes index writes too, but UNLIKE ARR does not grow: a
      // canonical numeric index at or past the current length is a
      // SILENT NO-OP (measured: `u[10] = 5` on a length-3 Uint8Array
      // changes nothing, no throw, no growth — typed arrays are FIXED-
      // length, matching the spec's integer-indexed-exotic-object OOB
      // rule; JS arrays instead auto-grow, which is why ARR's arm above
      // pads with undefined and this one does not). A non-canonical key
      // (canonIdx < 0) falls through to the shared throw below, same as
      // ARR's own non-index fallthrough (S016's precedent: this tier's
      // bytes payload has no property table any more than the array
      // payload does, so a named expando write — which Node DOES allow
      // on a real typed array, measured: `u.foo = "x"` becomes a real
      // own property — cannot be represented here either).
      c.localGet(K);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(IDX);
      this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
      c.i32LtU();
      c.ifVoid();
      // The value must already be a NUM to coerce like a typed-array
      // element write — this tier has no general dyn ToNumber (idxArg's
      // own precedent, same file: "Node would ToNumber-coerce it and
      // this tier has no coercion"), so anything else is the SAME loud
      // runtime TypeError idxArg throws, not a silent wrong answer.
      c.localGet(2);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayloadBytes(c, (x) => x.localGet(0));
      c.localGet(IDX);
      c.f64ConvertI32U();
      c.localGet(2);
      c.structGet(dynT, DYN_NUM);
      c.call(this.deps.bytesSet());
      c.else_();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "non-number values on a dynamic bytes write are not supported yet"));
      c.end();
      c.return_();
      c.end();
      // Numeric but out of range: silent no-op, matching Node exactly.
      c.return_();
      c.end();
      c.end();
      // HANDLE routes to the tag's installed setters and JSVAL writes the
      // REAL engine object; neither is constructible here, and neither may
      // borrow the throw below (that would be a wrong answer, not a loud
      // one).
      if (this.deps.handle !== undefined) {
        const setter = this.deps.handle.keySet;
        if (setter !== undefined) {
          // INC-29 U2: the handle's own setters.
          this.arm(c, K, [DK.HANDLE], () => {
            c.localGet(0);
            c.localGet(1);
            c.localGet(2);
            c.call(setter());
          });
        } else {
          this.arm(c, K, [DK.HANDLE], () => this.handleFence(c, "setting a property"));
        }
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      // P4 / H-2: FUNC RETIRES S016's own write-throw — `f.x = 1` now
      // lands in the enum table (a PLAIN assignment is enumerable,
      // measured — the same table `Object.defineProperties({enumerable:
      // true})` writes to, so a later `defineProps` redefining the SAME
      // key sees and can overwrite this). ensure(), never find() — a
      // write is the ONE place this table is allowed to allocate lazily.
      this.arm(c, K, [DK.FUNC], () => {
        if (this.objModelLive) {
          c.localGet(1);
          this.deps.lit(c, "prototype");
          c.call(this.deps.strEq());
          c.ifVoid();
          c.localGet(0);
          c.call(this.om.fnPrototype());
          c.drop();
          c.end();
        }
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsEnsure());
        c.localSet(FP);
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localGet(1);
        c.localGet(2);
        c.call(this.objPut());
      });
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.lit(c, "Cannot set properties of ");
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, "undefined");
      c.else_();
      this.deps.lit(c, "null");
      c.end();
      c.call(concat);
      this.deps.lit(c, " (setting '");
      c.call(concat);
      c.localGet(1);
      this.keyText(c);
      c.call(concat);
      this.deps.lit(c, "')");
      c.call(concat);
      c.localSet(MSG);
      c.else_();
      this.deps.lit(c, "Cannot create property '");
      c.localGet(1);
      this.keyText(c);
      c.call(concat);
      this.deps.lit(c, "' on ");
      c.call(concat);
      c.localGet(0);
      c.call(this.kindName());
      c.call(concat);
      c.localSet(MSG);
      // V8 quotes the primitive's OWN rendering after the kind word —
      // "on number '5'", "on string 'abc'", "on boolean 'true'". Every
      // other kind stops at the kind word.
      this.arm(c, K, [DK.NUM, DK.STR, DK.BOOL], () => {
        c.localGet(MSG);
        this.deps.lit(c, " '");
        c.call(concat);
        c.localGet(K);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
        c.else_();
        c.localGet(K);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.else_();
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
        c.end();
        c.end();
        c.call(concat);
        this.deps.lit(c, "'");
        c.call(concat);
        c.localSet(MSG);
        // GH #86 review (SEMANTICS.md S016): a string's own members — an
        // in-range index and `length` — are READ-ONLY in V8, which says
        // so: "Cannot assign to read only property '<k>' of string '<s>'".
        c.localGet(K);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.ifVoid();
        c.localGet(1);
        this.deps.lit(c, "length");
        c.call(this.deps.strEq());
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.localGet(IDX);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.i32LtS();
        c.i32And();
        c.end();
        c.ifVoid();
        this.deps.lit(c, "Cannot assign to read only property '");
        c.localGet(1);
        this.keyText(c);
        c.call(concat);
        this.deps.lit(c, "' of string '");
        c.call(concat);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(concat);
        this.deps.lit(c, "'");
        c.call(concat);
        c.localSet(MSG);
        c.end();
        c.end();
        // `arm` closes with a `return`; the throw has to happen inside.
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      });
      c.end();
      // undefined/null: Node's own TypeError. Any other receiver reaching
      // here (an array's non-index key, a bytes/promise value) is one Node
      // writes to and this tree cannot store — GH #86 review (SEMANTICS.md
      // S016, S122): it ends the program at the named fence.
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.else_();
      this.deps.fence(c, (x) => {
        x.localGet(MSG);
        this.deps.lit(x, " (the checked-dynamic tree has no member slot for it — SEMANTICS.md S016)");
        x.call(concat);
      });
      c.end();
      this.mb.setBody(
        idx,
        [
          I32 /* K=3 */,
          I32 /* IDX=4 */,
          this.arrRef() /* A=5 */,
          this.deps.strRef() /* MSG=6 */,
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=7 */,
          ...(this.accessorsLive ? [this.dynRef() /* SETM=8 */] : []),
          F64 /* LF */,
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    keySetRaw: (typeof dynKeySetPart)["keySetRaw"];
  }
}
