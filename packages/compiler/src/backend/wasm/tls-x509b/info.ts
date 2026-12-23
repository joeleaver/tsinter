/* X509Builder part: the fields tls.checkServerIdentity reads (the
 * subject's CN values and the subjectAltName text and names).
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { XI_SAN, XI_DNS, XI_DNS_N, XI_IPS, XI_IPS_N, XI_CN, XI_CN_N, XI_BAD } from "./layout.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509InfoPart = {
  /* ── the fields checkServerIdentity reads ─────────────────────────── */

  /** `(der) -> $info` — the leaf's subject CN values and its
   * subjectAltName (the first such extension). A construct this tier
   * does not print sets XI_BAD: 1 an alt name Node would quote (unsafe
   * characters), 2 an alt name of another kind (othername, DirName,
   * Registered ID, X400, EdiPartyName), 3 a CN string of a kind this
   * tier does not decode, 4 malformed DER, 5 an IP alt name of an odd
   * length. */
  x509InfoFn(): number {
    const IT = this.infoT();
    return this.fn("x509Info", [this.ref(this.BT)], [this.ref(IT)], (f, $) => {
      const D = 0;
      const R = f.local(this.ref(IT));
      const BUF = f.local(this.bRef);
      const OFF = f.local(I32);
      const END = f.local(I32);
      const HL = f.local(I32);
      const CL = f.local(I32);
      const P = f.local(I32);
      const TEND = f.local(I32);
      const IDX = f.local(I32);
      const Q = f.local(I32);
      const QEND = f.local(I32);
      const S = f.local(I32);
      const SEND = f.local(I32);
      const A_ = f.local(I32);
      const AEND = f.local(I32);
      const OIDP = f.local(I32);
      const OIDL = f.local(I32);
      const TAG = f.local(I32);
      const STR = f.local(this.sRef);
      const SAN = f.local(this.sRef);
      const I = f.local(I32);
      const bad = (code: number): void => {
        $.set(IT, XI_BAD, $.l(R), $.i(code));
        $.ret($.l(R));
      };
      $.put(R, $.raw((c) => c.structNewDefault(IT)));
      $.put(BUF, $.get(this.BT, 0, $.l(D)));
      $.put(OFF, $.get(this.BT, 1, $.l(D)));
      $.put(END, $.add($.l(OFF), $.get(this.BT, 2, $.l(D))));
      const tlv = (p: X, end: X): void => {
        $.do($.call(this.tlvFn(), $.l(BUF), p, end));
        f.c.localSet(CL);
        f.c.localSet(HL);
        $.if($.lt($.l(HL), $.i(0)), () => bad(4));
      };
      const tag = (p: X): X => this.byte($, $.l(BUF), p);
      // Certificate SEQUENCE -> tbs SEQUENCE
      tlv($.l(OFF), $.l(END));
      $.put(P, $.add($.l(OFF), $.l(HL)));
      tlv($.l(P), $.l(END));
      $.put(TEND, $.add($.add($.l(P), $.l(HL)), $.l(CL)));
      $.put(P, $.add($.l(P), $.l(HL)));
      // the version [0] is optional
      $.if($.eq(tag($.l(P)), $.i(0xa0)), () => {
        tlv($.l(P), $.l(TEND));
        $.put(P, $.add($.add($.l(P), $.l(HL)), $.l(CL)));
      });
      // serial, signature, issuer, validity, then the subject (index 4)
      const NEXTP = f.local(I32);
      $.while($.lt($.l(P), $.l(TEND)), () => {
        tlv($.l(P), $.l(TEND));
        $.put(NEXTP, $.add($.add($.l(P), $.l(HL)), $.l(CL)));
        $.if($.eq($.l(IDX), $.i(4)), () => {
          // Name: SEQUENCE OF SET OF SEQUENCE { OID, value }
          $.put(S, $.add($.l(P), $.l(HL)));
          $.put(SEND, $.add($.l(S), $.l(CL)));
          $.while($.lt($.l(S), $.l(SEND)), () => {
            tlv($.l(S), $.l(SEND));
            $.put(A_, $.add($.l(S), $.l(HL)));
            $.put(AEND, $.add($.l(A_), $.l(CL)));
            $.put(S, $.l(AEND));
            $.while($.lt($.l(A_), $.l(AEND)), () => {
              tlv($.l(A_), $.l(AEND));
              $.put(Q, $.add($.l(A_), $.l(HL)));
              $.put(QEND, $.add($.l(Q), $.l(CL)));
              $.put(A_, $.l(QEND));
              // the OID
              tlv($.l(Q), $.l(QEND));
              $.put(OIDP, $.add($.l(Q), $.l(HL)));
              $.put(OIDL, $.l(CL));
              $.put(Q, $.add($.l(OIDP), $.l(OIDL)));
              // 2.5.4.3 commonName = 55 04 03
              $.if($.andThen($.eq($.l(OIDL), $.i(3)), $.andThen($.eq(tag($.l(OIDP)), $.i(0x55)), $.andThen($.eq(tag($.add($.l(OIDP), $.i(1))), $.i(4)), $.eq(tag($.add($.l(OIDP), $.i(2))), $.i(3))))), () => {
                tlv($.l(Q), $.l(QEND));
                $.put(TAG, tag($.l(Q)));
                $.put(STR, $.call(this.asn1StrFn(), $.l(BUF), $.l(TAG), $.add($.l(Q), $.l(HL)), $.l(CL)));
                $.if($.isNull($.l(STR)), () => bad(3));
                $.set(IT, XI_CN, $.l(R), $.call(this.saPushFn(), $.get(IT, XI_CN, $.l(R)), $.get(IT, XI_CN_N, $.l(R)), $.l(STR)));
                $.set(IT, XI_CN_N, $.l(R), $.add($.get(IT, XI_CN_N, $.l(R)), $.i(1)));
              });
            });
          });
        });
        // extensions [3]
        $.if($.both($.gt($.l(IDX), $.i(5)), $.eq(tag($.l(P)), $.i(0xa3))), () => {
          $.put(S, $.add($.l(P), $.l(HL)));
          tlv($.l(S), $.add($.add($.l(P), $.l(HL)), $.l(CL)));
          $.put(SEND, $.add($.add($.l(S), $.l(HL)), $.l(CL)));
          $.put(S, $.add($.l(S), $.l(HL)));
          $.while($.lt($.l(S), $.l(SEND)), () => {
            tlv($.l(S), $.l(SEND));
            $.put(A_, $.add($.l(S), $.l(HL)));
            $.put(AEND, $.add($.l(A_), $.l(CL)));
            $.put(S, $.l(AEND));
            tlv($.l(A_), $.l(AEND));
            $.put(OIDP, $.add($.l(A_), $.l(HL)));
            $.put(OIDL, $.l(CL));
            $.put(A_, $.add($.l(OIDP), $.l(OIDL)));
            // 2.5.29.17 subjectAltName = 55 1D 11, the first one only
            $.if($.andThen($.isNull($.get(IT, XI_SAN, $.l(R))), $.andThen($.eq($.l(OIDL), $.i(3)), $.andThen($.eq(tag($.l(OIDP)), $.i(0x55)), $.andThen($.eq(tag($.add($.l(OIDP), $.i(1))), $.i(0x1d)), $.eq(tag($.add($.l(OIDP), $.i(2))), $.i(0x11)))))), () => {
              // critical BOOLEAN DEFAULT FALSE
              $.if($.eq(tag($.l(A_)), $.i(0x01)), () => {
                tlv($.l(A_), $.l(AEND));
                $.put(A_, $.add($.add($.l(A_), $.l(HL)), $.l(CL)));
              });
              // extnValue OCTET STRING { GeneralNames SEQUENCE }
              tlv($.l(A_), $.l(AEND));
              $.put(Q, $.add($.l(A_), $.l(HL)));
              tlv($.l(Q), $.add($.add($.l(A_), $.l(HL)), $.l(CL)));
              $.put(QEND, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
              $.put(Q, $.add($.l(Q), $.l(HL)));
              $.put(SAN, $.anew(this.S, $.i(0)));
              $.put(I, $.i(0));
              $.while($.lt($.l(Q), $.l(QEND)), () => {
                tlv($.l(Q), $.l(QEND));
                $.put(TAG, tag($.l(Q)));
                $.if($.l(I), () => $.put(SAN, this.cat($, $.l(SAN), this.lit($, ", "))));
                $.put(I, $.add($.l(I), $.i(1)));
                const body = $.add($.l(Q), $.l(HL));
                // dNSName [2], rfc822Name [1], URI [6]: IA5String
                for (const [t, prefix] of [[0x82, "DNS:"], [0x81, "email:"], [0x86, "URI:"]] as const) {
                  $.if($.eq($.l(TAG), $.i(t)), () => {
                    $.put(STR, $.call(this.safeAltFn(), $.l(BUF), body, $.l(CL)));
                    $.if($.isNull($.l(STR)), () => bad(1));
                    $.put(SAN, this.cat($, $.l(SAN), this.lit($, prefix), $.l(STR)));
                    if (t === 0x82) {
                      $.set(IT, XI_DNS, $.l(R), $.call(this.saPushFn(), $.get(IT, XI_DNS, $.l(R)), $.get(IT, XI_DNS_N, $.l(R)), $.l(STR)));
                      $.set(IT, XI_DNS_N, $.l(R), $.add($.get(IT, XI_DNS_N, $.l(R)), $.i(1)));
                    }
                  });
                }
                // iPAddress [7]
                $.if($.eq($.l(TAG), $.i(0x87)), () => {
                  $.if($.eq($.l(CL), $.i(4)), () => {
                    $.put(STR, $.call(this.ntop4Fn(), $.l(BUF), body));
                    $.put(SAN, this.cat($, $.l(SAN), this.lit($, "IP Address:"), $.l(STR)));
                  }, () => {
                    $.if($.eq($.l(CL), $.i(16)), () => {
                      $.put(SAN, this.cat($, $.l(SAN), this.lit($, "IP Address:"), $.call(this.groupsFn(), $.l(BUF), body)));
                      $.put(STR, $.call(this.ntop6Fn(), $.l(BUF), body));
                    }, () => bad(5));
                  });
                  $.set(IT, XI_IPS, $.l(R), $.call(this.saPushFn(), $.get(IT, XI_IPS, $.l(R)), $.get(IT, XI_IPS_N, $.l(R)), $.l(STR)));
                  $.set(IT, XI_IPS_N, $.l(R), $.add($.get(IT, XI_IPS_N, $.l(R)), $.i(1)));
                });
                $.if($.not($.or($.or($.eq($.l(TAG), $.i(0x82)), $.eq($.l(TAG), $.i(0x81))), $.or($.eq($.l(TAG), $.i(0x86)), $.eq($.l(TAG), $.i(0x87))))), () => bad(2));
                $.put(Q, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
              });
              $.set(IT, XI_SAN, $.l(R), $.l(SAN));
            });
          });
        });
        $.put(P, $.l(NEXTP));
        $.put(IDX, $.add($.l(IDX), $.i(1)));
      });
      $.do($.l(R));
    });
  },

  /** An IA5 alt name as PrintAltName writes it, or null when Node would
   * quote it (a byte outside ' '..'~', or one of " \ , '). */
  safeAltFn(): number {
    return this.fn("safeAlt", [this.bRef, I32, I32], [this.sRef], (f, $) => {
      const [BUF, P, N] = [0, 1, 2];
      const I = f.local(I32);
      const CH = f.local(I32);
      const R = f.local(this.sRef);
      $.put(R, $.anew(this.S, $.l(N)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(CH, this.byte($, $.l(BUF), $.add($.l(P), $.l(I))));
        $.if($.either($.either($.lt($.l(CH), $.i(32)), $.gt($.l(CH), $.i(126))), $.either($.either($.eq($.l(CH), $.i(34)), $.eq($.l(CH), $.i(92))), $.either($.eq($.l(CH), $.i(44)), $.eq($.l(CH), $.i(39))))), () => $.ret($.nul(this.S)));
        $.aset(this.S, $.l(R), $.l(I), $.l(CH));
      });
      $.do($.l(R));
    });
  },

  /** A DirectoryString as ASN1_STRING_to_UTF8 decodes it, or null. */
  asn1StrFn(): number {
    return this.fn("asn1Str", [this.bRef, I32, I32, I32], [this.sRef], (f, $) => {
      const [BUF, TAG, P, N] = [0, 1, 2, 3];
      const I = f.local(I32);
      const R = f.local(this.sRef);
      const B2 = f.local(this.bRef);
      // UTF8String
      $.if($.eq($.l(TAG), $.i(0x0c)), () => {
        $.put(B2, $.anew(this.B, $.l(N)));
        $.do($.l(B2), $.i(0), $.l(BUF), $.l(P), $.l(N));
        f.c.arrayCopy(this.B, this.B);
        $.ret($.call(this.deps.utf8Decode(), $.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
          c.localGet(B2);
          c.refAsNonNull();
        }), $.i(0), $.l(N))));
      });
      // PrintableString, IA5String, T61String: one byte per character
      $.if($.or($.or($.eq($.l(TAG), $.i(0x13)), $.eq($.l(TAG), $.i(0x16))), $.eq($.l(TAG), $.i(0x14))), () => {
        $.put(R, $.anew(this.S, $.l(N)));
        $.for(I, $.i(0), $.l(N), () => $.aset(this.S, $.l(R), $.l(I), this.byte($, $.l(BUF), $.add($.l(P), $.l(I)))));
        $.ret($.l(R));
      });
      // BMPString: UCS-2 big-endian
      $.if($.both($.eq($.l(TAG), $.i(0x1e)), $.eq($.and($.l(N), $.i(1)), $.i(0))), () => {
        $.put(R, $.anew(this.S, $.shrU($.l(N), $.i(1))));
        $.for(I, $.i(0), $.shrU($.l(N), $.i(1)), () => {
          $.aset(this.S, $.l(R), $.l(I), $.or($.shl(this.byte($, $.l(BUF), $.add($.l(P), $.shl($.l(I), $.i(1)))), $.i(8)), this.byte($, $.l(BUF), $.add($.add($.l(P), $.shl($.l(I), $.i(1))), $.i(1)))));
        });
        $.ret($.l(R));
      });
      $.do($.nul(this.S));
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    x509InfoFn: (typeof x509InfoPart)["x509InfoFn"];
    safeAltFn: (typeof x509InfoPart)["safeAltFn"];
    asn1StrFn: (typeof x509InfoPart)["asn1StrFn"];
  }
}
