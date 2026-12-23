/* FetchBuilder part: the host's half: linear memory (the stage, runs
 * and byte copies), the fetch import and its trap, settling promises,
 * and the error a host answers.
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { HOST_FAILURE } from "./abi.js";
import { EQ_HEAP } from "./layout.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchHostPart = {
  /* ── linear memory ─────────────────────────────────────────────────── */

  loadU32($: A, addr: X): X {
    return () => {
      const c = $.c;
      addr();
      c.i32Load16U();
      addr();
      c.i32Const(2);
      c.i32Add();
      c.i32Load16U();
      c.i32Const(16);
      c.i32Shl();
      c.i32Or();
    };
  },

  storeU32($: A, addr: X, v: X): void {
    addr();
    v();
    $.c.i32Store();
  },

  /** The stage base: the cursor rounded up to 4. */
  base($: A): X {
    return $.and($.add($.g(this.deps.stageCursor()), $.i(3)), $.i(-4));
  },

  /** The byte size of one UTF-16 run for string `s`. */
  runSize($: A, s: X): X {
    return $.add($.and($.add($.mul($.alen(s), $.i(2)), $.i(3)), $.i(-4)), $.i(4));
  },

  /** `(s, ptr) -> next` — write one UTF-16 run. */
  writeRunFn(): number {
    return this.fn("writeRun", [this.strRef, I32], [I32], (f, $) => {
      const N = f.local(I32);
      const I = f.local(I32);
      $.put(N, $.alen($.l(0)));
      this.storeU32($, $.l(1), $.l(N));
      $.for(I, $.i(0), $.l(N), () => {
        $.do($.add($.add($.l(1), $.i(4)), $.shl($.l(I), $.i(1))), $.agetU(this.deps.strType(), $.l(0), $.l(I)));
        $.c.i32Store16();
      });
      $.do(this.runSize($, $.l(0)), $.l(1));
      $.c.i32Add();
    });
  },

  /** `(ptr) -> string` — the UTF-16 run at ptr. */
  readRunFn(): number {
    return this.fn("readRun", [I32], [this.strRef], (f, $) => {
      const N = f.local(I32);
      const I = f.local(I32);
      const S = f.local(this.strRef);
      $.put(N, this.loadU32($, $.l(0)));
      $.put(S, $.anew(this.deps.strType(), $.l(N)));
      $.for(I, $.i(0), $.l(N), () => {
        $.aset(this.deps.strType(), $.l(S), $.l(I), () => {
          $.do($.add($.add($.l(0), $.i(4)), $.shl($.l(I), $.i(1))));
          $.c.i32Load16U();
        });
      });
      $.ret($.l(S));
    });
  },

  /** `(ptr) -> next` — the address after the run at ptr. */
  runEndFn(): number {
    return this.fn("runEnd", [I32], [I32], (f, $) => {
      $.do($.add($.add($.l(0), $.i(4)), $.and($.add($.mul(this.loadU32($, $.l(0)), $.i(2)), $.i(3)), $.i(-4))));
    });
  },

  /** `(ptr, len) -> bytes` — a fresh copy of [ptr, ptr + len): the body as
   * the response holds it, which only its readers' copies leave. */
  bytesAtFn(): number {
    return this.fn("bytesAt", [I32, I32], [this.bytesRef], (f, $) => {
      const B = f.local(this.ref(this.deps.bufType()));
      const I = f.local(I32);
      $.put(B, $.anew(this.deps.bufType(), $.l(1)));
      $.for(I, $.i(0), $.l(1), () => {
        $.aset(this.deps.bufType(), $.l(B), $.l(I), () => {
          $.do($.add($.l(0), $.l(I)));
          $.c.i32Load8U();
        });
      });
      $.do($.l(B));
      $.c.refAsNonNull();
      $.do($.i(0), $.l(1));
      this.deps.allocBytes($.c, "internal");
    });
  },

  /** `(bytes) -> bytes` — a fresh copy (a Uint8Array the program may
   * write must not alias the body). */
  bytesCopyFn(): number {
    return this.fn("bytesCopy", [this.bytesRef], [this.bytesRef], (f, $) => {
      const BT = this.deps.bytesType();
      const BUF = this.deps.bufType();
      const B = f.local(this.ref(BUF));
      const N = f.local(I32);
      $.put(N, $.get(BT, 2, $.l(0)));
      $.put(B, $.anew(BUF, $.l(N)));
      $.do($.l(B), $.i(0), $.get(BT, 0, $.l(0)), $.get(BT, 1, $.l(0)), $.l(N));
      $.c.arrayCopy(BUF, BUF);
      $.do($.l(B));
      $.c.refAsNonNull();
      $.do($.i(0), $.l(N));
      this.deps.allocBytes($.c, "Uint8Array");
    });
  },

  /** The import, where fetch() is built (never null there). */
  importFn(): number {
    const fc = this.deps.fetchCallFunc();
    if (fc === null) throw new Error("wasm emitter bug: fetch() reached without the fetch import");
    return fc;
  },

  trap($: A): void {
    this.deps.namedTrap($.c, HOST_FAILURE);
  },

  /* ── promises ──────────────────────────────────────────────────────── */

  /** Fulfil p with the dyn value. */
  resolveDyn($: A, p: X, v: X): void {
    $.run(this.deps.promSettle(), p, $.i(this.deps.excRefTag), $.d(0), v, $.i(-1), $.i(1));
  },

  /** Reject p with the error object. */
  rejectErr($: A, p: X, err: X): void {
    $.run(this.rejectFn(), p, err);
  },

  /** `(p, err)` */
  rejectFn(): number {
    return this.fn("reject", [this.deps.promRef(), this.errRef], [], (f, $) => {
      $.run(
        this.deps.promSettle(),
        $.l(0),
        $.i(this.deps.excObjTag),
        $.d(0),
        $.l(1),
        $.raw((c) => this.deps.errPre(c, () => c.localGet(1))),
        $.i(2),
      );
    });
  },

  /** Reject p with the pending exception, and clear the cell. */
  rejectCell($: A, p: X): void {
    const e = this.deps.exc();
    $.run(this.deps.promSettle(), p, $.g(e.kindG), $.g(e.f64G), $.g(e.refG), $.g(e.preG), $.i(2));
    this.deps.cellClear($.c);
  },

  /** A builtin error value of `className`, message `msg`, no code. */
  newErr($: A, className: string, name: string, msg: X): X {
    return $.new_(this.deps.errT(), $.g(this.deps.vtGlobal(className)), this.lit($, name), msg, $.nul(this.deps.strType()), $.nul(EQ_HEAP));
  },

  /* ── the error a host answers ──────────────────────────────────────── */

  /** `(name, message, code) -> errRef` — the builtin class Node would
   * have built for that name (TypeError, RangeError, SyntaxError), else an
   * Error carrying the name. An empty code is none. */
  errByNameFn(): number {
    return this.fn("errByName", [this.strRef, this.strRef, this.strRef], [this.errRef], (f, $) => {
      const CODE = f.local(this.strRef);
      $.put(CODE, $.sel(this.strRef, $.eq($.alen($.l(2)), $.i(0)), $.nul(this.deps.strType()), $.l(2)));
      for (const cls of ["TypeError", "RangeError", "SyntaxError"]) {
        $.if(this.streq($, $.l(0), this.lit($, cls)), () =>
          $.ret($.new_(this.deps.errT(), $.g(this.deps.vtGlobal(`%${cls}`)), $.l(0), $.l(1), $.l(CODE), $.nul(EQ_HEAP))),
        );
      }
      // GH #141: an Error carrying the host's name is tagged by it.
      $.do($.new_(this.deps.errT(), $.raw((c) => this.deps.plainErrVtByName(c, 0)), $.l(0), $.l(1), $.l(CODE), $.nul(EQ_HEAP)));
    });
  },

  /** `(ptr) -> errRef` — the error record at ptr: name run, message run,
   * u32 hasCause, then the cause's name, message and code runs. */
  readErrorFn(): number {
    return this.fn("readError", [I32], [this.errRef], (f, $) => {
      const P = f.local(I32);
      const NAME = f.local(this.strRef);
      const MSG = f.local(this.strRef);
      const CN = f.local(this.strRef);
      const CM = f.local(this.strRef);
      const CC = f.local(this.strRef);
      const CAUSE = f.local(this.errRef);
      const TOP = f.local(this.errRef);
      const readRun = this.readRunFn();
      const runEnd = this.runEndFn();
      $.put(P, $.l(0));
      $.put(NAME, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(MSG, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.if($.eq(this.loadU32($, $.l(P)), $.i(0)), () =>
        $.ret($.call(this.errByNameFn(), $.l(NAME), $.l(MSG), $.anew(this.deps.strType(), $.i(0)))),
      );
      $.put(P, $.add($.l(P), $.i(4)));
      $.put(CN, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(CM, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(CC, $.call(readRun, $.l(P)));
      $.put(CAUSE, $.call(this.errByNameFn(), $.l(CN), $.l(CM), $.l(CC)));
      // The outer error, its class chosen by name, re-built as a carrier
      // of the cause (class:fetchCause subtypes the builtin error).
      $.put(TOP, $.call(this.errByNameFn(), $.l(NAME), $.l(MSG), $.anew(this.deps.strType(), $.i(0))));
      const ET = this.deps.errT();
      $.do($.new_(this.deps.causeT(), $.get(ET, 0, $.l(TOP)), $.get(ET, 1, $.l(TOP)), $.get(ET, 2, $.l(TOP)), $.get(ET, 3, $.l(TOP)), $.nul(EQ_HEAP), ...(this.deps.errIdh === true ? [$.i(0)] : []), $.l(CAUSE)));
    });
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    loadU32: (typeof fetchHostPart)["loadU32"];
    storeU32: (typeof fetchHostPart)["storeU32"];
    base: (typeof fetchHostPart)["base"];
    runSize: (typeof fetchHostPart)["runSize"];
    writeRunFn: (typeof fetchHostPart)["writeRunFn"];
    readRunFn: (typeof fetchHostPart)["readRunFn"];
    runEndFn: (typeof fetchHostPart)["runEndFn"];
    bytesAtFn: (typeof fetchHostPart)["bytesAtFn"];
    bytesCopyFn: (typeof fetchHostPart)["bytesCopyFn"];
    importFn: (typeof fetchHostPart)["importFn"];
    trap: (typeof fetchHostPart)["trap"];
    resolveDyn: (typeof fetchHostPart)["resolveDyn"];
    rejectErr: (typeof fetchHostPart)["rejectErr"];
    rejectFn: (typeof fetchHostPart)["rejectFn"];
    rejectCell: (typeof fetchHostPart)["rejectCell"];
    newErr: (typeof fetchHostPart)["newErr"];
    errByNameFn: (typeof fetchHostPart)["errByNameFn"];
    readErrorFn: (typeof fetchHostPart)["readErrorFn"];
  }
}
