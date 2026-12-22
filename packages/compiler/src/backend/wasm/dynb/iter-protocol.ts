/* DynBuilder part: the iteration protocol over a dynamic value: the
 * failure messages, the step loop and its locals, and
 * the live iterator.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32, type ValType } from "../module.js";
import { ITER_CURSOR } from "../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_REF, OBJ_PROTO_MAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynIterProtocolPart = {
  /** %w.dyn.iterFail(d) — GetIterator's refusal in its VALUE-DESCRIBING
   * form: "<desc> is not iterable (cannot read property
   * Symbol(Symbol.iterator))" where desc names the value ("undefined",
   * "object null", "number 5", "boolean true", "function", bare "object" —
   * Node says the last one for a plain `{}` too, not only for nullish).
   * Every word of THAT form is V8's, verified.
   *
   * It is the FALLBACK, not the whole story: where V8 can render the
   * source expression it says "arr[0] is not iterable" instead, and
   * iterPack takes a compile-time spelling for exactly that reason (V8's
   * CallPrinter rendering, calls/call-printer.ts); a head it does not
   * render takes iterPackStop instead, never this text (SEMANTICS.md
   * S017). Leaves the TypeError in the cell; the caller unwinds. */
  iterFail(): number {
    return this.cached("iterFail", [this.dynRef()], [], (idx) => {
      const c = new Code();
      const D = 1;
      c.localGet(0);
      c.call(this.v8Desc());
      this.deps.lit(c, " is not iterable (cannot read property Symbol(Symbol.iterator))");
      c.call(this.deps.concat());
      c.localSet(D);
      this.deps.throwTypeError(c, (x) => x.localGet(D));
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  },

  /** Push every element of an ITERABLE dyn (ARR or STR) onto the vector
   * in `out` — the shared body of the destructuring pack and its
   * first-N cousin. Strings step by CODE POINT (an astral character
   * arrives unsplit, the string iterator's contract, unlike a keyed
   * read's code unit); `limit` < 0 drains, otherwise it stops after that
   * many steps and PADS with undefined. */
  emitIterSteps(
    c: Code,
    out: number,
    kindLocal: number,
    /** The local holding the step count, or null to drain the source. */
    limit: number | null,
    locals: { A: number; N: number; I: number; S: number; CP: number; AT: number },
  ): void {
    const dynT = this.dynT();
    const { A, N, I, S, CP, AT } = locals;
    const push = this.deps.arrPush();
    c.localGet(kindLocal);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.ifVoid();
    this.arrPayload(c, (x) => x.localGet(0));
    c.localSet(A);
    this.arrLen(c, (x) => x.localGet(A));
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(limit ?? N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(out);
    c.localGet(I);
    c.localGet(N);
    c.i32LtU();
    c.ifResult(this.dynRef());
    this.arrGet(c, (x) => x.localGet(A), (x) => x.localGet(I));
    c.else_();
    c.globalGet(this.undefinedGlobal());
    c.end();
    c.call(push);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.else_();
    // STR: a running cursor over the code POINTS. C restarts the walk at
    // every step (its own O(n²) shape); the cursor answers identically.
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.deps.strType());
    c.localTee(S);
    c.arrayLen();
    c.localSet(N);
    c.i32Const(0);
    c.localSet(AT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    if (limit === null) {
      // Draining: the cursor reaching the end IS the exit.
      c.localGet(AT);
      c.localGet(N);
    } else {
      c.localGet(I);
      c.localGet(limit);
    }
    c.i32GeU();
    c.brIf(1);
    c.localGet(out);
    c.localGet(AT);
    c.localGet(N);
    c.i32LtU();
    c.ifResult(this.dynRef());
    c.localGet(S);
    c.localGet(AT);
    c.f64ConvertI32U();
    c.call(this.deps.strCpAt());
    c.localSet(CP);
    c.localGet(AT);
    c.localGet(CP);
    c.arrayLen();
    c.i32Add();
    c.localSet(AT);
    this.boxStr(c, (x) => x.localGet(CP));
    c.else_();
    c.globalGet(this.undefinedGlobal());
    c.end();
    c.call(push);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.end();
  },

  /** The locals `emitIterSteps` works in, in the order both callers
   * declare them (both take the dyn value as parameter 0). */
  iterLocals(base: number): { A: number; N: number; I: number; S: number; CP: number; AT: number } {
    return { A: base, N: base + 1, I: base + 2, S: base + 3, CP: base + 4, AT: base + 5 };
  },

  iterLocalTypes(): ValType[] {
    return [this.arrRef(), I32, I32, this.deps.strRef(), this.deps.strRef(), I32];
  },

  /** %w.dyn.iterN(d, n) → a fresh dyn array of exactly `n` elements —
   * GetIterator plus the first N steps, as ARRAY DESTRUCTURING sees it
   * (`sc_dyn_iter_n`). Arrays step by index, strings by code point, and
   * everything past the end is undefined (which is what makes a pattern
   * longer than its source bind undefined rather than throw). A
   * non-iterable throws V8's wording through iterFail. */
  iterN(): number {
    return this.cached("iterN", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const OUT = 3;
      const L = this.iterLocals(4);
      const CUR = 10;
      this.cursorWalk(c, 0, CUR, () => {
        // GH #655: an instance's own iterator: n steps, then
        // IteratorClose (nothing once it is done).
        this.pushNewArr(c);
        c.localSet(OUT);
        c.localGet(CUR);
        c.localGet(OUT);
        c.localGet(1);
        c.call(this.cursorPush());
        c.globalGet(this.deps.excKind());
        c.i32Eqz();
        c.ifVoid();
        this.cursorCall(c, (x) => x.localGet(CUR), (x) => x.f64Const(ITER_CURSOR.close));
        c.drop();
        c.end();
        this.orNullIfPending(c, () => this.boxArr(c, (x) => x.localGet(OUT)));
      }, () => c.refNull(dynT));
      this.emitIterSrc(c, 0);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "iterating");
      this.symFence(c, K, "iterating");
      this.typedArm(c, 0, K, () => this.typedFence(c, "iterating", (x) => x.refNull(dynT))); // Unit I
      // Buffers step by BYTE in C; unconstructible here, and the
      // not-iterable throw below would be a wrong claim about one.
      this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.call(this.iterFail());
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushNewArr(c);
      c.localSet(OUT);
      this.emitIterSteps(c, OUT, K, 1, L);
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [I32, this.arrRef(), ...this.iterLocalTypes(), ...(this.iterCursorsLive ? [this.dynRef()] : [])], c.bytes());
    });
  },

  /** %w.dyn.iterPack(d, msg) → the WHOLE source as a fresh dyn array —
   * the for-of / rest-pattern drain (`scr_dyn_iter_pack`). Same iterable
   * kinds and same steps as iterN; the difference is the terminator and
   * the refusal, which prefers the caller's compile-time `msg` (the
   * destructuring form, which names the SOURCE spelling) and falls back
   * to iterFail's value wording when that string is empty. */
  iterPack(): number {
    return this.packOf(false);
  },

  /** %w.dyn.iterPackStop(d, stop) → iterPack's drain over a source whose
   * not-iterable TypeError names it in a form the lowering does not spell
   * (SEMANTICS.md S017): an iterable source drains exactly as iterPack's
   * does; one that is not iterable ENDS the program at the named stop
   * `stop` (its text carries its code and place) instead of throwing a
   * text Node would not print. */
  iterPackStop(): number {
    return this.packOf(true);
  },

  /** iterPack (`stop` false) or iterPackStop (true): one body, the
   * not-iterable branch apart. */
  packOf(stop: boolean): number {
    return this.cached(stop ? "iterPackStop" : "iterPack", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const OUT = 3;
      const L = this.iterLocals(4);
      const CUR = 10;
      this.cursorWalk(c, 0, CUR, () => {
        // GH #655: an instance's own iterator, run to its end.
        this.pushNewArr(c);
        c.localSet(OUT);
        c.localGet(CUR);
        c.localGet(OUT);
        c.i32Const(-1);
        c.call(this.cursorPush());
        this.orNullIfPending(c, () => this.boxArr(c, (x) => x.localGet(OUT)));
      }, () => c.refNull(dynT));
      this.emitIterSrc(c, 0);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "iterating");
      this.symFence(c, K, "iterating");
      this.typedArm(c, 0, K, () => this.typedFence(c, "iterating", (x) => x.refNull(dynT))); // Unit I
      this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      if (stop) {
        // The stop's text is rendered whole by the lowering ("" code).
        this.deps.fence(c, (x) => x.localGet(1), "");
      } else {
        // `msg != NULL && msg->len > 0` — the length read must not run on
        // a null reference, and wasm's i32.and does NOT short-circuit, so
        // the two tests NEST (jsonb/cursor.ts's pushCurOr0, same trap
        // avoided).
        c.localGet(1);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(1);
        c.arrayLen();
        c.ifVoid();
        this.deps.throwTypeError(c, (x) => x.localGet(1));
        c.refNull(dynT);
        c.return_();
        c.end();
        c.end();
        c.localGet(0);
        c.call(this.iterFail());
      }
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushNewArr(c);
      c.localSet(OUT);
      this.emitIterSteps(c, OUT, K, null, L);
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [I32, this.arrRef(), ...this.iterLocalTypes(), ...(this.iterCursorsLive ? [this.dynRef()] : [])], c.bytes());
    });
  },

  /** %w.dyn.iterLive(d, msg) → the for-of source (GH #119): a dyn ARRAY
   * is answered ITSELF, so the loop's index walk reads each element live
   * and re-reads the length every step — ArrayIterator's walk, which sees
   * elements the body pushes and stops early when it pops. A class
   * instance that iterates answers the cursor over its own iterator
   * (GH #655, iter-cursor.ts), which the loop steps and closes. Every other
   * kind drains through iterPack (strings are immutable). */
  iterLive(): number {
    return this.liveOf(false);
  },

  /** %w.dyn.iterLiveStop(d, stop) → iterLive's source, draining through
   * iterPackStop: a source that is not iterable ends the program at the
   * named stop `stop` (SEMANTICS.md S017). */
  iterLiveStop(): number {
    return this.liveOf(true);
  },

  /** iterLive (`stop` false) or iterLiveStop (true). */
  liveOf(stop: boolean): number {
    return this.cached(stop ? "iterLiveStop" : "iterLive", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const S = 2;
      this.cursorWalk(c, 0, S, () => c.localGet(S), () => c.refNull(this.dynT()));
      if (this.builtinTablesLive) {
        // GH #183/#185: an untyped Map is walked itself, live (iterLen /
        // iterAt read its table each step; holes are skipped by the loop),
        // its table held still while the walk runs (iterDone releases it).
        c.localGet(0);
        c.call(this.builtinOf());
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Eq();
        c.ifVoid();
        this.builtinMapOf(c, 0);
        c.call(this.deps.builtinTables!.mapFn("iterEnter"));
        c.localGet(0);
        c.return_();
        c.end();
      }
      c.localGet(0);
      c.localSet(S);
      this.emitIterSrc(c, S);
      c.localGet(S);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(stop ? this.iterPackStop() : this.iterPack());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.iterOpen(d, msg) → an array pattern's source, stepped by
   * position: the cursor over a class instance's iterator (GH #655), every
   * other value iterPack's drain. */
  iterOpen(): number {
    if (!this.iterCursorsLive) return this.iterPack();
    return this.cached("iterOpen", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const CUR = 2;
      this.cursorWalk(c, 0, CUR, () => c.localGet(CUR), () => c.refNull(this.dynT()));
      c.localGet(0);
      c.localGet(1);
      c.call(this.iterPack());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.delegateSrc(d, msg) → the source of a `yield*` over a dynamic
   * value: iterLive's, whose array, string and Map walks are exactly
   * Node's delegation (none of those iterators has a return() or throw()
   * to forward to), and whose cursor over a class instance's iterator
   * takes the delegation's own closes (ITER_CURSOR). Any other object stops
   * by name: not every iterable object shows its iterator here, so "not
   * iterable" could be false. */
  delegateSrc(): number {
    return this.cached("delegateSrc", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const K = 2;
      const CUR = 3;
      this.cursorWalk(c, 0, CUR, () => c.localGet(CUR), () => c.refNull(this.dynT()));
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.arm(c, K, [DK.OBJ, DK.PROMISE, DK.HANDLE], () => {
        if (this.builtinObjsLive) {
          c.localGet(0);
          c.call(this.builtinOf());
          c.i32Const(OBJ_PROTO_MAP);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          c.localGet(1);
          c.call(this.iterLive());
          c.return_();
          c.end();
        }
        this.deps.fence(c, (x) => this.deps.lit(x, "'yield*' over an object held in a dynamic value is not supported yet (only arrays, strings, untyped Maps and instances of iterable classes delegate)"));
        c.refNull(this.dynT());
      });
      c.localGet(0);
      c.localGet(1);
      c.call(this.iterLive());
      this.mb.setBody(idx, [I32, ...(this.iterCursorsLive ? [this.dynRef()] : [])], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    iterFail: (typeof dynIterProtocolPart)["iterFail"];
    emitIterSteps: (typeof dynIterProtocolPart)["emitIterSteps"];
    iterLocals: (typeof dynIterProtocolPart)["iterLocals"];
    iterLocalTypes: (typeof dynIterProtocolPart)["iterLocalTypes"];
    iterN: (typeof dynIterProtocolPart)["iterN"];
    iterPack: (typeof dynIterProtocolPart)["iterPack"];
    iterPackStop: (typeof dynIterProtocolPart)["iterPackStop"];
    packOf: (typeof dynIterProtocolPart)["packOf"];
    iterLive: (typeof dynIterProtocolPart)["iterLive"];
    iterLiveStop: (typeof dynIterProtocolPart)["iterLiveStop"];
    liveOf: (typeof dynIterProtocolPart)["liveOf"];
    iterOpen: (typeof dynIterProtocolPart)["iterOpen"];
    delegateSrc: (typeof dynIterProtocolPart)["delegateSrc"];
  }
}
