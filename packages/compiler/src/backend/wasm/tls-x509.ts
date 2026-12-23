/* INC-29 U4 — the certificate text the TLS tier needs in the module, so
 * that what Node computes from a certificate comes out Node-exact without
 * asking the host for anything but DER bytes (abi.ts tlsCall):
 *
 *   - PEM writing: OpenSSL's PEM_write_bio_X509 text (64-column lines,
 *     a trailing newline) and Node's bundled-root text (72-column lines,
 *     none) — tls.getCACertificates' strings.
 *   - PEM reading: OpenSSL 3.5.7's PEM_read_bio_X509 loop as Node's
 *     LoadCertsFromBIO drives it (crypto/pem/pem_lib.c get_name,
 *     get_header_and_data and sanitize_line in PEM_FLAG_EAY_COMPATIBLE
 *     mode; crypto/evp/encode.c EVP_DecodeUpdate / EVP_DecodeFinal) —
 *     tls.setDefaultCACertificates' parse, its errors included. Two
 *     things are not transcribed and answer a named fence instead: PEM
 *     header lines (Proc-Type / DEK-Info, or a blank line inside a block)
 *     and lines longer than BIO_gets' 254-byte chunk. d2i_X509 is checked
 *     at the certificate's outer structure only (SEMANTICS.md S090).
 *   - SHA-1, for X509_cmp's order (Node keeps the default set in a
 *     std::set ordered by it).
 *   - The X.509 fields tls.checkServerIdentity reads: the subject's CN
 *     values and the subjectAltName text exactly as Node prints it
 *     (ncrypto's PrintGeneralName: "DNS:", "email:", "URI:", "IP Address:"
 *     with %X groups), the DNS names and the canonicalized IP addresses.
 *   - inet_ntop / inet_pton for IPv6 (canonicalizeIP).
 *
 * SEMANTICS.md S090 registers where this tier and Node part. */
import { A, Fn, type X } from "./asm.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import type { X509Deps } from "./tls-x509b/deps.js";
import { B64, ASCII2BIN } from "./tls-x509b/tables.js";
import { installPart } from "../../partial-class/install-part.js";
import { x509PemWritePart } from "./tls-x509b/pem-write.js";
import { x509Sha1Part } from "./tls-x509b/sha1.js";
import { x509PemReadPart } from "./tls-x509b/pem-read.js";
import { x509DerPart } from "./tls-x509b/der.js";
import { x509InfoPart } from "./tls-x509b/info.js";
import { x509InetPart } from "./tls-x509b/inet.js";

