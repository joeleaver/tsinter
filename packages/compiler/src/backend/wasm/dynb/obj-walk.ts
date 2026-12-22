/* DynBuilder part: objWalk: the ordered walk over an object's members.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitArrPresent } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, FN_CLOS } from "./layout.js";
import { shownGuard } from "./builtin-ctor-keys.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynObjWalkPart = {
  objWalk(): number {
    return this.cached("objWalk", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const MODE = 1; // the walk selector, parameter 1
      const K = 2;
      const OUT = 3;
      const O = 4;
      const N = 5;
      const I = 6;
      const E = 7;
      const PAIR = 8;
      const BEST = 9;
      const BESTV = 10;
      const LAST = 11;
      const IV = 12;
      const A = 13;
      const S = 14;
      const CP = 15;
      const AB = 16;
      const FP = 17;
      const CELL = 18; // unit A2, only where accessors are live
      this.globalReflectGuard(c, (x) => x.localGet(0));
      const SYMS = this.accessorsLive ? 19 : 18;
      const XT = SYMS + (this.symLive ? 1 : 0); // view-extras.ts' table
      if (this.symLive) {
        // mode bit 8: the symbol-keyed entries too, after the string keys
        c.localGet(MODE);
        c.i32Const(8);
        c.i32And();
        c.localSet(SYMS);
        c.localGet(MODE);
        c.i32Const(7);
        c.i32And();
        c.localSet(MODE);
      }
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "walking the keys of");
      this.symFence(c, K, "walking the keys of");
      this.typedArm(c, 0, K, () => this.typedFence(c, "walking the keys of", (x) => x.refNull(dynT))); // Unit I
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.pushToObjectFail(c);
        c.refNull(dynT);
      });
      // The ENGINE walks its own object in C. Neither JSVAL nor HANDLE is
      // constructible here.
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "walking the keys");
          c.refNull(dynT);
        });
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.JSVAL, DK.HANDLE], () => this.unmodeledKindFence(c, [DK.JSVAL, DK.HANDLE]));
      }
      this.pushNewArr(c);
      c.localSet(OUT);
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.localSet(O);
        this.walkOrderedEntries(c, O, N, I, E, BEST, BESTV, LAST, IV, MODE, OUT, PAIR, { recv: 0, tmp: CELL }, this.symLive ? SYMS : undefined);
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // P4, SITE C: enumTable entries ONLY (get-shaped surfaces read both
      // tables; LIST-shaped surfaces — this one — read enum only, H-4's
      // ruling). No table (defineProps never called on this function) ->
      // the empty array OUT already holds. SAME ordered walk the OBJ arm
      // just ran, pointed at the enum table's own payload.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(0);
        c.call(shownGuard(this));
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsFind());
        c.localTee(FP);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localSet(O);
        this.walkOrderedEntries(c, O, N, I, E, BEST, BESTV, LAST, IV, MODE, OUT, PAIR, undefined, this.symLive ? SYMS : undefined);
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      this.arm(c, K, [DK.ARR], () => {
        this.arrPayload(c, (x) => x.localGet(0));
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
        emitArrPresent(this, c, (x) => x.localGet(A), (x) => x.localGet(I)); // a hole is no own key
        c.ifVoid();
        this.walkPush(c, MODE, OUT, PAIR, (x) => {
          x.localGet(I);
          x.f64ConvertI32U();
          x.call(this.deps.f64ToStr());
        }, (x) => this.arrGet(x, (y) => y.localGet(A), (y) => y.localGet(I)));
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        if (this.viewExtrasOn()) {
          // an array-extending interface's named members, after the
          // indices (view-extras.ts)
          this.viewExtras(c, (x) => x.localGet(0));
          c.localTee(XT);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(XT));
          c.localSet(O);
          this.walkOrderedEntries(c, O, N, I, E, BEST, BESTV, LAST, IV, MODE, OUT, PAIR, undefined, this.symLive ? SYMS : undefined);
          c.end();
        }
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // BYTES lists its byte indices, ARR's arm with the element source
      // swapped — own keys are numeric indices ONLY (measured:
      // `Object.getOwnPropertyNames(new Uint8Array(n))` never includes
      // "length", unlike arrays/strings — hasOwn's arm has the same
      // measurement).
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(0));
        c.localSet(AB);
        this.bytesLenI32(c, (x) => x.localGet(AB));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.walkPush(
          c,
          MODE,
          OUT,
          PAIR,
          (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
            x.call(this.deps.f64ToStr());
          },
          (x) => {
            this.boxSureNum(x, (y) => {
              y.localGet(AB);
              y.localGet(I);
              y.f64ConvertI32U();
              y.call(this.deps.bytesGet());
            });
          },
        );
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localTee(S);
        c.arrayLen();
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        // One code UNIT as its own string — keyGet's "abc"[1].
        c.i32Const(1);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(CP);
        c.localGet(CP);
        c.i32Const(0);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.arraySet(this.deps.strType());
        this.walkPush(
          c,
          MODE,
          OUT,
          PAIR,
          (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
            x.call(this.deps.f64ToStr());
          },
          (x) => this.boxStr(x, (y) => y.localGet(CP)),
        );
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // NUM, BOOL, PROMISE: no own enumerable string keys. FUNC has its
      // OWN arm above now (P4) — the empty array here is only for the
      // truly key-less kinds.
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(
        idx,
        [
          I32,
          this.arrRef(),
          this.objRef(),
          I32,
          I32,
          this.entryRef(),
          this.arrRef(),
          I32,
          F64,
          F64,
          F64,
          this.arrRef(),
          this.deps.strRef(),
          this.deps.strRef(),
          this.deps.bytesRefU8(),
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=17 */,
          ...(this.accessorsLive ? [this.dynRef() /* CELL=18 */] : []),
          ...(this.symLive ? [I32 /* SYMS */] : []),
          ...(this.viewExtrasOn() ? [this.dynRef() /* XT */] : []),
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    objWalk: (typeof dynObjWalkPart)["objWalk"];
  }
}
