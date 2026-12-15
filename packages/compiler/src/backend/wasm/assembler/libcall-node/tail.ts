/* Assembler part: unit H's small library tail. Its libCalls
 * (node:timers/promises' promisified pair, TextDecoder.decode,
 * Atomics.wait), the interned-helper definer, and the timers/promises
 * and Atomics.wait helpers.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { F64, type ValType } from "../../module.js";
import { EXC_OBJ, ANY_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallTailPart = {
  /* ── unit H: the small library tail ───────────────────────────────────
   * node:timers/promises' promisified pair, WHATWG TextDecoder.decode,
   * Atomics.wait's synchronous sleep, and the checked-dynamic Buffer
   * argument ladders (the former C runtime's validators, ported). */
  emitTailLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    const walkAll = (): void => {
      for (const a of e.args) this.walkExpr(a);
    };
    switch (e.fn) {
      case "text.decode":
        walkAll();
        code.call(this.bytesB.textDecodeHelper());
        return true;
      case "tp.setTimeout":
        walkAll();
        code.call(this.tpPromiseHelper(true));
        return true;
      case "tp.setImmediate":
        code.call(this.tpPromiseHelper(false));
        return true;
      case "atomics.wait":
        walkAll();
        code.call(this.atomicsWaitHelper());
        this.emitPendingCheck();
        return true;
      case "buffer.compareChk":
        walkAll();
        code.call(this.bufCompareChkHelper());
        this.emitPendingCheck();
        return true;
      case "bytes.equalsChk":
        walkAll();
        code.call(this.bytesEqualsChkHelper());
        this.emitPendingCheck();
        return true;
      case "bytes.compareChk":
        walkAll();
        code.call(this.bytesCompareChkHelper());
        this.emitPendingCheck();
        return true;
      case "buffer.newStringFail":
        walkAll();
        code.call(this.bufNewStringFailHelper());
        this.emitPendingCheck();
        return true;
      default:
        return false;
    }
  },

  /** Declare-then-build a unit-H helper, interned by name. */
  tailDef(
    name: string,
    params: ValType[],
    results: ValType[],
    build: (c: Code, local: (t: ValType) => number) => void,
  ): number {
    const hit = this.tailFns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.${name}`);
    this.tailFns.set(name, idx);
    const locals: ValType[] = [];
    const c = new Code();
    build(c, (t) => {
      locals.push(t);
      return params.length + locals.length - 1;
    });
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** `%w.tp.setTimeout(ms) -> promise` / `%w.tp.setImmediate() -> promise`
   * (scr_tp_set_timeout / scr_tp_set_immediate): a PENDING void promise a
   * one-shot timer (the statement-form arm — Node's delay coercion, id 0,
   * nothing can clear it) or the immediate queue fulfils. The armed timer
   * or immediate holds the loop open until it fires, as Node's does. The
   * closure only settles: the awaiting continuation's waiter carries its
   * own AsyncContextFrame (promises.ts), so nothing here is ALS-wrapped. */
  tpPromiseHelper(timeout: boolean): number {
    const name = timeout ? "tp.setTimeout" : "tp.setImmediate";
    return this.tailDef(name, timeout ? [F64] : [], [this.proms.promRef()], (c, local) => {
      const P = local(this.proms.promRef());
      const pair = this.closPairFor([], []);
      let env = this.tailFns.get("tp.env");
      if (env === undefined) {
        env = this.mb.subStructType(
          "%w.tp.env",
          [
            { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
            { storage: this.proms.promRef(), mutable: false },
          ],
          pair.clos,
        );
        this.tailFns.set("tp.env", env);
      }
      const envT = env;
      let run = this.tailFns.get("tp.resolve");
      if (run === undefined) {
        run = this.mb.declareFunc(pair.fn, "%w.tp.resolve");
        this.tailFns.set("tp.resolve", run);
        const x = new Code();
        x.localGet(0);
        x.refCast(envT);
        x.structGet(envT, 1);
        x.i32Const(EXC_OBJ); // kind: unread placeholder for a void payload
        x.f64Const(0);
        x.refNull(ANY_HEAP);
        x.i32Const(0);
        x.i32Const(1); // fulfilled
        x.call(this.proms.settle());
        this.mb.setBody(run, [], x.bytes());
        this.mb.declareFuncRef(run);
      }
      c.call(this.proms.mint());
      c.localSet(P);
      c.refFunc(run);
      c.localGet(P);
      c.structNew(envT);
      if (timeout) {
        c.localGet(0);
        c.call(this.timers.setTimeout());
      } else {
        c.call(this.timers.setImmediate());
        c.drop();
      }
      c.localGet(P);
    });
  },

  /** `%w.atomics.wait(arr, idx, expected, timeout) -> str`
   * (scr_atomics_wait, with the spec's checks Node runs): ToIndex(idx)
   * and the bounds check → Node's catchable RangeError "Invalid atomic
   * access index"; expected → ToInt32; timeout NaN → +Infinity, else
   * max(timeout, 0). A differing element answers "not-equal" at once;
   * otherwise nothing can ever notify (no threads), so the wait is the
   * host's `sleep` (abi.ts) and answers "timed-out" — "ok" is
   * unreachable. Throws through the cell (caller checks). Node's
   * TypeError for an unshared array cannot arise: the front end admits
   * only an array the source shows is SharedArrayBuffer-backed. */
  atomicsWaitHelper(): number {
    const bytesRef = this.bytesB.bytesRef();
    return this.tailDef("atomics.wait", [bytesRef, F64, F64, F64], [this.strRef], (c, local) => {
      const ARR = 0, IDX = 1, EXP = 2, TMO = 3;
      const I = local(F64);
      if (this.sleepFunc === null) throw new Error("wasm emitter bug: atomics.wait without the sleep import");
      // ToIntegerOrInfinity: NaN → 0, else truncate.
      c.localGet(IDX);
      c.localGet(IDX);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(IDX);
      c.f64Trunc();
      c.end();
      c.localSet(I);
      c.localGet(I);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(I);
      c.localGet(ARR);
      c.call(this.bytesB.length());
      c.f64Lt();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      this.emitSetCellError(c, "%RangeError", "RangeError", (x) => this.pushStrLitInto(x, "Invalid atomic access index"), null);
      c.refNull(this.strType);
      c.return_();
      c.end();
      c.localGet(ARR);
      c.localGet(I);
      c.call(this.bytesB.get("i32"));
      c.localGet(EXP);
      c.call(this.toInt32Helper());
      c.f64ConvertI32S();
      c.f64Ne();
      c.ifVoid();
      this.pushStrLitInto(c, "not-equal");
      c.return_();
      c.end();
      c.localGet(TMO);
      c.localGet(TMO);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(Infinity);
      c.else_();
      c.localGet(TMO);
      c.f64Const(0);
      c.f64Max();
      c.end();
      c.call(this.sleepFunc);
      this.pushStrLitInto(c, "timed-out");
    });
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitTailLibCall: (typeof libcallTailPart)["emitTailLibCall"];
    tailDef: (typeof libcallTailPart)["tailDef"];
    tpPromiseHelper: (typeof libcallTailPart)["tpPromiseHelper"];
    atomicsWaitHelper: (typeof libcallTailPart)["atomicsWaitHelper"];
  }
}
