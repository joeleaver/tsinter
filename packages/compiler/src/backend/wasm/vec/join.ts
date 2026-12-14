/* VecBuilder part: join, and a string[]'s flat buffer of strings and
 * back (flatBuf, fromFlatBuf).
 *
 * Installed on VecBuilder.prototype by installPart (arrays.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { emitFlat } from "../stringsb/flat.js";
import { MAX_STRING_LENGTH } from "../ropesb/layout.js";
import { UNDEF_BOOL, UNDEF_F64_BITS } from "../undef.js";
import { LEN, BUF } from "./layout.js";
import type { VecBuilder, VecInfo } from "../arrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const vecJoinPart = {
  /** %w.vec.flatBuf:<key> — (vec) → a fresh `(array (mut (ref null
   * $chars)))` the size of a string[]'s buffer, every slot flattened
   * (deps.flat; an absent slot stays null). The crossing for helpers that
   * take a string array's raw buffer (http's header lists): their own
   * flat string array, never the vector's string-VALUE buffer. A COPY:
   * sound because every such consumer only reads it (http.ts
   * resWriteHeadNV/resWriteHeadPairs/writeHeadOdd/clientRequestNew read
   * names and values with array.get, never array.set), and the copy is
   * never handed back to user code. */
  flatBuf(v: VecInfo): number {
    return this.cached(`${v.key}:flatBuf`, () => {
      const strRefT = this.deps.strRef();
      const flatT = this.mb.arrayType(strRefT, true);
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v)], [{ kind: "ref", nullable: true, typeIndex: flatT }]),
        `%w.vec.flatBuf:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const B = 1;
      const N = 2;
      const I = 3;
      const OUT = 4;
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localTee(B);
      c.arrayLen();
      c.localTee(N);
      c.arrayNewDefault(flatT);
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(I);
      c.localGet(B);
      c.localGet(I);
      c.arrayGet(v.bufType);
      this.deps.flat(c);
      c.arraySet(flatT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      this.mb.setBody(idx, [this.nullableBuf(v), I32, I32, { kind: "ref", nullable: true, typeIndex: flatT }], c.bytes());
      return idx;
    });
  },

  /** %w.vec.fromFlatBuf:<key> — (flat string array) → a string[] of
   * exactly its elements: flatBuf's inverse, for helpers that build their
   * own `(array (mut (ref null $chars)))` (http's raw header lists). A
   * flat string IS a string value, so this is one array.copy into a
   * value buffer. */
  fromFlatBuf(v: VecInfo): number {
    return this.cached(`${v.key}:fromFlatBuf`, () => {
      const flatT = this.mb.arrayType(this.deps.strRef(), true);
      const idx = this.mb.declareFunc(
        this.mb.funcType([{ kind: "ref", nullable: true, typeIndex: flatT }], [this.vecRef(v)]),
        `%w.vec.fromFlatBuf:${v.key}`,
      );
      const c = new Code();
      const SRC = 0;
      const N = 1;
      const B = 2;
      c.localGet(SRC);
      c.arrayLen();
      c.localTee(N);
      c.arrayNewDefault(v.bufType);
      c.localTee(B);
      c.i32Const(0);
      c.localGet(SRC);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(v.bufType, flatT);
      c.localGet(N);
      c.localGet(B);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.join — (vec, sep) → str. Scalar/string elements format
   * inline; a "ref" elemKind element (INC-27 U2: a union of
   * {number,string,boolean}∪{null,undefined} arms, the front end's own
   * join element fence (lowering/containers/array-method.ts) —
   * a record/class/nested-array/function element is refused at the
   * front end before it ever reaches here) formats via `refJoinToStr`,
   * the caller's per-arm ToString helper index (unions.ts's
   * toStrForJoin) — arrays.ts stays element-representation-agnostic and
   * never itself inspects a union's arm list. A "ref" elemKind array
   * reaching here with `refJoinToStr` still null is an emitter bug (the
   * refusal belongs at the call site, before this helper is even
   * requested). CACHE KEY: `vecKeyFor`'s `v.key` is deliberately ONE
   * shared "vec(union)" key for EVERY union-element array (every union
   * value is a ref to the same base struct — vecKeyFor's own documented
   * reason), so `${v.key}:join` alone would collide TWO DIFFERENT
   * unions' join calls onto the SAME cached function (measured:
   * `(string|undefined)[]` and `(number|string|null)[]` join
   * calls in one module shared one cached `%w.vec.join:vec(union)` and
   * the SECOND union's runtime tag hit the FIRST union's arm casts —
   * "illegal cast"). `refJoinToStr` is called EAGERLY (outside the
   * lazy `cached` builder) so its own already-interned helper INDEX can
   * fold into the join helper's cache key — never re-deriving a
   * "structural union identity" arrays.ts has no business knowing. */
  join(v: VecInfo, strRefT: ValType, refJoinToStr: (() => number) | null = null): number {
    const refIdx = refJoinToStr === null ? null : refJoinToStr();
    return this.cached(`${v.key}:join:${refIdx ?? "-"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), strRefT], [strRefT]),
        `%w.vec.join:${v.key}`,
      );
      // Board #291: measure, then copy ONCE. The old body accumulated
      // with %w.concat per element — every step copied everything built
      // so far, O(total * count), which made a global regex replace (its
      // result is a join of the pieces) quadratic. Pass 1 formats each
      // element (a string element is read as is; any other kind is
      // formatted once into PARTS so pass 2 never formats twice) and sums
      // the lengths; pass 2 copies separator and parts into one fresh
      // array. Element order, the formatter calls and the absent-slot
      // trap are unchanged.
      const strType = (strRefT as { typeIndex: number }).typeIndex;
      const partsType = this.mb.arrayType(strRefT, true);
      const partsRefT: ValType = { kind: "ref", nullable: true, typeIndex: partsType };
      const c = new Code();
      const V = 0;
      const SEP = 1;
      const L = 2; // i32
      const I = 3; // i32
      const TOT = 4; // i32
      const POS = 5; // i32
      const S = 6; // str
      const DEST = 7; // str
      const PARTS = 8; // parts (non-string elements only)
      const S0 = 9; // f64 (unit U scratch)
      const B0 = 10; // i32 (unit U scratch)
      const EQ = 11; // the element value (unit U scratch)
      const stringElems = v.elemKind === "string";
      const views = stringElems ? this.deps.strViews : undefined;
      const undef = this.deps.undefSlots === true;
      /** Unit U: an undefined string element (null) joins as "". */
      const emptyIfUndef = (): void => {
        if (!undef || !stringElems) return;
        c.localTee(EQ);
        c.refIsNull();
        c.ifResult(v.elemVal);
        this.deps.lit(c, "");
        c.else_();
        c.localGet(EQ);
        c.end();
      };
      /** A string element's VALUE (views: measured and copied in place). */
      const elemValue = (): void => {
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.localGet(I);
        this.emitElemRead(c, v);
        emptyIfUndef();
      };
      const pushElem = (): void => {
        if (stringElems) {
          c.localGet(V);
          c.structGet(v.struct, BUF);
          c.localGet(I);
          this.emitElemRead(c, v);
          emptyIfUndef();
          emitFlat(c, strType);
        } else {
          c.localGet(PARTS);
          c.localGet(I);
          c.arrayGet(partsType);
        }
      };
      const forEach = (body: () => void): void => {
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(L);
        c.i32GeS();
        c.brIf(1);
        body();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      };
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      if (!stringElems) {
        c.localGet(L);
        c.arrayNewDefault(partsType);
        c.localSet(PARTS);
      }
      // A result past V8's String::kMaxLength is Node's RangeError: a trap
      // here (S008), checked in f64 so no i32 sum can wrap first.
      const tooLong = (): void => {
        c.f64Const(MAX_STRING_LENGTH);
        c.f64Gt();
        c.ifVoid();
        c.unreachable();
        c.end();
      };
      c.localGet(L);
      c.i32Const(1);
      c.i32Sub();
      c.f64ConvertI32S();
      c.localGet(SEP);
      c.arrayLen();
      c.f64ConvertI32S();
      c.f64Mul();
      tooLong();
      // separators: (L - 1) * |sep| when L > 0
      c.localGet(L);
      c.ifResult(I32);
      c.localGet(L);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(SEP);
      c.arrayLen();
      c.i32Mul();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(TOT);
      forEach(() => {
        if (views !== undefined) {
          elemValue();
          c.call(views.len());
        } else if (stringElems) {
          pushElem();
          c.arrayLen();
        } else {
          c.localGet(V);
          c.structGet(v.struct, BUF);
          c.localGet(I);
          this.emitElemRead(c, v);
          switch (v.elemKind) {
            case "f64":
              if (undef) {
                // Unit U: an undefined element joins as "".
                c.localTee(S0);
                c.i64ReinterpretF64();
                c.i64Const(UNDEF_F64_BITS);
                c.i64Eq();
                c.ifResult(strRefT);
                this.deps.lit(c, "");
                c.else_();
                c.localGet(S0);
                c.call(this.deps.f64ToStr());
                c.end();
                break;
              }
              c.call(this.deps.f64ToStr());
              break;
            case "bool":
              if (undef) {
                // Unit U: 2 is undefined, joined as "".
                c.localTee(B0);
                c.i32Const(UNDEF_BOOL);
                c.i32Eq();
                c.ifResult(strRefT);
                this.deps.lit(c, "");
                c.else_();
                c.localGet(B0);
                c.ifResult(strRefT);
                this.deps.lit(c, "true");
                c.else_();
                this.deps.lit(c, "false");
                c.end();
                c.end();
                break;
              }
              c.ifResult(strRefT);
              this.deps.lit(c, "true");
              c.else_();
              this.deps.lit(c, "false");
              c.end();
              break;
            case "ref":
              if (refIdx === null) throw new Error("join over ref elements needs refJoinToStr (emitter bug)");
              c.call(refIdx);
              break;
          }
          c.localSet(S);
          c.localGet(PARTS);
          c.localGet(I);
          c.localGet(S);
          c.arraySet(partsType);
          c.localGet(S);
          c.arrayLen();
        }
        c.localGet(TOT);
        c.i32Add();
        c.localTee(TOT);
        c.f64ConvertI32U();
        tooLong();
      });
      c.localGet(TOT);
      c.arrayNewDefault(strType);
      c.localSet(DEST);
      c.i32Const(0);
      c.localSet(POS);
      forEach(() => {
        c.localGet(I);
        c.ifVoid();
        c.localGet(DEST);
        c.localGet(POS);
        c.localGet(SEP);
        c.i32Const(0);
        c.localGet(SEP);
        c.arrayLen();
        c.arrayCopy(strType, strType);
        c.localGet(POS);
        c.localGet(SEP);
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
        c.end();
        if (views !== undefined) {
          c.localGet(DEST);
          c.localGet(POS);
          elemValue();
          c.call(views.copyInto());
          c.localGet(POS);
          c.i32Add();
          c.localSet(POS);
          return;
        }
        pushElem();
        c.localSet(S);
        c.localGet(DEST);
        c.localGet(POS);
        c.localGet(S);
        c.i32Const(0);
        c.localGet(S);
        c.arrayLen();
        c.arrayCopy(strType, strType);
        c.localGet(POS);
        c.localGet(S);
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
      });
      c.localGet(DEST);
      this.mb.setBody(idx, [I32, I32, I32, I32, strRefT, strRefT, partsRefT, F64, I32, v.elemVal], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<VecBuilder> & PartMethods;

declare module "../arrays.js" {
  interface VecBuilder {
    flatBuf: (typeof vecJoinPart)["flatBuf"];
    fromFlatBuf: (typeof vecJoinPart)["fromFlatBuf"];
    join: (typeof vecJoinPart)["join"];
  }
}
