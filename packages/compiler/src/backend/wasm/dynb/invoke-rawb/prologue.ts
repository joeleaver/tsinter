/* invokeRaw's first steps (dynb/invoke-raw.ts runs them first, in this order): the kind read,
 * the BigInt / Symbol / typed-array arms and fences, then the rungs every receiver takes first. */
import type { Code } from "../../code.js";
import { emitBytesInvokeToString } from "../bytes-proto-text.js";
import { DK, DYN_KIND, DYN_NUM } from "../layout.js";
import { isIndexName, isProtoMethod, VIEW_MUTATORS, FN_METHODS } from "../names.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame } from "./frame.js";

/** The kind read, the BigInt and Symbol arms (or their fences), the typed-array fence,
 * ARGC, and the template-view mutators. */
export function emitKindFences(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, concat, c, K, ARGC, E, S, throwNotFn } = f;
  if (method === "toString") emitBytesInvokeToString(this, c, S); // GH #914
  c.localGet(0);
  c.structGet(dynT, DYN_KIND);
  c.localSet(K);
  if (this.deps.big !== undefined && method === "toString") {
    this.arrLen(c, (x) => x.localGet(1));
    c.localSet(ARGC);
  }
  if (method === "valueOf") {
    this.bigArm(c, K, () => c.localGet(0));
  } else if (method === "toString") {
    // toString(radix?): an absent/undefined radix is 10, a number
    // radix takes BigInt.prototype.toString's RangeError
    this.bigArm(c, K, () => {
      c.localGet(ARGC);
      c.i32Eqz();
      c.ifVoid();
      this.boxStr(c, (x) => {
        this.bigPayload(x, 0);
        x.call(this.deps.big!.toStr10());
      });
      c.return_();
      c.end();
      this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
      c.localSet(E);
      c.localGet(E);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      this.boxStr(c, (x) => {
        this.bigPayload(x, 0);
        x.call(this.deps.big!.toStr10());
      });
      c.return_();
      c.end();
      c.localGet(E);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Ne();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "BigInt.prototype.toString with a non-number radix on a BigInt held in a dynamic value is not supported yet"));
      c.unreachable();
      c.end();
      this.bigPayload(c, 0);
      c.localGet(E);
      c.structGet(dynT, DYN_NUM);
      c.call(this.deps.big!.toStrRadix());
      c.localSet(S);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      this.boxStr(c, (x) => x.localGet(S));
    });
  } else if (isProtoMethod(method)) {
    this.bigFence(c, K, `calling '${method}' on`);
  } else {
    this.bigArm(c, K, throwNotFn);
  }
  if (method === "toString") {
    // Symbol.prototype.toString: `Symbol(desc)`
    this.symArm(c, K, () => {
      this.boxStr(c, (x) => {
        this.symPayload(x, 0);
        x.call(this.deps.sym!.toStr());
      });
    });
  } else if (isProtoMethod(method)) {
    this.symFence(c, K, `calling '${method}' on`);
  } else {
    this.symArm(c, K, throwNotFn);
  }
  this.typedArm(c, 0, K, () => this.typedFence(c, `calling '${method}' on`, (x) => x.refNull(dynT))); // Unit I
  this.arrLen(c, (x) => x.localGet(1));
  c.localSet(ARGC);
  if (this.tplLive && VIEW_MUTATORS.has(method)) {
    // S080: a mutating Array method on a tag call's FROZEN strings
    // array (or its frozen raw): push and pop throw Node's TypeError,
    // the others stop by name.
    c.localGet(0);
    c.refTest(this.tplT());
    c.ifVoid();
    const lenStr = (x: Code, delta: number): void => {
      this.boxSureNum(x, (y) => {
        this.arrLen(y, (z) => this.arrPayload(z, (w) => w.localGet(0)));
        y.f64ConvertI32S();
        if (delta !== 0) {
          y.f64Const(delta);
          y.f64Add();
        }
      });
      x.call(this.toStr());
    };
    if (method === "push") {
      this.deps.throwTypeError(c, (x) => {
        x.localGet(ARGC);
        x.i32Eqz();
        x.ifResult(this.deps.strRef());
        this.deps.lit(x, "Cannot assign to read only property 'length' of object '[object Array]'");
        x.else_();
        this.deps.lit(x, "Cannot add property ");
        lenStr(x, 0);
        x.call(concat);
        this.deps.lit(x, ", object is not extensible");
        x.call(concat);
        x.end();
      });
    } else if (method === "pop") {
      this.deps.throwTypeError(c, (x) => {
        this.deps.lit(x, "Cannot delete property '");
        lenStr(x, -1);
        x.call(concat);
        this.deps.lit(x, "' of [object Array]");
        x.call(concat);
      });
    } else {
      this.deps.fence(c, (x) => this.deps.lit(x, `'Array.prototype.${method}' on a tagged template's frozen strings array is not supported yet`));
    }
    c.refNull(dynT);
    c.return_();
    c.end();
  }
}

/** The rungs every receiver kind takes first: the nullish receiver, an INDEX name, a
 * typed-array constructor's static, and `constructor`. */
export function emitNameGuards(this: DynBuilder, f: InvokeFrame): void {
  const { method, dynT, c, K, R, M, bailIfPending, throwNotFn } = f;
  // Nullish receivers: Node's property-read message. The emitter
  // has already run this test at the member get, before it built a
  // single argument (JS's order — `nullishRecv`'s doc); this is the
  // rung kept whole so the ladder still reads top to bottom and so
  // the helper answers correctly however it is called.
  c.localGet(0);
  c.call(this.nullishRecv(method));
  bailIfPending();

  // GH #133: an INDEX name (`handlers[0](4)` reaching a method-call
  // form) names an element, never a prototype method: the keyed read
  // (view-aware, every kind), then a function member called with
  // `this` bound to the receiver, else "<what> is not a function".
  if (isIndexName(method)) {
    c.localGet(0);
    this.deps.lit(c, method);
    c.i32Const(0);
    c.call(this.keyGet());
    c.localSet(M);
    bailIfPending();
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
  }

  // GH #135: `x.constructor(...)` where the receiver owns no
  // `constructor` member calls the INHERITED constructor in Node
  // (`e.constructor("m")` builds another TypeError, `(5).constructor`
  // is Number) — not modeled, so a named fence rather than the own
  // member arms' "is not a function". An own member (and a typed
  // array, whose arm in bytes.ts fences already) is called as before.
  // Item 10: a typed-array constructor box carries no static methods
  // (`from`, `of`, …): a named stop, never "is not a function"
  // (dyn-typed-ctor.ts). call/apply/bind and toString are in func.ts.
  if (this.deps.bytesCtor !== undefined && !FN_METHODS.has(method) && method !== "toString") {
    c.localGet(K);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    this.typedCtor.emitStaticCallFence(c, 0, method);
    c.end();
  }

  if (method === "constructor") {
    c.localGet(K);
    c.i32Const(DK.BYTES);
    c.i32Ne();
    c.ifVoid();
    c.localGet(0);
    this.deps.lit(c, "constructor");
    c.i32Const(0);
    c.call(this.keyGet());
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.refNull(dynT);
    c.return_();
    c.end();
    c.localGet(M);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "calling a constructor read from a dynamic value (`x.constructor(...)`) is not supported yet on the wasm lane"));
    c.refNull(dynT);
    c.return_();
    c.end();
    c.end();
  }
}
