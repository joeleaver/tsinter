/* X509Builder part: DER: a TLV's header, a slice of bytes, and
 * d2i_X509's reading at a certificate's outer structure.
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { PEM_NONCANON } from "./codes.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509DerPart = {
  /* ── DER ───────────────────────────────────────────────────────────── */

  /** `(buf, pos, end) -> i64-ish packed: header length * 2^24 + content
   * length`, or -1 when the TLV at pos is malformed (over 3 length
   * bytes, or running past end), -2 when its length is indefinite; a
   * non-minimal long form sets the nc global. The tag is buf[pos]; a tag
   * number >= 31 (multi-byte) is malformed here too. */
  tlvFn(): number {
    return this.fn("tlv", [this.bRef, I32, I32], [I32, I32], (f, $) => {
      const [BUF, P, END] = [0, 1, 2];
      const L0 = f.local(I32);
      const N = f.local(I32);
      const LEN = f.local(I32);
      const I = f.local(I32);
      const bad = (): void => {
        $.do($.i(-1), $.i(-1));
        f.c.return_();
      };
      $.if($.ge($.add($.l(P), $.i(2)), $.add($.l(END), $.i(1))), () => bad());
      $.if($.eq($.and(this.byte($, $.l(BUF), $.l(P)), $.i(31)), $.i(31)), () => bad());
      $.put(L0, this.byte($, $.l(BUF), $.add($.l(P), $.i(1))));
      $.if($.lt($.l(L0), $.i(128)), () => {
        $.if($.gt($.add($.add($.l(P), $.i(2)), $.l(L0)), $.l(END)), () => bad());
        $.do($.i(2), $.l(L0));
        f.c.return_();
      });
      $.put(N, $.and($.l(L0), $.i(127)));
      // indefinite length: (-2, -2)
      $.if($.eq($.l(N), $.i(0)), () => {
        $.do($.i(-2), $.i(-2));
        f.c.return_();
      });
      $.if($.gt($.l(N), $.i(3)), () => bad());
      $.if($.gt($.add($.add($.l(P), $.i(2)), $.l(N)), $.l(END)), () => bad());
      $.for(I, $.i(0), $.l(N), () => $.put(LEN, $.or($.shl($.l(LEN), $.i(8)), this.byte($, $.l(BUF), $.add($.add($.l(P), $.i(2)), $.l(I))))));
      // not DER-minimal: a leading zero length byte, or a long form for < 128
      $.if($.either($.not(this.byte($, $.l(BUF), $.add($.l(P), $.i(2)))), $.lt($.l(LEN), $.i(128))), () => $.gput(this.g().nc, $.i(1)));
      $.if($.gt($.add($.add($.add($.l(P), $.i(2)), $.l(N)), $.l(LEN)), $.l(END)), () => bad());
      $.do($.add($.i(2), $.l(N)), $.l(LEN));
    });
  },

  /** The bytes value at [off, off + len) of a buffer, copied. */
  sliceFn(): number {
    return this.fn("slice", [this.bRef, I32, I32], [this.ref(this.BT)], (f, $) => {
      const [BUF, OFF, LEN] = [0, 1, 2];
      const R = f.local(this.bRef);
      $.put(R, $.anew(this.B, $.l(LEN)));
      $.do($.l(R), $.i(0), $.l(BUF), $.l(OFF), $.l(LEN));
      f.c.arrayCopy(this.B, this.B);
      $.do($.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
        c.localGet(R);
        c.refAsNonNull();
      }), $.i(0), $.l(LEN)));
    });
  },

  /** `(decoded) -> bytes | null`: d2i_X509's reading at the outer
   * structure — Certificate ::= SEQUENCE { tbsCertificate, signature-
   * Algorithm, signature BIT STRING }, the TBS's fields by tag (version?,
   * serial, signature, issuer, validity, subject, subjectPublicKeyInfo,
   * the optional [1] [2] [3]). The answer is what i2d_X509 writes back:
   * the TBS as read (OpenSSL keeps its encoding), the outer header
   * re-encoded when it is not minimal or is indefinite (trailing bytes are
   * not read, as d2i). A non-minimal or indefinite length OpenSSL would
   * re-encode elsewhere sets err to PEM_NONCANON (a named fence). */
  certTlvFn(): number {
    return this.fn("certTlv", [this.ref(this.BT)], [this.ref(this.BT)], (f, $) => {
      const D = 0;
      const BUF = f.local(this.bRef);
      const OFF = f.local(I32);
      const END = f.local(I32);
      const HL = f.local(I32);
      const CL = f.local(I32);
      const P = f.local(I32);
      const CS = f.local(I32); // the outer content's start
      const CEND = f.local(I32);
      const TEND = f.local(I32);
      const Q = f.local(I32);
      const E = f.local(I32);
      const IND = f.local(I32);
      const REENC = f.local(I32);
      const T = f.local(I32);
      const R = f.local(this.bRef);
      const LN = f.local(I32);
      const g = this.g();
      const fail = (): void => $.ret($.nul(this.BT));
      const tlv = (p: X, end: X): void => {
        $.do($.call(this.tlvFn(), $.l(BUF), p, end));
        f.c.localSet(CL);
        f.c.localSet(HL);
        $.if($.eq($.l(HL), $.i(-2)), () => {
          $.gput(g.err, $.i(PEM_NONCANON));
          fail();
        });
        $.if($.lt($.l(HL), $.i(0)), () => fail());
      };
      const tagAt = (p: X): X => $.sel(I32, $.lt(p, $.l(END)), this.byte($, $.l(BUF), p), $.i(-1));
      const tagIs = (p: X, t: number): void => {
        $.if($.ne(tagAt(p), $.i(t)), () => fail());
      };
      /** an AlgorithmIdentifier at Q (a SEQUENCE starting with an OID)
       * within [.., e): Q moves past it */
      const algId = (e: X): void => {
        tagIs($.l(Q), 0x30);
        tlv($.l(Q), e);
        $.if($.not($.l(CL)), () => fail());
        tagIs($.add($.l(Q), $.l(HL)), 0x06);
        $.put(Q, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      };
      /** the element at Q (tag t) within [.., e): Q moves past it */
      const elem = (t: number, e: X): void => {
        tagIs($.l(Q), t);
        tlv($.l(Q), e);
        $.put(Q, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      };
      $.put(BUF, $.get(this.BT, 0, $.l(D)));
      $.put(OFF, $.get(this.BT, 1, $.l(D)));
      $.put(END, $.add($.l(OFF), $.get(this.BT, 2, $.l(D))));
      tagIs($.l(OFF), 0x30);
      $.if($.ge($.add($.l(OFF), $.i(1)), $.l(END)), () => fail());
      $.gput(g.nc, $.i(0));
      $.if($.eq(this.byte($, $.l(BUF), $.add($.l(OFF), $.i(1))), $.i(0x80)), () => {
        // an indefinite outer length: the content runs to an end-of-contents
        $.put(IND, $.i(1));
        $.put(CS, $.add($.l(OFF), $.i(2)));
        $.put(CEND, $.l(END));
      }, () => {
        tlv($.l(OFF), $.l(END));
        $.put(CS, $.add($.l(OFF), $.l(HL)));
        $.put(CEND, $.add($.l(CS), $.l(CL)));
      });
      $.put(REENC, $.either($.l(IND), $.g(g.nc)));
      // tbsCertificate (its own encoding is kept, so its lengths may be BER)
      $.put(P, $.l(CS));
      tagIs($.l(P), 0x30);
      tlv($.l(P), $.l(CEND));
      $.put(TEND, $.add($.add($.l(P), $.l(HL)), $.l(CL)));
      $.put(Q, $.add($.l(P), $.l(HL)));
      // the TBS's elements, each well-formed
      $.put(E, $.l(Q));
      $.while($.lt($.l(E), $.l(TEND)), () => {
        tlv($.l(E), $.l(TEND));
        $.put(E, $.add($.add($.l(E), $.l(HL)), $.l(CL)));
      });
      $.if($.eq(tagAt($.l(Q)), $.i(0xa0)), () => elem(0xa0, $.l(TEND)));
      elem(0x02, $.l(TEND)); // serialNumber
      algId($.l(TEND)); // signature AlgorithmIdentifier
      elem(0x30, $.l(TEND)); // issuer
      // validity: two times
      tagIs($.l(Q), 0x30);
      tlv($.l(Q), $.l(TEND));
      $.put(E, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      $.put(Q, $.add($.l(Q), $.l(HL)));
      for (let k = 0; k < 2; k++) {
        $.put(T, tagAt($.l(Q)));
        $.if($.both($.ne($.l(T), $.i(0x17)), $.ne($.l(T), $.i(0x18))), () => fail());
        tlv($.l(Q), $.l(E));
        $.put(Q, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      }
      $.if($.ne($.l(Q), $.l(E)), () => fail());
      elem(0x30, $.l(TEND)); // subject
      // subjectPublicKeyInfo: an AlgorithmIdentifier, a BIT STRING
      tagIs($.l(Q), 0x30);
      tlv($.l(Q), $.l(TEND));
      $.put(E, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      $.put(Q, $.add($.l(Q), $.l(HL)));
      elem(0x30, $.l(E));
      elem(0x03, $.l(E));
      $.if($.ne($.l(Q), $.l(E)), () => fail());
      $.if($.eq(tagAt($.l(Q)), $.i(0x81)), () => elem(0x81, $.l(TEND)));
      $.if($.eq(tagAt($.l(Q)), $.i(0x82)), () => elem(0x82, $.l(TEND)));
      $.if($.eq(tagAt($.l(Q)), $.i(0xa3)), () => elem(0xa3, $.l(TEND)));
      $.if($.ne($.l(Q), $.l(TEND)), () => fail());
      // signatureAlgorithm and signature: OpenSSL writes these back from
      // their values, so every length in them must already be minimal
      $.put(P, $.l(TEND));
      $.gput(g.nc, $.i(0));
      $.put(Q, $.l(P));
      algId($.l(CEND));
      tagIs($.l(Q), 0x03);
      tlv($.l(Q), $.l(CEND));
      $.if($.not($.l(CL)), () => fail());
      $.put(Q, $.add($.add($.l(Q), $.l(HL)), $.l(CL)));
      // every TLV inside the algorithm identifier, constructed ones entered
      $.put(E, $.l(P));
      $.while($.lt($.l(E), $.l(Q)), () => {
        $.put(T, this.byte($, $.l(BUF), $.l(E)));
        tlv($.l(E), $.l(Q));
        $.put(E, $.add($.l(E), $.sel(I32, $.and($.l(T), $.i(0x20)), $.l(HL), $.add($.l(HL), $.l(CL)))));
      });
      $.if($.g(g.nc), () => {
        $.gput(g.err, $.i(PEM_NONCANON));
        fail();
      });
      $.put(P, $.l(Q));
      $.if($.l(IND), () => {
        // the end-of-contents octets
        $.if($.gt($.add($.l(P), $.i(2)), $.l(END)), () => fail());
        $.if($.either(this.byte($, $.l(BUF), $.l(P)), this.byte($, $.l(BUF), $.add($.l(P), $.i(1)))), () => fail());
      }, () => {
        $.if($.ne($.l(P), $.l(CEND)), () => fail());
      });
      $.if($.not($.l(REENC)), () => $.ret($.call(this.sliceFn(), $.l(BUF), $.l(OFF), $.sub($.l(CEND), $.l(OFF)))));
      // i2d's outer header: 0x30 and the minimal length of [CS, P)
      $.put(CL, $.sub($.l(P), $.l(CS)));
      $.put(LN, $.sel(I32, $.lt($.l(CL), $.i(128)), $.i(0), $.sel(I32, $.lt($.l(CL), $.i(256)), $.i(1), $.sel(I32, $.lt($.l(CL), $.i(65536)), $.i(2), $.i(3)))));
      $.put(HL, $.add($.i(2), $.l(LN)));
      $.put(R, $.anew(this.B, $.add($.l(HL), $.l(CL))));
      $.aset(this.B, $.l(R), $.i(0), $.i(0x30));
      $.if($.not($.l(LN)), () => $.aset(this.B, $.l(R), $.i(1), $.l(CL)), () => {
        $.aset(this.B, $.l(R), $.i(1), $.or($.i(0x80), $.l(LN)));
        $.for(E, $.i(0), $.l(LN), () => $.aset(this.B, $.l(R), $.add($.i(2), $.l(E)), $.shrU($.l(CL), $.shl($.sub($.sub($.l(LN), $.i(1)), $.l(E)), $.i(3)))));
      });
      $.do($.l(R), $.l(HL), $.l(BUF), $.l(CS), $.l(CL));
      f.c.arrayCopy(this.B, this.B);
      $.do($.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
        c.localGet(R);
        c.refAsNonNull();
      }), $.i(0), $.add($.l(HL), $.l(CL))));
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    tlvFn: (typeof x509DerPart)["tlvFn"];
    sliceFn: (typeof x509DerPart)["sliceFn"];
    certTlvFn: (typeof x509DerPart)["certTlvFn"];
  }
}
