/* TlsBuilder part: the tlsCall host import (its calls, the staging of
 * blobs and runs, a host failure) and the host's secure contexts: a
 * new one, Node's roots, a CA, certificate or key put into one.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import {
  OP_CTX_NEW,
  OP_CTX_ROOTS,
  OP_CTX_ADD_CA,
  OP_CTX_SET_CERT,
  OP_CTX_SET_KEY,
  HOST_FAILURE,
  REPLY_ROOM,
} from "./abi.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsHostPart = {
  /* ── the host ─────────────────────────────────────────────────────── */

  tlsCall($: A, op: number, ptr: X, len: X, h: X, x: X): X {
    return $.call(this.deps.tlsCallFunc(), $.i(op), ptr, len, h, x);
  },

  trap($: A): void {
    this.deps.namedTrap($.c, HOST_FAILURE);
  },

  /** local = the stage base (the cursor rounded up to 4) */
  base($: A, local: number): void {
    $.put(local, $.and($.add($.g(this.deps.stageCursor()), $.i(3)), $.i(-4)));
  },

  loadU32($: A, addr: X): X {
    return () => {
      addr();
      $.c.i32Load16U();
      addr();
      $.c.i32Const(2);
      $.c.i32Add();
      $.c.i32Load16U();
      $.c.i32Const(16);
      $.c.i32Shl();
      $.c.i32Or();
    };
  },

  storeU32($: A, addr: X, v: X): void {
    $.do(addr, v);
    $.c.i32Store();
  },

  /** The byte size of the UTF-16 run at addr. */
  runSize($: A, addr: X): X {
    return $.add($.i(4), $.and($.add($.shl(this.loadU32($, addr), $.i(1)), $.i(3)), $.i(-4)));
  },

  /** `(ptr) -> err`: a failure reply — the message run, the code run. */
  hostErrFn(): number {
    return this.fn("hostErr", [I32], [this.errRef], (f, $) => {
      const P = 0;
      const MSG = f.local(this.strRef);
      const CODE = f.local(this.strRef);
      $.put(MSG, $.call(this.net.readRunHelper(), $.l(P)));
      $.put(CODE, $.call(this.net.readRunHelper(), $.add($.l(P), this.runSize($, $.l(P)))));
      $.do(() => this.deps.newError(f.c, "%Error", "Error", (c) => c.localGet(MSG), (c) => {
        c.localGet(CODE);
        c.arrayLen();
        c.ifResult(this.strRef);
        c.localGet(CODE);
        c.else_();
        c.refNull(this.S);
        c.end();
      }));
    });
  },

  /** Stage a blob (u32 byte count, the bytes, padding) at ptr -> the next ptr. */
  stageBlobFn(): number {
    return this.fn("stageBlob", [I32, this.bytesRef], [I32], (f, $) => {
      const [P, V] = [0, 1];
      const I = f.local(I32);
      const N = f.local(I32);
      const BUF = f.local(this.ref(this.B));
      const OFF = f.local(I32);
      $.put(N, $.get(this.BT, 2, $.l(V)));
      $.put(BUF, $.get(this.BT, 0, $.l(V)));
      $.put(OFF, $.get(this.BT, 1, $.l(V)));
      this.storeU32($, $.l(P), $.l(N));
      $.for(I, $.i(0), $.l(N), () => {
        $.do($.add($.add($.l(P), $.i(4)), $.l(I)), $.agetU(this.B, $.l(BUF), $.add($.l(OFF), $.l(I))));
        f.c.i32Store8();
      });
      $.do($.add($.add($.l(P), $.i(4)), $.and($.add($.l(N), $.i(3)), $.i(-4))));
    });
  },

  /** Stage a string run at ptr -> the next ptr (an empty run for null). */
  stageRunFn(): number {
    return this.fn("stageRun", [I32, this.strRef], [I32], (f, $) => {
      const [P, S] = [0, 1];
      const I = f.local(I32);
      const N = f.local(I32);
      $.if($.notNull($.l(S)), () => $.put(N, $.alen($.l(S))));
      this.storeU32($, $.l(P), $.l(N));
      $.for(I, $.i(0), $.l(N), () => {
        $.do($.add($.add($.l(P), $.i(4)), $.shl($.l(I), $.i(1))), $.agetU(this.S, $.l(S), $.l(I)));
        f.c.i32Store8();
        $.do($.add($.add($.l(P), $.i(5)), $.shl($.l(I), $.i(1))), $.shrU($.agetU(this.S, $.l(S), $.l(I)), $.i(8)));
        f.c.i32Store8();
      });
      $.do($.add($.add($.l(P), $.i(4)), $.and($.add($.shl($.l(N), $.i(1)), $.i(3)), $.i(-4))));
    });
  },

  /* ── contexts ─────────────────────────────────────────────────────── */

  /** `(server) -> ctx` */
  ctxNewFn(): number {
    return this.fn("ctxNew", [I32], [I32], (f, $) => {
      const R = f.local(I32);
      $.put(R, this.tlsCall($, OP_CTX_NEW, $.i(0), $.i(0), $.i(0), $.l(0)));
      $.if($.lt($.l(R), $.i(1)), () => this.trap($));
      $.do($.l(R));
    });
  },

  /** `(op, ctx, bytes) -> i32`: CTX_ADD_CA / SET_CERT / SET_KEY; 0 with
   * the host's error pending. */
  ctxPutFn(): number {
    return this.fn("ctxPut", [I32, I32, this.bytesRef], [I32], (f, $) => {
      const [OP, CTX, V] = [0, 1, 2];
      const BASE = f.local(I32);
      const END = f.local(I32);
      const R = f.local(I32);
      this.deps.ensureCapacity(f.c, () => {
        $.do($.add($.get(this.BT, 2, $.l(V)), $.i(REPLY_ROOM + 16)));
      });
      this.base($, BASE);
      $.put(END, $.call(this.stageBlobFn(), $.l(BASE), $.l(V)));
      $.put(R, $.call(this.deps.tlsCallFunc(), $.l(OP), $.l(BASE), $.sub($.l(END), $.l(BASE)), $.l(CTX), $.add($.sub($.l(END), $.l(BASE)), $.i(REPLY_ROOM))));
      $.if($.eq($.l(R), $.i(0)), () => $.ret($.i(1)));
      $.if($.ne($.l(R), $.i(-1)), () => this.trap($));
      $.do($.call(this.hostErrFn(), $.l(BASE)));
      this.deps.throwStack(f.c);
      $.do($.i(0));
    });
  },

  /** context.addRootCerts(): the default store — the host's own, or the
   * set setDefaultCACertificates installed. -> i32 (0 = error pending). */
  ctxRootsFn(): number {
    return this.fn("ctxRoots", [I32], [I32], (f, $) => {
      const CTX = 0;
      const I = f.local(I32);
      if (this.deps.caSet) {
        const g = this.g();
        $.if($.notNull($.g(g.user)), () => {
          $.for(I, $.i(0), $.g(g.userN), () => {
            $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_ADD_CA), $.l(CTX), $.call(this.deps.strToBytes(), $.aget(this.x509.SA, $.g(g.user), $.l(I))))), () => $.ret($.i(0)));
          });
          $.ret($.i(1));
        });
      }
      $.if($.ne(this.tlsCall($, OP_CTX_ROOTS, $.i(0), $.i(0), $.l(CTX), $.i(0)), $.i(0)), () => this.trap($));
      $.do($.i(1));
    });
  },

  /** tls.createServer(cert, key) / https.createServer(cert, key): a server
   * context from the two PEM values -> ctx (0 = error pending). */
  serverCtxFn(): number {
    return this.fn("serverCtx", [this.bytesRef, this.bytesRef], [I32], (f, $) => {
      const [CERT, KEY] = [0, 1];
      const CTX = f.local(I32);
      $.put(CTX, $.call(this.ctxNewFn(), $.i(1)));
      $.if($.not($.call(this.ctxRootsFn(), $.l(CTX))), () => $.ret($.i(0)));
      $.if($.gt($.get(this.BT, 2, $.l(CERT)), $.i(0)), () => {
        $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_SET_CERT), $.l(CTX), $.l(CERT))), () => $.ret($.i(0)));
      });
      $.if($.gt($.get(this.BT, 2, $.l(KEY)), $.i(0)), () => {
        $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_SET_KEY), $.l(CTX), $.l(KEY))), () => $.ret($.i(0)));
      });
      $.do($.l(CTX));
    });
  },

  /** `(ctx) -> $sctx` */
  sctxNewFn(): number {
    return this.fn("sctxNew", [I32], [this.sctxRef()], (f, $) => $.do($.new_(this.sctxT(), $.l(0))));
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    tlsCall: (typeof tlsHostPart)["tlsCall"];
    trap: (typeof tlsHostPart)["trap"];
    base: (typeof tlsHostPart)["base"];
    loadU32: (typeof tlsHostPart)["loadU32"];
    storeU32: (typeof tlsHostPart)["storeU32"];
    runSize: (typeof tlsHostPart)["runSize"];
    hostErrFn: (typeof tlsHostPart)["hostErrFn"];
    stageBlobFn: (typeof tlsHostPart)["stageBlobFn"];
    stageRunFn: (typeof tlsHostPart)["stageRunFn"];
    ctxNewFn: (typeof tlsHostPart)["ctxNewFn"];
    ctxPutFn: (typeof tlsHostPart)["ctxPutFn"];
    ctxRootsFn: (typeof tlsHostPart)["ctxRootsFn"];
    serverCtxFn: (typeof tlsHostPart)["serverCtxFn"];
    sctxNewFn: (typeof tlsHostPart)["sctxNewFn"];
  }
}
