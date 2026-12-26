/* ObjModel part: Function.prototype.bind (bindFn) on a dynamic
 * function, its closure type and its argument concatenation.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../dynb/layout.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { EQ_HEAP } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omBindPart = {
  /** %w.om.concatArgs(a, b) → a fresh vector of a's elements then b's. */
  concatArgs(): number {
    return this.fn("concatArgs", [this.d.arrRef(), this.d.arrRef()], [this.d.arrRef()], [this.d.arrRef(), I32], (c) => {
      const V = 2;
      const I = 3;
      this.d.pushNewArr(c);
      c.localSet(V);
      for (const src of [0, 1]) {
        this.forI(c, I, (x) => this.d.arrLen(x, (y) => y.localGet(src)), () => {
          c.localGet(V);
          this.d.arrOwn(c, (x) => x.localGet(src), (x) => x.localGet(I), "arg");
          c.call(this.k.deps.arrPush());
        });
      }
      c.localGet(V);
    });
  },

  boundT(): number {
    this.boundType ??= this.k.mb.openStructType("om:bound", [
      { storage: this.d.dynRef(), mutable: false },
      { storage: this.d.dynRef(), mutable: false },
      { storage: this.d.arrRef(), mutable: false },
    ]);
    return this.boundType;
  },

  /** %w.om.bindFn(F, thisArg, boundArgs vec) → `F.bind(thisArg, ...args)`:
   * a FUNC whose calls run F with `this` = thisArg and the bound
   * arguments first; its name is "bound " + F's, its length F's less the
   * bound count. */
  bindFn(): number {
    const dynT = this.d.dynT();
    const fnT = this.d.fnT();
    const B = this.boundT();
    const thunk = this.fn("boundThunk", [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, this.d.arrRef()], [this.d.dynRef()], [{ kind: "ref", nullable: true, typeIndex: B }, this.d.arrRef(), I32, this.d.dynRef()], (c) => {
      const BC = 2;
      const V = 3;
      const I = 4;
      const R = 5;
      c.localGet(0);
      c.refCast(B);
      c.localSet(BC);
      this.d.pushNewArr(c);
      c.localSet(V);
      this.forI(c, I, (x) => this.d.arrLen(x, (y) => { y.localGet(BC); y.structGet(B, 2); }), () => {
        c.localGet(V);
        this.d.arrOwn(c, (x) => { x.localGet(BC); x.structGet(B, 2); }, (x) => x.localGet(I), "bound");
        c.call(this.k.deps.arrPush());
      });
      this.forI(c, I, (x) => this.d.arrLen(x, (y) => y.localGet(1)), () => {
        c.localGet(V);
        this.d.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
        c.call(this.k.deps.arrPush());
      });
      c.localGet(BC);
      c.structGet(B, 1);
      c.call(this.d.thisPush());
      c.localGet(BC);
      c.structGet(B, 0);
      c.localGet(V);
      this.d.deps.handsOnArgs?.(c, 1, V);
      this.lit(c, "bound function");
      c.call(this.d.callFn());
      c.localSet(R);
      c.call(this.d.thisPop());
      c.localGet(R);
    });
    this.k.mb.declareFuncRef(thunk);
    return this.fn("bindFn", [this.d.dynRef(), this.d.dynRef(), this.d.arrRef()], [this.d.dynRef()], [I32, this.strRef(), this.d.dynRef(), F64], (c) => {
      const AR = 3;
      const NM = 4;
      const P = 5;
      const D = 6;
      // Node's Function.prototype.bind reads the target's properties, so a
      // redefined `length` / `name` (its table, ahead of the box's own
      // slots) is what the bound function reports. L: a number length
      // gives max(0, ToIntegerOrInfinity(len) - argCount), anything else 0.
      c.localGet(0);
      this.lit(c, "length");
      c.i32Const(0);
      c.call(this.d.keyGet());
      c.localTee(P);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifResult(F64);
      c.localGet(P);
      c.structGet(dynT, DYN_NUM);
      c.else_();
      c.f64Const(0);
      c.end();
      c.end();
      c.localSet(D);
      // +Infinity is Node's bound length too; the box's length slot is an
      // i32, so that (and a length past it) stops by name.
      c.localGet(D);
      c.f64Const(2147483647);
      c.f64Gt();
      c.ifVoid();
      this.k.deps.fence(c, (x) => this.lit(x, "binding a function whose 'length' is above 2147483647 (Infinity included) is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // ToIntegerOrInfinity (NaN -> 0, -Infinity -> 0 after the max below)
      c.localGet(D);
      c.localGet(D);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(D);
      c.f64Trunc();
      c.end();
      this.d.arrLen(c, (x) => x.localGet(2));
      c.f64ConvertI32S();
      c.f64Sub();
      c.localTee(D);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(D);
      c.i32TruncSatF64S();
      c.end();
      c.localSet(AR);
      // name: Get(target, "name"); a non-string answers "".
      this.lit(c, "bound ");
      c.localGet(0);
      this.lit(c, "name");
      c.i32Const(0);
      c.call(this.d.keyGet());
      c.localTee(P);
      c.refIsNull();
      c.ifResult(this.strRef());
      this.lit(c, "");
      c.else_();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifResult(this.strRef());
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.k.deps.strType());
      c.else_();
      this.lit(c, "");
      c.end();
      c.end();
      this.concat(c);
      c.localSet(NM);
      this.d.boxFunc(c, (x) => {
        x.localGet(0);
        x.localGet(1);
        x.localGet(2);
        x.structNew(B);
        x.refFunc(thunk);
        x.i32Const(-5);
        x.localGet(NM);
        x.localGet(AR);
        x.refNull(this.k.deps.strType());
        x.i32Const(2);
        x.structNew(fnT);
      });
      void dynT;
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    concatArgs: (typeof omBindPart)["concatArgs"];
    boundT: (typeof omBindPart)["boundT"];
    bindFn: (typeof omBindPart)["bindFn"];
  }
}
