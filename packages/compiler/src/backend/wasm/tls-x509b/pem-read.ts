/* X509Builder part: PEM reading, OpenSSL's PEM_read_bio_X509 loop as
 * Node's LoadCertsFromBIO drives it (pem_lib.c), with the base64
 * decoder it runs (encode.c's EVP_DecodeUpdate / EVP_DecodeFinal).
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  PEM_OK,
  PEM_BAD_BASE64,
  PEM_ASN1,
  PEM_BAD_END_LINE,
  PEM_UNSUPPORTED,
  PEM_NONCANON,
  PEM_TRAILING,
  PEM_ASN1_HEADER,
  PEM_ASN1_TOO_LONG,
  PEM_ASN1_WRONG_TAG,
  PEM_ASN1_FIELD_MISSING,
} from "./codes.js";
import { B64_ERROR, B64_EOF } from "./tables.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509PemReadPart = {
  /* ── PEM reading (OpenSSL's PEM_read_bio_X509 loop) ───────────────── */

  /** `(buf, len) -> bytes[]` (the DER of each certificate, in order;
   * null with the error global set). The count is the array's non-null
   * prefix.
   *
   * `first` is PEM_read_bio_X509_AUX's single read instead (ncrypto's
   * X509Pointer::Parse, crypto.ts): it stops at the first certificate,
   * also takes the TRUSTED CERTIFICATE name, and fences what that read
   * does differently from the loop: an empty block (PEM_UNSUPPORTED),
   * bytes after the certificate (PEM_TRAILING, the AUX trust data) and an
   * indefinite outer length (PEM_NONCANON). A DER failure is PEM_ASN1
   * (its text is the ASN.1 decoder's reason, which this tier does not
   * model). No certificate block at all answers null with PEM_OK. */
  pemReadFn(first = false): number {
    return this.fn(first ? "pemRead1" : "pemRead", [this.bRef, I32], [this.ref(this.BA)], (f, $) => {
      const [BUF, LEN] = [0, 1];
      const POS = f.local(I32);
      const OUT = f.local(this.ref(this.BA));
      const N = f.local(I32);
      const LS = f.local(I32); // line start
      const LL = f.local(I32); // BIO_gets' count
      const K = f.local(I32); // sanitized length (without the '\n')
      const FIRST = f.local(I32);
      const NAME0 = f.local(I32); // the name's bounds in buf
      const NAMEN = f.local(I32);
      const D = f.local(this.bRef); // the data lines
      const DN = f.local(I32);
      const DER = f.local(this.ref(this.BT));
      const ISCERT = f.local(I32);
      const I = f.local(I32);
      const LB = f.local(I32); // sanitized line's first byte offset (after a BOM)
      const PARTIAL = f.local(I32);
      const TMPB = f.local(this.bRef);
      const g = this.g();
      const fail = (code: number): void => {
        $.gput(g.err, $.i(code));
        $.ret($.nul(this.BA));
      };
      const fail0 = (code: X): void => {
        $.gput(g.err, code);
        $.ret($.nul(this.BA));
      };
      $.gput(g.err, $.i(PEM_OK));
      // BIO_gets(bp, linebuf, 255): up to 254 bytes, through a '\n'.
      const gets = (): void => {
        $.put(LS, $.l(POS));
        $.put(LL, $.i(0));
        f.c.block();
        f.c.loop();
        $.if($.either($.ge($.add($.l(LS), $.l(LL)), $.l(LEN)), $.ge($.l(LL), $.i(254))), () => f.c.br(2));
        $.put(LL, $.add($.l(LL), $.i(1)));
        $.if($.eq(this.byte($, $.l(BUF), $.sub($.add($.l(LS), $.l(LL)), $.i(1))), $.i(10)), () => f.c.br(2));
        f.c.br(0);
        f.c.end();
        f.c.end();
        $.put(POS, $.add($.l(POS), $.l(LL)));
      };
      // sanitize_line (PEM_FLAG_EAY_COMPATIBLE): a UTF-8 BOM dropped on a
      // name search's first line, then every trailing byte that is <= ' '
      // as a (signed) char — controls, spaces and every byte >= 0x80.
      const sanitize = (first: boolean): void => {
        $.put(LB, $.l(LS));
        if (first) {
          $.if($.l(FIRST), () => {
            $.if($.andThen($.gt($.l(LL), $.i(3)), $.andThen($.eq(this.byte($, $.l(BUF), $.l(LS)), $.i(0xef)), $.andThen($.eq(this.byte($, $.l(BUF), $.add($.l(LS), $.i(1))), $.i(0xbb)), $.eq(this.byte($, $.l(BUF), $.add($.l(LS), $.i(2))), $.i(0xbf))))), () => {
              $.put(LB, $.add($.l(LS), $.i(3)));
              $.put(LL, $.sub($.l(LL), $.i(3)));
            });
          });
        }
        $.put(K, $.l(LL));
        $.while($.andThen($.gt($.l(K), $.i(0)), $.call(this.lowFn(), this.byte($, $.l(BUF), $.add($.l(LB), $.sub($.l(K), $.i(1)))))), () => $.put(K, $.sub($.l(K), $.i(1))));
      };
      // the sanitized line (bytes [LB, LB + K) then '\n') starts with `s`
      const startsWith = (s: string, at: X = $.i(0)): X => {
        let x: X = $.ge($.sub($.add($.l(K), $.i(1)), at), $.i(s.length));
        for (let i = 0; i < s.length; i++) {
          const want = s.charCodeAt(i);
          const prev = x;
          const idx = $.add(at, $.i(i));
          x = $.andThen(prev, $.eq($.sel(I32, $.eq(idx, $.l(K)), $.i(10), this.byte($, $.l(BUF), $.add($.l(LB), idx))), $.i(want)));
        }
        return x;
      };
      $.while($.i(1), () => {
        // one PEM_read_bio_X509: pem_bytes_read_bio_flags' do-while
        $.put(ISCERT, $.i(0));
        $.while($.not($.l(ISCERT)), () => {
          // get_name
          $.put(FIRST, $.i(1));
          f.c.block();
          f.c.loop();
          gets();
          $.if($.le($.l(LL), $.i(0)), () => $.ret($.l(OUT))); // NO_START_LINE: done
          sanitize(true);
          $.put(FIRST, $.i(0));
          // "-----BEGIN " ... "-----\n"
          $.if($.andThen(startsWith("-----BEGIN "), $.andThen($.ge($.add($.l(K), $.i(1)), $.i(6)), startsWith("-----\n", $.sub($.add($.l(K), $.i(1)), $.i(6))))), () => f.c.br(2));
          f.c.br(0);
          f.c.end();
          f.c.end();
          $.put(NAME0, $.add($.l(LB), $.i(11)));
          $.put(NAMEN, $.sub($.sub($.add($.l(K), $.i(1)), $.i(6)), $.i(11)));
          // get_header_and_data
          $.put(D, $.anew(this.B, $.i(256)));
          $.put(DN, $.i(0));
          $.put(PARTIAL, $.i(0));
          f.c.block();
          f.c.loop();
          gets();
          $.if($.le($.l(LL), $.i(0)), () => fail(PEM_BAD_END_LINE));
          // A line BIO_gets cut at 254 bytes, or the line after one.
          $.if($.l(PARTIAL), () => fail(PEM_UNSUPPORTED));
          $.put(PARTIAL, $.andThen($.eq($.l(LL), $.i(254)), $.ne(this.byte($, $.l(BUF), $.add($.l(LS), $.i(253))), $.i(10))));
          // a ':' anywhere: a header line (Proc-Type / DEK-Info).
          $.for(I, $.i(0), $.l(LL), () => {
            $.if($.eq(this.byte($, $.l(BUF), $.add($.l(LS), $.l(I))), $.i(58)), () => fail(PEM_UNSUPPORTED));
          });
          sanitize(false);
          // a blank line: the header separator
          $.if($.eq($.l(K), $.i(0)), () => fail(PEM_UNSUPPORTED));
          $.if(startsWith("-----END "), () => {
            // the name, then "-----\n"
            $.if($.not($.call(this.nameEndFn(), $.l(BUF), $.l(LB), $.l(K), $.l(NAME0), $.l(NAMEN))), () => fail(PEM_BAD_END_LINE));
            f.c.br(2);
          });
          // a data line: through its '\n'
          $.while($.gt($.add($.add($.l(DN), $.l(K)), $.i(1)), $.alen($.l(D))), () => {
            $.put(I, $.l(DN));
            $.do($.anew(this.B, $.shl($.alen($.l(D)), $.i(1))));
            f.c.localTee(TMPB);
            $.do($.i(0), $.l(D), $.i(0), $.l(DN));
            f.c.arrayCopy(this.B, this.B);
            $.put(D, $.l(TMPB));
          });
          $.do($.l(D), $.l(DN), $.l(BUF), $.l(LB), $.l(K));
          f.c.arrayCopy(this.B, this.B);
          $.aset(this.B, $.l(D), $.add($.l(DN), $.l(K)), $.i(10));
          $.put(DN, $.add($.add($.l(DN), $.l(K)), $.i(1)));
          f.c.br(0);
          f.c.end();
          f.c.end();
          // no data at all: PEM_read_bio_ex answers 0 with nothing queued,
          // so Node's loop stops here, successfully.
          if (first) $.if($.eq($.l(DN), $.i(0)), () => fail(PEM_UNSUPPORTED));
          else $.if($.eq($.l(DN), $.i(0)), () => $.ret($.l(OUT)));
          $.put(DER, $.call(this.decodeFn(), $.l(D), $.l(DN)));
          $.if($.isNull($.l(DER)), () => fail(PEM_BAD_BASE64));
          // a block that decodes to nothing ends the read, successfully
          // (PEM_read_bio answers no data; Node's loop stops there)
          if (first) $.if($.not($.get(this.BT, 2, $.l(DER))), () => fail(PEM_UNSUPPORTED));
          else $.if($.not($.get(this.BT, 2, $.l(DER))), () => $.ret($.l(OUT)));
          // check_pem(nm, PEM_STRING_X509): "CERTIFICATE" or "X509 CERTIFICATE"
          // (PEM_STRING_X509_TRUSTED adds "TRUSTED CERTIFICATE")
          $.put(ISCERT, $.call(this.isCertNameFn(first), $.l(BUF), $.l(NAME0), $.l(NAMEN)));
        });
        if (first) {
          // d2i_X509_AUX reads what follows the certificate as trust data
          $.do($.call(this.tlvFn(), $.get(this.BT, 0, $.l(DER)), $.get(this.BT, 1, $.l(DER)), $.add($.get(this.BT, 1, $.l(DER)), $.get(this.BT, 2, $.l(DER)))));
          f.c.localSet(I);
          f.c.localSet(K);
          $.if($.eq($.l(K), $.i(-2)), () => fail(PEM_NONCANON));
          $.if($.andThen($.ge($.l(K), $.i(0)), $.ne($.add($.l(K), $.l(I)), $.get(this.BT, 2, $.l(DER)))), () => {
            // the first value's own header speaks before its trailing bytes
            $.put(I, $.call(this.asn1ReasonFn(), $.l(DER)));
            $.if($.ne($.l(I), $.i(PEM_ASN1)), () => fail0($.l(I)));
            fail(PEM_TRAILING);
          });
        }
        // d2i_X509: the certificate's outer structure
        const RAW = f.local(this.ref(this.BT));
        $.put(RAW, $.l(DER));
        $.put(DER, $.call(this.certTlvFn(), $.l(DER)));
        $.if($.isNull($.l(DER)), () => {
          $.if($.eq($.g(g.err), $.i(PEM_NONCANON)), () => $.ret($.nul(this.BA)));
          if (first) {
            $.gput(g.err, $.call(this.asn1ReasonFn(), $.l(RAW)));
            $.ret($.nul(this.BA));
          } else {
            fail(PEM_ASN1);
          }
        });
        $.put(OUT, $.call(this.baPushFn(), $.l(OUT), $.l(N), $.l(DER)));
        if (first) $.ret($.l(OUT));
        $.put(N, $.add($.l(N), $.i(1)));
      });
      $.do($.l(OUT));
      // (unreachable, but the validator wants a value)
    });
  },

  /** The reason d2i_X509 gives for a DER value, as far as its OUTER header
   * decides it (ASN1_get_object, then the SEQUENCE template; measured
   * against Node): a header that does not fit is "header too long", a
   * length past the data "too long", another tag "wrong tag", an empty
   * SEQUENCE "field missing". Anything deeper answers PEM_ASN1, the named
   * fence: OpenSSL's reason there needs the whole template (S093 (d)). */
  asn1ReasonFn(): number {
    return this.fn("asn1Reason", [this.ref(this.BT)], [I32], (f, $) => {
      const D = 0;
      const BUF = f.local(this.bRef);
      const P = f.local(I32);
      const END = f.local(I32);
      const TAG = f.local(I32);
      const L0 = f.local(I32);
      const N = f.local(I32);
      const LEN = f.local(I32);
      const I = f.local(I32);
      $.put(BUF, $.get(this.BT, 0, $.l(D)));
      $.put(P, $.get(this.BT, 1, $.l(D)));
      $.put(END, $.add($.l(P), $.get(this.BT, 2, $.l(D))));
      $.if($.lt($.sub($.l(END), $.l(P)), $.i(2)), () => $.ret($.i(PEM_ASN1_HEADER)));
      $.put(TAG, this.byte($, $.l(BUF), $.l(P)));
      $.if($.eq($.and($.l(TAG), $.i(31)), $.i(31)), () => {
        // a high tag number: its continuation bytes run off the end, or
        // it is a tag this reader does not decode
        $.put(I, $.add($.l(P), $.i(1)));
        $.while($.lt($.l(I), $.l(END)), () => {
          $.if($.lt(this.byte($, $.l(BUF), $.l(I)), $.i(128)), () => $.ret($.i(PEM_ASN1)));
          $.put(I, $.add($.l(I), $.i(1)));
        });
        $.ret($.i(PEM_ASN1_HEADER));
      });
      $.put(L0, this.byte($, $.l(BUF), $.add($.l(P), $.i(1))));
      $.put(P, $.add($.l(P), $.i(2)));
      $.if($.lt($.l(L0), $.i(128)), () => $.put(LEN, $.l(L0)), () => {
        $.put(N, $.and($.l(L0), $.i(127)));
        $.if($.either($.eq($.l(N), $.i(0)), $.gt($.l(N), $.i(3))), () => $.ret($.i(PEM_ASN1)));
        $.if($.gt($.add($.l(P), $.l(N)), $.l(END)), () => $.ret($.i(PEM_ASN1_HEADER)));
        $.for(I, $.i(0), $.l(N), () => $.put(LEN, $.or($.shl($.l(LEN), $.i(8)), this.byte($, $.l(BUF), $.add($.l(P), $.l(I))))));
        $.put(P, $.add($.l(P), $.l(N)));
      });
      $.if($.gt($.add($.l(P), $.l(LEN)), $.l(END)), () => $.ret($.i(PEM_ASN1_TOO_LONG)));
      $.if($.ne($.l(TAG), $.i(0x30)), () => $.ret($.i(PEM_ASN1_WRONG_TAG)));
      $.if($.not($.l(LEN)), () => $.ret($.i(PEM_ASN1_FIELD_MISSING)));
      $.ret($.i(PEM_ASN1));
    });
  },

  /** A byte that sanitize_line strips from a line's end. */
  lowFn(): number {
    return this.fn("low", [I32], [I32], (f, $) => $.do($.either($.le($.l(0), $.i(32)), $.ge($.l(0), $.i(128)))));
  },

  /** The END line names the BEGIN line's name, then "-----\n". */
  nameEndFn(): number {
    return this.fn("nameEnd", [this.bRef, I32, I32, I32, I32], [I32], (f, $) => {
      const [BUF, LB, K, N0, NN] = [0, 1, 2, 3, 4];
      const I = f.local(I32);
      // "-----END " (9) + name + "-----" then the '\n' at K
      $.if($.ne($.l(K), $.add($.add($.i(9), $.l(NN)), $.i(5))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.l(NN), () => {
        $.if($.ne(this.byte($, $.l(BUF), $.add($.add($.l(LB), $.i(9)), $.l(I))), this.byte($, $.l(BUF), $.add($.l(N0), $.l(I)))), () => $.ret($.i(0)));
      });
      $.for(I, $.i(0), $.i(5), () => {
        $.if($.ne(this.byte($, $.l(BUF), $.add($.add($.add($.l(LB), $.i(9)), $.l(NN)), $.l(I))), $.i(45)), () => $.ret($.i(0)));
      });
      $.do($.i(1));
    });
  },

  isCertNameFn(trusted = false): number {
    return this.fn(trusted ? "isCertName1" : "isCertName", [this.bRef, I32, I32], [I32], (f, $) => {
      const [BUF, N0, NN] = [0, 1, 2];
      const I = f.local(I32);
      const eqAt = (s: string, off: number): X => {
        let x: X = $.i(1);
        for (let i = 0; i < s.length; i++) {
          const prev = x;
          x = $.andThen(prev, $.eq(this.byte($, $.l(BUF), $.add($.l(N0), $.i(off + i))), $.i(s.charCodeAt(i))));
        }
        return x;
      };
      void I;
      $.if($.eq($.l(NN), $.i(11)), () => $.ret(eqAt("CERTIFICATE", 0)));
      $.if($.eq($.l(NN), $.i(16)), () => $.ret(eqAt("X509 CERTIFICATE", 0)));
      if (trusted) $.if($.eq($.l(NN), $.i(19)), () => $.ret(eqAt("TRUSTED CERTIFICATE", 0)));
      $.do($.i(0));
    });
  },

  /** `(data, n) -> bytes | null` — EVP_DecodeUpdate over the whole data
   * then EVP_DecodeFinal (null = PEM_R_BAD_BASE64_DECODE). */
  decodeFn(): number {
    return this.fn("decode", [this.bRef, I32], [this.ref(this.BT)], (f, $) => {
      const [IN, INL] = [0, 1];
      const OUT = f.local(this.bRef);
      const OL = f.local(I32);
      const DB = f.local(this.bRef); // enc_data (64)
      const N = f.local(I32);
      const EOF = f.local(I32);
      const SEOF = f.local(I32);
      const I = f.local(I32);
      const TMP = f.local(I32);
      const V = f.local(I32);
      const R = f.local(I32);
      $.put(OUT, $.anew(this.B, $.add($.l(INL), $.i(4))));
      $.put(DB, $.anew(this.B, $.i(64)));
      // the update over every byte (the data BIO is one chunk)
      f.c.block(); // tail
      $.for(I, $.i(0), $.l(INL), () => {
        $.put(TMP, this.byte($, $.l(IN), $.l(I)));
        $.put(V, $.call(this.a2bFn(), $.l(TMP)));
        $.if($.eq($.l(V), $.i(B64_ERROR)), () => $.ret($.nul(this.BT)));
        $.if($.eq($.l(TMP), $.i(61)), () => $.put(EOF, $.add($.l(EOF), $.i(1))), () => {
          $.if($.both($.gt($.l(EOF), $.i(0)), $.call(this.isB64Fn(), $.l(V))), () => $.ret($.nul(this.BT)));
        });
        $.if($.gt($.l(EOF), $.i(2)), () => $.ret($.nul(this.BT)));
        $.if($.eq($.l(V), $.i(B64_EOF)), () => {
          $.put(SEOF, $.i(1));
          f.c.br(3); // to tail (if, loop-block... see for: block>loop>if)
        });
        $.if($.call(this.isB64Fn(), $.l(V)), () => {
          $.aset(this.B, $.l(DB), $.l(N), $.l(TMP));
          $.put(N, $.add($.l(N), $.i(1)));
        });
        $.if($.eq($.l(N), $.i(64)), () => {
          $.put(R, $.call(this.blockFn(), $.l(DB), $.l(N), $.l(EOF), $.l(OUT), $.l(OL)));
          $.put(N, $.i(0));
          $.if($.either($.lt($.l(R), $.i(0)), $.both($.eq($.l(R), $.i(0)), $.gt($.l(EOF), $.i(0)))), () => $.ret($.nul(this.BT)));
          $.put(OL, $.add($.l(OL), $.l(R)));
        });
      });
      f.c.end();
      // tail
      $.if($.gt($.l(N), $.i(0)), () => {
        $.if($.eq($.and($.l(N), $.i(3)), $.i(0)), () => {
          $.put(R, $.call(this.blockFn(), $.l(DB), $.l(N), $.l(EOF), $.l(OUT), $.l(OL)));
          $.put(N, $.i(0));
          $.if($.either($.lt($.l(R), $.i(0)), $.both($.eq($.l(R), $.i(0)), $.gt($.l(EOF), $.i(0)))), () => $.ret($.nul(this.BT)));
          $.put(OL, $.add($.l(OL), $.l(R)));
        }, () => {
          $.if($.l(SEOF), () => $.ret($.nul(this.BT)));
        });
      });
      // EVP_DecodeFinal
      $.if($.ne($.l(N), $.i(0)), () => {
        $.put(R, $.call(this.blockFn(), $.l(DB), $.l(N), $.i(-1), $.l(OUT), $.l(OL)));
        $.if($.lt($.l(R), $.i(0)), () => $.ret($.nul(this.BT)));
        $.put(OL, $.add($.l(OL), $.l(R)));
      });
      $.do($.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
        c.localGet(OUT);
        c.refAsNonNull();
      }), $.i(0), $.l(OL)));
    });
  },

  a2bFn(): number {
    return this.fn("a2b", [I32], [I32], (f, $) => {
      $.if($.geU($.l(0), $.i(128)), () => $.ret($.i(B64_ERROR)));
      $.do($.agetU(this.B, $.call(this.tableFn("a2b")), $.l(0)));
    });
  },

  /** B64_BASE64(v) */
  isB64Fn(): number {
    return this.fn("isB64", [I32], [I32], (f, $) => $.do($.ne($.or($.l(0), $.i(0x13)), $.i(0xf3))));
  },

  /** evp_decodeblock_int(ctx, out + ol, d, n, eof) -> decoded | -1 */
  blockFn(): number {
    return this.fn("block", [this.bRef, I32, I32, this.bRef, I32], [I32], (f, $) => {
      const [DB, N0, EOF0, OUT, OL] = [0, 1, 2, 3, 4];
      const F = f.local(I32);
      const N = f.local(I32);
      const EOF = f.local(I32);
      const I = f.local(I32);
      const T = f.local(I32);
      const RET = f.local(I32);
      const A1 = f.local(I32);
      const B1 = f.local(I32);
      const C1 = f.local(I32);
      const D1 = f.local(I32);
      const L = f.local(I32);
      const CC = f.local(I32);
      const DD = f.local(I32);
      $.put(N, $.l(N0));
      $.put(EOF, $.l(EOF0));
      $.put(T, $.l(OL));
      const at = (k: X): X => $.call(this.a2bFn(), this.byte($, $.l(DB), k));
      // leading whitespace
      $.while($.andThen($.gt($.l(N), $.i(0)), $.eq(at($.l(F)), $.i(0xe0))), () => {
        $.put(F, $.add($.l(F), $.i(1)));
        $.put(N, $.sub($.l(N), $.i(1)));
      });
      // trailing non-base64
      $.while($.andThen($.gt($.l(N), $.i(3)), $.not($.call(this.isB64Fn(), at($.sub($.add($.l(F), $.l(N)), $.i(1)))))), () => $.put(N, $.sub($.l(N), $.i(1))));
      $.if($.ne($.and($.l(N), $.i(3)), $.i(0)), () => $.ret($.i(-1)));
      $.if($.eq($.l(N), $.i(0)), () => $.ret($.i(0)));
      const quad = (): void => {
        $.put(A1, at($.l(F)));
        $.put(B1, at($.add($.l(F), $.i(1))));
        $.put(C1, at($.add($.l(F), $.i(2))));
        $.put(D1, at($.add($.l(F), $.i(3))));
        $.put(CC, this.byte($, $.l(DB), $.add($.l(F), $.i(2))));
        $.put(DD, this.byte($, $.l(DB), $.add($.l(F), $.i(3))));
        $.put(F, $.add($.l(F), $.i(4)));
        $.if($.ne($.and($.or($.or($.l(A1), $.l(B1)), $.or($.l(C1), $.l(D1))), $.i(0x80)), $.i(0)), () => $.ret($.i(-1)));
        $.put(L, $.or($.or($.shl($.l(A1), $.i(18)), $.shl($.l(B1), $.i(12))), $.or($.shl($.l(C1), $.i(6)), $.l(D1))));
      };
      const out = (v: X): void => {
        $.aset(this.B, $.l(OUT), $.l(T), $.and(v, $.i(255)));
        $.put(T, $.add($.l(T), $.i(1)));
      };
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.sub($.l(N), $.i(4))), () => {
        quad();
        out($.shrU($.l(L), $.i(16)));
        out($.shrU($.l(L), $.i(8)));
        out($.l(L));
        $.put(RET, $.add($.l(RET), $.i(3)));
        $.put(I, $.add($.l(I), $.i(4)));
      });
      quad();
      $.if($.eq($.l(EOF), $.i(-1)), () => $.put(EOF, $.add($.eq($.l(CC), $.i(61)), $.eq($.l(DD), $.i(61)))));
      $.if($.eq($.l(EOF), $.i(2)), () => out($.shrU($.l(L), $.i(16))));
      $.if($.eq($.l(EOF), $.i(1)), () => {
        out($.shrU($.l(L), $.i(16)));
        out($.shrU($.l(L), $.i(8)));
      });
      $.if($.eq($.l(EOF), $.i(0)), () => {
        out($.shrU($.l(L), $.i(16)));
        out($.shrU($.l(L), $.i(8)));
        out($.l(L));
      });
      $.do($.add($.l(RET), $.sub($.i(3), $.l(EOF))));
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    pemReadFn: (typeof x509PemReadPart)["pemReadFn"];
    asn1ReasonFn: (typeof x509PemReadPart)["asn1ReasonFn"];
    lowFn: (typeof x509PemReadPart)["lowFn"];
    nameEndFn: (typeof x509PemReadPart)["nameEndFn"];
    isCertNameFn: (typeof x509PemReadPart)["isCertNameFn"];
    decodeFn: (typeof x509PemReadPart)["decodeFn"];
    a2bFn: (typeof x509PemReadPart)["a2bFn"];
    isB64Fn: (typeof x509PemReadPart)["isB64Fn"];
    blockFn: (typeof x509PemReadPart)["blockFn"];
  }
}
