/* TlsBuilder part: the CA store: tls.rootCertificates, getCACertificates
 * and setDefaultCACertificates.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { PEM_ASN1, PEM_BAD_BASE64, PEM_BAD_END_LINE, PEM_NONCANON } from "../tls-x509b/codes.js";
import { TLS_ROOTS_COUNT, tlsRootsBytes } from "../tls-roots.js";
import { OP_CA_STORE } from "./abi.js";
import { K_STR, K_ARR, K_BYTES } from "./layout.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsCaStorePart = {
  /* ── the CA store ─────────────────────────────────────────────────── */

  g(): NonNullable<TlsBuilder["globalsField"]> {
    if (this.globalsField === null) {
      const nul = (t: number): number =>
        this.mb.addGlobal(this.ref(t), true, (w) => {
          w.u8(0xd0);
          w.sleb(t);
        });
      const sv = this.deps.strVec().struct;
      this.globalsField = {
        user: nul(this.x509.SA),
        userN: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
        bundled: nul(sv),
        dflt: nul(sv),
        system: nul(sv),
        extra: nul(sv),
        roots: -1,
        rootsLen: 0,
      };
    }
    return this.globalsField;
  },

  /** The bundled roots' data offset (interned on first use). */
  rootsData(): number {
    const g = this.g();
    if (g.roots < 0) {
      const bytes = tlsRootsBytes();
      g.roots = this.mb.internData(bytes);
      g.rootsLen = bytes.length;
    }
    return g.roots;
  },

  newVec($: A, n: X): X {
    const sv = this.deps.strVec();
    return $.new_(sv.struct, n, $.raw((c) => {
      n();
      c.arrayNewDefault(sv.bufType);
      c.refAsNonNull();
    }));
  },

  /** tls.rootCertificates / getCACertificates('bundled'): Node's strings
   * regenerated from the DER, cached. */
  bundledFn(): number {
    const sv = this.deps.strVec();
    return this.fn("bundled", [], [this.ref(sv.struct)], (f, $) => {
      const g = this.g();
      const V = f.local(this.ref(sv.struct));
      const P = f.local(I32);
      const I = f.local(I32);
      const N = f.local(I32);
      const K = f.local(I32);
      const BUF = f.local(this.ref(this.B));
      const ALL = f.local(this.ref(this.B));
      $.if($.notNull($.g(g.bundled)), () => $.ret($.g(g.bundled)));
      $.put(V, this.newVec($, $.i(TLS_ROOTS_COUNT)));
      // the blob is in the module's passive data segment
      f.c.i32Const(this.rootsData());
      f.c.i32Const(g.rootsLen);
      f.c.arrayNewData(this.B, 0);
      f.c.localSet(ALL);
      $.put(P, $.i(0));
      void K;
      $.for(I, $.i(0), $.i(TLS_ROOTS_COUNT), () => {
        $.put(N, $.or($.agetU(this.B, $.l(ALL), $.l(P)), $.shl($.agetU(this.B, $.l(ALL), $.add($.l(P), $.i(1))), $.i(8))));
        $.put(BUF, $.anew(this.B, $.l(N)));
        $.do($.l(BUF), $.i(0), $.l(ALL), $.add($.l(P), $.i(2)), $.l(N));
        f.c.arrayCopy(this.B, this.B);
        $.aset(sv.bufType, $.get(sv.struct, 1, $.l(V)), $.l(I), $.call(this.x509.pemFn(72, false), $.l(BUF), $.i(0), $.l(N)));
        $.put(P, $.add($.add($.l(P), $.i(2)), $.l(N)));
      });
      $.gput(g.bundled, $.l(V));
      $.do($.l(V));
    });
  },

  /** getCACertificates('system' | 'extra'): the host's store (op 7). */
  hostStoreFn(kind: 1 | 2): number {
    const sv = this.deps.strVec();
    return this.fn(`store${kind}`, [], [this.ref(sv.struct)], (f, $) => {
      const g = this.g();
      const cache = kind === 1 ? g.system : g.extra;
      const V = f.local(this.ref(sv.struct));
      const CAP = f.local(I32);
      const R = f.local(I32);
      const BASE = f.local(I32);
      const P = f.local(I32);
      const N = f.local(I32);
      const I = f.local(I32);
      const L = f.local(I32);
      const K = f.local(I32);
      const BUF = f.local(this.ref(this.B));
      $.if($.notNull($.g(cache)), () => $.ret($.g(cache)));
      $.put(CAP, $.i(65536));
      $.while($.i(1), () => {
        this.deps.ensureCapacity(f.c, () => $.do($.add($.l(CAP), $.i(4))));
        this.base($, BASE);
        $.put(R, this.tlsCall($, OP_CA_STORE, $.l(BASE), $.l(CAP), $.i(0), $.i(kind)));
        $.if($.ge($.l(R), $.i(4)), () => f.c.br(2));
        $.if($.either($.ge($.l(R), $.i(0)), $.le($.sub($.i(0), $.l(R)), $.l(CAP))), () => this.trap($));
        $.put(CAP, $.sub($.i(0), $.l(R)));
      });
      $.put(N, this.loadU32($, $.l(BASE)));
      $.put(V, this.newVec($, $.l(N)));
      $.put(P, $.add($.l(BASE), $.i(4)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(L, this.loadU32($, $.l(P)));
        $.if($.gt($.add($.add($.sub($.l(P), $.l(BASE)), $.i(4)), $.l(L)), $.l(R)), () => this.trap($));
        $.put(BUF, $.anew(this.B, $.l(L)));
        $.for(K, $.i(0), $.l(L), () => {
          $.do($.l(BUF), $.l(K), $.add($.add($.l(P), $.i(4)), $.l(K)));
          f.c.i32Load8U();
          f.c.arraySet(this.B);
        });
        $.aset(sv.bufType, $.get(sv.struct, 1, $.l(V)), $.l(I), $.call(this.x509.pemFn(64, true), $.l(BUF), $.i(0), $.l(L)));
        $.put(P, $.add($.add($.l(P), $.i(4)), $.and($.add($.l(L), $.i(3)), $.i(-4))));
      });
      $.gput(cache, $.l(V));
      $.do($.l(V));
    });
  },

  /** getCACertificates('default'): the user's set when one was given,
   * else the bundled roots (S090 (d): NODE_EXTRA_CA_CERTS's certificates
   * are not listed here; connections still trust them through the host's
   * default trust). */
  defaultFn(): number {
    const sv = this.deps.strVec();
    return this.fn("default", [], [this.ref(sv.struct)], (f, $) => {
      const g = this.g();
      const V = f.local(this.ref(sv.struct));
      const B = f.local(this.ref(sv.struct));
      const I = f.local(I32);
      $.if($.notNull($.g(g.dflt)), () => $.ret($.g(g.dflt)));
      if (this.deps.caSet) {
        $.if($.notNull($.g(g.user)), () => {
          $.put(V, this.newVec($, $.g(g.userN)));
          $.for(I, $.i(0), $.g(g.userN), () => $.aset(sv.bufType, $.get(sv.struct, 1, $.l(V)), $.l(I), $.aget(this.x509.SA, $.g(g.user), $.l(I))));
          $.gput(g.dflt, $.l(V));
          $.ret($.l(V));
        });
      }
      // the bundled roots (an array of its own, as Node's)
      $.put(B, $.call(this.bundledFn()));
      $.put(V, this.newVec($, $.get(sv.struct, 0, $.l(B))));
      $.do($.get(sv.struct, 1, $.l(V)), $.i(0), $.get(sv.struct, 1, $.l(B)), $.i(0), $.get(sv.struct, 0, $.l(B)));
      f.c.arrayCopy(sv.bufType, sv.bufType);
      $.gput(g.dflt, $.l(V));
      $.do($.l(V));
    });
  },

  /** getCACertificates(type) -> the cached array (null with the error
   * pending for an unknown type). */
  getFn(): number {
    const sv = this.deps.strVec();
    return this.fn("get", [this.strRef], [this.ref(sv.struct)], (f, $) => {
      const T = 0;
      $.if(this.streq($, $.l(T), this.lit($, "default")), () => $.ret($.call(this.defaultFn())));
      $.if(this.streq($, $.l(T), this.lit($, "bundled")), () => $.ret($.call(this.bundledFn())));
      $.if(this.streq($, $.l(T), this.lit($, "system")), () => $.ret($.call(this.hostStoreFn(1))));
      $.if(this.streq($, $.l(T), this.lit($, "extra")), () => $.ret($.call(this.hostStoreFn(2))));
      this.argValue($, "type", $.call(this.deps.inspectStr(), $.l(T)));
      $.do($.nul(sv.struct));
    });
  },

  /** tls.getCACertificates over a checked-dynamic type: validateString,
   * then getFn. */
  getDynFn(): number {
    const sv = this.deps.strVec();
    return this.fn("getDyn", [this.dynRef], [this.ref(sv.struct)], (f, $) => {
      const D = 0;
      $.if($.not(this.isKind($, $.l(D), K_STR)), () => {
        this.argType($, "type", "of type string", $.l(D));
        $.ret($.nul(sv.struct));
      });
      $.do($.call(this.getFn(), this.dstr($, $.l(D))));
    });
  },

  /** tls.setDefaultCACertificates(certs): every string's certificates
   * (OpenSSL's PEM reading), deduplicated and ordered by X509_cmp (the
   * SHA-1 of the DER, then the encoding). Errors leave the set as it was. */
  setFn(): number {
    const sv = this.deps.strVec();
    const x = this.x509;
    return this.fn("set", [this.ref(sv.struct)], [], (f, $) => {
      const CERTS = 0;
      const g = this.g();
      const I = f.local(I32);
      const J = f.local(I32);
      const K = f.local(I32);
      const N = f.local(I32);
      const DERS = f.local(this.ref(x.BA));
      const ALL = f.local(this.ref(x.BA));
      const ALLN = f.local(I32);
      const HS = f.local(this.ref(this.mb.arrayType(this.ref(x.I32A), true)));
      const SORT = f.local(this.ref(x.BA));
      const SORTN = f.local(I32);
      const H = f.local(this.ref(x.I32A));
      const HA = this.mb.arrayType(this.ref(x.I32A), true);
      const SH = f.local(this.ref(HA));
      const CMP = f.local(I32);
      const D = f.local(this.bytesRef);
      const B8 = f.local(this.bytesRef);
      const OUT = f.local(this.ref(x.SA));
      const E = f.local(I32);
      void HS;
      $.put(N, $.get(sv.struct, 0, $.l(CERTS)));
      // the empty array: the user set is empty (trust nothing)
      $.if($.eq($.l(N), $.i(0)), () => {
        $.gput(g.user, $.anew(x.SA, $.i(0)));
        $.gput(g.userN, $.i(0));
        $.gput(g.dflt, $.nul(sv.struct));
        $.ret();
      });
      $.for(I, $.i(0), $.l(N), () => {
        $.put(B8, $.call(this.deps.strToBytes(), $.flat(this.S, $.aget(sv.bufType, $.get(sv.struct, 1, $.l(CERTS)), $.l(I)))));
        $.put(D, $.call(this.bytesCopyFn(), $.l(B8)));
        $.put(DERS, $.call(x.pemReadFn(), $.get(this.BT, 0, $.l(D)), $.get(this.BT, 2, $.l(D))));
        $.put(E, $.g(x.errGlobal()));
        $.if($.ne($.l(E), $.i(0)), () => {
          $.if($.eq($.l(E), $.i(PEM_BAD_BASE64)), () => {
            this.throwErr($, "%Error", this.lit($, "error:04800064:PEM routines::bad base64 decode"), "ERR_OSSL_PEM_BAD_BASE64_DECODE");
            $.ret();
          });
          $.if($.eq($.l(E), $.i(PEM_ASN1)), () => {
            this.throwErr($, "%Error", this.lit($, "error:0488000D:PEM routines::ASN1 lib"), "ERR_OSSL_PEM_ASN1_LIB");
            $.ret();
          });
          $.if($.eq($.l(E), $.i(PEM_BAD_END_LINE)), () => {
            this.throwErr($, "%Error", this.lit($, "error:04800066:PEM routines::bad end line"), "ERR_OSSL_PEM_BAD_END_LINE");
            $.ret();
          });
          $.if($.eq($.l(E), $.i(PEM_NONCANON)), () => {
            this.fence($, this.lit($, "tls.setDefaultCACertificates of a certificate whose DER OpenSSL would re-encode (a non-minimal or indefinite length inside it)"));
            $.ret();
          });
          this.fence($, this.lit($, "tls.setDefaultCACertificates of a PEM block with header lines or a line over 253 bytes"));
          $.ret();
        });
        $.if($.notNull($.l(DERS)), () => {
          $.put(J, $.i(0));
          $.while($.andThen($.lt($.l(J), $.alen($.l(DERS))), $.notNull($.aget(x.BA, $.l(DERS), $.l(J)))), () => {
            $.put(ALL, $.call(x.baPushFn(), $.l(ALL), $.l(ALLN), $.aget(x.BA, $.l(DERS), $.l(J))));
            $.put(ALLN, $.add($.l(ALLN), $.i(1)));
            $.put(J, $.add($.l(J), $.i(1)));
          });
        });
      });
      $.if($.eq($.l(ALLN), $.i(0)), () => {
        this.throwErr($, "%Error", this.lit($, "No valid certificates found in the provided array"), "ERR_CRYPTO_OPERATION_FAILED");
        $.ret();
      });
      // the std::set<X509*, X509Less>: an insertion sort with dedupe
      $.put(SORT, $.anew(x.BA, $.l(ALLN)));
      $.put(SH, $.anew(HA, $.l(ALLN)));
      $.for(I, $.i(0), $.l(ALLN), () => {
        $.put(D, $.aget(x.BA, $.l(ALL), $.l(I)));
        $.put(H, $.call(x.sha1Fn(), $.get(this.BT, 0, $.l(D)), $.get(this.BT, 1, $.l(D)), $.get(this.BT, 2, $.l(D))));
        // the insertion point
        $.put(J, $.i(0));
        $.put(CMP, $.i(1));
        f.c.block();
        $.while($.lt($.l(J), $.l(SORTN)), () => {
          $.put(CMP, $.call(this.x509CmpFn(), $.l(H), $.l(D), $.aget(HA, $.l(SH), $.l(J)), $.aget(x.BA, $.l(SORT), $.l(J))));
          $.if($.le($.l(CMP), $.i(0)), () => f.c.br(3));
          $.put(J, $.add($.l(J), $.i(1)));
        });
        f.c.end();
        $.if($.ne($.l(CMP), $.i(0)), () => {
          $.put(K, $.l(SORTN));
          $.while($.gt($.l(K), $.l(J)), () => {
            $.aset(x.BA, $.l(SORT), $.l(K), $.aget(x.BA, $.l(SORT), $.sub($.l(K), $.i(1))));
            $.aset(HA, $.l(SH), $.l(K), $.aget(HA, $.l(SH), $.sub($.l(K), $.i(1))));
            $.put(K, $.sub($.l(K), $.i(1)));
          });
          $.aset(x.BA, $.l(SORT), $.l(J), $.l(D));
          $.aset(HA, $.l(SH), $.l(J), $.l(H));
          $.put(SORTN, $.add($.l(SORTN), $.i(1)));
        });
      });
      $.put(OUT, $.anew(x.SA, $.l(SORTN)));
      $.for(I, $.i(0), $.l(SORTN), () => {
        $.put(D, $.aget(x.BA, $.l(SORT), $.l(I)));
        $.aset(x.SA, $.l(OUT), $.l(I), $.call(x.pemFn(64, true), $.get(this.BT, 0, $.l(D)), $.get(this.BT, 1, $.l(D)), $.get(this.BT, 2, $.l(D))));
      });
      $.gput(g.user, $.l(OUT));
      $.gput(g.userN, $.l(SORTN));
      $.gput(g.dflt, $.nul(sv.struct));
    });
  },

  /** A bytes value as one fresh buffer from offset 0. */
  bytesCopyFn(): number {
    return this.fn("bytesCopy", [this.bytesRef], [this.bytesRef], (f, $) => {
      const R = f.local(this.ref(this.B));
      $.put(R, $.anew(this.B, $.get(this.BT, 2, $.l(0))));
      $.do($.l(R), $.i(0), $.get(this.BT, 0, $.l(0)), $.get(this.BT, 1, $.l(0)), $.get(this.BT, 2, $.l(0)));
      f.c.arrayCopy(this.B, this.B);
      $.do($.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
        c.localGet(R);
        c.refAsNonNull();
      }), $.i(0), $.get(this.BT, 2, $.l(0))));
    });
  },

  /** X509_cmp: the SHA-1, then the encoding's length and bytes. */
  x509CmpFn(): number {
    const x = this.x509;
    return this.fn("x509Cmp", [this.ref(x.I32A), this.bytesRef, this.ref(x.I32A), this.bytesRef], [I32], (f, $) => {
      const [H1, D1, H2, D2] = [0, 1, 2, 3];
      const R = f.local(I32);
      const I = f.local(I32);
      const A1 = f.local(I32);
      const A2 = f.local(I32);
      $.put(R, $.call(x.sha1CmpFn(), $.l(H1), $.l(H2)));
      $.if($.ne($.l(R), $.i(0)), () => $.ret($.l(R)));
      $.if($.lt($.get(this.BT, 2, $.l(D1)), $.get(this.BT, 2, $.l(D2))), () => $.ret($.i(-1)));
      $.if($.gt($.get(this.BT, 2, $.l(D1)), $.get(this.BT, 2, $.l(D2))), () => $.ret($.i(1)));
      $.for(I, $.i(0), $.get(this.BT, 2, $.l(D1)), () => {
        $.put(A1, $.agetU(this.B, $.get(this.BT, 0, $.l(D1)), $.add($.get(this.BT, 1, $.l(D1)), $.l(I))));
        $.put(A2, $.agetU(this.B, $.get(this.BT, 0, $.l(D2)), $.add($.get(this.BT, 1, $.l(D2)), $.l(I))));
        $.if($.lt($.l(A1), $.l(A2)), () => $.ret($.i(-1)));
        $.if($.gt($.l(A1), $.l(A2)), () => $.ret($.i(1)));
      });
      $.do($.i(0));
    });
  },

  /** tls.pemDyn: a runtime cert / key value as PEM bytes — a string, an
   * ArrayBufferView, or a one-element array of those; anything else is
   * the named fence (`what` names the option). */
  pemDynFn(): number {
    return this.fn("pemDyn", [this.dynRef, this.strRef], [this.bytesRef], (f, $) => {
      const [D, WHAT] = [0, 1];
      const V = f.local(this.dynRef);
      const arr = this.deps.dynArr();
      $.put(V, $.l(D));
      $.if($.eq(this.kind($, $.l(V)), $.i(K_ARR)), () => {
        $.if($.ne(arr.len($, $.l(V)), $.i(1)), () => {
          this.fence($, this.cat($, $.l(WHAT), this.lit($, " holding an array of other than one entry")));
          $.ret($.nul(this.BT));
        });
        $.put(V, arr.get($, $.l(V), $.i(0)));
      });
      $.if($.eq(this.kind($, $.l(V)), $.i(K_STR)), () => $.ret($.call(this.deps.strToBytes(), this.dstr($, $.l(V)))));
      $.if($.eq(this.kind($, $.l(V)), $.i(K_BYTES)), () => $.ret($.call(this.deps.dynBytes(), $.l(V))));
      this.fence($, this.cat($, $.l(WHAT), this.lit($, " holding a value other than PEM material (a string or a Buffer)")));
      $.do($.nul(this.BT));
    });
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    g: (typeof tlsCaStorePart)["g"];
    rootsData: (typeof tlsCaStorePart)["rootsData"];
    newVec: (typeof tlsCaStorePart)["newVec"];
    bundledFn: (typeof tlsCaStorePart)["bundledFn"];
    hostStoreFn: (typeof tlsCaStorePart)["hostStoreFn"];
    defaultFn: (typeof tlsCaStorePart)["defaultFn"];
    getFn: (typeof tlsCaStorePart)["getFn"];
    getDynFn: (typeof tlsCaStorePart)["getDynFn"];
    setFn: (typeof tlsCaStorePart)["setFn"];
    bytesCopyFn: (typeof tlsCaStorePart)["bytesCopyFn"];
    x509CmpFn: (typeof tlsCaStorePart)["x509CmpFn"];
    pemDynFn: (typeof tlsCaStorePart)["pemDynFn"];
  }
}