export class X509Builder {
  readonly fns = new Map<string, number>();
  globalsField: { err: number; nc: number; a2b: number; b64: number; a2bArr: number; b64Arr: number } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: X509Deps,
  ) {}

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.x509.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  }

  ref(t: number): ValType {
    return { kind: "ref", nullable: true, typeIndex: t };
  }
  get S(): number {
    return this.deps.strType();
  }
  get B(): number {
    return this.deps.bufType();
  }
  get sRef(): ValType {
    return this.deps.strRef();
  }
  get bRef(): ValType {
    return this.ref(this.B);
  }
  get I32A(): number {
    return this.mb.arrayType(I32, true);
  }
  /** An array of strings. */
  get SA(): number {
    return this.mb.arrayType(this.sRef, true);
  }
  /** An array of bytes values. */
  get BA(): number {
    return this.mb.arrayType(this.ref(this.deps.bytesType()), true);
  }
  get BT(): BytesStructType {
    return this.deps.bytesType();
  }

  g(): NonNullable<X509Builder["globalsField"]> {
    if (this.globalsField === null) {
      this.globalsField = {
        err: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
        // tlv saw a long-form length that is not minimal
        nc: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
        a2b: this.mb.internData(Uint8Array.from(ASCII2BIN)),
        b64: this.mb.internData(Uint8Array.from(B64, (ch) => ch.charCodeAt(0))),
        a2bArr: this.mb.addGlobal(this.ref(this.B), true, (w) => {
          w.u8(0xd0);
          w.sleb(this.B);
        }),
        b64Arr: this.mb.addGlobal(this.ref(this.B), true, (w) => {
          w.u8(0xd0);
          w.sleb(this.B);
        }),
      };
    }
    return this.globalsField;
  }

  /** A table interned into the data blob, as an i8 array (made once). */
  tableFn(which: "a2b" | "b64"): number {
    return this.fn(`table.${which}`, [], [this.bRef], (f, $) => {
      const g = this.g();
      const arr = which === "a2b" ? g.a2bArr : g.b64Arr;
      $.if($.isNull($.g(arr)), () => {
        f.c.i32Const(which === "a2b" ? g.a2b : g.b64);
        f.c.i32Const(which === "a2b" ? ASCII2BIN.length : B64.length);
        f.c.arrayNewData(this.B, 0);
        f.c.globalSet(arr);
      });
      $.do($.g(arr));
    });
  }

  /** The pemRead outcome (PEM_*). */
  errGlobal(): number {
    return this.g().err;
  }

  /** x509Info's struct. */
  infoT(): number {
    return this.mb.openStructType("x509:info", [
      { storage: this.sRef, mutable: true },
      { storage: this.ref(this.SA), mutable: true },
      { storage: I32, mutable: true },
      { storage: this.ref(this.SA), mutable: true },
      { storage: I32, mutable: true },
      { storage: this.ref(this.SA), mutable: true },
      { storage: I32, mutable: true },
      { storage: I32, mutable: true },
    ]);
  }

  /* ── small pieces ─────────────────────────────────────────────────── */

  byte($: A, buf: X, i: X): X {
    return $.agetU(this.B, buf, i);
  }

  /** `(sa, n, s) -> sa'` — push a string onto a growable string array. */
  saPushFn(): number {
    return this.fn("saPush", [this.ref(this.SA), I32, this.sRef], [this.ref(this.SA)], (f, $) => {
      const [A_, N, S] = [0, 1, 2];
      const NA = f.local(this.ref(this.SA));
      $.if($.isNull($.l(A_)), () => $.put(A_, $.anew(this.SA, $.i(4))));
      $.if($.geU($.l(N), $.alen($.l(A_))), () => {
        $.put(NA, $.anew(this.SA, $.shl($.alen($.l(A_)), $.i(1))));
        $.do($.l(NA), $.i(0), $.l(A_), $.i(0), $.l(N));
        f.c.arrayCopy(this.SA, this.SA);
        $.put(A_, $.l(NA));
      });
      $.aset(this.SA, $.l(A_), $.l(N), $.l(S));
      $.do($.l(A_));
    });
  }

  /** `(ba, n, bytes) -> ba'` */
  baPushFn(): number {
    return this.fn("baPush", [this.ref(this.BA), I32, this.ref(this.BT)], [this.ref(this.BA)], (f, $) => {
      const [A_, N, V] = [0, 1, 2];
      const NA = f.local(this.ref(this.BA));
      $.if($.isNull($.l(A_)), () => $.put(A_, $.anew(this.BA, $.i(4))));
      $.if($.geU($.l(N), $.alen($.l(A_))), () => {
        $.put(NA, $.anew(this.BA, $.shl($.alen($.l(A_)), $.i(1))));
        $.do($.l(NA), $.i(0), $.l(A_), $.i(0), $.l(N));
        f.c.arrayCopy(this.BA, this.BA);
        $.put(A_, $.l(NA));
      });
      $.aset(this.BA, $.l(A_), $.l(N), $.l(V));
      $.do($.l(A_));
    });
  }

  /** `(s1, s2) -> s` concatenation over raw string arrays. */
  catFn(): number {
    return this.fn("cat", [this.sRef, this.sRef], [this.sRef], (f, $) => {
      const R = f.local(this.sRef);
      $.put(R, $.anew(this.S, $.add($.alen($.l(0)), $.alen($.l(1)))));
      $.do($.l(R), $.i(0), $.l(0), $.i(0), $.alen($.l(0)));
      f.c.arrayCopy(this.S, this.S);
      $.do($.l(R), $.alen($.l(0)), $.l(1), $.i(0), $.alen($.l(1)));
      f.c.arrayCopy(this.S, this.S);
      $.do($.l(R));
    });
  }

  /** A literal as a fresh string (no interning needed here). */
  lit($: A, s: string): X {
    return () => {
      for (const ch of s) $.c.i32Const(ch.charCodeAt(0));
      $.c.arrayNewFixed(this.S, s.length);
    };
  }

  cat($: A, ...parts: X[]): X {
    return () => {
      parts[0]!();
      for (let i = 1; i < parts.length; i++) {
        parts[i]!();
        $.c.call(this.catFn());
      }
    };
  }

  /** `(n) -> string` — a non-negative integer in decimal. */
  decFn(): number {
    return this.fn("dec", [I32], [this.sRef], (f, $) => {
      const N = 0;
      const D = f.local(I32);
      const T = f.local(I32);
      const R = f.local(this.sRef);
      const I = f.local(I32);
      $.put(T, $.l(N));
      $.put(D, $.i(1));
      $.while($.geU($.l(T), $.i(10)), () => {
        $.put(T, $.call(this.divU10Fn(), $.l(T)));
        $.put(D, $.add($.l(D), $.i(1)));
      });
      $.put(R, $.anew(this.S, $.l(D)));
      $.put(T, $.l(N));
      $.put(I, $.sub($.l(D), $.i(1)));
      $.while($.ge($.l(I), $.i(0)), () => {
        $.aset(this.S, $.l(R), $.l(I), $.add($.i(48), $.sub($.l(T), $.mul($.call(this.divU10Fn(), $.l(T)), $.i(10)))));
        $.put(T, $.call(this.divU10Fn(), $.l(T)));
        $.put(I, $.sub($.l(I), $.i(1)));
      });
      $.do($.l(R));
    });
  }

  divU10Fn(): number {
    return this.fn("divU10", [I32], [I32], (f, $) => {
      $.do($.l(0), $.i(10));
      f.c.i32DivU();
    });
  }

  /** `(n, upper) -> string` — n in hex, no leading zeros (%X / %x). */
  hexFn(upper: boolean): number {
    return this.fn(upper ? "hexU" : "hexL", [I32], [this.sRef], (f, $) => {
      const N = 0;
      const D = f.local(I32);
      const R = f.local(this.sRef);
      const I = f.local(I32);
      const V = f.local(I32);
      $.put(D, $.i(1));
      $.while($.geU($.shrU($.l(N), $.shl($.l(D), $.i(2))), $.i(1)), () => {
        $.put(D, $.add($.l(D), $.i(1)));
        $.if($.eq($.l(D), $.i(8)), () => f.c.br(2)); // n < 2^32
      });
      $.put(R, $.anew(this.S, $.l(D)));
      $.for(I, $.i(0), $.l(D), () => {
        $.put(V, $.and($.shrU($.l(N), $.shl($.sub($.sub($.l(D), $.i(1)), $.l(I)), $.i(2))), $.i(15)));
        $.aset(this.S, $.l(R), $.l(I), $.sel(I32, $.lt($.l(V), $.i(10)), $.add($.l(V), $.i(48)), $.add($.l(V), $.i(upper ? 55 : 87))));
      });
      $.do($.l(R));
    });
  }
}

/* X509Builder's methods that live in part files (tls-x509b/, partial-class/install-part.ts). */
installPart(X509Builder, x509PemWritePart);
installPart(X509Builder, x509Sha1Part);
installPart(X509Builder, x509PemReadPart);
installPart(X509Builder, x509DerPart);
installPart(X509Builder, x509InfoPart);
installPart(X509Builder, x509InetPart);
