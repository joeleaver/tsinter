/* Assembler part: walkExprValue's libCall arms for the dyn object
 * helpers: keys, assign, spread packs, structuredClone, instanceof of
 * errors, defineProperties, iteration, typeof and toString.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../../ir/nodes.js";
import { CI_PRE } from "../../../classes.js";
import { bytesInstance, bytesProtoLive, pushHasBytesLink } from "../../../dynb/bytes-proto.js";
import { bytesToStrMember } from "../../../dynb/bytes-proto-text.js";
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO } from "../../../dynb/layout.js";
import { icCacheableKey } from "../../../ic-read.js";
import { emitFlatCast } from "../../../stringsb/flat.js";
import { Code } from "../../../code.js";
import { F64, I32, type ValType } from "../../../module.js";
import type { WExpr } from "../../../smb/wir.js";
import { ERR_NAME, ERR_MESSAGE, EQ_HEAP } from "../../consts/layout.js";
import type { Assembler } from "../../../emitter.js";
import type { PartMethods } from "../../../../../partial-class/install-part.js";

export const libCallDynPart = {
  /** walkExprValue's libCall arms for the dyn object helpers: keys,
   * assign, spread packs, structuredClone, instanceof of errors,
   * defineProperties, iteration, typeof and toString: a run of its
   * if-chain (unit E10b cut it into ordered segments). Returns false
   * when none of them matched, and walkExprValue tries the next segment. */
  walkLibCallDyn(e: WExpr, code: Code): false | undefined {
    switch (e.kind) {
      case "libCall":
        if (e.fn === "dyn.keySet") {
          // `d[k] = v` where the RECEIVER is the dynamic thing. The
          // helper throws Node's TypeErrors on the receivers that cannot
          // take a property, so the site owns a pending check.
          if (this.domexLive) {
            // A DOMException's name, message and code are getter-only in
            // Node (a strict write throws, a sloppy one is ignored). Its
            // dynamic view (a caught `e`, an untyped parameter) would
            // otherwise take the write and read it back (board #198), so
            // in a module that can mint a DOMException the write is the
            // typed arm's named run-time refusal, after the receiver, key
            // and value are evaluated. An ordinary Error's view keeps
            // today's store (board #199).
            const dynRef = this.dyn.dynRef();
            const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
            const d = this.acquireScratch(dynRef);
            const k = this.acquireScratch(this.strRef);
            const v = this.acquireScratch(dynRef);
            const er = this.acquireScratch(errRef);
            this.walkExpr(e.args[0]!);
            code.localSet(d);
            this.walkExpr(e.args[1]!);
            this.guardDynKeyTop(e.args[1]!);
            code.localSet(k);
            this.walkExpr(e.args[2]!);
            code.localSet(v);
            code.localGet(d);
            code.call(this.dyn.toError());
            code.localTee(er);
            code.refIsNull();
            code.ifResult(I32);
            code.i32Const(0);
            code.else_();
            this.emitIsDomexInto(code, er);
            code.end();
            this.openIf();
            for (const field of ["name", "message", "code"]) {
              code.localGet(k);
              this.pushStrLitInto(code, field);
              code.call(this.strEqHelper());
              this.openIf();
              this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, `writing a DOMException's ${field} is not supported yet (Node's ${field} is getter-only)`), null);
              code.call(this.reportUncaughtHelper());
              this.close();
            }
            this.close();
            code.localGet(d);
            code.localGet(k);
            code.localGet(v);
            code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
            this.emitPendingCheck();
            this.releaseScratch(errRef, er);
            this.releaseScratch(dynRef, v);
            this.releaseScratch(this.strRef, k);
            this.releaseScratch(dynRef, d);
            return;
          }
          const k1 = e.args[1]!;
          if (k1.kind === "strLit" && icCacheableKey(k1.value)) {
            // U8c: a literal-key write through the store cache.
            this.emitIcSet(k1.value, (e as { sloppy?: boolean }).sloppy === true, e.args[0]!, e.args[2]!);
            this.emitPendingCheck();
            return;
          }
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call((e as { sloppy?: boolean }).sloppy === true ? this.dyn.sloppySet() : this.dyn.keySet());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.hasOwn") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          code.call(this.dyn.hasOwn());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.argStr") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.i32Const((e.args[3] as { value: number }).value);
          code.call(this.dynArgStrHelper());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.hasKey") {
          // `k in obj` with a runtime key on a dyn receiver (GH #91). JS
          // evaluates the KEY first (args are [receiver, key]); the
          // presence walk is dyn.ts's hasKey. May throw (the primitive
          // receiver's TypeError, the named refusals) — a wasm-only throw,
          // so the may-throw view reads it as one (spawnSyncMayThrowView).
          const d = this.acquireScratch(this.dyn.dynRef());
          const k = this.acquireScratch(this.strRef);
          this.walkExpr(e.args[1]!);
          this.guardDynKeyTop(e.args[1]!);
          code.localSet(k);
          this.walkExpr(e.args[0]!);
          code.localSet(d);
          code.localGet(d);
          code.localGet(k);
          code.call(this.dyn.hasKey());
          this.releaseScratch(this.strRef, k);
          this.releaseScratch(this.dyn.dynRef(), d);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.objKeys" || e.fn === "dyn.objValues" || e.fn === "dyn.objEntries") {
          // One walk, three modes — the runtime's own shape
          // (scr_dyn_objwalk). Nullish receivers throw ToObject's
          // TypeError, so all three carry the pending check.
          this.walkExpr(e.args[0]!);
          code.i32Const(e.fn === "dyn.objKeys" ? 0 : e.fn === "dyn.objValues" ? 1 : 2);
          code.call(this.dyn.objWalkUser());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.objEntriesSym") {
          // the entries walk with objWalk's symbol bit (a module holding
          // no symbol has no symbol key: the plain entries walk)
          this.walkExpr(e.args[0]!);
          code.i32Const(this.dyn.symLive ? 2 | 8 : 2);
          code.call(this.dyn.objWalkUser());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assign") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.assign());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.propKey") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.propKey());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assignExcept") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(this.dyn.assignExcept());
          this.emitPendingCheck();
          return;
        }
        /* INC-27 U5: Object.create(null), variadic Object.assign's source
         * pack and structuredClone. */
        if (e.fn.startsWith("om.")) {
          this.emitObjModelLibCall(e);
          return;
        }
        if (e.fn === "dyn.objCreateNullProto") {
          // A fresh object whose payload carries the null-prototype flag
          // (dyn.ts OBJ_PROTO) — the flag every reader already
          // honours (inspect's `[Object: null prototype]` form, deep
          // equality's prototype test).
          this.dyn.boxObj(code, (c) => this.dyn.pushNewObj(c, true));
          return;
        }
        if (e.fn === "dyn.packPush") {
          // A plain source joins the pack (always a fresh dyn array).
          this.dyn.arrPayload(code, () => this.walkExpr(e.args[0]!));
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.arrPush());
          return;
        }
        if (e.fn === "dyn.packPushSpread" || e.fn === "dyn.packPushSpreadIter") {
          // A spread source flattens into the pack: the single last
          // spread takes V8's apply-path texts (the front end passes the
          // source spelling), every other position the iterator path's.
          const iterPath = e.fn === "dyn.packPushSpreadIter";
          this.dyn.arrPayload(code, () => this.walkExpr(e.args[0]!));
          this.walkExpr(e.args[1]!);
          const what = e.args[2];
          if (!iterPath && what?.kind === "strLit" && what.value === "") {
            // No CallPrinter rendering for this source (the front end's
            // v8Source): a nullish one refuses by name.
            const src = this.acquireScratch(this.dyn.dynRef());
            code.localTee(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.UNDEF);
            code.i32Eq();
            code.localGet(src);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.NULL);
            code.i32Eq();
            code.i32Or();
            code.ifVoid();
            this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, "spreading null or undefined from this expression into a call is not supported yet"), null);
            code.end();
            this.emitPendingCheck();
            code.localGet(src);
            this.releaseScratch(this.dyn.dynRef(), src);
          }
          if (iterPath) this.pushStrLit("");
          else this.walkExpr(e.args[2]!);
          code.i32Const(iterPath ? 1 : 0);
          code.call(this.dyn.spreadPush());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.assignAll") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.assignAll());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.structuredClone") {
          // Both arguments evaluate, then the options validate, then the
          // value clones (section above scValidateHelper).
          const dynRef = this.dyn.dynRef();
          const v = this.acquireScratch(dynRef);
          this.walkExpr(e.args[0]!);
          code.localSet(v);
          this.walkExpr(e.args[1]!);
          code.call(this.scValidateHelper());
          this.emitPendingCheck();
          code.localGet(v);
          code.f64Const(0);
          code.call(this.vecs.newLen(this.dynVecInfo()));
          code.f64Const(0);
          code.call(this.vecs.newLen(this.dynVecInfo()));
          code.call(this.scCloneHelper());
          this.releaseScratch(dynRef, v);
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.cloneMissing") {
          // structuredClone() with no argument — Node's message verbatim
          // (its own template wraps the text twice).
          this.emitSetCellError(
            code,
            "%TypeError",
            "TypeError",
            (c) => this.pushStrLitInto(c, 'The "The value argument must be specified" argument must be specified'),
            "ERR_MISSING_ARGS",
          );
          code.refNull(this.dyn.dynT());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.cloneTransferFail") {
          // A transfer list naming a value this tier cannot transfer.
          this.emitSetCellError(
            code,
            "%DOMException",
            "DataCloneError",
            (c) => this.pushStrLitInto(c, "Found invalid value in transferList."),
            null,
          );
          code.refNull(this.dyn.dynT());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "sym.keyStr") {
          this.walkExpr(e.args[0]!);
          code.call(this.syms.keyStr());
          return;
        }
        if (e.fn === "dyn.keyText") {
          this.walkExpr(e.args[0]!);
          this.dyn.keyText(code);
          return;
        }
        if (e.fn === "dyn.keyGuard") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.keyGuard());
          return;
        }
        if (e.fn === "dyn.ownSymbols") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.ownSymbols());
          return;
        }
        if (e.fn === "error.stackReset") {
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.errStackReset());
          return;
        }
        if (e.fn === "dyn.errInstanceof" || e.fn === "dyn.errInstanceofClass") {
          // `x instanceof <builtin error class>` on a dyn value: only a
          // value that came from an error (the identity cache) is one,
          // and it is an instance when its class sits inside the tested
          // class's preorder interval. `dyn.errInstanceofClass` names a
          // program's own Error subclass (its IR class name).
          const kindArg = e.args[1]!;
          const entry =
            e.fn === "dyn.errInstanceofClass"
              ? kindArg.kind === "strLit" ? [kindArg.value] : undefined
              : kindArg.kind === "numLit" ? [...RUNTIME_ERROR_CLASSES].find(([, v]) => v.kind === kindArg.value) : undefined;
          const meta = entry === undefined ? undefined : this.classes.meta(entry[0]);
          if (meta === undefined) {
            this.refuse(`libCall:${e.fn}`, e.loc);
            code.unreachable();
            return;
          }
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
          const er = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          // GH #238 (review): an error prototype object on the left stops.
          if (this.dyn.errProtoLive) {
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'instanceof' with, on its left,");
          }
          if (e.inherited === true && bytesProtoLive(this.dyn)) code.call(bytesInstance(this.dyn));
          code.call(this.dyn.toError());
          code.localTee(er);
          code.refIsNull();
          this.openIfResult(I32);
          code.i32Const(0);
          code.else_();
          code.localGet(er);
          code.structGet(this.exc().errT, 0);
          code.structGet(this.classes.ci(), CI_PRE);
          code.i32Const(meta.pre);
          code.i32Sub();
          code.i32Const(meta.post - meta.pre);
          code.i32LeU();
          this.close();
          this.releaseScratch(errRef, er);
          return;
        }
        if (e.fn === "error.domClone") {
          // structuredClone of a statically typed DOMException: the
          // options validate first, then a fresh DOMException with the
          // name and message copied — its code re-derives from the name
          // and its cause does not serialize.
          const exc = this.exc();
          const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
          const src = this.acquireScratch(errRef);
          this.walkExpr(e.args[0]!);
          code.localSet(src);
          this.walkExpr(e.args[1]!);
          code.call(this.scValidateHelper());
          this.emitPendingCheck();
          code.globalGet(this.classes.vtGlobal("%DOMException"));
          code.localGet(src);
          code.structGet(exc.errT, ERR_NAME);
          code.localGet(src);
          code.structGet(exc.errT, ERR_MESSAGE);
          code.refNull(this.strType);
          code.refNull(EQ_HEAP); // ERR_BOX (GH #146)
          code.structNew(exc.errT);
          this.releaseScratch(errRef, src);
          return;
        }
        if (e.fn === "dyn.defineProps") {
          // Object.defineProperties(target, descs) — P4 (board #98). The
          // helper throws Node's TypeErrors (non-object target, nullish
          // descs, a non-object-like descriptor value), the loud
          // not-yet-supported Errors (an accessor descriptor; H-1's
          // non-enumerable OBJ-target write), or answers the target —
          // every path is may-throw, so the site owns the pending check.
          //
          // A descriptor the front end could not hold as a dyn value (an
          // accessor descriptor `{ get() {...} }`, a record with function
          // fields) arrives as a deferred-fence CLOSURE, which only fires
          // when CALLED — read as a descriptor it would define `undefined`
          // silently. Each such descriptor raises its own fence here, at
          // the defineProperties site, after the target and before any
          // member is defined.
          this.walkExpr(e.args[0]!);
          const fenceMessages: { message: string; code: string }[] = [];
          const descs = e.args[1]!;
          if (descs.kind === "dynObjLit") {
            for (const f of descs.fields ?? []) {
              const v = f.value;
              if (v.kind !== "dynFrom" || v.value.kind !== "closure") continue;
              const lifted = this.funcByName.get(v.value.fnName);
              const only = lifted?.body.length === 1 ? lifted.body[0] : undefined;
              if (only?.kind === "runtimeFence" && only.code !== "SC9002") fenceMessages.push({ message: only.message, code: only.code });
            }
          }
          this.walkExpr(e.args[1]!);
          if (fenceMessages.length > 0) {
            const first = fenceMessages[0]!;
            code.drop();
            code.drop();
            this.emitFenceFatalLit(first.message);
            return;
          }
          code.call(this.dyn.defineProps());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.iterPack") {
          // The for-of / rest drain over a dyn source. The second
          // argument is the compile-time refusal text (empty where the
          // value's own kind wording is wanted instead).
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(this.dyn.iterPack());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.iterLive" || e.fn === "dyn.iterLiveStop" || e.fn === "dyn.delegateSrc" || e.fn === "dyn.iterOpen") {
          // GH #119: the for-of source — a dyn array itself, read live.
          // `yield*` takes the same source, other objects fenced (GH #613);
          // iterLiveStop, a head the lowering does not spell (S017).
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          code.call(
            e.fn === "dyn.iterLive" ? this.dyn.iterLive()
              : e.fn === "dyn.iterLiveStop" ? this.dyn.iterLiveStop()
              : e.fn === "dyn.iterOpen" ? this.dyn.iterOpen() : this.dyn.delegateSrc(),
          );
          this.emitPendingCheck();
          return;
        }
        if ((this.builtinObjLive || this.iterCursorsLive) && (e.fn === "dyn.arrLen" || e.fn === "dyn.arrAt")) {
          // GH #183/#185: the pack may be an untyped Map walked live; GH
          // #655: or the cursor over an instance's own iterator, whose
          // next() may throw.
          this.walkExpr(e.args[0]!);
          if (e.fn === "dyn.arrAt") this.walkExpr(e.args[1]!);
          code.call(e.fn === "dyn.arrLen" ? this.dyn.forOfLen() : this.dyn.forOfAt());
          if (this.iterCursorsLive && e.fn === "dyn.arrLen") this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.iterHole") {
          // GH #183/#185: a live Map walk's deleted slot (never otherwise).
          this.walkExpr(e.args[0]!);
          if (this.builtinObjLive) {
            code.call(this.dyn.iterHoleBox());
            code.refEq();
          } else {
            code.drop();
            code.i32Const(0);
          }
          return;
        }
        if (e.fn === "dyn.iterDone") {
          this.walkExpr(e.args[0]!);
          if (this.builtinObjLive) code.call(this.dyn.forOfDone());
          else code.drop();
          return;
        }
        if (e.fn === "dyn.iterClose") {
          // GH #655: nothing to close where no class instance iterates.
          if (!this.iterCursorsLive) {
            for (const a of e.args) {
              this.walkExpr(a);
              code.drop();
            }
            return;
          }
          for (const a of e.args) this.walkExpr(a);
          code.call(this.dyn.iterClose());
          this.emitPendingCheck();
          return;
        }
        if (e.fn === "dyn.arrLen") {
          // The pack's length and element reads: an ARR by construction
          // (the defensive arms in C cover nothing this lowering reaches).
          // Neither throws.
          this.walkExpr(e.args[0]!);
          // The box is already on the stack, so the payload cast and the
          // length read run over it in place (the no-op pusher).
          this.dyn.arrLen(code, (c) => this.dyn.arrPayload(c, () => {}));
          code.f64ConvertI32U();
          return;
        }
        if (e.fn === "dyn.arrAt") {
          const d = this.acquireScratch(this.dyn.arrRef());
          const x = this.acquireScratch(F64);
          this.walkExpr(e.args[0]!);
          this.dyn.arrPayload(code, () => {});
          code.localSet(d);
          this.walkExpr(e.args[1]!);
          code.localSet(x);
          // The RANGE test runs in f64 and the truncation only inside the
          // in-range arm: i32.trunc_f64_s TRAPS on a negative, fractional-
          // past-the-end or NaN index, where C answers the undefined
          // singleton. Both operands are pure compares on a local, so the
          // non-short-circuiting `and` is safe here.
          code.localGet(x);
          code.f64Const(0);
          code.f64Ge();
          code.localGet(x);
          this.dyn.arrLen(code, (c) => c.localGet(d));
          code.f64ConvertI32U();
          code.f64Lt();
          code.i32And();
          this.openIfResult(this.dyn.dynRef());
          this.dyn.arrGet(
            code,
            (c) => c.localGet(d),
            (c) => {
              c.localGet(x);
              c.i32TruncF64S();
            },
          );
          code.else_();
          code.globalGet(this.dyn.undefinedGlobal());
          this.close();
          this.releaseScratch(F64, x);
          this.releaseScratch(this.dyn.arrRef(), d);
          return;
        }
        if (e.fn === "dyn.typeof") {
          // Bare `typeof u` on a dyn value — scr_dyn_typeof's kind→string
          // table. (The COMPARED forms never arrive here: the frontend
          // folds `typeof u === "string"` into a dynTest.)
          this.walkExpr(e.args[0]!);
          code.call(this.dyn.typeOf());
          return;
        }
        if (e.fn === "dyn.this") {
          // The ambient receiver — `scr_dyn_this_get` ported
          // (dyn.ts's thisGet/thisPush/thisPop, wired at the OBJ-method
          // and FUNC apply/call dyn.invoke arms). No arguments: the
          // read is a pure top-of-stack peek.
          code.call(this.dyn.thisGet());
          return;
        }
        if (e.fn === "dyn.toString") {
          // PASS 2 (stream increment 22): a dyn value's `.toString(enc?)`
          // (lowering/calls/dyn-receiver.ts) — the SHARED-prototype method with its
          // own receiver-kind dispatch, "a stream chunk's common
          // consumption" per that file's own comment: a BYTES-kind
          // receiver decodes per the (always compile-time-literal, per
          // bufEncoding) encoding argument; every other kind answers
          // exactly what the general ToString conversion (`dyn.toStr()`,
          // already used everywhere else — template literals, String(),
          // concatenation) already produces. The THIRD argument is the
          // call's source spelling: a null-prototype object has no
          // toString at all, so in a module that can build one (INC-27
          // U5) that receiver throws Node's catchable "<spelling> is not a
          // function" TypeError (C's scr_dyn_to_string_method).
          const encArg = e.args[1]!;
          if (encArg.kind !== "strLit") {
            throw new Error("wasm emitter bug: dyn.toString's encoding argument must be a compile-time literal (lowering/calls/dyn-receiver.ts's own construction)");
          }
          const recvT = this.dyn.dynRef();
          const recv = this.acquireScratch(recvT);
          this.walkExpr(e.args[0]!);
          code.localSet(recv);
          // GH #285: undefined and null have no members at all.
          code.localGet(recv);
          code.call(this.dyn.nullishRecv("toString"));
          this.emitPendingCheck();
          // GH #134: a `toString` member to find on an object or function
          // (own, or inherited through an A2 link) is the one called, with
          // `this` = the receiver (dyn.ts toStrMember). Its STRING answer
          // is the result; anything else comes back as the receiver and
          // takes the kind dispatch below. The encoding literal is ""
          // when the call has no argument (lowering/calls/dyn-receiver.ts).
          const member = this.acquireScratch(recvT);
          const pushSpelling = (): void => {
            if (e.args[2] === undefined) this.pushStrLit("toString");
            else this.walkExpr(e.args[2]);
          };
          const linked = bytesProtoLive(this.dyn);
          if (linked) {
            // GH #914: a byte array with a replaced prototype calls the
            // member with the argument itself.
            const arg = e.args[3];
            pushHasBytesLink(this.dyn, code, recv);
            this.openIfResult(recvT);
            code.localGet(recv);
            pushSpelling();
            if (arg === undefined) code.refNull(this.dyn.dynT());
            else if (arg.type.kind === "dyn") this.walkExpr(arg);
            else this.dyn.boxStr(code, () => this.walkExpr(arg));
            code.call(bytesToStrMember(this.dyn));
            code.else_();
          }
          code.localGet(recv);
          pushSpelling();
          code.i32Const(encArg.value === "" ? 0 : 1);
          code.call(this.dyn.toStrMember());
          if (linked) this.close();
          code.localSet(member);
          this.emitPendingCheck();
          code.localGet(member);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.STR);
          code.i32Eq();
          this.openIfResult(this.strRef);
          code.localGet(member);
          code.structGet(this.dyn.dynT(), DYN_REF);
          emitFlatCast(code, this.strType);
          code.else_();
          this.releaseScratch(recvT, member);
          if (this.nullProtoLive) {
            // The spelling evaluates with the call (a literal).
            const spell = this.acquireScratch(this.strRef);
            const spellArg = e.args[2];
            if (spellArg === undefined) this.pushStrLit("toString");
            else this.walkExpr(spellArg);
            code.localSet(spell);
            code.localGet(recv);
            code.structGet(this.dyn.dynT(), DYN_KIND);
            code.i32Const(DK.OBJ);
            code.i32Eq();
            this.openIfResult(I32);
            this.dyn.objPayload(code, (c) => c.localGet(recv));
            code.structGet(this.dyn.objT(), OBJ_PROTO);
            this.dyn.protoIsNull(code);
            code.else_();
            code.i32Const(0);
            this.close();
            this.openIf();
            this.emitSetCellError(
              code,
              "%TypeError",
              "TypeError",
              (c) => {
                c.localGet(spell);
                this.pushStrLitInto(c, " is not a function");
                c.call(this.concatHelper());
              },
              null,
            );
            this.close();
            this.releaseScratch(this.strRef, spell);
            this.emitPendingCheck();
          }
          code.localGet(recv);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.BYTES);
          code.i32Eq();
          this.openIfResult(this.strRef);
          this.dyn.bytesPayloadBytes(code, (c) => c.localGet(recv));
          code.call(this.bytesB.toStrHelper(encArg.value === "" ? "utf8" : encArg.value));
          code.else_();
          // An array's toString is its join, over each element's own
          // conversion (GH #134); no other kind left here runs user code.
          // A symbol's is Symbol.prototype.toString, its descriptive
          // string, which stringCall gives (ToString would throw); every
          // other kind is stringCall's ToString (toStrUser).
          code.localGet(recv);
          code.call(this.dyn.stringCall());
          this.emitPendingCheck();
          this.close();
          this.close();
          this.releaseScratch(recvT, recv);
          return;
        }
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../../emitter.js" {
  interface Assembler {
    walkLibCallDyn: (typeof libCallDynPart)["walkLibCallDyn"];
  }
}
