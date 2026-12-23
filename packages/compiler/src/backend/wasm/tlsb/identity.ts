/* TlsBuilder part: tls.checkServerIdentity and the host name
 * matching it does.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { I32 } from "../module.js";
import { XI_BAD, XI_CN, XI_CN_N, XI_DNS, XI_DNS_N, XI_IPS, XI_IPS_N, XI_SAN } from "../tls-x509b/layout.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsIdentityPart = {
  /* ── tls.checkServerIdentity ──────────────────────────────────────── */

  /** `(hostname, der) -> err | null` (a construct this tier does not
   * read leaves its fence pending and answers null). */
  checkIdentityFn(): number {
    const x = this.x509;
    const IT = x.infoT();
    return this.fn("checkServerIdentity", [this.strRef, this.bytesRef], [this.errRef], (f, $) => {
      const [HOST0, DER] = [0, 1];
      const INFO = f.local(this.ref(IT));
      const HOST = f.local(this.strRef);
      const ASCII = f.local(this.strRef);
      const FAM = f.local(I32);
      const IPB = f.local(this.ref(this.B));
      const CANON = f.local(this.strRef);
      const I = f.local(I32);
      const VALID = f.local(I32);
      const REASON = f.local(this.strRef);
      const LIST = f.local(this.strRef);
      const CN = f.local(this.strRef);
      $.if($.isNull($.l(DER)), () => $.put(DER, $.newBytes(this.deps.allocBytes, "internal", $.raw((c) => {
        c.i32Const(0);
        c.arrayNewDefault(this.B);
      }), $.i(0), $.i(0))));
      $.put(INFO, $.call(x.x509InfoFn(), $.l(DER)));
      $.if($.get(IT, XI_BAD, $.l(INFO)), () => {
        this.fence($, this.lit($, "checkServerIdentity over a certificate whose subject or subjectAltName this tier does not read"));
        $.ret($.nul(this.deps.errType()));
      });
      // domainToASCII(hostname), then unfqdn
      $.put(ASCII, $.call(this.domainToAsciiFn(), $.l(HOST0)));
      $.if($.isNull($.l(ASCII)), () => {
        this.fence($, this.lit($, "checkServerIdentity of a host name outside lower-case-able ASCII"));
        $.ret($.nul(this.deps.errType()));
      });
      $.put(HOST, $.call(this.unfqdnFn(), $.l(HOST0)));
      $.put(ASCII, $.call(this.unfqdnFn(), $.l(ASCII)));
      $.put(REASON, this.lit($, "Unknown reason"));
      $.put(FAM, $.call(this.net.isIPHelper(), $.l(ASCII)));
      $.if($.l(FAM), () => {
        // canonicalizeIP(hostname) in the cert's list
        $.if($.eq($.l(FAM), $.i(4)), () => $.put(CANON, $.l(ASCII)), () => {
          $.put(IPB, $.call(x.pton6Fn(), $.l(ASCII)));
          $.if($.isNull($.l(IPB)), () => {
            this.fence($, this.lit($, "checkServerIdentity of an IPv6 host with a zone id"));
            $.ret($.nul(this.deps.errType()));
          });
          $.put(CANON, $.call(x.ntop6Fn(), $.l(IPB), $.i(0)));
        });
        $.for(I, $.i(0), $.get(IT, XI_IPS_N, $.l(INFO)), () => {
          $.if(this.streq($, $.aget(x.SA, $.get(IT, XI_IPS, $.l(INFO)), $.l(I)), $.l(CANON)), () => $.put(VALID, $.i(1)));
        });
        $.if($.not($.l(VALID)), () => {
          $.put(LIST, this.lit($, ""));
          $.for(I, $.i(0), $.get(IT, XI_IPS_N, $.l(INFO)), () => {
            $.if($.l(I), () => $.put(LIST, this.cat($, $.l(LIST), this.lit($, ", "))));
            $.put(LIST, this.cat($, $.l(LIST), $.aget(x.SA, $.get(IT, XI_IPS, $.l(INFO)), $.l(I))));
          });
          $.put(REASON, this.cat($, this.lit($, "IP: "), $.l(HOST), this.lit($, " is not in the cert's list: "), $.l(LIST)));
        });
      }, () => {
        // subject?.CN: one empty CN is falsy (two or more are an array)
        $.if($.either($.gt($.get(IT, XI_DNS_N, $.l(INFO)), $.i(0)), $.orElse($.gt($.get(IT, XI_CN_N, $.l(INFO)), $.i(1)), $.andThen($.eq($.get(IT, XI_CN_N, $.l(INFO)), $.i(1)), $.gt($.alen($.aget(x.SA, $.get(IT, XI_CN, $.l(INFO)), $.i(0))), $.i(0))))), () => {
          $.if($.gt($.get(IT, XI_DNS_N, $.l(INFO)), $.i(0)), () => {
            $.for(I, $.i(0), $.get(IT, XI_DNS_N, $.l(INFO)), () => {
              $.if($.call(this.wildcardFn(), $.l(ASCII), $.aget(x.SA, $.get(IT, XI_DNS, $.l(INFO)), $.l(I))), () => $.put(VALID, $.i(1)));
            });
            $.if($.not($.l(VALID)), () => $.put(REASON, this.cat($, this.lit($, "Host: "), $.l(HOST), this.lit($, ". is not in the cert's altnames: "), $.get(IT, XI_SAN, $.l(INFO)))));
          }, () => {
            $.put(CN, this.lit($, ""));
            $.for(I, $.i(0), $.get(IT, XI_CN_N, $.l(INFO)), () => {
              $.if($.call(this.wildcardFn(), $.l(ASCII), $.aget(x.SA, $.get(IT, XI_CN, $.l(INFO)), $.l(I))), () => $.put(VALID, $.i(1)));
              $.if($.l(I), () => $.put(CN, this.cat($, $.l(CN), this.lit($, ","))));
              $.put(CN, this.cat($, $.l(CN), $.aget(x.SA, $.get(IT, XI_CN, $.l(INFO)), $.l(I))));
            });
            $.if($.not($.l(VALID)), () => $.put(REASON, this.cat($, this.lit($, "Host: "), $.l(HOST), this.lit($, ". is not cert's CN: "), $.l(CN))));
          });
        }, () => $.put(REASON, this.lit($, "Cert does not contain a DNS name")));
      });
      $.if($.l(VALID), () => $.ret($.nul(this.deps.errType())));
      $.do(this.err($, "%Error", this.cat($, this.lit($, "Hostname/IP does not match certificate's altnames: "), $.l(REASON)), "ERR_TLS_CERT_ALTNAME_INVALID"));
    });
  },

  /** url.domainToASCII over the host names this tier reads: ASCII letters,
   * digits, '-', '_' and '.' lower-cased; a numeric last label must be a
   * dotted quad already; null for everything else (an 'xn--' label, any
   * other character), which the caller fences. */
  domainToAsciiFn(): number {
    return this.fn("domainToAscii", [this.strRef], [this.strRef], (f, $) => {
      const S = 0;
      const R = f.local(this.strRef);
      const I = f.local(I32);
      const CH = f.local(I32);
      const N = f.local(I32);
      const LAST = f.local(I32);
      const NUM = f.local(I32);
      // an IPv4 literal stays itself; an IPv6 literal is not a domain:
      // Node's domainToASCII answers "" (so the DNS path runs and fails)
      $.put(N, $.call(this.net.isIPHelper(), $.l(S)));
      $.if($.eq($.l(N), $.i(4)), () => $.ret($.l(S)));
      $.if($.eq($.l(N), $.i(6)), () => $.ret($.anew(this.S, $.i(0))));
      $.put(N, $.alen($.l(S)));
      $.put(R, $.anew(this.S, $.l(N)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(CH, $.agetU(this.S, $.l(S), $.l(I)));
        $.if($.both($.ge($.l(CH), $.i(65)), $.le($.l(CH), $.i(90))), () => $.put(CH, $.add($.l(CH), $.i(32))));
        $.if($.not($.either($.either($.both($.ge($.l(CH), $.i(97)), $.le($.l(CH), $.i(122))), $.both($.ge($.l(CH), $.i(48)), $.le($.l(CH), $.i(57)))), $.either($.either($.eq($.l(CH), $.i(45)), $.eq($.l(CH), $.i(95))), $.eq($.l(CH), $.i(46))))), () => $.ret($.nul(this.S)));
        $.aset(this.S, $.l(R), $.l(I), $.l(CH));
        // an 'xn--' label start
        $.if($.andThen($.both($.eq($.l(CH), $.i(45)), $.ge($.l(I), $.i(3))), $.both($.eq($.agetU(this.S, $.l(R), $.sub($.l(I), $.i(1))), $.i(45)), $.both($.eq($.agetU(this.S, $.l(R), $.sub($.l(I), $.i(2))), $.i(110)), $.eq($.agetU(this.S, $.l(R), $.sub($.l(I), $.i(3))), $.i(120))))), () => {
          $.if($.orElse($.eq($.l(I), $.i(3)), $.eq($.agetU(this.S, $.l(R), $.sub($.l(I), $.i(4))), $.i(46))), () => $.ret($.nul(this.S)));
        });
      });
      // the last label (a trailing dot dropped): all digits, or 0x...
      $.put(LAST, $.l(N));
      $.if($.andThen($.gt($.l(LAST), $.i(0)), $.eq($.agetU(this.S, $.l(R), $.sub($.l(LAST), $.i(1))), $.i(46))), () => $.put(LAST, $.sub($.l(LAST), $.i(1))));
      $.put(I, $.l(LAST));
      $.put(NUM, $.i(1));
      $.while($.andThen($.gt($.l(I), $.i(0)), $.ne($.agetU(this.S, $.l(R), $.sub($.l(I), $.i(1))), $.i(46))), () => {
        $.put(I, $.sub($.l(I), $.i(1)));
        $.put(CH, $.agetU(this.S, $.l(R), $.l(I)));
        $.if($.not($.both($.ge($.l(CH), $.i(48)), $.le($.l(CH), $.i(57)))), () => $.put(NUM, $.i(0)));
      });
      $.if($.andThen($.lt($.add($.l(I), $.i(1)), $.l(LAST)), $.eq($.agetU(this.S, $.l(R), $.l(I)), $.i(48))), () => {
        $.if($.eq($.agetU(this.S, $.l(R), $.add($.l(I), $.i(1))), $.i(120)), () => $.put(NUM, $.i(1)));
      });
      $.if($.both($.l(NUM), $.lt($.l(I), $.l(LAST))), () => $.ret($.nul(this.S)));
      $.do($.l(R));
    });
  },

  /** unfqdn: one trailing '.' dropped. */
  unfqdnFn(): number {
    return this.fn("unfqdn", [this.strRef], [this.strRef], (f, $) => {
      const R = f.local(this.strRef);
      $.if($.andThen($.gt($.alen($.l(0)), $.i(0)), $.eq($.agetU(this.S, $.l(0), $.sub($.alen($.l(0)), $.i(1))), $.i(46))), () => {
        $.put(R, $.anew(this.S, $.sub($.alen($.l(0)), $.i(1))));
        $.do($.l(R), $.i(0), $.l(0), $.i(0), $.sub($.alen($.l(0)), $.i(1)));
        f.c.arrayCopy(this.S, this.S);
        $.ret($.l(R));
      });
      $.do($.l(0));
    });
  },

  /** tls.js check(hostParts, pattern, true) over the ASCII host name and
   * one pattern (a DNS alt name or a CN) -> i32. */
  wildcardFn(): number {
    return this.fn("wildcard", [this.strRef, this.strRef], [I32], (f, $) => {
      const [HOST, PAT0] = [0, 1];
      const PAT = f.local(this.strRef);
      const HN = f.local(I32);
      const PN = f.local(I32);
      const I = f.local(I32);
      const CH = f.local(I32);
      const HD = f.local(I32); // the host's first '.'
      const PD = f.local(I32);
      const STARS = f.local(I32);
      const STAR = f.local(I32);
      const HL = f.local(I32);
      const PL = f.local(I32);
      // if (!pattern) return false
      $.if($.eq($.alen($.l(PAT0)), $.i(0)), () => $.ret($.i(0)));
      // splitHost(pattern): unfqdn, ASCII upper -> lower
      $.put(PAT, $.call(this.unfqdnFn(), $.l(PAT0)));
      $.put(PN, $.alen($.l(PAT)));
      $.put(HN, $.alen($.l(HOST)));
      // the same number of labels; no empty pattern label; no character
      // outside U+0021-U+007F
      $.put(HD, $.i(0));
      $.put(PD, $.i(0));
      $.for(I, $.i(0), $.l(HN), () => $.if($.eq($.agetU(this.S, $.l(HOST), $.l(I)), $.i(46)), () => $.put(HD, $.add($.l(HD), $.i(1)))));
      $.for(I, $.i(0), $.l(PN), () => {
        $.put(CH, $.agetU(this.S, $.l(PAT), $.l(I)));
        $.if($.eq($.l(CH), $.i(46)), () => {
          $.put(PD, $.add($.l(PD), $.i(1)));
          $.if($.orElse($.eq($.l(I), $.i(0)), $.eq($.agetU(this.S, $.l(PAT), $.sub($.l(I), $.i(1))), $.i(46))), () => $.ret($.i(0)));
        });
        $.if($.either($.lt($.l(CH), $.i(0x21)), $.gt($.l(CH), $.i(0x7f))), () => $.ret($.i(0)));
      });
      $.if($.either($.eq($.l(PN), $.i(0)), $.eq($.agetU(this.S, $.l(PAT), $.sub($.l(PN), $.i(1))), $.i(46))), () => $.ret($.i(0)));
      $.if($.ne($.l(HD), $.l(PD)), () => $.ret($.i(0)));
      // the first labels' ends
      $.put(HL, $.l(HN));
      $.for(I, $.i(0), $.l(HN), () => $.if($.eq($.agetU(this.S, $.l(HOST), $.l(I)), $.i(46)), () => {
        $.put(HL, $.l(I));
        f.c.br(2);
      }));
      $.put(PL, $.l(PN));
      $.for(I, $.i(0), $.l(PN), () => $.if($.eq($.agetU(this.S, $.l(PAT), $.l(I)), $.i(46)), () => {
        $.put(PL, $.l(I));
        f.c.br(2);
      }));
      // every later label equal (case-folded)
      $.if($.ne($.sub($.l(HN), $.l(HL)), $.sub($.l(PN), $.l(PL))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.sub($.l(HN), $.l(HL)), () => {
        $.if($.ne($.call(this.lowerFn(), $.agetU(this.S, $.l(HOST), $.add($.l(HL), $.l(I)))), $.call(this.lowerFn(), $.agetU(this.S, $.l(PAT), $.add($.l(PL), $.l(I))))), () => $.ret($.i(0)));
      });
      // the pattern's first label: '*' split (at most 3 parts)
      $.put(STARS, $.i(0));
      $.put(STAR, $.i(-1));
      $.for(I, $.i(0), $.l(PL), () => $.if($.eq($.agetU(this.S, $.l(PAT), $.l(I)), $.i(42)), () => {
        $.if($.eq($.l(STARS), $.i(0)), () => $.put(STAR, $.l(I)));
        $.put(STARS, $.add($.l(STARS), $.i(1)));
      }));
      const firstEq = (): void => {
        $.if($.ne($.l(HL), $.l(PL)), () => $.ret($.i(0)));
        $.for(I, $.i(0), $.l(HL), () => {
          $.if($.ne($.call(this.lowerFn(), $.agetU(this.S, $.l(HOST), $.l(I))), $.call(this.lowerFn(), $.agetU(this.S, $.l(PAT), $.l(I)))), () => $.ret($.i(0)));
        });
        $.ret($.i(1));
      };
      // no '*', or an 'xn--' first label: plain equality
      $.if($.eq($.l(STARS), $.i(0)), firstEq);
      $.if($.call(this.hasXnFn(), $.l(PAT), $.l(PL)), firstEq);
      $.if($.gt($.l(STARS), $.i(1)), () => $.ret($.i(0)));
      $.if($.le($.l(PD), $.i(1)), () => $.ret($.i(0)));
      // prefix + '*' + suffix
      $.if($.gt($.sub($.l(PL), $.i(1)), $.l(HL)), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.l(STAR), () => {
        $.if($.ne($.call(this.lowerFn(), $.agetU(this.S, $.l(HOST), $.l(I))), $.call(this.lowerFn(), $.agetU(this.S, $.l(PAT), $.l(I)))), () => $.ret($.i(0)));
      });
      $.for(I, $.i(0), $.sub($.sub($.l(PL), $.l(STAR)), $.i(1)), () => {
        $.if($.ne($.call(this.lowerFn(), $.agetU(this.S, $.l(HOST), $.sub($.sub($.l(HL), $.i(1)), $.l(I)))), $.call(this.lowerFn(), $.agetU(this.S, $.l(PAT), $.sub($.sub($.l(PL), $.i(1)), $.l(I))))), () => $.ret($.i(0)));
      });
      $.do($.i(1));
    });
  },

  lowerFn(): number {
    return this.fn("lower", [I32], [I32], (f, $) => $.do($.sel(I32, $.both($.ge($.l(0), $.i(65)), $.le($.l(0), $.i(90))), $.add($.l(0), $.i(32)), $.l(0))));
  },

  /** The first label (of length n) contains 'xn--'. */
  hasXnFn(): number {
    return this.fn("hasXn", [this.strRef, I32], [I32], (f, $) => {
      const I = f.local(I32);
      $.for(I, $.i(0), $.sub($.l(1), $.i(3)), () => {
        $.if($.both($.both($.eq($.agetU(this.S, $.l(0), $.l(I)), $.i(120)), $.eq($.agetU(this.S, $.l(0), $.add($.l(I), $.i(1))), $.i(110))), $.both($.eq($.agetU(this.S, $.l(0), $.add($.l(I), $.i(2))), $.i(45)), $.eq($.agetU(this.S, $.l(0), $.add($.l(I), $.i(3))), $.i(45)))), () => $.ret($.i(1)));
      });
      $.do($.i(0));
    });
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    checkIdentityFn: (typeof tlsIdentityPart)["checkIdentityFn"];
    domainToAsciiFn: (typeof tlsIdentityPart)["domainToAsciiFn"];
    unfqdnFn: (typeof tlsIdentityPart)["unfqdnFn"];
    wildcardFn: (typeof tlsIdentityPart)["wildcardFn"];
    lowerFn: (typeof tlsIdentityPart)["lowerFn"];
    hasXnFn: (typeof tlsIdentityPart)["hasXnFn"];
  }
}
