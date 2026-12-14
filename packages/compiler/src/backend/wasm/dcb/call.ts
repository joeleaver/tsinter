/* DcBuilder part: calling dyn functions (ReflectApply and its TypeError,
 * a plain call) and the uncaught re-raise from a nextTick job.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { DK, DYN_NUM, DYN_REF, OBJ_PROTO, OBJ_PROTO_PLAIN } from "../dynb/layout.js";
import { I32 } from "../module.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcCallPart = {
  /* ── calling dyn functions ────────────────────────────────────────── */

  /** %w.dc.applyNotFn(v) — V8's ReflectApply TypeError
   * (Runtime_ThrowApplyNonFunction): "Function.prototype.apply was called
   * on <v>, which is <a typeof | an object | null> and not a function".
   * The value renders for primitives, plain objects and arrays; any other
   * kind is a named fence (SEMANTICS.md S092 (a)). */
  applyNotFn(): number {
    return this.def("applyNotFn", [this.dynRef], [], (c, local) => {
      const V = 0;
      const K = local(I32);
      const S = local(this.strRef);
      const D = local(this.strRef);
      const concat = this.deps.concat();
      this.kindOf(c, V);
      c.localSet(K);
      const is = (k: number): void => {
        c.localGet(K);
        c.i32Const(k);
        c.i32Eq();
      };
      const pair = (text: (x: Code) => void, desc: string): void => {
        text(c);
        c.localSet(S);
        this.deps.lit(c, desc);
        c.localSet(D);
      };
      // A plain non-error object renders V8's "#<Object>".
      is(DK.UNDEF);
      c.ifVoid();
      pair((x) => this.deps.lit(x, "undefined"), "a undefined");
      c.else_();
      is(DK.NULL);
      c.ifVoid();
      pair((x) => this.deps.lit(x, "null"), "null");
      c.else_();
      is(DK.BOOL);
      c.ifVoid();
      pair((x) => {
        x.localGet(V);
        x.structGet(this.dyn.dynT(), DYN_NUM);
        x.f64Const(0);
        x.f64Ne();
        x.ifResult(this.strRef);
        this.deps.lit(x, "true");
        x.else_();
        this.deps.lit(x, "false");
        x.end();
      }, "a boolean");
      c.else_();
      is(DK.NUM);
      c.ifVoid();
      pair((x) => {
        x.localGet(V);
        x.structGet(this.dyn.dynT(), DYN_NUM);
        x.call(this.deps.f64ToStr());
      }, "a number");
      c.else_();
      is(DK.STR);
      c.ifVoid();
      pair((x) => {
        x.localGet(V);
        x.structGet(this.dyn.dynT(), DYN_REF);
        emitFlatCast(x, this.deps.strType());
      }, "a string");
      c.else_();
      is(DK.ARR);
      c.ifVoid();
      pair((x) => this.deps.lit(x, "[object Array]"), "an object");
      c.else_();
      is(DK.OBJ);
      c.ifResult(I32);
      this.dyn.objPayload(c, (x) => x.localGet(V));
      c.structGet(this.dyn.objT(), OBJ_PROTO);
      c.i32Const(OBJ_PROTO_PLAIN);
      c.i32Eq();
      c.localGet(V);
      c.call(this.dyn.isError());
      c.i32Eqz();
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      pair((x) => this.deps.lit(x, "#<Object>"), "an object");
      c.else_();
      // GH #86 review: the kinds whose V8 rendering this tier can spell
      // throw Node's TypeError too — a Uint8Array/Buffer, a promise, and
      // an error (Error.prototype.toString's "name: message").
      is(DK.BYTES);
      c.ifVoid();
      pair((x) => this.deps.lit(x, "[object Uint8Array]"), "an object");
      c.else_();
      is(DK.PROMISE);
      c.ifVoid();
      pair((x) => this.deps.lit(x, "#<Promise>"), "an object");
      c.else_();
      is(DK.OBJ);
      c.ifResult(I32);
      c.localGet(V);
      c.call(this.dyn.isError());
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      pair((x) => {
        x.localGet(V);
        x.call(this.dyn.toStr());
      }, "an object");
      c.else_();
      // a class instance (#<Name>), a handle, a null-prototype object …:
      // V8 names the constructor, which this tier does not carry
      this.deps.fence(c, (x) => this.deps.lit(x, "calling a non-function value of this kind through diagnostics_channel or AsyncLocalStorage is not supported yet"));
      c.return_();
      c.end();
      c.end();
      c.end();
      c.end();
      for (let i = 0; i < 6; i++) c.end();
      this.deps.setCellError(
        c,
        "%TypeError",
        "TypeError",
        (x) => {
          this.deps.lit(x, "Function.prototype.apply was called on ");
          x.localGet(S);
          x.call(concat);
          this.deps.lit(x, ", which is ");
          x.call(concat);
          x.localGet(D);
          x.call(concat);
          this.deps.lit(x, " and not a function");
          x.call(concat);
        },
        null,
      );
    });
  },

  /** %w.dc.apply(fn, thisArg, args) → dyn — ReflectApply(fn, thisArg,
   * args): the receiver rides the dyn this-stack for the call. Null with
   * the exception pending on a throw. */
  apply(): number {
    return this.def("apply", [this.dynRef, this.dynRef, this.vecRef], [this.dynRef], (c, local) => {
      const FN = 0, THIS = 1, ARGS = 2;
      const R = local(this.dynRef);
      this.kindOf(c, FN);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      c.localGet(FN);
      c.call(this.applyNotFn());
      this.nullDyn(c);
      c.return_();
      c.end();
      c.localGet(THIS);
      c.call(this.dyn.thisPush());
      c.localGet(FN);
      c.localGet(ARGS);
      this.deps.lit(c, "fn");
      c.call(this.dyn.callFn());
      c.localSet(R);
      c.call(this.dyn.thisPop());
      c.localGet(R);
    });
  },

  /** Call a FUNC dyn value with this = undefined and the given args. */
  callPlain(c: Code, fnLocal: number, argsLocal: number, what: string): void {
    this.undef(c);
    c.call(this.dyn.thisPush());
    c.localGet(fnLocal);
    c.localGet(argsLocal);
    this.deps.lit(c, what);
    c.call(this.dyn.callFn());
    c.call(this.dyn.thisPop());
  },

  /* ── the uncaught re-raise ────────────────────────────────────────── */

  /** %w.dc.deferUncaught() — the pending exception moves into a
   * process.nextTick job that re-raises it (Node's
   * `process.nextTick(() => triggerUncaughtException(err, false))`). */
  deferUncaught(): number {
    return this.def("deferUncaught", [], [], (c) => {
      const pair = this.deps.voidClos();
      const env = this.voidEnv("rethrow", [this.snapRef()]);
      const fn = this.defTyped("rethrow", pair.fn, 1, (x, local) => {
        const S = local(this.snapRef());
        x.localGet(0);
        x.refCast(env);
        x.structGet(env, 1);
        x.localSet(S);
        this.restore(x, S);
      });
      c.refFunc(fn);
      this.snap(c);
      c.structNew(env);
      c.call(this.deps.nextTickEnqueue());
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    applyNotFn: (typeof dcCallPart)["applyNotFn"];
    apply: (typeof dcCallPart)["apply"];
    callPlain: (typeof dcCallPart)["callPlain"];
    deferUncaught: (typeof dcCallPart)["deferUncaught"];
  }
}
