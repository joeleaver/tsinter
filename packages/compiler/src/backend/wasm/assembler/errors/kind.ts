/* Assembler part: what an error is. The S138 lossy-member classes, the
 * GH #191 error mirrors, GH #238's exact kind, and the %Error interval
 * test, at compile time and at run time.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { CI_PRE } from "../../classes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsKindPart = {
  /** SEMANTICS.md S138: the user Error classes, by vt preorder number,
   * whose own declaration or a user ancestor's gives instances OWN data the
   * dynamic error encoding drops (dynLossyMembers.data). */
  errDataPres(): readonly number[] {
    if (this.errDataPresMemo !== null) return this.errDataPresMemo;
    const out: number[] = [];
    for (const meta of this.classes.errorClasses()) {
      if (RUNTIME_ERROR_CLASSES.has(meta.def.name) || meta.def.errView === true) continue;
      for (let m: typeof meta | undefined = meta; m !== undefined && !RUNTIME_ERROR_CLASSES.has(m.def.name); m = m.def.base !== undefined ? this.classes.meta(m.def.base) : undefined) {
        if (m.def.dynLossyMembers?.data === true) {
          out.push(meta.pre);
          break;
        }
      }
    }
    this.errDataPresMemo = out;
    return out;
  },

  /** S138: per user Error class (vt preorder number), the prototype member
   * names its chain declares (dynLossyMembers.proto), for classes with any. */
  errProtoNames(): Map<number, readonly string[]> {
    if (this.errProtoMemo !== null) return this.errProtoMemo;
    const out = new Map<number, readonly string[]>();
    for (const meta of this.classes.errorClasses()) {
      if (RUNTIME_ERROR_CLASSES.has(meta.def.name) || meta.def.errView === true) continue;
      const names = new Set<string>();
      for (let m: typeof meta | undefined = meta; m !== undefined && !RUNTIME_ERROR_CLASSES.has(m.def.name); m = m.def.base !== undefined ? this.classes.meta(m.def.base) : undefined) {
        for (const n of m.def.dynLossyMembers?.proto ?? []) names.add(n);
      }
      if (names.size > 0) out.set(meta.pre, [...names]);
    }
    this.errProtoMemo = out;
    return out;
  },

  /** S138: the user Error classes (vt preorder) whose chain sets an own
   * `name` (dynLossyMembers.name). */
  errNamePres(): readonly number[] {
    if (this.errNamePresMemo !== null) return this.errNamePresMemo;
    const out: number[] = [];
    for (const meta of this.classes.errorClasses()) {
      if (RUNTIME_ERROR_CLASSES.has(meta.def.name) || meta.def.errView === true) continue;
      for (let m: typeof meta | undefined = meta; m !== undefined && !RUNTIME_ERROR_CLASSES.has(m.def.name); m = m.def.base !== undefined ? this.classes.meta(m.def.base) : undefined) {
        if (m.def.dynLossyMembers?.name === true) {
          out.push(meta.pre);
          break;
        }
      }
    }
    this.errNamePresMemo = out;
    return out;
  },

  /** Pushes i32: the error `pushErr` leaves is an instance (its exact
   * class, by the vt interval's preorder number) of an errDataPres class
   * (or, `name`, of an errNamePres class). */
  emitErrStopTest(c: Code, pushErr: (c: Code) => void, name = false): void {
    const errT = this.exc().errT;
    c.i32Const(0);
    for (const pre of name ? this.errNamePres() : this.errDataPres()) {
      pushErr(c);
      c.structGet(errT, 0);
      c.structGet(this.classes.ci(), CI_PRE);
      c.i32Const(pre);
      c.i32Eq();
      c.i32Or();
    }
  },

  /** GH #191: does a write of `field` on a `className` receiver change a
   * mirrored error's own member (errView classes; errT's name and message
   * are read live instead)? */
  errMirrorField(className: string, field: string): boolean {
    if (this.mod.errViews === undefined || field === "name" || field === "message") return false;
    return this.classes.meta(className)?.def.errView === true;
  },

  /** GH #191: calls one of the frontend's error-mirror helpers
   * (IrModule.errViews) — the uniform ABI's null closure, then the
   * arguments `pushArgs` leaves. */
  errViewCall(c: Code, op: "kind" | "get" | "set" | "keys", pushArgs: (c: Code) => void): void {
    const name = this.mod.errViews![op];
    const fn = this.funcByName.get(name);
    const idx = this.funcIndexByName.get(name);
    if (fn === undefined || idx === undefined) throw new Error(`emitter bug: the error-mirror helper ${name} is not emitted`);
    c.refNull(this.fnClosPair(fn).clos);
    pushArgs(c);
    c.call(idx);
  },

  /** `%w.err.exactKind(err) -> i32` (GH #238): 0 Error, 1 TypeError,
   * 2 RangeError, 3 SyntaxError when that is the error's EXACT class (the
   * class info's preorder number), else -1. */
  errExactKind(): number {
    if (this.errExactKindFn !== null) return this.errExactKindFn;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [I32]), "%w.err.exactKind");
    this.errExactKindFn = idx;
    const c = new Code();
    const PRE = 1;
    c.localGet(0);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.localSet(PRE);
    for (const [name, k] of [["%Error", 0], ["%TypeError", 1], ["%RangeError", 2], ["%SyntaxError", 3]] as const) {
      const meta = this.classes.meta(name);
      if (meta === undefined) continue;
      c.localGet(PRE);
      c.i32Const(meta.pre);
      c.i32Eq();
      c.ifVoid();
      if (name === "%Error") {
        // (review) a plain %Error the runtime built under another class's
        // tag (GH #141: URIError, ReferenceError, EvalError, AggregateError,
        // AssertionError, a rebuilt foreign error) is not an Error: only
        // the untagged vt is.
        c.localGet(0);
        c.structGet(exc.errT, 0);
        c.globalGet(this.classes.vtGlobal("%Error"));
        c.refEq();
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(-1);
        c.return_();
        c.end();
      }
      c.i32Const(k);
      c.return_();
      c.end();
    }
    c.i32Const(-1);
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** `%w.err.protoDeclares(err, key) -> i32` (S138): does the error's exact
   * user class chain declare a prototype method or accessor named `key`? */
  errProtoDeclares(): number {
    if (this.errProtoDeclaresFn !== null) return this.errProtoDeclaresFn;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef, this.strRef], [I32]), "%w.err.protoDeclares");
    this.errProtoDeclaresFn = idx;
    const c = new Code();
    const PRE = 2;
    c.localGet(0);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.localSet(PRE);
    for (const [pre, names] of this.errProtoNames()) {
      c.localGet(PRE);
      c.i32Const(pre);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      for (const n of names) {
        c.localGet(1);
        this.pushStrLitInto(c, n);
        c.call(this.strEqHelper());
        c.i32Or();
      }
      c.return_();
      c.end();
    }
    c.i32Const(0);
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** Is this class an ERROR — a builtin or anything rooted in one? The
   * preorder interval answers it, the same question `emitErrIntervalTest`
   * asks at runtime; a user `extends Error` class subtypes `errT`, so its
   * name/message/%code live in errT's own slots and the `%error`
   * conversion reads them the same way a builtin's are read. */
  isErrorRooted(className: string): boolean {
    const meta = this.classes.meta(className);
    const root = this.classes.meta("%Error");
    if (meta === undefined || root === undefined) return false;
    return meta.pre >= root.pre && meta.pre <= root.post;
  },

  /** Consumes an interval position, leaves 1 when it falls inside the
   * BUILTIN error hierarchy — scr_error_is as a range check. The bounds
   * are %Error's, which spans every builtin and every user subclass, so
   * this is exactly "does this payload have a name and a message". */
  emitErrIntervalTest(c: Code): void {
    const meta = this.classes.meta("%Error");
    if (meta === undefined) throw new Error("wasm emitter bug: no %Error in the class graph");
    // Written as ONE unsigned compare rather than the usual two signed
    // ones because this runs inside a runtime helper built outside any IR
    // function, where there is no scratch frame to borrow a local from.
    // Subtracting the lower bound wraps anything below it — the -1 of a
    // non-object payload included — past the span, so `<= span` unsigned
    // is exactly `pre >= lo && pre <= hi`.
    c.i32Const(meta.pre);
    c.i32Sub();
    c.i32Const(meta.post - meta.pre);
    c.i32LeU();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    errDataPres: (typeof errorsKindPart)["errDataPres"];
    errProtoNames: (typeof errorsKindPart)["errProtoNames"];
    errNamePres: (typeof errorsKindPart)["errNamePres"];
    emitErrStopTest: (typeof errorsKindPart)["emitErrStopTest"];
    errMirrorField: (typeof errorsKindPart)["errMirrorField"];
    errViewCall: (typeof errorsKindPart)["errViewCall"];
    errExactKind: (typeof errorsKindPart)["errExactKind"];
    errProtoDeclares: (typeof errorsKindPart)["errProtoDeclares"];
    isErrorRooted: (typeof errorsKindPart)["isErrorRooted"];
    emitErrIntervalTest: (typeof errorsKindPart)["emitErrIntervalTest"];
  }
}
