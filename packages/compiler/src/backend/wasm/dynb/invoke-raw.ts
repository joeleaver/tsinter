/* DynBuilder part: invokeRaw: %w.dyn.invoke:<method>, the per-name
 * prototype-method ladder, one build over shared locals and closures.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitArrInvoke } from "../dyn-arr-invoke.js";
import { arrValues } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, OBJ_PROTO, BYTES_PAYLOAD_IS_BUFFER } from "./layout.js";
import {
  isIndexName,
  VIEW_MUTATORS,
  ARR_METHODS,
  ARR_UNSUPPORTED,
  STR_UNSUPPORTED,
  STR_METHODS,
  FN_METHODS,
  OBJPROTO_METHODS,
  NUM_METHODS,
} from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../assembler/install-part.js";

export const dynInvokeRawPart = {
  /** %w.dyn.invoke:&lt;method&gt;(recv, args, what) → the call's result, or
   * null with an exception pending. See the section header in
   * dynb/dispatch.ts for the ladder and for why there is one of these per method NAME. */
  invokeRaw(method: string): number {
    return this.cached(
      `invoke:${method}`,
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const vecT = this.deps.arrVec().struct;
        const concat = this.deps.concat();
        const c = new Code();
        // One local frame for every method, so the indices below read the
        // same whichever arms a given name grows. Unused slots cost a
        // zero in the locals declaration and nothing at runtime.
        const K = 3;
        const A = 4;
        const N = 5;
        const I = 6;
        const ARGC = 7;
        const OUT = 8;
        const E = 9;
        const R = 10;
        const CB = 11;
        const MSG = 12;
        const S = 13;
        const F0 = 14;
        const F1 = 15;
        const M = 16;
        const J = 17;
        const B = 18;
        const A2 = 19;
        const R2S = 20;

        /** Argument `i` as JS sees it: the value, or `undefined` past the
         * end — C's `argc > i ? args[i] : scr_dyn_undefined()`. */
        const argAt = (i: number): void => {
          c.i32Const(i);
          c.localGet(ARGC);
          c.i32LtU();
          c.ifResult(this.dynRef());
          this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(i), "arg");
          c.else_();
          c.globalGet(this.undefinedGlobal());
          c.end();
        };
        /** Bail out of a sub-helper that may have thrown. */
        const bailIfPending = (): void => {
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        };
        /** Node's is-not-a-function, then the null result. */
        const throwNotFn = (): void => {
          c.localGet(2);
          c.call(this.notFn());
          c.refNull(dynT);
        };
        /** The LOUD fence for a name that IS on this prototype but has no
         * implementation here — `dyn_throw_unsupported`, a plain Error so
         * a `catch (e) { e instanceof TypeError }` handler does not
         * mistake a missing feature for a type error. */
        const throwUnsupported = (proto: string): void => {
          this.deps.fence(c, (x) =>
            this.deps.lit(x, `'${proto}.prototype.${method}' on a dynamic value is not supported yet`));
          c.refNull(dynT);
        };
        /** `local = payload vector`, then `N = its length`. */
        const loadArr = (): void => {
          this.arrPayload(c, (x) => x.localGet(0));
          c.localSet(A);
          this.arrLen(c, (x) => x.localGet(A));
          c.localSet(N);
        };
        /** A counted forward loop `for (I = from; I < limitPush(); I++)`. */
        const forLoop = (pushLimit: () => void, body: () => void): void => {
          c.block();
          c.loop();
          c.localGet(I);
          pushLimit();
          c.i32GeU();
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
        } else {
          this.bigFence(c, K, `calling '${method}' on`);
        }
        if (method === "toString") {
          // Symbol.prototype.toString: `Symbol(desc)`
          this.symArm(c, K, () => {
            this.boxStr(c, (x) => {
              this.symPayload(x, 0);
              x.call(this.deps.sym!.toStr());
            });
          });
        } else {
          this.symFence(c, K, `calling '${method}' on`);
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
            this.boxNum(x, (y) => {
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
        // array, whose arm below fences already) is called as before.
        // Item 10: a typed-array constructor box carries no static methods
        // (`from`, `of`, …): a named stop, never "is not a function"
        // (dyn-typed-ctor.ts). call/apply/bind and toString are below.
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

        // OBJ: the OWN member calls — own properties shadow prototypes in
        // JS too, so this arm exists for every name. C binds the
        // receiver through the ambient-`this` window for the call
        // (scr_dyn_invoke.c:358-363 — `scr_dyn_this_push_dyn(recv)`
        // around `scr_dyn_call`, unconditionally popped after); ported
        // below via thisPush/thisPop, R staging callFn()'s result across
        // the pop the way C's local `r` does.
        /** Board #191: Object.prototype's `method` over receiver 0,
         * leaving the dyn result. Every own member is enumerable on the
         * tree except an array's or a string's `length` and a function's
         * `name` / `length` (hasOwn's arms), so propertyIsEnumerable is
         * hasOwn minus those; the tree has no prototype objects, so
         * isPrototypeOf is always false; valueOf is ToObject(this), the
         * receiver itself. */
        const objProtoCall = (): void => {
          // GH #238 (review): an error prototype's Object.prototype methods
          // (toString, toLocaleString, isPrototypeOf, ...) are its own
          // chain's in Node — Error.prototype.toString among them.
          this.errProtoGuard(c, (x) => x.localGet(0), "calling an Object.prototype method on");
          if (method === "valueOf") {
            c.localGet(0);
            return;
          }
          if (method === "isPrototypeOf") {
            this.boxBool(c, (x) => x.i32Const(0));
            return;
          }
          if (method === "toLocaleString") {
            // GH #134: Object.prototype.toLocaleString is
            // `this.toString()`, the member's own answer (any value) when
            // there is a toString member to find.
            this.primMemberInto(c, 0, M, "toString", (x) => x.refNull(dynT));
            c.localGet(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.FUNC);
            c.i32Eq();
            c.i32Eqz();
            c.ifVoid();
            // V8's typed "<rendering> is not a function" is not built here.
            this.deps.fence(c, (x) => this.deps.lit(x, "toLocaleString over an object whose toString member is not a function is not supported yet"));
            c.refNull(dynT);
            c.return_();
            c.end();
            c.localGet(0);
            c.call(this.thisPush());
            c.localGet(M);
            c.i32Const(0);
            c.i32Const(0);
            c.arrayNewDefault(this.deps.arrVec().bufType);
            c.structNew(this.deps.arrVec().struct);
            this.deps.lit(c, "toString");
            c.call(this.callFn());
            c.localSet(R);
            c.call(this.thisPop());
            c.localGet(R);
            c.return_();
            c.end();
          }
          if (method === "toLocaleString" || method === "toString") {
            // OBJ only (OBJPROTO_METHODS' doc): this.toString(), which on
            // the tree is the ToString conversion (no toString member to
            // find here — invoke's own-member rung and the block above
            // answer that).
            c.localGet(0);
            c.call(this.toStr());
            c.localSet(S);
            bailIfPending();
            this.boxStr(c, (x) => x.localGet(S));
            return;
          }
          // hasOwnProperty / propertyIsEnumerable: ToPropertyKey(key).
          argAt(0);
          c.call(this.toStr());
          c.localSet(S);
          bailIfPending();
          if (method === "propertyIsEnumerable" && this.objModelLive) {
            // Units U3 + U4: a plain object's own property answers its
            // own enumerable attribute (a defineProperty'd key may be
            // hidden).
            c.localGet(K);
            c.i32Const(DK.OBJ);
            c.i32Eq();
            c.ifVoid();
            c.localGet(0);
            c.localGet(S);
            c.call(this.om.ownDesc());
            c.localTee(M);
            c.refIsNull();
            c.ifVoid();
            c.refNull(dynT);
            c.return_();
            c.end();
            this.boxBool(c, (x) => {
              x.localGet(M);
              x.structGet(dynT, DYN_KIND);
              x.i32Const(DK.UNDEF);
              x.i32Eq();
              x.ifResult(I32);
              x.i32Const(0);
              x.else_();
              x.localGet(M);
              this.deps.lit(x, "enumerable");
              x.i32Const(0);
              x.call(this.keyGet());
              x.call(this.truthy());
              x.end();
            });
            c.return_();
            c.end();
          }
          this.boxBool(c, (x) => {
            x.localGet(0);
            x.localGet(S);
            x.call(this.hasOwn());
            if (method === "propertyIsEnumerable") {
              // hasOwn AND NOT (an array's or string's `length`, or a
              // function's `name` / `length`).
              this.pushIsLength(x, (y) => y.localGet(S));
              x.localGet(K);
              x.i32Const(DK.ARR);
              x.i32Eq();
              x.localGet(K);
              x.i32Const(DK.STR);
              x.i32Eq();
              x.i32Or();
              x.i32And();
              x.localGet(K);
              x.i32Const(DK.FUNC);
              x.i32Eq();
              this.pushIsLength(x, (y) => y.localGet(S));
              x.localGet(S);
              this.deps.lit(x, "name");
              x.call(this.deps.strEq());
              x.i32Or();
              x.i32And();
              x.i32Or();
              if (this.tplLive) {
                // S080 / unit A2: a tag call's strings array owns `raw`,
                // non-enumerable.
                x.localGet(0);
                x.refTest(this.tplT());
                x.localGet(S);
                this.deps.lit(x, "raw");
                x.call(this.deps.strEq());
                x.i32And();
                x.i32Or();
              }
              x.i32Eqz();
              x.i32And();
            }
          });
        };
        const objProto = OBJPROTO_METHODS.has(method);

        this.arm(c, K, [DK.OBJ], () => {
          if (this.urlLive && (method === "toString" || method === "toJSON")) {
            // Unit I: a URL's toString/toJSON (its only methods) answer its
            // href; any other name takes the ordinary object ladder below
            // (Object.prototype's, else "<x> is not a function").
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objUrlT());
            c.ifVoid();
            this.boxStr(c, (x) => {
              this.objPayload(x, (y) => y.localGet(0));
              x.call(this.urlHref());
            });
            c.return_();
            c.end();
          }
          if (this.regexLive && ["test", "exec", "toString", "compile"].includes(method)) {
            // Unit F1: an island RegExp's own methods. test is the typed
            // RegExp.prototype.test (RegExpBuiltinExec: a global or sticky
            // regex reads and moves the value's own lastIndex); exec (its
            // result array carries index/input/groups, which a dyn array
            // cannot hold) and compile fence by name.
            const reT = this.deps.regex!.reType();
            const pushRe = (x: Code): void => {
              this.objPayload(x, (y) => y.localGet(0));
              x.refCast(this.objRegexT());
              x.structGet(this.objRegexT(), this.objPayloadSlot());
              x.refCast(reT);
            };
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objRegexT());
            c.ifVoid();
            if (method === "toString") {
              this.boxStr(c, (x) => {
                this.objPayload(x, (y) => y.localGet(0));
                x.call(this.regexStr());
              });
              c.return_();
            } else if (method === "test") {
              argAt(0);
              c.call(this.toStr());
              c.localSet(S);
              this.boxBool(c, (x) => {
                pushRe(x);
                x.localGet(S);
                x.call(this.deps.regex!.test());
              });
              c.return_();
            } else {
              this.deps.fence(c, (x) =>
                this.deps.lit(x, `'RegExp.prototype.${method}' on an island value is not supported yet`));
              c.refNull(dynT);
              c.return_();
            }
            c.end();
          }
          this.objPayload(c, (x) => x.localGet(0));
          this.deps.lit(c, method);
          if (this.accessorsLive || this.protoLinkLive) {
            // Unit A2: the method member is looked up along the prototype
            // chain, and an accessor member is read through its getter
            // first (`o.m()` with `get m()` calls what the getter answers).
            c.call(this.memberLookup());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
            c.end();
            c.localGet(M);
          } else {
            c.call(this.objGet());
          }
          c.localSet(M);
          // GH #191: a mirrored error's own method (or member) of that name.
          if (this.deps.errView !== undefined) {
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            this.deps.lit(c, method);
            c.call(this.errLiveMemberCall());
            c.localSet(M);
            c.end();
          }
          c.localGet(M);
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
          c.end();
          // S138: a method an Error subclass declares, which its encoding
          // lacks (any other name keeps the answers below).
          if (this.deps.errProtoDeclares !== undefined) {
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            this.deps.lit(c, method);
            c.call(this.errProtoFence());
            c.end();
          }
          if (objProto) {
            // No own member, and a prototype to inherit from: every proto
            // code but null-prototype's reaches Object.prototype (a Map
            // stand-in through Map.prototype, which declares none of
            // these names).
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.structGet(this.objT(), OBJ_PROTO);
            this.protoIsNull(c);
            c.i32Eqz();
            c.ifVoid();
            objProtoCall();
            c.return_();
            c.end();
            c.end();
          }
          throwNotFn();
        });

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
          c.end();
        }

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

        if (FN_METHODS.has(method)) {
          this.arm(c, K, [DK.FUNC], () => {
            if (method === "apply") {
              // `f.apply(thisArg, argsArray)` — thisArg (`args[0]`, or
              // undefined absent) binds the ambient receiver for the
              // call window, C's scr_dyn_invoke.c:370-390 exactly: both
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
              c.localGet(2);
              c.call(this.callFn());
              c.localSet(R);
              c.call(this.thisPop());
              c.localGet(R);
              return;
            }
            // `f.call(thisArg, ...rest)` — the tail, repacked. thisArg
            // (`args[0]`, or undefined absent) binds the ambient
            // receiver exactly like apply's, C's scr_dyn_invoke.c:392-396.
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
            c.localGet(2);
            c.call(this.callFn());
            c.localSet(R);
            c.call(this.thisPop());
            c.localGet(R);
          });
        }

        if (ARR_METHODS.has(method)) {
          this.arm(c, K, [DK.ARR], () =>
            emitArrInvoke({
              b: this, c, method, dynT, vecT, concat,
              A, N, I, ARGC, OUT, E, R, CB, MSG, S, F0, F1, M, J, B, A2, R2S,
              argAt, bailIfPending, forLoop, loadArr,
            }),
          );
        }

        if (ARR_UNSUPPORTED.has(method)) {
          this.arm(c, K, [DK.ARR], () => throwUnsupported("Array"));
        }
        if (STR_UNSUPPORTED.has(method)) {
          this.arm(c, K, [DK.STR], () => throwUnsupported("String"));
        }

        if (STR_METHODS.has(method)) {
          this.arm(c, K, [DK.STR], () => {
            c.localGet(0);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.deps.strType());
            c.localSet(S);
            if (method === "slice") {
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              // The end's undefined case IS its default here too.
              c.localGet(1);
              c.i32Const(1);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F1);
              bailIfPending();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F1);
                x.call(this.deps.strSlice());
              });
              return;
            }
            if (method === "at") {
              // Mirrors the ARRAY "at" arm above exactly (idxArg's
              // relative-index resolve, negative-wraps-from-end,
              // out-of-range → undefined — lowering/surfaces/island.ts's own note: the
              // validated exit throws Node's catchable TypeError for
              // THAT case, not this op), reading a UTF-16 code UNIT
              // slice instead of an array element (1113's measured
              // need: `.at()` on a plain ASCII string — code-unit vs.
              // code-point indexing is not a distinguishable question
              // for it, and no target program exercises an astral
              // index here).
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.ifVoid();
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.localGet(F0);
              c.f64Add();
              c.localSet(F0);
              c.end();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifVoid();
              c.globalGet(this.undefinedGlobal());
              c.return_();
              c.end();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F0);
                x.f64Const(1);
                x.f64Add();
                x.call(this.deps.strSlice());
              });
              return;
            }
            if (method === "concat") {
              throwUnsupported("String");
              return;
            }
            if (method === "charAt") {
              // Oracle-measured (unlike `.at`): NO negative wrap, and
              // out-of-range answers "" rather than undefined —
              // `"hello".charAt(-1)` and `.charAt(10)` are both "",
              // `.charAt()` (no arg, ToIntegerOrInfinity default 0) is
              // "h". `idxArg`'s own default-0 behavior on a missing/
              // undefined argument already matches this.
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifResult(this.dynRef());
              this.boxStr(c, (x) => this.deps.lit(x, ""));
              c.else_();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F0);
                x.f64Const(1);
                x.f64Add();
                x.call(this.deps.strSlice());
              });
              c.end();
              return;
            }
            if (method === "replace" || method === "replaceAll") {
              // lowering/surfaces/island.ts's ISLAND_SURFACE table declares both STRING-
              // only (`args: [STRING, STRING]`, no regex form) — the
              // island-surface call sites (1113/1114) always marshal
              // real strings; a non-STR argument is not a reachable
              // shape from that path, checked anyway (the same
              // discipline indexOf/lastIndexOf/includes use below) so a
              // future genuinely-dynamic caller fences loudly rather
              // than trapping a bad refCast.
              c.localGet(ARGC);
              c.i32Const(2);
              c.i32GeU();
              c.ifVoid();
              this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
              c.localTee(M);
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.STR);
              c.i32Eq();
              this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(1), "arg");
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.STR);
              c.i32Eq();
              c.i32And();
              c.ifVoid();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(M);
                x.structGet(dynT, DYN_REF);
                emitFlatCast(x, this.deps.strType());
                this.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(1), "arg");
                x.structGet(dynT, DYN_REF);
                emitFlatCast(x, this.deps.strType());
                x.call(this.strReplaceHelper(method === "replaceAll"));
              });
              c.return_();
              c.end();
              c.end();
              throwUnsupported("String");
              return;
            }
            // indexOf / lastIndexOf / includes: real when the needle is
            // itself a string, the loud fence otherwise (Node ToStrings
            // it; this tier has no coercion — C's exact split).
            c.localGet(ARGC);
            c.i32Const(1);
            c.i32GeU();
            c.ifVoid();
            this.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
            c.localTee(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.STR);
            c.i32Eq();
            c.ifVoid();
            c.localGet(M);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.deps.strType());
            c.localSet(MSG);
            // Argument 1 is the position. A STRING's is CLAMPED to
            // [0, len] rather than taken relatively — `"abcabc"
            // .indexOf("a", -2)` is 0, where the array method's -2 would
            // count from the end. Both callees below own that clamp
            // (%w.str.indexOf documents its own; `strLastIdx` mirrors
            // it), so the raw double goes straight through.
            c.localGet(1);
            c.i32Const(1);
            if (method === "lastIndexOf") {
              // ...and lastIndexOf takes ToNumber, not
              // ToIntegerOrInfinity: a missing position, an explicit
              // `undefined` and an explicit NaN all mean +∞, which the
              // clamp turns into `len` — the whole string, JS-exact.
              // (Unlike the ARRAY method above, presence changes
              // nothing here: ToNumber(undefined) is NaN either way.)
              c.f64Const(Infinity);
              c.f64Const(Infinity);
              c.f64Const(Infinity);
            } else {
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
            }
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F0);
            bailIfPending();
            if (method === "lastIndexOf") {
              this.boxNum(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.strLastIdx());
              });
            } else if (method === "includes") {
              this.boxBool(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.deps.strIndexOf());
                x.f64Const(-1);
                x.f64Ne();
              });
            } else {
              this.boxNum(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.deps.strIndexOf());
              });
            }
            c.return_();
            c.end();
            c.end();
            throwUnsupported("String");
          });
        }

        // Number.prototype (increment 21 stage B, gate 2/review round 1):
        // toString (base-10 fast path via f64ToStr; an EXPLICIT non-10
        // radix FENCES loudly rather than silently answering the base-10
        // text — SB2: fractional-radix formatting is V8-internals
        // (DoubleToRadixCString) with zero measured corpus need, and a
        // wrong-base digit string is exactly the "silently wrong" shape
        // the project's absolute rule forbids) and toFixed (2084/761/
        // 765's measured need, ECMA-262 Number::toFixed ported to
        // %w.dyn.toFixed). Every OTHER NUM receiver call — the
        // remaining four placeholder names (toLocaleString/valueOf/
        // toExponential/toPrecision) reached this way rather than
        // through the callFn placeholder rescue, and any name NUM's
        // prototype does not declare — falls through to `throwNotFn()`
        // below, Node's own answer for a missing method.
        if (NUM_METHODS.has(method)) {
          this.arm(c, K, [DK.NUM], () => {
            if (method === "toFixed") {
              // The RECEIVER is already NUM-kind (this arm's own guard);
              // the DIGITS argument gets the full ToNumber conversion
              // (SB4, review round 1: `(5).toFixed("2")` → "5.00",
              // oracle-measured — a bare DYN_NUM read on a non-NUM
              // argument would read the union's OTHER field, garbage).
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                argAt(0);
                x.call(this.deps.jsToNumber());
                x.call(this.deps.toFixed());
              });
              return;
            }
            if (method === "toPrecision") {
              // p undefined -> f64ToStr(x) (`(5).toPrecision()` = "5"),
              // the SAME rule the placeholder-call site's own toPrecision
              // branch applies (D4-ii, INC-25 P4); else ToNumber(p) then
              // the shared helper.
              argAt(0);
              c.localTee(M);
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.UNDEF);
              c.i32Eq();
              c.ifResult(this.dynRef());
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                x.call(this.deps.f64ToStr());
              });
              c.else_();
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                x.localGet(M);
                x.call(this.deps.jsToNumber());
                x.call(this.deps.toPrecision());
              });
              c.end();
              return;
            }
            // toString (D4-iii, INC-25 P4): an ABSENT radix defaults to
            // 10 BEFORE any ToNumber coercion (ECMA-262's own default
            // parameter, not `ToNumber(undefined)` which would be NaN) —
            // f64ToStr directly. Otherwise ToNumber + ToIntegerOrInfinity
            // the radix ONCE; a coerced value of exactly 10 (however
            // spelled — `"10"`, `10.0`, the receiver's own fast path)
            // ALSO takes the f64ToStr route, matching Torque's
            // Number.prototype.toString, which never enters
            // DoubleToRadixCString for radix 10 by any spelling. Range
            // check [2,36] next; then NaN(x)->"NaN", Infinity(x)->its
            // text, ±0(x)->"0" (measured: `(-0).toString(2)` = "0" — the
            // caller's own special cases, `%w.toRadix` itself REQUIRES a
            // finite nonzero `x`); else `%w.toRadix(x, ri)`.
            argAt(0);
            c.localTee(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.UNDEF);
            c.i32Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(0);
              x.structGet(dynT, DYN_NUM);
              x.call(this.deps.f64ToStr());
            });
            c.return_();
            c.end();
            c.localGet(M);
            c.call(this.deps.jsToNumber());
            c.localSet(F0);
            c.localGet(F0);
            c.localGet(F0);
            c.f64Ne();
            c.ifResult(F64);
            c.f64Const(0);
            c.else_();
            c.localGet(F0);
            c.f64Trunc();
            c.end();
            c.localSet(F0);
            c.localGet(F0);
            c.f64Const(10);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(0);
              x.structGet(dynT, DYN_NUM);
              x.call(this.deps.f64ToStr());
            });
            c.return_();
            c.end();
            c.localGet(F0);
            c.f64Const(2);
            c.f64Lt();
            c.localGet(F0);
            c.f64Const(36);
            c.f64Gt();
            c.i32Or();
            c.ifVoid();
            this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
              this.deps.lit(x, "toString() radix argument must be between 2 and 36"),
            );
            c.refNull(dynT);
            c.return_();
            c.end();
            c.localGet(F0);
            c.i32TruncF64S();
            c.localSet(J);
            c.localGet(0);
            c.structGet(dynT, DYN_NUM);
            c.localSet(F1);
            c.localGet(F1);
            c.localGet(F1);
            c.f64Ne();
            c.ifVoid();
            this.boxStr(c, (x) => this.deps.lit(x, "NaN"));
            c.return_();
            c.end();
            c.localGet(F1);
            c.i64ReinterpretF64();
            c.i64Const(0x7fffffffffffffffn);
            c.i64And();
            c.f64ReinterpretI64();
            c.f64Const(Infinity);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(F1);
              x.f64Const(0);
              x.f64Lt();
              x.ifResult(this.deps.strRef());
              this.deps.lit(x, "-Infinity");
              x.else_();
              this.deps.lit(x, "Infinity");
              x.end();
            });
            c.return_();
            c.end();
            c.localGet(F1);
            c.f64Const(0);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => this.deps.lit(x, "0"));
            c.return_();
            c.end();
            this.boxStr(c, (x) => {
              x.localGet(F1);
              x.localGet(J);
              x.call(this.deps.toRadix());
            });
          });
        }

        // BYTES, HANDLE and JSVAL boxes are UNCONSTRUCTIBLE on this tier
        // (their producers are libCalls the backend refuses), so their
        // arms cannot be reached — and a trap says so, where the
        // is-not-a-function tail below would be a quiet wrong answer for
        // the names their prototypes really do declare.
        const bytesMethods = this.deps.bytesMethods;
        if (bytesMethods !== undefined && (method === "slice" || method === "at")) {
          // INC-29 U1: Buffer.prototype.slice (a VIEW: adjustOffset's
          // clamps, the bytes shared) or TypedArray.prototype.slice (a
          // copy) by the payload's Buffer flag, and
          // TypedArray.prototype.at. Index arguments are numbers (idxArg
          // fences any other kind, loudly).
          this.arm(c, K, [DK.BYTES], () => {
            const bt = this.deps.bytesTypeU8();
            const bufT = bytesMethods.bufType();
            const bytes = (x: Code): void => this.bytesPayloadBytes(x, (y) => y.localGet(0));
            this.bytesLenI32(c, bytes);
            c.localSet(N);
            c.localGet(1);
            c.i32Const(0);
            c.f64Const(0);
            c.f64Const(0);
            c.f64Const(0);
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F0);
            bailIfPending();
            if (method === "at") {
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.ifVoid();
              c.localGet(N);
              c.f64ConvertI32U();
              c.localGet(F0);
              c.f64Add();
              c.localSet(F0);
              c.end();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(N);
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifVoid();
              c.globalGet(this.undefinedGlobal());
              c.return_();
              c.end();
              this.boxNum(c, (x) => {
                bytes(x);
                x.localGet(F0);
                x.call(this.deps.bytesGet());
              });
              return;
            }
            c.localGet(1);
            c.i32Const(1);
            c.localGet(N);
            c.f64ConvertI32U();
            c.localGet(N);
            c.f64ConvertI32U();
            c.f64Const(0);
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F1);
            bailIfPending();
            c.localGet(F0);
            c.localGet(N);
            c.call(this.relIdx());
            c.localSet(I);
            c.localGet(F1);
            c.localGet(N);
            c.call(this.relIdx());
            c.localSet(J);
            c.localGet(J);
            c.localGet(I);
            c.i32Sub();
            c.localTee(B);
            c.i32Const(0);
            c.i32LtS();
            c.ifVoid();
            c.i32Const(0);
            c.localSet(B);
            c.end();
            this.bytesPayload(c, (x) => x.localGet(0));
            c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
            c.ifResult(this.dynRef());
            // A Buffer: the view.
            this.boxBytes(c, (x) => {
              this.pushNewBytesPayload(
                x,
                (y) => {
                  bytes(y);
                  y.structGet(bt, 0);
                  bytes(y);
                  y.structGet(bt, 1);
                  y.localGet(I);
                  y.i32Add();
                  y.localGet(B);
                  y.structNew(bt);
                },
                (y) => y.i32Const(1),
              );
            });
            c.else_();
            // No Buffer flag: a Uint8Array, so TypedArray.prototype.slice,
            // a copy. A Buffer that crossed the generic path is a
            // Uint8Array on this side (SEMANTICS.md S037), so it slices as
            // one too — a copy where Node's Buffer slice is a view (S037's
            // INC-29 U1 amendment registers it).
            this.boxBytes(c, (x) => {
              this.pushNewBytesPayload(
                x,
                (y) => {
                  y.localGet(B);
                  y.arrayNewDefault(bufT);
                  y.refAsNonNull();
                  y.i32Const(0);
                  y.localGet(B);
                  y.structNew(bt);
                },
                (y) => y.i32Const(0),
              );
            });
            c.localTee(E);
            this.bytesPayloadBytes(c, (x) => x.localGet(E));
            c.structGet(bt, 0);
            c.i32Const(0);
            bytes(c);
            c.structGet(bt, 0);
            bytes(c);
            c.structGet(bt, 1);
            c.localGet(I);
            c.i32Add();
            c.localGet(B);
            c.arrayCopy(bufT, bufT);
            c.end();
          });
        }
        if (method === "sort" || method === "toSorted") {
          // Sorting a typed array through a dynamic value, where the static
          // lowering's element type is out of reach.
          this.arm(c, K, [DK.BYTES], () => {
            this.deps.throwError(c, "%Error", "Error", (x) =>
              this.deps.lit(x, `calling '${method}' on a typed array held in a dynamic value is not supported yet`),
            );
            c.refNull(dynT);
          });
        }
        if (method === "constructor" && this.deps.bytesCtor !== undefined) {
          // Unit I: `a.constructor(...)` on a Uint8Array / Buffer held in
          // a dynamic value — calling the constructor is not modeled (the
          // 32-bit kinds take typedArm's same refusal above); catchable,
          // where the arm below would trap.
          this.arm(c, K, [DK.BYTES], () => {
            this.deps.fence(c, (x) =>
              this.deps.lit(x, "calling 'constructor' on a typed array held in a dynamic value is not supported yet"));
            c.refNull(dynT);
          });
        }
        const handle = this.deps.handle;
        if (handle !== undefined) {
          // INC-29 U1: a node:net handle's own members (net.ts), or the
          // loud fence for one it does not model.
          this.arm(c, K, [DK.HANDLE], () => {
            const h = handle.invoke(method);
            if (h !== null) {
              c.localGet(0);
              c.localGet(1);
              c.localGet(2);
              c.call(h);
            } else {
              this.handleFence(c, `'${method}'`);
              c.refNull(dynT);
            }
          });
          this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
        } else {
          this.arm(c, K, [DK.BYTES, DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.HANDLE, DK.JSVAL]));
        }

        // Board #191: the Object.prototype names every remaining kind
        // inherits (OBJ answered them in its own arm).
        if (objProto && method !== "toLocaleString" && method !== "toString") {
          this.arm(c, K, [DK.NUM, DK.BOOL, DK.STR, DK.ARR, DK.FUNC, DK.PROMISE], objProtoCall);
        }

        // Units U3 + U4: a FUNC's own member (an ES5 constructor's static,
        // the Object value's non-enumerable statics) called with `this`
        // bound to the function.
        if (this.objModelLive && !FN_METHODS.has(method)) {
          this.arm(c, K, [DK.FUNC], () => {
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
          });
        }

        // NUM, BOOL, PROMISE, and FUNC/ARR/STR for the names their own
        // prototypes do not declare: JS's own answer.
        throwNotFn();
        this.mb.setBody(
          idx,
          [
            I32, // K
            this.arrRef(), // A
            I32, // N
            I32, // I
            I32, // ARGC
            this.arrRef(), // OUT
            this.dynRef(), // E
            this.dynRef(), // R
            this.dynRef(), // CB
            this.deps.strRef(), // MSG
            this.deps.strRef(), // S
            F64, // F0
            F64, // F1
            this.dynRef(), // M
            I32, // J
            I32, // B
            this.arrRef(), // A2
            this.deps.strRef(), // R2S
          ],
          c.bytes(),
        );
      },
    );
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    invokeRaw: (typeof dynInvokeRawPart)["invokeRaw"];
  }
}
