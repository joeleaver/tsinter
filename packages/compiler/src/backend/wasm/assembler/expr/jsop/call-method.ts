/* Assembler part: walkExprValue's jsOp arms for method calls on a dyn
 * receiver.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../../dynb/layout.js";
import { callCacheableName } from "../../../ic-call.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { F64, I32, type ValType } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { EXC_REF, DYNTHEN_THEN, DYNTHEN_CATCH, DYNTHEN_FINALLY } from "../../consts/layout.js";
import { PROMISE_REACTION_METHODS } from "../../consts/surfaces.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const jsOpCallMethodPart = {
  /** walkExprValue's jsOp arms for method calls on a dyn receiver: a
   * segment of its switch on the op (unit E10b cut it into ordered
   * segments). walkExprValue routes each of this switch's ops here. */
  walkJsOpCallMethod(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {
      case "jsOp": {
        const op = e.op;
        switch (op) {
          // The call family, gate 2: callMethod dispatches through the
          // EXISTING S023-style `dyn.invoke(name)` ladder — built for
          // the checked-dynamic world, reused verbatim under jsval ≡ dyn
          // (its OBJ arm already does keyed-get + FUNC check +
          // this-bracket via thisPush/thisPop around callFn(), which is
          // the "program-defined method" dispatch stage B would
          // otherwise have had to build from scratch; its ARR/STR/FUNC
          // arms already model most of the census's 33-name inventory,
          // extended this gate with STR replace/replaceAll and NUM
          // toFixed/toString — see dynb/names.ts's NUM_METHODS/STR_METHODS).
          // An unmodeled (kind, method) pair throws Node's own
          // catchable "not a function" or (for names invoke() DOES
          // gate but the receiver kind doesn't match) throwUnsupported
          // — never a silent wrong answer, matching S023.
          case "callMethod": {
            if (e.name === undefined) throw new Error("emitter bug: jsOp callMethod without a name");
            const name = e.name;
            // The callee as V8 spells it for "<x> is not a function" (the
            // front end's rendering, board #243 review), else the name.
            const what = e.spelling ?? name;
            // globalGet's CLOSED TABLE (increment 21 stage B, gate 3):
            // jsOp:globalGet never produces a real runtime "ambient
            // object" value — it is recognized here as a STATIC IR
            // SHAPE, `callMethod(globalGet("<Name>"), method, args)`,
            // matched BEFORE walkExpr ever runs on the receiver
            // sub-expression (a bare globalGet reached any other way —
            // not the direct callee/receiver of construct/callMethod —
            // still refuses named, in jsOp's own switch below). This is
            // the design doc's own rule: "the wasm emitter pattern-
            // serves the CLOSED table" rather than building a generic
            // ambient-object representation nothing else needs.
            const globalGetName =
              e.args[0]!.kind === "jsOp" && e.args[0]!.op === "globalGet" ? e.args[0]!.name : undefined;
            if (globalGetName === "AbortSignal") {
              // #227: AbortSignal.timeout(delay) and the argument-less
              // AbortSignal.abort() (fetch.ts); a reason for abort() and
              // AbortSignal.any are not modelled.
              if (this.fetchBlocked) {
                this.refuse("fetch:with-net-or-child", e.loc);
                code.unreachable();
                return;
              }
              if (name === "timeout" && e.args.length === 2) {
                this.walkExpr(e.args[1]!);
                code.call(this.fetch.timeoutFn());
                this.emitPendingCheck();
                return;
              }
              if (name === "abort" && e.args.length === 1) {
                code.call(this.fetch.abortNowFn());
                return;
              }
              this.refuse(name === "abort" ? "fetch:AbortSignal.abort:reason" : `fetch:AbortSignal.${name}`, e.loc);
              code.unreachable();
              return;
            }
            if (globalGetName === "Promise" && name === "all") {
              this.emitIslandPromiseAll(e);
              return;
            }
            if (globalGetName === "Promise" && name === "resolve") {
              // The import bridge's spine (increment 21 stage C,
              // lowering/island/dynamic-import.ts lowerOwnModuleImport): `Promise.resolve()`, ALWAYS
              // zero-arg — the compiler's own synthesis never calls it
              // any other way (a user-visible `Promise.resolve(x)` never
              // reaches jsOp at all: lowering/calls/promise-methods.ts's own coercion routes
              // a jsval receiver through jsBridgePromise + the static
              // promise combinators BEFORE the method call lowers). Mint
              // a promise, settle it FULFILLED with the engine's own
              // undefined (spec: resolve() with no value resolves to
              // undefined), and box it as a dyn PROMISE payload — the
              // SAME struct jsOp:callMethod("then") and jsBridgePromise
              // read back (DK.PROMISE's ref field IS the promise struct
              // itself, an opaque `eq` handle from dyn's own vantage).
              if (e.args.length !== 1) {
                // Unreachable via the compiler's own synthesis (see
                // above), but not validator-guaranteed — a refusal, not
                // an ICE, and under the SAME stable `expr:jsOp` aggregate
                // every other unmodeled jsOp shape uses (bucket names
                // are census currency; a fragmented per-shape name here
                // would be the same mistake jsMarshal's own case once
                // made, F12/SB11's precedent).
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              const p = this.acquireScratch(this.proms.promRef());
              code.call(this.proms.mint());
              code.localSet(p);
              code.localGet(p);
              code.i32Const(EXC_REF);
              code.f64Const(0);
              code.globalGet(this.dyn.undefinedGlobal());
              code.i32Const(-1);
              code.i32Const(1);
              code.call(this.proms.settle());
              code.i32Const(DK.PROMISE);
              code.f64Const(0);
              code.localGet(p);
              code.structNew(this.dyn.dynT());
              this.releaseScratch(this.proms.promRef(), p);
              return;
            }
            if (globalGetName === "JSON" && name === "stringify") {
              // The engine's OWN JSON.stringify (2171's own header) —
              // stringifyDyn is THE existing entry point a dyn-rooted
              // `JSON.stringify` already lowers to (jsonb/dyn-entry.ts's own doc);
              // jsval ≡ dyn makes it directly reusable, unchanged, for
              // an island receiver. `replacer` (args[2]) is not a
              // measured need (2171/2475 both pass `null` or omit it)
              // and is not modeled — a non-null replacer function is a
              // different, unmeasured shape. `space` (args[3]) IS
              // measured (2171: `JSON.stringify(issue, null, 2)`) —
              // built at RUNTIME from the space argument's own dyn kind
              // (NUM → that many spaces, clamped [0,10] per spec; STR →
              // its own text; anything else → no indent), unlike the
              // static `jsonStringify` node's compile-time-folded
              // `indent` field, since a jsOp arg is never a compile-time
              // constant here.
              this.walkExpr(e.args[1]!);
              const v = this.acquireScratch(this.dyn.dynRef());
              code.localSet(v);
              code.localGet(v);
              code.call(this.json.stringifyDyn());
              this.emitPendingCheck();
              const compact = this.acquireScratch(this.strRef);
              code.localSet(compact);
              if (e.args.length > 3) {
                this.walkExpr(e.args[3]!);
                const space = this.acquireScratch(this.dyn.dynRef());
                code.localSet(space);
                const indentStr = this.acquireScratch(this.strRef);
                code.localGet(space);
                code.structGet(this.dyn.dynT(), DYN_KIND);
                code.i32Const(DK.NUM);
                code.i32Eq();
                code.ifResult(this.strRef);
                {
                  const n = this.acquireScratch(F64);
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_NUM);
                  code.f64Trunc();
                  code.f64Const(0);
                  code.f64Max();
                  code.f64Const(10);
                  code.f64Min();
                  code.localSet(n);
                  this.pushStrLit(" ");
                  code.localGet(n);
                  code.call(this.strs.repeat());
                  this.releaseScratch(F64, n);
                }
                code.else_();
                {
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_KIND);
                  code.i32Const(DK.STR);
                  code.i32Eq();
                  code.ifResult(this.strRef);
                  code.localGet(space);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  code.f64Const(0);
                  code.f64Const(10);
                  code.call(this.strs.slice());
                  code.else_();
                  this.pushStrLit("");
                  code.end();
                }
                code.end();
                code.localSet(indentStr);
                this.dyn.boxStr(code, (c) => {
                  c.localGet(compact);
                  c.localGet(indentStr);
                  c.call(this.json.indent());
                });
                this.releaseScratch(this.strRef, indentStr);
                this.releaseScratch(this.dyn.dynRef(), space);
              } else {
                this.dyn.boxStr(code, (c) => c.localGet(compact));
              }
              this.releaseScratch(this.strRef, compact);
              this.releaseScratch(this.dyn.dynRef(), v);
              return;
            }
            if (globalGetName === "Object" && name === "create") {
              // Unit A2: `Object.create(proto)` on the island — a null-
              // prototype object for null, a LINKED object (live
              // delegation, dyn.ts's unit-A2 section) for an object, V8's
              // TypeError for a primitive, a named refusal for the
              // prototypes this tier does not chain through. The
              // properties argument is not modeled.
              if (e.args.length !== 2) {
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              this.walkExpr(e.args[1]!);
              code.call(this.dyn.objCreate());
              this.emitPendingCheck();
              return;
            }
            if (globalGetName === "Number" && (name === "isInteger" || name === "isSafeInteger")) {
              // Oracle-measured (2474's own need): NO coercion — a
              // string that "looks numeric" answers false, same as a
              // NaN/Infinite number. `isSafeInteger` is `isInteger` AND
              // |x| <= 2^53-1 exactly (Number.MAX_SAFE_INTEGER).
              this.walkExpr(e.args[1]!);
              const x = this.acquireScratch(this.dyn.dynRef());
              code.localSet(x);
              this.dyn.boxBool(code, (c) => {
                c.localGet(x);
                c.structGet(this.dyn.dynT(), DYN_KIND);
                c.i32Const(DK.NUM);
                c.i32Eq();
                c.ifResult(I32);
                {
                  c.localGet(x);
                  c.structGet(this.dyn.dynT(), DYN_NUM);
                  const n = this.acquireScratch(F64);
                  c.localSet(n);
                  c.localGet(n);
                  c.f64Trunc();
                  c.localGet(n);
                  c.f64Eq();
                  c.localGet(n);
                  c.localGet(n);
                  c.f64Sub();
                  c.f64Const(0);
                  c.f64Eq(); // finite: n - n === 0 (false for ±Infinity/NaN)
                  c.i32And();
                  if (name === "isSafeInteger") {
                    c.localGet(n);
                    c.i64ReinterpretF64();
                    c.i64Const(0x7fffffffffffffffn);
                    c.i64And();
                    c.f64ReinterpretI64();
                    c.f64Const(9007199254740991);
                    c.f64Le();
                    c.i32And();
                  }
                  this.releaseScratch(F64, n);
                }
                c.else_();
                c.i32Const(0);
                c.end();
              });
              this.releaseScratch(this.dyn.dynRef(), x);
              return;
            }
            this.walkExpr(e.args[0]!);
            const recv = this.acquireScratch(this.dyn.dynRef());
            code.localSet(recv);
            // toUpperCase/toLowerCase: casing.ts's EXISTING static
            // case-mapping helpers (increment 20's libunicode port,
            // already used for plain `string`-typed receivers,
            // emitter.ts:7970) — dyn.invoke()'s ladder has no case-
            // mapping arm of its own (measured: 1595/761/762/762's
            // `.toUpperCase()` on `any`-typed receivers is the need;
            // reusing the SAME tables rather than a second port).
            // Receiver-kind checked at runtime (compile-time `name` is
            // known, but the receiver's KIND is not); any OTHER kind
            // (Node would throw "X.prototype.toUpperCase is not a
            // function" or similar) falls through to the normal
            // `dyn.invoke` path below, which answers Node's own
            // catchable "not a function", or calls an object's own member.
            if (name === "toUpperCase" || name === "toLowerCase") {
              const { member, args, callFound } = this.emitMemberThenArgs(e, name, what, recv);
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.STR);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              this.dyn.boxStr(code, (c) => {
                c.localGet(recv);
                c.structGet(this.dyn.dynT(), DYN_REF);
                emitFlatCast(c, this.strType);
                c.call(name === "toUpperCase" ? this.casing.toUpperCase() : this.casing.toLowerCase());
              });
              code.else_();
              callFound();
              code.end();
              this.emitPendingCheck();
              this.releaseMemberThenArgs(member, args);
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // split: strings.ts's EXISTING static `.split()` (761's
            // measured need, `s.split(" ")` on an `any`-typed receiver
            // — the STATIC-string form used elsewhere, e.g. 1113,
            // already worked before this gate; only the island-routed
            // form was missing). Its result is a vector of RAW strings
            // (strings.ts's own vec(str) type), each boxed into a dyn
            // STR to build the dyn ARR jsval callers expect. The
            // separator gets `dyn.toStr()` (review round 1, SB6 —
            // ECMA-262 String.prototype.split ToString's its separator
            // argument; oracle-measured `"a1b2c1d".split(1)` →
            // `["a","b2c","d"]`, a bare `refCast` on a non-STR argument
            // would trap instead).
            if (name === "split") {
              const { member, args, callFound } = this.emitMemberThenArgs(e, name, what, recv);
              const strValType: ValType = this.strVal;
              const vecInfo = this.vecs.info("vec(str)", strValType, strValType, "string");
              const vecOfStrType: ValType = { kind: "ref", nullable: true, typeIndex: vecInfo.struct };
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.STR);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              {
                const vecOfStr = this.acquireScratch(vecOfStrType);
                // No separator reads as undefined.
                const sepRecv = this.acquireScratch(this.dyn.dynRef());
                if (args[0] === undefined) code.globalGet(this.dyn.undefinedGlobal());
                else code.localGet(args[0]);
                code.localSet(sepRecv);
                // The limit: an undefined one is the no-limit form.
                const limRecv = args[1] ?? -1;
                const limGiven = (): void => {
                  code.localGet(limRecv);
                  code.structGet(this.dyn.dynT(), DYN_KIND);
                  code.i32Const(DK.UNDEF);
                  code.i32Ne();
                };
                const splitByString = (): void => {
                  if (limRecv >= 0) {
                    // A string separator with a limit: not modelled here.
                    limGiven();
                    code.ifVoid();
                    this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, "'String.prototype.split' with a limit on a dynamic string and a non-RegExp separator is not supported yet"));
                    code.end();
                  }
                  code.localGet(recv);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  // An undefined separator answers the whole string, as any
                  // separator longer than the string does.
                  code.localGet(sepRecv);
                  code.structGet(this.dyn.dynT(), DYN_KIND);
                  code.i32Const(DK.UNDEF);
                  code.i32Eq();
                  code.ifResult(this.strRef);
                  code.localGet(recv);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  this.pushStrLit(" ");
                  code.call(this.concatHelper());
                  code.else_();
                  code.localGet(sepRecv);
                  code.call(this.dyn.toStr());
                  code.end();
                  code.call(this.strs.split());
                };
                if (this.dyn.regexLive) {
                  // A RegExp separator held in a dynamic value (a typed
                  // RegExp shared into dynamic code): Symbol.split with the
                  // typed matcher (regex-stateb/split.ts), never its text.
                  const rowVec = this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
                  if (rowVec.struct !== vecInfo.struct) throw new Error("wasm emitter bug: regex split rows are not the string vector");
                  const reT: ValType = { kind: "ref", nullable: true, typeIndex: this.regex.regexType };
                  const reL = this.acquireScratch(reT);
                  code.localGet(sepRecv);
                  code.call(this.dyn.regexOrNull());
                  code.localTee(reL);
                  code.refIsNull();
                  code.ifResult(vecOfStrType);
                  splitByString();
                  code.else_();
                  code.localGet(recv);
                  code.structGet(this.dyn.dynT(), DYN_REF);
                  emitFlatCast(code, this.strType);
                  code.localGet(reL);
                  if (limRecv >= 0) {
                    // ToNumber of the raw limit; the helper applies ToUint32.
                    limGiven();
                    code.ifResult(F64);
                    code.localGet(limRecv);
                    code.call(this.dynToNumberFn());
                    code.else_();
                    code.f64Const(0);
                    code.end();
                    limGiven();
                  } else {
                    code.f64Const(0);
                    code.i32Const(0);
                  }
                  code.call(this.regexState.split());
                  code.end();
                  this.releaseScratch(reT, reL);
                } else {
                  splitByString();
                }
                code.localSet(vecOfStr);
                const outArr = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(outArr);
                const i = this.acquireScratch(I32);
                code.i32Const(0);
                code.localSet(i);
                code.block();
                code.loop();
                code.localGet(i);
                code.localGet(vecOfStr);
                code.structGet(vecInfo.struct, 0); // VEC_LEN
                code.i32GeS();
                code.brIf(1);
                code.localGet(outArr);
                // A capture group that did not participate is undefined
                // (a null element of the typed row).
                const elt = this.acquireScratch(strValType);
                code.localGet(vecOfStr);
                code.structGet(vecInfo.struct, 1); // VEC_BUF
                code.localGet(i);
                code.arrayGet(vecInfo.bufType);
                code.localTee(elt);
                code.refIsNull();
                code.ifResult(this.dyn.dynRef());
                code.globalGet(this.dyn.undefinedGlobal());
                code.else_();
                this.dyn.boxStr(code, (c) => c.localGet(elt));
                code.end();
                this.releaseScratch(strValType, elt);
                code.call(this.dyn.arrPush());
                code.localGet(i);
                code.i32Const(1);
                code.i32Add();
                code.localSet(i);
                code.br(0);
                code.end();
                code.end();
                this.dyn.boxArr(code, (c) => c.localGet(outArr));
                this.releaseScratch(I32, i);
                this.releaseScratch(this.dyn.arrRef(), outArr);
                this.releaseScratch(this.dyn.dynRef(), sepRecv);
                this.releaseScratch(vecOfStrType, vecOfStr);
              }
              code.else_();
              {
                // Any other receiver (`(5 as any).split(...)`): its own or
                // inherited member, called with the same arguments, else
                // Node's catchable "is not a function".
                callFound();
              }
              code.end();
              this.emitPendingCheck();
              this.releaseMemberThenArgs(member, args);
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // then / catch / finally on an `any` receiver (boards #177,
            // #182): a PROMISE receiver takes the reaction trio
            // (%w.dynthen.go — the same machinery an `unknown` receiver's
            // dynInvoke uses: a rejection passes through to the derived
            // promise, a returned promise is adopted with Node's two jobs,
            // 0-2 handlers, `.finally` waits for its handler's result).
            // Any other receiver takes the generic dispatch unchanged (an
            // object's own callable `then` is called; anything else is
            // Node's "... is not a function"). Evaluation order is the
            // receiver, the member (U8e), the arguments, then the call. The import
            // spine's `then` is NOT taken here: it keeps thenRx below
            // (isImportSpineThen; board #181 owns its timing).
            if (PROMISE_REACTION_METHODS.has(name) && !this.isImportSpineThen(e)) {
              this.markDynPromGate();
              const dynRef = this.dyn.dynRef();
              const memberR = this.emitMethodLookup(name, recv, false);
              const argsVecR = this.acquireScratch(this.dyn.arrRef());
              this.newArgVec(code);
              code.localSet(argsVecR);
              for (let i = 1; i < e.args.length; i++) {
                code.localGet(argsVecR);
                this.walkExpr(e.args[i]!);
                code.call(this.dyn.arrPush());
              }
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.PROMISE);
              code.i32Eq();
              code.ifResult(dynRef);
              code.localGet(recv);
              code.localGet(argsVecR);
              code.i32Const(name === "then" ? DYNTHEN_THEN : name === "catch" ? DYNTHEN_CATCH : DYNTHEN_FINALLY);
              code.call(this.dynThenGoFn(e.loc));
              code.else_();
              code.localGet(recv);
              code.localGet(argsVecR);
              this.pushStrLit(what);
              code.localGet(memberR);
              this.emitAskingView(code, e.viewResult, memberR, () => code.call(this.callIc().invokeFound(name)));
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.arrRef(), argsVecR);
              this.releaseScratch(dynRef, memberR);
              this.releaseScratch(dynRef, recv);
              return;
            }
            // then: the import bridge's OTHER spine half
            // (lowering/island/dynamic-import.ts lowerOwnModuleImport) — `Promise.resolve().then(builder)`.
            // Since boards #177/#182 ONLY the spine reaches this arm (the
            // block above takes every other then/catch/finally).
            // Reached with a RUNTIME-kind check (not a static globalGet
            // shape match, unlike resolve): the receiver here is
            // `resolved`, an ordinary jsOp result, not a literal
            // globalGet node. Any OTHER receiver kind — unreachable
            // through the compiler's own synthesis, but not assumed —
            // falls through to the SAME generic `dyn.invoke("then")`
            // path below, which is NOT unconditionally Node's "is not a
            // function": invoke's OBJ arm dispatches OWN members FIRST
            // (own-property shadowing, matching JS), so an OBJ receiver
            // with its OWN `then` FUNC member calls IT correctly —
            // measured directly, `o.then(5)` on a plain object owning a
            // `then` method answers Node's own result. "then" is in
            // none of dyn.ts's *_METHODS tables, so it is ONLY a
            // receiver with no own `then` (any non-OBJ kind, or an OBJ
            // lacking the member) that reaches Node's catchable "is not
            // a function" tail. May throw: the handler itself can
            // throw, and that throw must reject the chained promise,
            // never propagate through this call (a reaction runs inside
            // the microtask drain loop, with no enclosing try to catch
            // it otherwise).
            if (name === "then") {
              if (e.args.length !== 2) {
                // Unreachable via the compiler's own synthesis, but not
                // validator-guaranteed — a refusal, not an ICE, under
                // the same stable `expr:jsOp` aggregate as resolve's
                // arity guard above (F12/SB11's precedent: no fragmented
                // per-shape bucket names).
                this.refuse(`expr:${e.kind}`, e.loc);
                code.unreachable();
                return;
              }
              code.localGet(recv);
              code.structGet(this.dyn.dynT(), DYN_KIND);
              code.i32Const(DK.PROMISE);
              code.i32Eq();
              code.ifResult(this.dyn.dynRef());
              {
                this.walkExpr(e.args[1]!);
                const handler = this.acquireScratch(this.dyn.dynRef());
                code.localSet(handler);
                const dst = this.acquireScratch(this.proms.promRef());
                code.call(this.proms.mint());
                code.localSet(dst);
                const src = this.acquireScratch(this.proms.promRef());
                code.localGet(recv);
                code.structGet(this.dyn.dynT(), DYN_REF);
                code.refCast(this.proms.promT);
                code.localSet(src);
                code.localGet(src);
                this.pushReactionClosure(code, this.thenReactionFn(e.loc));
                code.localGet(dst);
                code.localGet(src);
                code.localGet(handler);
                code.structNew(this.thenEntryType());
                code.call(this.proms.subscribeHandled());
                code.i32Const(DK.PROMISE);
                code.f64Const(0);
                code.localGet(dst);
                code.structNew(this.dyn.dynT());
                this.releaseScratch(this.proms.promRef(), src);
                this.releaseScratch(this.proms.promRef(), dst);
                this.releaseScratch(this.dyn.dynRef(), handler);
              }
              code.else_();
              {
                const argsVecT = this.acquireScratch(this.dyn.arrRef());
                this.newArgVec(code);
                code.localSet(argsVecT);
                for (let i = 1; i < e.args.length; i++) {
                  code.localGet(argsVecT);
                  this.walkExpr(e.args[i]!);
                  code.call(this.dyn.arrPush());
                }
                code.localGet(recv);
                code.localGet(argsVecT);
                this.pushStrLit(what);
                code.call(this.dyn.invoke(name));
                this.releaseScratch(this.dyn.arrRef(), argsVecT);
              }
              code.end();
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            // U8e: the call cache (ic-call.ts).
            if (callCacheableName(name)) {
              this.emitCachedCall(e.args.slice(1), name, what, recv, e.viewResult);
              this.emitPendingCheck();
              this.releaseScratch(this.dyn.dynRef(), recv);
              return;
            }
            const argsVec = this.acquireScratch(this.dyn.arrRef());
            this.newArgVec(code);
            code.localSet(argsVec);
            for (let i = 1; i < e.args.length; i++) {
              code.localGet(argsVec);
              this.walkExpr(e.args[i]!);
              code.call(this.dyn.arrPush());
            }
            code.localGet(recv);
            code.localGet(argsVec);
            this.pushStrLit(what);
            code.call(this.dyn.invoke(name));
            this.emitPendingCheck();
            this.releaseScratch(this.dyn.dynRef(), recv);
            this.releaseScratch(this.dyn.arrRef(), argsVec);
            return;
          }
        }
      }
    }
  },

  /** A method call's member lookup, then its arguments into locals, as
   * JavaScript orders them, for a call that splits on the receiver's kind
   * afterwards. `callFound` emits the call of what was found; the caller
   * releases the locals (releaseMemberThenArgs). */
  emitMemberThenArgs(e: WExpr & { kind: "jsOp" }, name: string, what: string, recv: number): { member: number; args: number[]; callFound: () => void } {
    const code = this.fn.code;
    const dynRef = this.dyn.dynRef();
    const member = this.emitMethodLookup(name, recv, false);
    const args = e.args.slice(1).map((arg) => {
      this.walkExpr(arg);
      const a = this.acquireScratch(dynRef);
      code.localSet(a);
      return a;
    });
    const callFound = (): void => {
      const vec = this.acquireScratch(this.dyn.arrRef());
      this.newArgVec(code);
      code.localSet(vec);
      for (const a of args) {
        code.localGet(vec);
        code.localGet(a);
        code.call(this.dyn.arrPush());
      }
      code.localGet(recv);
      code.localGet(vec);
      this.pushStrLit(what);
      code.localGet(member);
      this.emitAskingView(code, e.viewResult, member, () => code.call(this.callIc().invokeFound(name)));
      this.releaseScratch(this.dyn.arrRef(), vec);
    };
    return { member, args, callFound };
  },

  releaseMemberThenArgs(member: number, args: readonly number[]): void {
    for (let i = args.length - 1; i >= 0; i--) this.releaseScratch(this.dyn.dynRef(), args[i]!);
    this.releaseScratch(this.dyn.dynRef(), member);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkJsOpCallMethod: (typeof jsOpCallMethodPart)["walkJsOpCallMethod"];
    emitMemberThenArgs: (typeof jsOpCallMethodPart)["emitMemberThenArgs"];
    releaseMemberThenArgs: (typeof jsOpCallMethodPart)["releaseMemberThenArgs"];
  }
}
