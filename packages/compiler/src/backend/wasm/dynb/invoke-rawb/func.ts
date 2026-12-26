/* invokeRaw's FUNC arms (dynb/invoke-raw.ts runs them after obj.ts, in this order). */
import { arrValues } from "../../dyn-array.js";
import { DK, DYN_KIND } from "../layout.js";
import { FN_METHODS } from "../names.js";
import { emitConvFnStaticCallFence } from "../conv-fn-members.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** FUNC: a function's own member called as a method. */
export function emitFnOwnCall(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, R, M, throwNotFn } = f;
  // A function's OWN member called as a method (`Vue.use(plugin)`,
  // `Sub.extend(o)` -- statics a program assigned to a function):
  // the member, with `this` bound to the function; it shadows the
  // Function.prototype members below, as in Node.
  {
    c.localGet(K);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    this.deps.lit(c, method);
    c.call(this.fnOwnGet());
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.call(this.thisPush());
    c.localGet(M);
    c.localGet(1);
    c.localGet(2);
    c.call(this.callFn());
    c.localSet(R);
    c.call(this.thisPop());
    c.localGet(R);
    c.return_();
    c.end();
    throwNotFn();
    c.return_();
    c.end();
    // GH #623: a static method of String or Number, not carried here.
    emitConvFnStaticCallFence(this, c, method);
    c.end();
  }
}

/** FUNC: Function.prototype.toString. */
export function emitFnToString(this: DynBuilder, f: InvokeFrame): void {
  const { method, c, K } = f;
  // `f.toString()` on a function: Function.prototype.toString, the
  // same answer as String(f) (the toStr FUNC arm: a JavaScript
  // definition's own source, else a stop by name; SEMANTICS.md S019).
  if (method === "toString") {
    this.arm(c, K, [DK.FUNC], () => {
      this.boxStr(c, (x) => {
        x.localGet(0);
        x.call(this.toStr());
      });
      c.return_();
    });
  }
}

/** FUNC: the Function.prototype methods (call, apply, bind, ...). */
export function emitFnMethods(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, I, ARGC, OUT, R, M, B, argAt, forLoop } = f;
  if (FN_METHODS.has(method)) {
    this.arm(c, K, [DK.FUNC], () => {
      if (method === "apply") {
        // `f.apply(thisArg, argsArray)` — thisArg (`args[0]`, or
        // undefined absent) binds the ambient receiver for the
        // call window, exactly as the former C runtime did: both
        // the nullish/absent-argsArray branch below and the real
        // array branch further down push it before their own
        // `callFn()` and pop after, R staging the result across
        // the pop the way C's local `r` does.
        argAt(1);
        c.localTee(M);
        c.structGet(dynT, DYN_KIND);
        c.localSet(B);
        c.localGet(B);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(B);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        argAt(0);
        c.call(this.thisPush());
        c.localGet(0);
        this.pushNewArr(c);
        this.deps.handsOnArgs?.(c, 1, OUT);
        c.localGet(2);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        c.return_();
        c.end();
        // A non-array argsArray splits the way Node splits it. An
        // OBJECT is array-LIKE: Node runs CreateListFromArrayLike
        // over its `length` and index members and SUCCEEDS. This
        // tier does not read them, so that side takes the ladder's
        // own loud fence — borrowing the message below would be a
        // lie about a case Node answers. A PRIMITIVE is the case
        // the message is actually FOR, and Node throws it there
        // too: `f.apply(null, "ab")`, verified against Node.
        // SEMANTICS.md S023.
        c.localGet(B);
        c.i32Const(DK.ARR);
        c.i32Ne();
        c.ifVoid();
        c.localGet(B);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.localGet(B);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.i32Or();
        c.localGet(B);
        c.i32Const(DK.PROMISE);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(
            x,
            "'Function.prototype.apply' with an array-like argsArray on a dynamic value is not supported yet",
          ));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.deps.throwTypeError(c, (x) =>
          this.deps.lit(x, "CreateListFromArrayLike called on non-object"),
        );
        c.refNull(dynT);
        c.return_();
        c.end();
        // CreateListFromArrayLike: a COPY of the values, a hole as
        // undefined (GH #214 H1, design §2 rule 3; dyn-array.ts arrValues).
        argAt(0);
        c.call(this.thisPush());
        c.localGet(0);
        this.arrPayload(c, (x) => x.localGet(M));
        c.call(arrValues(this));
        this.deps.handsOnArgs?.(c, 1, OUT);
        c.localGet(2);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        return;
      }
      // `f.call(thisArg, ...rest)` — the tail, repacked. thisArg
      // (`args[0]`, or undefined absent) binds the ambient
      // receiver exactly like apply's, as the former C runtime did.
      this.pushNewArr(c);
      c.localSet(OUT);
      c.i32Const(1);
      c.localSet(I);
      forLoop(
        () => c.localGet(ARGC),
        () => {
          c.localGet(OUT);
          this.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
          c.call(this.arrPush());
        },
      );
      if (method === "bind") {
        // Unit U4: a bound function over the receiver.
        c.localGet(0);
        argAt(0);
        c.localGet(OUT);
        c.call(this.om.bindFn());
        return;
      }
      argAt(0);
      c.call(this.thisPush());
      c.localGet(0);
      c.localGet(OUT);
      this.deps.handsOnArgs?.(c, 1, OUT);
      c.localGet(2);
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
    });
  }
}
