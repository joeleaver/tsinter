/* Assembler part: walkExprValue's arms for template strings, the
 * expressions that refuse or widen (unit, yield, await), the JS
 * bridge's promises and jsval reads, and marshalling into an island.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../ir/nodes.js";
import { DK } from "../../dynb/layout.js";
import type { WExpr } from "../../smb/wir.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import { FROZEN_SLOT } from "../integrity/typed-integrity.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprTemplatesMarshalPart = {
  /** walkExprValue's arms for template strings, the expressions that
   * refuse or widen (unit, yield, await), the JS bridge's promises
   * and jsval reads, and marshalling into an island: a segment of its
   * switch (unit E10 cut it into ordered segments). walkExprValue routes
   * each of this switch's labels here. */
  walkExprTemplatesMarshal(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* templateStrings is the tagged-template strings OBJECT (string[]) —
       * INC-27 U2. `key` (the IR field) is the INTERNING key: the
       * front end duplicates one site per generic instantiation and both
       * copies carry the SAME key, so ONE per-key lazy global serves
       * every evaluation of every IR node sharing it — the closure-
       * interning precedent just above (`case "closure"`'s zero-capture
       * arm) is the SAME shape: globalGet, refIsNull, build-once,
       * globalSet, then read. `cooked`'s strings are compile-time known
       * (the front end has already resolved every escape), so the array
       * is built with an UNROLLED sequence of `vecs.set` calls, one per
       * element — no runtime loop needed. Frozenness is REGISTERED
       * (SEMANTICS S080), not built: nothing here makes the array
       * read-only, matching Node's own array exactly UNTIL a write is
       * attempted, which Node's real is frozen array rejects and this
       * tier's plain mutable vec accepts (S080's two measured shapes). */
      case "tplStringsDyn": {
        // S080: a tagged template's strings object for an implicit-any
        // JavaScript tag — one immortal DYNAMIC array per site, a `$dynTpl`
        // box (frozen; its `raw` companion), whose `raw` array is itself a
        // `$dynTpl` box holding the undefined immortal (frozen, no `raw`).
        let g = this.templateInternGlobals.get(`dyn:${e.key}`);
        if (g === undefined) {
          g = this.mb.addGlobal(this.dyn.dynRef(), true, (w) => {
            w.u8(0xd0); // ref.null $dyn
            w.sleb(this.dyn.dynT());
          });
          this.templateInternGlobals.set(`dyn:${e.key}`, g);
        }
        code.globalGet(g);
        code.refIsNull();
        this.openIf();
        const cooked = this.acquireScratch(this.dyn.arrRef());
        const raw = this.acquireScratch(this.dyn.arrRef());
        code.f64Const(0);
        code.call(this.vecs.newLen(this.dynVecInfo()));
        code.localSet(cooked);
        code.f64Const(0);
        code.call(this.vecs.newLen(this.dynVecInfo()));
        code.localSet(raw);
        e.cooked.forEach((s, i) => {
          code.localGet(cooked);
          this.dyn.boxStr(code, () => this.pushStrLit(s));
          code.call(this.dyn.arrPush());
          code.localGet(raw);
          this.dyn.boxStr(code, () => this.pushStrLit(e.raw[i]!));
          code.call(this.dyn.arrPush());
        });
        code.i32Const(DK.ARR);
        code.f64Const(0);
        code.localGet(cooked);
        code.i32Const(DK.ARR);
        code.f64Const(0);
        code.localGet(raw);
        code.globalGet(this.dyn.undefinedGlobal());
        code.structNew(this.dyn.tplT());
        code.structNew(this.dyn.tplT());
        code.globalSet(g);
        this.releaseScratch(this.dyn.arrRef(), raw);
        this.releaseScratch(this.dyn.arrRef(), cooked);
        this.close();
        code.globalGet(g);
        return;
      }
      case "templateStrings": {
        const stringVecKey = arrayOf(STRING) as IrType & { kind: "array" };
        const vecInfo = this.vecInfoFor(stringVecKey, e.loc);
        if (vecInfo === null) {
          code.unreachable();
          return;
        }
        let g = this.templateInternGlobals.get(e.key);
        if (g === undefined) {
          g = this.mb.addGlobal(this.vecs.vecRef(vecInfo), true, (w) => {
            w.u8(0xd0); // ref.null
            w.sleb(vecInfo.struct);
          });
          this.templateInternGlobals.set(e.key, g);
        }
        code.globalGet(g);
        code.refIsNull();
        this.openIf();
        code.f64Const(e.cooked.length);
        code.call(this.vecs.newLen(vecInfo));
        const V = this.acquireScratch(this.vecs.vecRef(vecInfo));
        code.localSet(V);
        e.cooked.forEach((s, i) => {
          code.localGet(V);
          code.f64Const(i);
          this.pushStrLit(s);
          code.call(this.vecs.set(vecInfo));
        });
        // SEMANTICS.md S156/S080: Node freezes the strings array. When
        // something observes string[]'s level (live.ts counts this site as
        // its freeze), the array is created at level 3, frozen.
        if (vecInfo.level !== null) {
          code.localGet(V);
          code.i32Const(FROZEN_SLOT);
          code.structSet(vecInfo.struct, vecInfo.level);
        }
        code.localGet(V);
        this.releaseScratch(this.vecs.vecRef(vecInfo), V);
        code.globalSet(g);
        this.close();
        code.globalGet(g);
        return;
      }
      /* Unit values exist only inside unions (unionWrap intercepts them
       * before the walk, so a reached unitLit is refused loudly). */
      case "unitLit":
      /* Async. yieldExpr never reaches here in a function the lowering
       * accepted — it is what the pass consumes; one that survives
       * belongs to a REFUSED async function and reports as `fn:async`
       * before its body is walked (same for awaitExpr/awaitUnionExpr).
       * genResume (stage A3) has its own case below now — all three
       * modes (next/return/throw) are real emission. */
      case "yieldExpr":
      case "awaitExpr":
      case "awaitUnionExpr":
        this.refuse(`expr:${e.kind}`, e.loc);
        code.unreachable();
        return;

      /* Widening promise<T> into promise<void> (INC-27 U4): a type-only
       * reinterpret — every promise shares one struct, and a void await
       * reads no payload (the resumable lowering emits no settled-value
       * read for a void await), so the operand's promise IS the result.
       * Rejections flow through untouched. */
      case "promiseVoidWiden":
        this.walkExpr(e.value);
        return;

      /* The island → static PROMISE bridge (increment 21, stage C): a
       * re-wrap over a dyn PROMISE payload — see emitJsBridgePromise's
       * own doc. */
      case "jsBridgePromise":
        this.emitJsBridgePromise(e);
        return;

      /* Island value → dyn conversion (jsval ≡ dyn, increment 21): a
       * pure identity. The operand is ALREADY the exact (ref null $dyn)
       * the "dyn" target wants — dynFromJsval's native doc ("wraps BY
       * REFERENCE as the checked-dynamic tree's SCR_DYN_JSVAL kind... a
       * jsval crossing to unknown is aliasing-correct") is satisfied by
       * construction: there is no separate wrapper kind to build, so
       * "wrap" is "push what's already there." */
      case "dynFromJsval":
        this.walkExpr(e.value);
        return;

      /* Static → island marshal (jsval ≡ dyn, increment 21): design §5,
       * "this IS dynFrom" — literally: jsval and dyn share ONE wasm
       * representation, so "convert static T into a dyn tree" (the
       * dynFrom case above / dynFromHelper) already IS "convert static T
       * into a jsval." Scalars box directly (dynFrom's own scalar arms,
       * ported verbatim); a dyn-typed operand is already the target
       * representation (S014 island amendment below); JSON-safe
       * composites reuse dynFromHelper's EXACT per-typeKey walker, no
       * second walker family. */
      case "jsMarshal": {
        const vt = e.value.type;
        if (vt.kind === "f64" && this.isSureValue(e.value as WExpr)) {
          this.dyn.boxSureNum(code, () => this.walkExpr(e.value));
          return;
        }
        if (this.undefSlots && (vt.kind === "f64" || vt.kind === "bool" || vt.kind === "string") && mayBeSlotUndef(e.value as WExpr)) {
          // Unit U (SEMANTICS.md S119): the slot's undefined crosses as the
          // island's undefined (dynFrom's helper tests for it).
          const h = this.dynFromHelper(vt, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          if (vt.kind === "string") this.walkValue(e.value);
          else this.walkExpr(e.value);
          code.call(h);
          return;
        }
        switch (vt.kind) {
          case "regex":
            // A typed RegExp shared into dynamic code: the value's own
            // island box (dyn.ts regexBox), the same object.
            this.dyn.boxRegex(code, () => this.walkExpr(e.value));
            return;
          case "f64":
            this.dyn.boxNum(code, () => this.walkExpr(e.value));
            return;
          case "bool":
            // A literal boxes to the interned instance (dynFrom's own
            // optimization, ported: BOOL identity is by VALUE).
            if (e.value.kind === "boolLit") {
              code.globalGet(this.dyn.boolGlobal(e.value.value));
              return;
            }
            this.dyn.boxBool(code, () => this.walkExpr(e.value));
            return;
          case "string":
            this.dyn.boxStr(code, () => this.walkExpr(e.value));
            return;
          case "bigint": {
            // dynFrom's walker: a slot's undefined (null) crosses as the
            // dynamic undefined
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "undefinedT":
          case "nullT": {
            // A unit VALUE is the literal and nothing else (dynFrom's own
            // reasoning, ported: unit kinds live in union arms, and bare
            // they are unitLit — no operand to evaluate).
            if (e.value.kind !== "unitLit") {
              // Bucket names are currency (the jsOp case's own rule,
              // three arms below): jsMarshal's unimplemented shapes all
              // share the stable "expr:jsMarshal" aggregate, not a
              // fragmented per-shape name.
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            code.globalGet(vt.kind === "nullT" ? this.dyn.nullGlobal() : this.dyn.undefinedGlobal());
            return;
          }
          case "dyn":
            // THE S014 island amendment — LANDED (SEMANTICS.md S014,
            // "Amendment (increment 21 stage A, island crossing)"): the
            // native island DEEP-COPIES a dyn operand across the marshal
            // boundary; jsval ≡ dyn makes that boundary representationally
            // free, so this tier ALIASES instead — matching the
            // bytes-alias precedent (S014's own prior per-lane split) and,
            // more importantly, matching NODE (no boundary exists in Node
            // at all, so no aliasing question can arise there). The entry
            // records the corpus evidence directly (2579/2583/2585/2632
            // construct this arm and pass byte-for-byte) and the
            // wasm-emitter.test.ts unit pin (identity, not a Node
            // comparison — the aliasing-vs-copying CHOICE itself is not
            // corpus-observable: doing so would require mutating through
            // one reference and reading the mutation through the other
            // AFTER the marshal, which the native-vs-Node byte-for-byte
            // contract already rules out on its own — any program that
            // pinned it would already fail on native).
            this.walkExpr(e.value);
            return;
          case "record":
          case "array":
          // Unit I: a union crosses by its runtime tag (dynFromHelper's
          // union arm — the arm's own conversion, a unit arm the island's
          // own undefined/null), the same walker an `unknown` crossing uses.
          // A URL crosses by reference (dynFromHelper's url arm).
          case "union":
          case "url":
          // Unit P (corpus 2633): a static promise crosses BY REFERENCE —
          // dynFromHelper's promise arm boxes the promise struct itself as
          // DK.PROMISE (INC-27 U4), so the island sees a real promise
          // (`typeof` "object", `===` across crossings, `await`/`then`
          // through %w.dynprom.resolve's identity) with Node's timing, and
          // a non-dyn payload converts at the first dyn read (PROM_CONV).
          case "promise": {
            // The composite conversion reuses dynFrom's per-typeKey
            // walker verbatim (dynFromHelper) — see the case header.
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "bytes": {
            // SEMANTICS.md S014's bytes exception (increment 18 stage C)
            // extends to the island direction UNCHANGED, not re-derived:
            // dynFromHelper's "bytes" arm (emitDynFromBody, the SAME
            // walker record/array reuse above) already boxes the
            // caller's `$bytes` struct ref directly — never a copy — and
            // jsval ≡ dyn means marshaling a bytes<u8> value into the
            // island is representationally the identical operation as
            // marshaling one into `dyn`. This is NOT the "native lane's
            // bytes marshal-IN is a COPY" case this file's own header
            // comment used to warn about (stage-A prose, now corrected):
            // that was a warning against transcribing the LLVM
            // reference's copy behavior here, which would have
            // CONTRADICTED S014's own registered per-lane split (wasm
            // aliases bytes, matching Node; native copies, an accepted
            // divergence). Measured directly (oracle probe,
            // scratchpad/oracle/bytes-alias.mjs): Node's `any`/`unknown`
            // erase to the SAME reference, so `f(x){x[0]=99}` on a value
            // that later crosses into `any` is observed through every
            // view — exactly S014's existing bytes measurement, and the
            // island boundary is not a distinct boundary in Node at all
            // (no corpus program can pin the alias-vs-copy choice here,
            // same S014 argument: doing so would already fail on native).
            if (e.provenBuffer === true && vt.elem === "u8") {
              this.bytesMarks.boxU8(code, () => this.walkExpr(e.value), { proven: "yes" });
              return;
            }
            const h = this.dynFromHelper(vt, e.loc);
            if (h === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            code.call(h);
            return;
          }
          case "func": {
            // The host-closure wrap (increment 21 gate 4): a STATICALLY
            // typed closure crossing INTO the island as a real callable
            // dyn FUNC value — validate.ts only admits this shape when
            // canMarshalTypedFuncIntoIsland(vt) holds (arity within the
            // host-call buffer, every param/return classifies). Reuses
            // `dynFnBox` UNCHANGED — the SAME per-signature box/thunk
            // pair the checked-dynamic `unknown` boundary already builds
            // (dynFromHelper's own "func" arm, right below the jsMarshal
            // switch): boxed ANONYMOUSLY, matching that walker's own
            // reasoning verbatim (jsMarshal's IR node carries no name
            // field — the NAMED spelling belongs to the "dynFrom"
            // EXPRESSION specifically, which has `fnName` at hand; this
            // is a different node). The island-REST ABI form (a trailing
            // `(...args) => ...` collecting surplus arguments as one
            // jsval array — canMarshalTypedFuncIntoIsland's OWN
            // `t.rest === true` branch) boxes through the same pair
            // (unit A1): `dynFnThunk` packs every argument past the
            // leading list into a fresh array for the last slot. Only
            // the dyn-rest form (restAbi absent — never a legal
            // jsMarshal source) still refuses, under the SAME stable
            // "expr:jsMarshal" aggregate bucket every other
            // unimplemented jsMarshal shape uses (the census-currency
            // rule this case's own `default` arm states two paragraphs
            // down).
            if (vt.rest === true && vt.restAbi !== "jsval") {
              this.refuse(`expr:${e.kind}`, e.loc);
              code.unreachable();
              return;
            }
            const box = this.dynFnBox(vt, e.loc);
            if (box === null) {
              code.unreachable();
              return;
            }
            this.walkExpr(e.value);
            // U1a: a marshaled function carries its binding's spelling
            // (S020), as dynFrom's box does.
            if (e.fnName !== undefined && e.fnName !== "") this.pushStrLitInto(code, e.fnName);
            else code.refNull(this.strType);
            if (e.srcText !== undefined) this.pushStrLitInto(code, e.srcText);
            else code.refNull(this.strType);
            // Unit U4: whether it owns `prototype` (arrows and methods do
            // not: `new` on one throws), stamped by the lowering.
            code.i32Const(e.fnProto ?? 0);
            code.i32Const(e.fnLength ?? this.declaredArity(vt));
            code.call(box);
            return;
          }
          default:
            // object: a legal jsMarshal source per
            // canMarshalIntoIsland/validate.ts, but NOT exercised by any
            // stage-A target program (op census: zero jsMarshal:in:<kind>
            // hits across the 64 for these) — each needs its own
            // semantics audit before landing (promise is the bridge, not
            // a copy). Unlike dynFrom (whose per-shape names are the
            // established convention for THAT node), jsMarshal keeps the
            // stable "expr:jsMarshal" aggregate bucket here — the
            // census-currency rule.
            this.refuse(`expr:${e.kind}`, e.loc);
            code.unreachable();
            return;
        }
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprTemplatesMarshal: (typeof exprTemplatesMarshalPart)["walkExprTemplatesMarshal"];
  }
}
