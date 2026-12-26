/* Assembler part: walkExprValue's arms for nullish coalescing and
 * defaults, the async helpers, promise construction, optional chains and
 * intrinsics.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type SrcLoc, isUnitType, typeEquals } from "../../../../ir/nodes.js";
import { FD_STDERR, FD_STDOUT } from "../../abi.js";
import { I32, type ValType } from "../../module.js";
import { boxTag } from "../../unions.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprChainsAsyncPart = {
  /** walkExprValue's arms for nullish coalescing and defaults, the async
   * helpers, promise construction, optional chains and intrinsics: a
   * segment of its switch (unit E10 cut it into ordered segments).
   * walkExprValue routes each of this switch's labels here. */
  walkExprChainsAsync(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      case "nullish": {
        // `a ?? b`: the left's runtime TAG against its unit arms as the
        // test (JS-exact — 0/""/false do NOT take the right side); the
        // right runs lazily. Pass-through answers the left box itself;
        // the narrowed shape extracts the single non-unit arm's payload
        // under the checker's proof.
        const lt = e.left.type;
        if (lt.kind === "dyn" || lt.kind === "jsval") {
          // A checked-dynamic OR island (jsval ≡ dyn, increment 21) left:
          // the RUNTIME KIND decides (only undefined and null take the
          // default — 0, "" and false do not), and both sides are already
          // dyn-represented, so there is no narrowing to do and the box
          // passes through. validate.ts's jsval and dyn nullish arms both
          // require e.type to match e.left.type exactly, so one wasm shape
          // serves both — the result's static kind never drives a branch
          // here.
          const t = this.dyn.dynRef();
          this.walkExpr(e.left);
          const s = this.acquireScratch(t);
          code.localSet(s);
          this.emitDynNullish(s);
          this.openIfResult(t);
          this.walkExpr(e.right);
          code.else_();
          code.localGet(s);
          this.close();
          this.releaseScratch(t, s);
          return;
        }
        if (lt.kind !== "union") {
          this.refuse(`nullish:${lt.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const def = this.unionDef(lt.unionId);
        const unitTags = def.arms.flatMap((a, i) => (isUnitType(a) ? [boxTag(def.arms, i)] : []));
        if (unitTags.length === 0) throw new Error("nullish union lacks unit arms");
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const passThrough = typeEquals(e.type, lt);
        let narrow: number | null = null;
        if (!passThrough) {
          const tag = this.unionArmTag(lt.unionId, e.type);
          if (tag < 0) throw new Error("nullish narrowed outside the union");
          narrow = this.unionArmStruct(lt.unionId, tag, e.loc);
          if (narrow === null) {
            code.unreachable();
            return;
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.left);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        this.emitUnionNullish(unitTags, u, t);
        this.openIfResult(rt);
        this.walkExpr(e.right);
        code.else_();
        if (passThrough) {
          code.localGet(u);
        } else {
          code.localGet(u);
          code.refCast(narrow!);
          code.structGet(narrow!, 1);
        }
        this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "orDefault": {
        // `u || d` — nullish's dance with the per-union TRUTHY helper as
        // the test. The truthy side extracts the single non-unit arm, or
        // hands the whole box to the frontend's union→union retag helper
        // (an ordinary IR function; its body walks like any other).
        const lt = e.left.type;
        if (lt.kind !== "union") throw new Error("orDefault left is not a union");
        const h = this.unionTruthyHelper(lt.unionId, e.loc);
        const rt = this.mapType(e.type, e.loc);
        if (h === null || rt === null) {
          code.unreachable();
          return;
        }
        let retag: { index: number; clos: number } | null = null;
        let narrow: number | null = null;
        if (e.retag !== undefined) {
          const callee = this.funcByName.get(e.retag);
          const index = this.funcIndexByName.get(e.retag);
          if (callee === undefined || index === undefined) {
            throw new Error(`orDefault retag helper "${e.retag}" not in module`);
          }
          retag = { index, clos: this.fnClosPair(callee).clos };
        } else {
          const tag = this.unionArmTag(lt.unionId, e.type);
          if (tag < 0) throw new Error("orDefault narrowed outside the union");
          narrow = this.unionArmStruct(lt.unionId, tag, e.loc);
          if (narrow === null) {
            code.unreachable();
            return;
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.left);
        code.localSet(u);
        code.localGet(u);
        code.call(h);
        this.openIfResult(rt);
        if (retag !== null) {
          code.refNull(retag.clos);
          code.localGet(u);
          const check = this.checkOfFunction(e.retag!);
          this.emitBeforeCallee(check);
          code.call(retag.index);
          // The helper's stranded-arm throw is unreachable here BY
          // CONSTRUCTION (truthiness ruled unit arms out), but the
          // name-based may-throw answer doesn't know that — the check
          // keeps the contract uniform and no-ops at runtime.
          this.emitCalleeCheck(check);
        } else {
          code.localGet(u);
          code.refCast(narrow!);
          code.structGet(narrow!, 1);
        }
        code.else_();
        this.walkExpr(e.right);
        this.close();
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      /* ── the resumable lowering's expression seam ─────────────────── */

      /** The nullish test alone, of an operator a suspension split. */
      case "%isNullish": {
        const vt = e.value.type;
        if (vt.kind === "union") {
          const { arms } = this.unionDef(vt.unionId);
          const u = this.acquireScratch(this.unions.baseRef());
          const t = this.acquireScratch(I32);
          this.walkExpr(e.value);
          code.localSet(u);
          this.emitUnionNullish(arms.flatMap((a, i) => (isUnitType(a) ? [boxTag(arms, i)] : [])), u, t);
          this.releaseScratch(I32, t);
          this.releaseScratch(this.unions.baseRef(), u);
          return;
        }
        if (vt.kind !== "dyn" && vt.kind !== "jsval") {
          this.refuse(`nullish:${vt.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const d = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.value);
        code.localSet(d);
        this.emitDynNullish(d);
        this.releaseScratch(this.dyn.dynRef(), d);
        return;
      }

      /** The pending promise a spawn wrapper hands back. */
      case "%async.mint":
        code.call(this.proms.mint());
        return;

      /** A value this emitter already holds in a wasm local (board #234's
       * re-walk of a dynCheck over an operand evaluated once). */
      case "%wasm.scratch":
        code.localGet(e.index);
        return;

      /** Resume's prologue: the base-typed parameter narrowed to this
       * function's own frame. Cannot fail — the runtime hands back the
       * frame this resume parked. */
      case "%async.frameCast": {
        const t = e.type;
        if (t.kind !== "record") throw new Error("%async.frameCast to a non-record");
        const info = this.recordInfo(t.shapeId, e.loc, false);
        if (info === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        code.refCast(info.struct);
        return;
      }

      /** The value a resumed frame was woken with, read back by the AWAIT
       * SITE's static type (the payload triple carries no type of its
       * own). A rejected promise never reaches here — the re-entry's
       * %async.rejectCheck unwound first. */
      case "%async.settled":
        if (!this.emitSettledPayload(code, e.type, () => this.walkExpr(e.promise), "expr:%async.settled", e.loc)) {
          code.unreachable();
        }
        return;

      /** The same read for an awaited `Promise<T> | units` union, REWRAPPED
       * into the result union the await site is typed with. See
       * emitSettledUnion for the tag mapping — the two unions do not share
       * a numbering, and assuming they did would miscompile silently. */
      case "%async.settledUnion":
        this.emitSettledUnion(e);
        return;

      /** `new Promise<T>(executor)`: mint, hand the executor its resolve
       * (and reject) closure, and run it SYNCHRONOUSLY — JS-exact. An
       * executor throw REJECTS the promise instead of unwinding into the
       * creator, which is why this cannot use the ordinary pending check. */
      case "newPromise":
        this.emitNewPromise(e);
        return;

      /** Only a `return`'s value, which completion() turns into
       * `%async.delegate` before any expression is walked. */
      case "asyncDelegate":
        throw new Error("asyncDelegate outside an async function's return");

      /** `Promise.withResolvers<T>()`: exactly newPromise's pieces without
       * an executor — one mint and the SAME interned settler closures,
       * assembled into the frontend's `{ promise, resolve, reject }`
       * record instead of being passed to a callback. Handing the pair out
       * as values needs nothing extra: a settler's environment already
       * holds the promise and outlives the expression like any other GC
       * value. Never throws. */
      case "promiseWithResolvers":
        this.emitWithResolvers(e);
        return;

      case "optChain": {
        // `a?.b`: the receiver (a unit-armed union) evaluates once; a unit
        // tag short-circuits to the result's interned undefined arm
        // WITHOUT evaluating the body (argument effects included);
        // otherwise the narrowed receiver binds to the chain id and the
        // body produces the result. ONE non-unit arm binds as its payload,
        // several as the union itself.
        const recvT = e.receiver.type;
        if (recvT.kind === "jsval") {
          // An island-handle receiver (jsval ≡ dyn, increment 21): the
          // nullish test is a runtime ask of the value's own dyn tag
          // (there is no engine to ask separately), and body/result stay
          // jsval unconditionally — validate.ts:1862–1873 admits NO void
          // form here (unlike dyn below), since even a statement-position
          // `o.m?.()` still answers the engine's own undefined, not a
          // true void.
          if (e.type.kind !== "jsval") {
            // Unreachable on validated IR: validate.ts:1862–1873 REQUIRES
            // e.type to be jsval whenever the receiver is jsval (no void
            // form exists for this arm, unlike dyn below) — an internal
            // invariant, not a census bucket a real program can hit.
            throw new Error(`emitter bug: jsval optChain result is ${e.type.kind}, not jsval (validate.ts:1862-1873)`);
          }
          const t = this.dyn.dynRef();
          const r = this.acquireScratch(t);
          this.walkExpr(e.receiver);
          code.localSet(r);
          this.emitDynNullish(r);
          this.openIfResult(t);
          code.globalGet(this.dyn.undefinedGlobal());
          code.else_();
          this.fn.chainBinds.set(e.id, r);
          this.walkExpr(e.body);
          this.fn.chainBinds.delete(e.id);
          this.close();
          this.releaseScratch(t, r);
          return;
        }
        if (recvT.kind === "dyn") {
          // A checked-dynamic receiver: the kind tag is the short-circuit
          // test, the undefined immortal is the unit answer (dyn spells
          // undefined directly — there is no union wrapper here), and the
          // body reads the receiver through chainRecv like any other
          // chain. A void body (`u.m?.()` in statement position) has no
          // result at all.
          if (e.type.kind !== "dyn" && e.type.kind !== "void") {
            this.refuse(`optChain:dyn:${e.type.kind}`, e.loc);
            code.unreachable();
            return;
          }
          const t = this.dyn.dynRef();
          const r = this.acquireScratch(t);
          this.walkExpr(e.receiver);
          code.localSet(r);
          this.emitDynNullish(r);
          const emitBody = (): void => {
            this.fn.chainBinds.set(e.id, r);
            this.walkExpr(e.body);
            this.fn.chainBinds.delete(e.id);
          };
          if (e.type.kind === "void") {
            code.i32Eqz();
            this.openIf();
            emitBody();
            this.close();
          } else {
            this.openIfResult(t);
            code.globalGet(this.dyn.undefinedGlobal());
            code.else_();
            emitBody();
            this.close();
          }
          this.releaseScratch(t, r);
          return;
        }
        if (recvT.kind !== "union") {
          this.refuse(`optChain:${recvT.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const def = this.unionDef(recvT.unionId);
        const unitTags = def.arms.flatMap((a, i) => (isUnitType(a) ? [boxTag(def.arms, i)] : []));
        const nonUnit = def.arms.findIndex((a) => !isUnitType(a));
        if (unitTags.length === 0 || nonUnit < 0) throw new Error("optChain receiver union shape");
        const wholeUnion = def.arms.filter((a) => !isUnitType(a)).length > 1;
        const armVal = wholeUnion ? this.unions.baseRef() : this.mapType(def.arms[nonUnit]!, e.loc);
        const recvStruct = wholeUnion ? null : this.unionArmStruct(recvT.unionId, nonUnit, e.loc);
        if (armVal === null || (!wholeUnion && recvStruct === null)) {
          code.unreachable();
          return;
        }
        const isVoid = e.type.kind === "void";
        let resultT: ValType | null = null;
        let shortGlobal = -1;
        if (!isVoid) {
          if (e.type.kind === "dyn") {
            // A dyn-typed chain body (e.g. `maybe(x)?.["k"]` over an
            // unknown-valued index signature): the union RECEIVER still
            // narrows the normal way, but the result itself is dyn — dyn
            // represents undefined directly, so the short-circuit answer
            // is the dyn undefined singleton, not a union unit arm. Matches
            // the C/LLVM lane's emit-exprs.ts optChain dyn-result branch.
            resultT = this.dyn.dynRef();
            shortGlobal = this.dyn.undefinedGlobal();
          } else {
            if (e.type.kind !== "union") throw new Error("optChain result is not a union");
            const utag = this.undefinedArmTag(e.type.unionId);
            if (utag < 0) throw new Error("optChain result union lacks an undefined arm");
            resultT = this.unions.baseRef();
            shortGlobal = this.unions.undefGlobal();
          }
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.receiver);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        this.emitUnionNullish(unitTags, u, t);
        const bind = this.acquireScratch(armVal);
        const emitBind = (): void => {
          code.localGet(u);
          if (recvStruct !== null) {
            code.refCast(recvStruct);
            code.structGet(recvStruct, 1);
          }
          code.localSet(bind);
          this.fn.chainBinds.set(e.id, bind);
          this.walkExpr(e.body);
          this.fn.chainBinds.delete(e.id);
        };
        if (isVoid) {
          // The `cb?.()` statement form: run the body only off the unit
          // tags, no value.
          code.i32Eqz();
          this.openIf();
          emitBind();
          this.close();
        } else {
          this.openIfResult(resultT!);
          code.globalGet(shortGlobal);
          code.else_();
          emitBind();
          this.close();
        }
        this.releaseScratch(armVal, bind);
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "chainRecv": {
        const bind = this.fn.chainBinds.get(e.id);
        if (bind === undefined) throw new Error(`chainRecv outside its chain ("${e.id}")`);
        code.localGet(bind);
        return;
      }

      case "intrinsic":
        switch (e.name) {
          case "console.log":
            this.emitConsole(e.name, FD_STDOUT, e.args);
            return;
          case "console.error":
            this.emitConsole(e.name, FD_STDERR, e.args);
            return;
          /* `Promise.resolve(v)` / `Promise.reject(e)`: a fresh promise
           * settled on the spot. The validator guarantees the shapes —
           * resolve takes zero args (Promise<void>), one value of the
           * result's inner type or a promise of the result's own type,
           * reject one %Error-rooted reason — so all but the promise are
           * a mint plus one settle, and the rejected
           * one enters the ledger like any other rejection. */
          case "promise.resolve":
          case "promise.reject": {
            const rejecting = e.name === "promise.reject";
            const arg0 = e.args[0];
            if (!rejecting && arg0?.type.kind === "promise") {
              // PromiseResolve: a promise is itself (given-promises.ts).
              this.walkExpr(arg0);
              code.call(this.promiseGivenFn(arg0.type.inner, e.loc));
              return;
            }
            if (!rejecting && arg0 !== undefined && (arg0.type.kind === "jsval" || arg0.type.kind === "dyn")) {
              // Boards #176/#182: `Promise.resolve(x)` over a dyn value is
              // PromiseResolve — a promise held in `x` is answered itself
              // (no job), any other value fulfils a fresh promise through
              // settle's adoption prologue (%w.dynprom.resolve).
              this.walkExpr(arg0);
              code.call(this.dynPromResolveFn());
              return;
            }
            const p = this.acquireScratch(this.proms.promRef());
            code.call(this.proms.mint());
            code.localSet(p);
            code.localGet(p);
            this.emitPayload(rejecting ? arg0 ?? null : this.settled(arg0 ?? null, e.loc), e.name, e.loc);
            code.i32Const(rejecting ? 2 : 1);
            code.call(this.proms.settle());
            code.localGet(p);
            this.releaseScratch(this.proms.promRef(), p);
            return;
          }
          /* The two combinators: a fresh result promise plus one REACTION
           * subscribed to every entry (see the combinator block below). */
          case "promise.all":
            this.emitPromiseAll(e);
            return;
          case "promise.allSettled":
            this.emitPromiseAllSettled(e);
            return;
          case "promise.race":
            this.emitPromiseRace(e);
            return;
          /* module.await waits on the async-module machinery. */
          case "module.await":
            this.refuse(`intrinsic:${e.name}`, e.loc);
            code.unreachable();
            return;
          default: {
            const rest: never = e;
            const node = rest as { name: string; loc?: SrcLoc };
            this.refuse(`intrinsic:${node.name}`, node.loc);
            code.unreachable();
            return;
          }
        }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprChainsAsync: (typeof exprChainsAsyncPart)["walkExprChainsAsync"];
  }
}
