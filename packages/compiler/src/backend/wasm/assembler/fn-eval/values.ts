/* Assembler part: the fn-eval walk's leaves: object rest, array
 * elements, defaults, sub-pattern binding, and the value, key and call
 * positions.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { I32 } from "../../module.js";
import type { FnEvalValue, FnEvalSub, FnEvalKey, FnEvalElem } from "./parser.js";
import type { FnEvalCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const fnEvalValuesPart = {
  /** `{...rest} = v` (or a trailing rest after other props): a fresh
   * object holding every OWN enumerable key of `srcLocal` NOT in
   * `consumedKeys` — `dyn.objWalk(v, KEYS)` is the SAME own-key
   * enumeration `Object.keys` uses (index keys first, then insertion
   * order), which is CopyDataProperties' own source-key order (the
   * spec algorithm real destructuring rest uses); this tier's `objPut`
   * preserves insertion order, so the rest object's OWN later
   * `Object.keys` answers the same order. The preceding prop loop
   * already proved `v` non-nullish (or this call is unreachable — a
   * throw already unwound), so `keyGet` below cannot itself throw. */
  emitFnEvalObjectRest(
    ctx: FnEvalCtx,
    sub: FnEvalSub,
    srcLocal: number,
    consumedKeys: number[],
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const restObj = this.wlocal(w, dyn.objRef());
    dyn.pushNewObj(c, false);
    c.localSet(restObj);
    const keysBoxed = this.wlocal(w, dynRef);
    c.localGet(srcLocal);
    c.i32Const(dyn.symLive ? 8 : 0); // objWalk mode 0: KEYS (symbol keys too: CopyDataProperties)
    c.call(dyn.objWalkUser());
    this.emitWalkerPending(c, dynRef);
    c.localSet(keysBoxed);
    const keysPayload = this.wlocal(w, dyn.arrRef());
    dyn.arrPayload(c, (x) => x.localGet(keysBoxed));
    c.localSet(keysPayload);
    const n = this.wlocal(w, I32);
    dyn.arrLen(c, (x) => x.localGet(keysPayload));
    c.localSet(n);
    const i = this.wlocal(w, I32);
    c.i32Const(0);
    c.localSet(i);
    const k = this.wlocal(w, this.strRef);
    const strEq = this.strEqHelper();
    c.block();
    c.loop();
    c.localGet(i);
    c.localGet(n);
    c.i32GeU();
    c.brIf(1);
    dyn.arrOwn(c, (x) => x.localGet(keysPayload), (x) => x.localGet(i), "keys");
    c.structGet(dyn.dynT(), DYN_REF);
    emitFlatCast(c, this.strType);
    c.localSet(k);
    if (consumedKeys.length === 0) {
      c.i32Const(0);
    } else {
      for (let ci = 0; ci < consumedKeys.length; ci++) {
        c.localGet(k);
        c.localGet(consumedKeys[ci]!);
        c.call(strEq);
        if (ci > 0) c.i32Or();
      }
    }
    c.ifVoid();
    // excluded — an already-consumed key, skip.
    c.else_();
    c.localGet(restObj);
    c.localGet(k);
    c.localGet(srcLocal);
    c.localGet(k);
    c.i32Const(0);
    c.call(dyn.keyGet());
    c.call(dyn.objPut());
    c.end();
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    dyn.boxObj(c, (x) => x.localGet(restObj));
    const restVal = this.wlocal(w, dynRef);
    c.localSet(restVal);
    return this.emitFnEvalBindSub(ctx, sub, restVal, loc);
  },

  /** `payload` is the RAW arr vector `dyn.iterN` already sized to
   * exactly `elems.length` — every index in range is safe to read
   * UNCHECKED (past-the-source-end slots are `iterN`'s own undefined
   * padding, holes just never get read at all). Never sees a `rest`
   * element — `emitFnEvalPattern` slices one off (JS's grammar: rest is
   * always last) before calling this. */
  emitFnEvalArrayElems(
    ctx: FnEvalCtx,
    elems: (FnEvalElem | null)[],
    payload: number,
    loc: SrcLoc | undefined,
  ): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    for (let i = 0; i < elems.length; i++) {
      const elem = elems[i];
      if (!elem) continue; // a hole (or an absent index): iterN already accounted for the slot, nothing binds
      const val = this.wlocal(w, dyn.dynRef());
      dyn.arrOwn(c, (x) => x.localGet(payload), (x) => x.i32Const(i), "built");
      c.localSet(val);
      if (!this.emitFnEvalApplyDefault(ctx, val, elem.default, loc)) return false;
      if (!this.emitFnEvalBindSub(ctx, elem.sub, val, loc)) return false;
    }
    return true;
  },

  /** `val === undefined` (STRICTLY — JS's default-value trigger, never a
   * general falsy test) evaluates `def` and overwrites `val`'s local. */
  emitFnEvalApplyDefault(ctx: FnEvalCtx, val: number, def: FnEvalValue | null, loc: SrcLoc | undefined): boolean {
    if (def === null) return true;
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    c.localGet(val);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    if (!this.emitFnEvalValue(ctx, def, loc)) return false;
    c.localSet(val);
    c.end();
    return true;
  },

  emitFnEvalBindSub(ctx: FnEvalCtx, sub: FnEvalSub, val: number, loc: SrcLoc | undefined): boolean {
    if (sub.kind === "temp") {
      ctx.w.c.localGet(val);
      ctx.w.c.localSet(ctx.tempLocals[sub.n]!);
      return true;
    }
    return this.emitFnEvalPattern(ctx, sub.pattern, val, loc);
  },

  /** Evaluates a `call` FnEvalValue — the grammar's own CallText rule
   * (`parseCallableAsValue`): the callee is ALWAYS a bare temp/extra
   * reference, never a nested call or a literal, so `emitFnEvalValue` on
   * it can only ever recurse into the "temp"/"extra" leaves (no risk of
   * an unbounded/refusing recursion here). Dispatches through
   * `dyn.callFn()` — the SAME call machinery gate 2's callFn jsOp uses —
   * leaving the raw dyn result on the stack (a default-VALUE caller
   * keeps it as-is; a computed-KEY caller ToString's it on top). The
   * `what` spelling is a placeholder, like callFn's jsOp arm: every
   * callee this grammar can produce is a compiler-synthesized extra
   * built to BE callable, so the not-a-function path is not expected to
   * be reachable by any measured corpus shape. */
  emitFnEvalCall(ctx: FnEvalCtx, callee: FnEvalValue, args: FnEvalValue[], loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    if (!this.emitFnEvalValue(ctx, callee, loc)) return false;
    const fn = this.wlocal(w, dynRef);
    c.localSet(fn);
    const argsVec = this.wlocal(w, dyn.arrRef());
    dyn.pushNewArr(c);
    c.localSet(argsVec);
    for (const a of args) {
      c.localGet(argsVec);
      if (!this.emitFnEvalValue(ctx, a, loc)) return false;
      c.call(dyn.arrPush());
    }
    c.localGet(fn);
    c.localGet(argsVec);
    this.pushStrLitInto(c, "value");
    c.call(dyn.callFn());
    this.emitWalkerPending(c, dynRef);
    return true;
  },

  /** Pushes ONE strRef for a Key position (an object pattern's computed
   * property name). `lit` keys never reach here (the object-pattern
   * walker keeps them on the proto-fence-dispatch path instead); `extra`
   * ToString's the captured value directly, `call` evaluates through
   * `emitFnEvalCall` first — both routes are ToPropertyKey exactly
   * (`dyn.toStr()` IS ToString, and this representation has no Symbol
   * kind for ToPropertyKey to special-case away from it). May throw (a
   * `call` key's callee dispatch). */
  emitFnEvalKeyString(ctx: FnEvalCtx, key: FnEvalKey & { kind: "extra" | "call" }, loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    if (key.kind === "extra") {
      c.localGet(ctx.extraLocals[key.n]!);
      c.call(dyn.toStr());
      return true;
    }
    if (!this.emitFnEvalCall(ctx, key.callee, key.args, loc)) return false;
    c.call(dyn.toStr());
    return true;
  },

  /** Pushes ONE dyn value for a Default/Key value-position leaf. Never
   * throws EXCEPT the `call` arm (a compiled-scope extra's own
   * dispatch — see `emitFnEvalCall`). */
  emitFnEvalValue(ctx: FnEvalCtx, v: FnEvalValue, loc: SrcLoc | undefined): boolean {
    const { w } = ctx;
    const c = w.c;
    const dyn = this.dyn;
    switch (v.kind) {
      case "num":
        dyn.boxSureNum(c, (x) => x.f64Const(v.value));
        return true;
      case "str":
        dyn.boxStr(c, (x) => this.pushStrLitInto(x, v.value));
        return true;
      case "bool":
        c.globalGet(dyn.boolGlobal(v.value));
        return true;
      case "null":
        c.globalGet(dyn.nullGlobal());
        return true;
      case "undefined":
        c.globalGet(dyn.undefinedGlobal());
        return true;
      case "temp":
        c.localGet(ctx.tempLocals[v.n]!);
        return true;
      case "extra":
        c.localGet(ctx.extraLocals[v.n]!);
        return true;
      case "arrayLit": {
        const a = this.wlocal(w, dyn.arrRef());
        dyn.pushNewArr(c);
        c.localSet(a);
        for (const item of v.items) {
          c.localGet(a);
          if (item === null) {
            // A hole in an array-literal DEFAULT: `[,]`'s absent slot
            // reads as `undefined` once boxed (this value is only ever
            // consumed through the SAME `arrGet` read path an ordinary
            // element uses, which cannot distinguish a hole from an
            // explicit undefined — JS itself only tells them apart via
            // `in`/enumeration, unreachable through this recognizer's
            // own consumers).
            c.globalGet(dyn.undefinedGlobal());
          } else if (!this.emitFnEvalValue(ctx, item, loc)) {
            return false;
          }
          c.call(dyn.arrPush());
        }
        dyn.boxArr(c, (x) => x.localGet(a));
        return true;
      }
      case "objectLit": {
        const o = this.wlocal(w, dyn.objRef());
        dyn.pushNewObj(c, false);
        c.localSet(o);
        for (const prop of v.props) {
          c.localGet(o);
          this.pushStrLitInto(c, prop.key);
          if (!this.emitFnEvalValue(ctx, prop.value, loc)) return false;
          c.call(dyn.objPut());
        }
        dyn.boxObj(c, (x) => x.localGet(o));
        return true;
      }
      case "call":
        return this.emitFnEvalCall(ctx, v.callee, v.args, loc);
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitFnEvalObjectRest: (typeof fnEvalValuesPart)["emitFnEvalObjectRest"];
    emitFnEvalArrayElems: (typeof fnEvalValuesPart)["emitFnEvalArrayElems"];
    emitFnEvalApplyDefault: (typeof fnEvalValuesPart)["emitFnEvalApplyDefault"];
    emitFnEvalBindSub: (typeof fnEvalValuesPart)["emitFnEvalBindSub"];
    emitFnEvalCall: (typeof fnEvalValuesPart)["emitFnEvalCall"];
    emitFnEvalKeyString: (typeof fnEvalValuesPart)["emitFnEvalKeyString"];
    emitFnEvalValue: (typeof fnEvalValuesPart)["emitFnEvalValue"];
  }
}
