/* NetBuilder part: a name lookup's answer: lookupAndConnect's (the
 * address order and link-local filtering) and lookupAndListen's.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import {
  S_CONNECTING,
  S_HOST,
  S_PORT,
  S_ADDRS,
  S_FAMS,
  S_ADDR_N,
  S_ADDR_CUR,
  S_ERR_N,
  S_MULTI,
  V_ADDR,
} from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbLookupPart = {
  /** The answer to a socket's lookup (lookupAndConnectMultiple's
   * callback): `p` is the payload (u32 count, then count x (u32 family,
   * address run)). */
  connectLookupDoneHelper(): number {
    return this.fn("connectLookupDone", [this.sockRef(), I32, I32], [], (f) => {
      const c = f.c;
      const S = 0;
      const ST = 1;
      const P = 2;
      const N = f.local(I32);
      const I = f.local(I32);
      const AT = f.local(I32);
      const FAM = f.local(I32);
      const ADDR = f.local(this.strRef);
      const PREF = f.local(I32); // the first valid address's family
      const G0 = f.local(this.ref(this.strArrT));
      const G1 = f.local(this.ref(this.strArrT));
      const N0 = f.local(I32);
      const N1 = f.local(I32);
      const J = f.local(I32);
      const DUP = f.local(I32);
      const OUTA = f.local(this.ref(this.strArrT));
      const OUTF = f.local(this.ref(this.i32ArrT));
      const K = f.local(I32);
      const ERR = f.local(this.errRef);
      this.if_(c, () => {
        this.sget(c, S, S_CONNECTING);
        c.i32Eqz();
      }, () => c.return_());
      this.if_(c, () => c.localGet(ST), () => {
        c.localGet(ST);
        this.sget(c, S, S_HOST);
        c.call(this.dnsExHelper());
        c.localSet(ERR);
        this.nextTick(c, this.connectErrorTick(), { sock: () => c.localGet(S), err: () => c.localGet(ERR) });
        c.return_();
      });
      this.loadU32(c, P, 0);
      c.localSet(N);
      c.localGet(N);
      c.arrayNewDefault(this.strArrT);
      c.localSet(G0);
      c.localGet(N);
      c.arrayNewDefault(this.strArrT);
      c.localSet(G1);
      c.localGet(P);
      c.i32Const(4);
      c.i32Add();
      c.localSet(AT);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtU();
      }, () => {
        this.loadU32(c, AT, 0);
        c.localSet(FAM);
        c.localGet(AT);
        c.i32Const(4);
        c.i32Add();
        c.call(this.readRunHelper());
        c.localSet(ADDR);
        // The next record: 4 + the run.
        c.localGet(AT);
        c.i32Const(4);
        c.i32Add();
        this.runSize(c, ADDR);
        c.i32Add();
        c.localSet(AT);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        this.if_(c, () => {
          c.localGet(ADDR);
          c.call(this.isIPHelper());
          c.i32Const(0);
          c.i32Ne();
          c.localGet(FAM);
          c.i32Const(4);
          c.i32Eq();
          c.localGet(FAM);
          c.i32Const(6);
          c.i32Eq();
          c.i32Or();
          c.i32And();
        }, () => {
          this.if_(c, () => {
            c.localGet(PREF);
            c.i32Eqz();
          }, () => {
            c.localGet(FAM);
            c.localSet(PREF);
          });
          // Only try an address once (within its family group).
          const addTo = (G: number, NG: number): void => {
            c.i32Const(0);
            c.localSet(DUP);
            c.i32Const(0);
            c.localSet(J);
            this.while_(c, () => {
              c.localGet(J);
              c.localGet(NG);
              c.i32LtS();
            }, () => {
              this.if_(c, () => {
                c.localGet(G);
                c.localGet(J);
                c.arrayGet(this.strArrT);
                c.localGet(ADDR);
                c.call(this.strEqHelper());
              }, () => {
                c.i32Const(1);
                c.localSet(DUP);
              });
              c.localGet(J);
              c.i32Const(1);
              c.i32Add();
              c.localSet(J);
            });
            this.if_(c, () => {
              c.localGet(DUP);
              c.i32Eqz();
            }, () => {
              c.localGet(G);
              c.localGet(NG);
              c.localGet(ADDR);
              c.arraySet(this.strArrT);
              c.localGet(NG);
              c.i32Const(1);
              c.i32Add();
              c.localSet(NG);
            });
          };
          this.if_(c, () => {
            c.localGet(FAM);
            c.localGet(PREF);
            c.i32Eq();
          }, () => addTo(G0, N0), () => addTo(G1, N1));
        });
      });
      this.if_(c, () => {
        c.localGet(N0);
        c.localGet(N1);
        c.i32Add();
        c.i32Eqz();
      }, () => this.trap(c));
      // Alternate the families, the preferred one first.
      c.localGet(N0);
      c.localGet(N1);
      c.i32Add();
      c.localTee(N);
      c.arrayNewDefault(this.strArrT);
      c.localSet(OUTA);
      c.localGet(N);
      c.arrayNewDefault(this.i32ArrT);
      c.localSet(OUTF);
      c.i32Const(0);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N0);
        c.i32LtS();
        c.localGet(I);
        c.localGet(N1);
        c.i32LtS();
        c.i32Or();
      }, () => {
        for (const [G, NG, other] of [[G0, N0, false], [G1, N1, true]] as const) {
          this.if_(c, () => {
            c.localGet(I);
            c.localGet(NG);
            c.i32LtS();
          }, () => {
            c.localGet(OUTA);
            c.localGet(K);
            c.localGet(G);
            c.localGet(I);
            c.arrayGet(this.strArrT);
            c.arraySet(this.strArrT);
            c.localGet(OUTF);
            c.localGet(K);
            if (other) {
              c.i32Const(10);
              c.localGet(PREF);
              c.i32Sub();
            } else {
              c.localGet(PREF);
            }
            c.arraySet(this.i32ArrT);
            c.localGet(K);
            c.i32Const(1);
            c.i32Add();
            c.localSet(K);
          });
        }
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      this.if_(c, () => {
        c.localGet(N);
        c.i32Const(1);
        c.i32Eq();
      }, () => {
        c.localGet(S);
        c.localGet(OUTA);
        c.i32Const(0);
        c.arrayGet(this.strArrT);
        this.sget(c, S, S_PORT);
        c.localGet(OUTF);
        c.i32Const(0);
        c.arrayGet(this.i32ArrT);
        c.call(this.internalConnectHelper());
        c.return_();
      });
      this.sset(c, S, S_ADDRS, () => c.localGet(OUTA));
      this.sset(c, S, S_FAMS, () => c.localGet(OUTF));
      this.sset(c, S, S_ADDR_N, () => c.localGet(N));
      this.sset(c, S, S_ADDR_CUR, () => c.i32Const(0));
      this.sset(c, S, S_ERR_N, () => c.i32Const(0));
      this.sset(c, S, S_MULTI, () => c.i32Const(1));
      c.localGet(S);
      c.call(this.internalConnectMultipleHelper());
    });
  },

  /** `(a, b) -> i32` string equality. */
  strEqHelper(): number {
    return this.fn("strEq", [this.strRef, this.strRef], [I32], (f) => {
      const c = f.c;
      const I = f.local(I32);
      this.if_(c, () => {
        c.localGet(0);
        c.arrayLen();
        c.localGet(1);
        c.arrayLen();
        c.i32Ne();
      }, () => {
        c.i32Const(0);
        c.return_();
      });
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(0);
        c.arrayLen();
        c.i32LtU();
      }, () => {
        this.if_(c, () => {
          c.localGet(0);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.localGet(1);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.i32Ne();
        }, () => {
          c.i32Const(0);
          c.return_();
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.i32Const(1);
    });
  },

  /** isIpv6LinkLocal(ip): an IPv6 address whose first 16 bits are in
   * fe80::/10. */
  linkLocalHelper(): number {
    return this.fn("linkLocal", [this.strRef], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const I = f.local(I32);
      const V = f.local(I32);
      const CH = f.local(I32);
      const D = f.local(I32);
      this.if_(c, () => {
        c.localGet(S);
        c.call(this.isIPHelper());
        c.i32Const(6);
        c.i32Ne();
      }, () => {
        c.i32Const(0);
        c.return_();
      });
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localTee(CH);
      c.i32Const(58);
      c.i32Eq();
      c.brIf(1);
      // A hex digit (the address is valid: nothing else precedes ":").
      c.localGet(CH);
      c.i32Const(57);
      c.i32LeU();
      c.ifResult(I32);
      c.localGet(CH);
      c.i32Const(48);
      c.i32Sub();
      c.else_();
      c.localGet(CH);
      c.i32Const(32);
      c.i32Or();
      c.i32Const(87);
      c.i32Sub();
      c.end();
      c.localSet(D);
      c.localGet(V);
      c.i32Const(4);
      c.i32Shl();
      c.localGet(D);
      c.i32Or();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      c.i32Const(0xffc0);
      c.i32And();
      c.i32Const(0xfe80);
      c.i32Eq();
    });
  },

  /** The answer to a server's lookup (lookupAndListen's callback):
   * filterOnlyValidAddress — the first address that is not IPv6
   * link-local, else the first. The requested host waits in V_ADDR. */
  listenLookupAnswerHelper(): number {
    return this.fn("listenLookupAnswer", [this.srvRef(), I32, I32], [], (f) => {
      const c = f.c;
      const V = 0;
      const ST = 1;
      const P = 2;
      const N = f.local(I32);
      const I = f.local(I32);
      const AT = f.local(I32);
      const FAM = f.local(I32);
      const ADDR = f.local(this.strRef);
      const PICK = f.local(this.strRef);
      const PICKF = f.local(I32);
      const FIRST = f.local(this.strRef);
      const FIRSTF = f.local(I32);
      this.if_(c, () => c.localGet(ST), () => {
        c.localGet(V);
        c.localGet(ST);
        this.vget(c, V, V_ADDR);
        c.call(this.dnsExHelper());
        c.refNull(this.deps.strType());
        c.i32Const(0);
        c.call(this.listenLookupDoneHelper());
        c.return_();
      });
      this.loadU32(c, P, 0);
      c.localSet(N);
      this.if_(c, () => {
        c.localGet(N);
        c.i32Eqz();
      }, () => this.trap(c));
      c.localGet(P);
      c.i32Const(4);
      c.i32Add();
      c.localSet(AT);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtU();
      }, () => {
        this.loadU32(c, AT, 0);
        c.localSet(FAM);
        c.localGet(AT);
        c.i32Const(4);
        c.i32Add();
        c.call(this.readRunHelper());
        c.localSet(ADDR);
        c.localGet(AT);
        c.i32Const(4);
        c.i32Add();
        this.runSize(c, ADDR);
        c.i32Add();
        c.localSet(AT);
        this.if_(c, () => {
          c.localGet(I);
          c.i32Eqz();
        }, () => {
          c.localGet(ADDR);
          c.localSet(FIRST);
          c.localGet(FAM);
          c.localSet(FIRSTF);
        });
        this.if_(c, () => {
          c.localGet(PICK);
          c.refIsNull();
          c.localGet(ADDR);
          c.call(this.linkLocalHelper());
          c.i32Eqz();
          c.i32And();
        }, () => {
          c.localGet(ADDR);
          c.localSet(PICK);
          c.localGet(FAM);
          c.localSet(PICKF);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      this.if_(c, () => {
        c.localGet(PICK);
        c.refIsNull();
      }, () => {
        c.localGet(FIRST);
        c.localSet(PICK);
        c.localGet(FIRSTF);
        c.localSet(PICKF);
      });
      c.localGet(V);
      c.refNull(this.deps.errType());
      c.localGet(PICK);
      c.localGet(PICKF);
      c.i32Eqz();
      c.ifResult(I32);
      c.i32Const(4);
      c.else_();
      c.localGet(PICKF);
      c.end();
      c.call(this.listenLookupDoneHelper());
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    connectLookupDoneHelper: (typeof netbLookupPart)["connectLookupDoneHelper"];
    strEqHelper: (typeof netbLookupPart)["strEqHelper"];
    linkLocalHelper: (typeof netbLookupPart)["linkLocalHelper"];
    listenLookupAnswerHelper: (typeof netbLookupPart)["listenLookupAnswerHelper"];
  }
}
