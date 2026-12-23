/* DynBuilder part: views' keyed reads and writes, the write-back and
 * identity of a snapshot, and the view-aware method calls (walkers,
 * push, pop).
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitArrSlot } from "../dyn-array.js";
import { F64, I32, type ValType } from "../module.js";
import { DK, DYN_KIND, VIEW_LABEL } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynViewOpsPart = {
  /** %w.dyn.viewKeyGet(d, k) → `view[k]`: indices and `length` (arrays)
   * and own members (records) straight from the accessors; any other
   * key reads the snapshot (prototype members answer as for any array or
   * object). */
  viewKeyGet(): number {
    return this.cached("viewKeyGet", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const I = 2;
      const R = 3;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.call(this.viewGetK());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.ifVoid();
      c.localGet(R);
      c.return_();
      c.end();
      this.boxObj(c, (x) => {
        x.localGet(0);
        x.call(this.viewObjSnap());
      });
      c.localGet(1);
      c.i32Const(0);
      c.call(this.keyGetRaw());
      c.return_();
      c.end();
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      this.boxSureNum(c, (x) => {
        x.localGet(0);
        x.call(this.viewLen());
        x.f64ConvertI32U();
      });
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(I);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifResult(this.dynRef());
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.end();
      c.return_();
      c.end();
      if (this.viewExtrasOn()) {
        // an array-extending interface's named member (view-extras.ts)
        this.viewExtras(c, (x) => x.localGet(0));
        c.localTee(R);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(R);
        c.localGet(1);
        c.call(this.hasOwn());
        c.ifVoid();
        c.localGet(R);
        c.localGet(1);
        c.i32Const(0);
        c.call(this.keyGetRaw());
        c.return_();
        c.end();
        c.end();
      }
      this.boxArr(c, (x) => {
        x.localGet(0);
        x.call(this.viewArrSnap());
      });
      c.localGet(1);
      c.i32Const(0);
      c.call(this.keyGetRaw());
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.viewMemberNow(d, k) → what a fresh snapshot of record view `d`
   * would answer for `k`, a key it listed earlier: the own member, else
   * what a plain object inherits (an accessor cell stays a cell), else
   * undefined. Reads that one member alone, so a walk that reads every
   * member costs one listing, not one per member (GH #945). Null with an
   * exception pending. */
  viewMemberNow(): number {
    return this.cached("viewMemberNow", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const R = 2;
      if (this.viewInhLive) {
        // A prototype literal's method is not in a snapshot, and reading it
        // through the accessor stops by name (S161).
        c.localGet(0);
        c.localGet(1);
        c.call(this.viewInhHas());
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(this.viewOwnHas());
        c.i32Eqz();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(0);
      c.localGet(1);
      c.call(this.viewGetK());
      if (this.protoLinkLive) {
        // undefined: an own member holding it, or none, where the lookup
        // goes on to Object.prototype
        c.localTee(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.dynT());
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifVoid();
        this.pushNewObj(c, false);
        c.localGet(1);
        c.call(this.memberLookup());
        c.localTee(R);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(0);
        c.localGet(1);
        c.call(this.viewOwnHas());
        c.end();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.localSet(R);
        c.end();
        c.end();
        c.localGet(R);
      }
      this.mb.setBody(idx, this.protoLinkLive ? [this.dynRef()] : [], c.bytes());
    });
  },

  /** %w.dyn.viewKeySet(d, k, v): `view[k] = v`. Records: the accessor
   * (the declared-type check, the fixed-shape refusal). Arrays: an index
   * through the accessor, `length` truncating (growing refuses there), any
   * other key the fixed-shape TypeError. */
  viewKeySet(): number {
    return this.cached("viewKeySet", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const dynT = this.dynT();
      const concat = this.deps.concat();
      const c = new Code();
      const I = 3;
      const F = 4;
      const T = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.viewSetK());
      c.return_();
      c.end();
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      c.localGet(2);
      c.call(this.deps.jsToNumber());
      c.localTee(F);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(F);
      c.f64Const(4294967295);
      c.f64Le();
      c.i32And();
      c.localGet(F);
      c.f64Trunc();
      c.localGet(F);
      c.f64Eq();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Invalid array length"));
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(F);
      c.i32TruncF64U();
      c.call(this.viewTrunc());
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(0);
      c.localGet(I);
      c.localGet(2);
      c.call(this.viewSetI());
      c.return_();
      c.end();
      if (this.viewExtrasOn()) {
        // an array-extending interface's value: its table's [[Set]],
        // the table made first if need be (view-extras.ts)
        this.viewExtras(c, (x) => x.localGet(0), true);
        c.localTee(T);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.viewExtrasReadOnly(c, T, 1);
        c.localGet(T);
        c.localGet(1);
        c.localGet(2);
        c.call(this.keySetRaw());
        c.return_();
        c.end();
      }
      this.deps.fence(c, (x) => {
        this.deps.lit(x, "Cannot add property '");
        x.localGet(1);
        this.keyText(x);
        x.call(concat);
        this.deps.lit(x, "': ");
        x.call(concat);
        this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
        x.call(concat);
        this.deps.lit(x, " shared from typed code has a fixed shape (SEMANTICS.md S115)");
        x.call(concat);
      });
      this.mb.setBody(idx, [I32, F64, ...(this.viewExtrasOn() ? [this.dynRef()] : [])], c.bytes());
    });
  },

  /** %w.dyn.viewWriteBack(d, vec): store a snapshot an Array method
   * mutated back through the accessors, in index order (so growth is
   * append by append), then truncate to its length. */
  viewWriteBack(): number {
    return this.cached("viewWriteBack", [this.dynRef(), this.arrRef()], [], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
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
      c.localGet(I);
      this.arrMove(c, (x) => x.localGet(1), (x) => x.localGet(I));
      c.call(this.viewSetI());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifVoid();
      c.localGet(0);
      c.localGet(N);
      c.call(this.viewTrunc());
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** %w.dyn.viewSame(d, vec) → i32: does the view still hold exactly the
   * snapshot's elements (strict equality, views by token). */
  viewSame(): number {
    return this.cached("viewSame", [this.dynRef(), this.arrRef()], [I32], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
      c.localTee(N);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      emitArrSlot(this, c, (x) => x.localGet(1), (x) => x.localGet(I));
      c.call(this.strictEq());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** The view-aware front of a dispatch helper: `isView(param 0)` runs
   * `onView` (which returns), anything else forwards every parameter to
   * `raw` unchanged. */
  viewFront(
    name: string,
    params: ValType[],
    results: ValType[],
    locals: ValType[],
    raw: () => number,
    onView: (c: Code) => void,
  ): number {
    return this.cached(name, params, results, (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifVoid();
      onView(c);
      c.return_();
      c.end();
      params.forEach((_, i) => c.localGet(i));
      c.call(raw());
      this.mb.setBody(idx, locals, c.bytes());
    });
  },

  /** %w.dyn.viewWalk:<m>(d, args, what) — a callback-walking Array method
   * over an array VIEW, walked LIVE as Node walks it: the length is read
   * once, each step reads the element through the accessor at that
   * moment (so a write from the callback — through the view or straight
   * to the typed array — is seen exactly where Node sees it), the
   * forward methods skip indices the array no longer has (HasProperty),
   * find/findLast read them as undefined (Get), and the callback's third
   * argument is the view itself. */
  viewWalk(method: string): number {
    return this.cached(`viewWalk:${method}`, [this.dynRef(), this.arrRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const CB = 3;
      const N = 4;
      const I = 5;
      const X = 6;
      const R = 7;
      const OUT = 8;
      const rev = method === "findLast" || method === "findLastIndex";
      const getSemantics = method === "find" || method === "findIndex" || rev;
      c.localGet(1);
      c.call(this.cbGate());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
      c.localSet(CB);
      c.localGet(0);
      c.call(this.viewLen());
      c.localSet(N);
      if (method === "map" || method === "filter") {
        this.pushNewArr(c);
        c.localSet(OUT);
      }
      if (rev) {
        c.localGet(N);
        c.localSet(I);
      } else {
        c.i32Const(0);
        c.localSet(I);
      }
      c.block();
      c.loop();
      if (rev) {
        c.localGet(I);
        c.i32Eqz();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
      } else {
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
      }
      // The element now: present → the accessor; gone → skipped (forward
      // HasProperty methods) or undefined (Get methods).
      c.localGet(I);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifResult(I32);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.localSet(X);
      c.i32Const(1);
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.localSet(X);
      c.i32Const(getSemantics ? 1 : 0);
      c.end();
      c.ifVoid();
      c.localGet(CB);
      c.localGet(X);
      c.localGet(I);
      c.localGet(0);
      c.call(this.callCb());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      const truthyR = (): void => {
        c.localGet(R);
        c.call(this.truthy());
      };
      switch (method) {
        case "map":
          c.localGet(OUT);
          c.localGet(R);
          c.call(this.deps.arrPush());
          break;
        case "filter":
          truthyR();
          c.ifVoid();
          c.localGet(OUT);
          c.localGet(X);
          c.call(this.deps.arrPush());
          c.end();
          break;
        case "some":
          truthyR();
          c.ifVoid();
          c.globalGet(this.boolGlobal(true));
          c.return_();
          c.end();
          break;
        case "every":
          truthyR();
          c.i32Eqz();
          c.ifVoid();
          c.globalGet(this.boolGlobal(false));
          c.return_();
          c.end();
          break;
        case "find":
        case "findLast":
          truthyR();
          c.ifVoid();
          c.localGet(X);
          c.return_();
          c.end();
          break;
        case "findIndex":
        case "findLastIndex":
          truthyR();
          c.ifVoid();
          this.boxSureNum(c, (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          break;
        default:
          break;
      }
      c.end();
      if (!rev) {
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      }
      c.br(0);
      c.end();
      c.end();
      switch (method) {
        case "map":
        case "filter":
          this.boxArr(c, (x) => x.localGet(OUT));
          break;
        case "some":
          c.globalGet(this.boolGlobal(false));
          break;
        case "every":
          c.globalGet(this.boolGlobal(true));
          break;
        case "findIndex":
        case "findLastIndex":
          this.boxSureNum(c, (x) => x.f64Const(-1));
          break;
        default:
          c.globalGet(this.undefinedGlobal());
      }
      this.mb.setBody(idx, [this.dynRef(), I32, I32, this.dynRef(), this.dynRef(), this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.viewPush(d, args) — `push` on an array view: each argument
   * appended through the accessor (its element check), in order, in
   * place — linear, no snapshot. Answers the new length. */
  viewPush(): number {
    return this.cached("viewPush", [this.dynRef(), this.arrRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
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
      c.localGet(0);
      c.call(this.viewLen());
      this.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(this.viewSetI());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.boxSureNum(c, (x) => {
        x.localGet(0);
        x.call(this.viewLen());
        x.f64ConvertI32U();
      });
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** %w.dyn.viewPop(d) — `pop` on an array view, in place. */
  viewPop(): number {
    return this.cached("viewPop", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const N = 1;
      const X = 2;
      c.localGet(0);
      c.call(this.viewLen());
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.call(this.viewGetI());
      c.localSet(X);
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.call(this.viewTrunc());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.localGet(X);
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    viewKeyGet: (typeof dynViewOpsPart)["viewKeyGet"];
    viewMemberNow: (typeof dynViewOpsPart)["viewMemberNow"];
    viewKeySet: (typeof dynViewOpsPart)["viewKeySet"];
    viewWriteBack: (typeof dynViewOpsPart)["viewWriteBack"];
    viewSame: (typeof dynViewOpsPart)["viewSame"];
    viewFront: (typeof dynViewOpsPart)["viewFront"];
    viewWalk: (typeof dynViewOpsPart)["viewWalk"];
    viewPush: (typeof dynViewOpsPart)["viewPush"];
    viewPop: (typeof dynViewOpsPart)["viewPop"];
  }
}
