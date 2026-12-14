/* HttpBuilder part: http.Agent (lib/_http_agent.js): the constructor,
 * the global agents, getName, and the requests / sockets /
 * freeSockets tables ($amap).
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import {
  EQ_HEAP,
  EQ_REF,
  C_HOST,
  C_PORT,
  C_TLSO,
  A_OPTPORT,
  A_HASOPTPORT,
  M_NAME,
  M_ARR,
  M_N,
  V_KIND,
  V_STR,
} from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbAgentPart = {
  /* ── http.Agent (lib/_http_agent.js) ─────────────────────────────── */
  /** new Agent(options) — the lowered options: an absent number is 0 and
   * an absent scheduling "" (each reads Node's `|| default`, so a
   * negative number is kept); PORT counts when HASPORT. Null with the
   * error pending when scheduling is not fifo/lifo. */
  agentNewFn(): number {
    return this.fn("agentNew", [I32, F64, F64, F64, F64, F64, I32, I32, this.strRef], [this.agentRef()], (f, $) => {
      const [KEEP, KAMS, MAXS, MAXF, TMO, PORT, SECURE, HASPORT, SCHED] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      const c = f.c;
      const FIFO = f.local(I32);
      // `opts.x || d`: 0 and NaN are absent.
      const truthy = (v: number): X => $.both($.dne($.l(v), $.d(0)), $.deq($.l(v), $.l(v)));
      const orDefault = (v: number, d: number): X => $.sel(F64, truthy(v), $.l(v), $.d(d));
      // validateOneOf(this.scheduling = options.scheduling || 'lifo', 'scheduling', ['fifo', 'lifo'])
      const SHOWN = f.local(this.strRef);
      $.put(FIFO, this.streq($, $.l(SCHED), this.lit($, "fifo")));
      $.if($.not($.or($.l(FIFO), $.or($.eq($.alen($.l(SCHED)), $.i(0)), this.streq($, $.l(SCHED), this.lit($, "lifo"))))), () => {
        // ERR_INVALID_ARG_VALUE: inspect(value), cut to 128 and '...'
        $.put(SHOWN, $.call(this.deps.inspectStr(), $.l(SCHED)));
        $.if($.gt($.alen($.l(SHOWN)), $.i(128)), () => $.put(SHOWN, this.cat($, $.call(this.substrFn(), $.l(SHOWN), $.i(0), $.i(128)), this.lit($, "..."))));
        this.throwErr($, "%TypeError", this.cat($, this.lit($, "The argument 'scheduling' must be one of: 'fifo', 'lifo'. Received "), $.l(SHOWN)), "ERR_INVALID_ARG_VALUE");
        $.ret($.nul(this.AT));
      });
      c.localGet(KEEP); // A_KEEPALIVE
      orDefault(KAMS, 1000)(); // A_KAMSECS
      orDefault(MAXS, Infinity)(); // A_MAXSOCKETS
      orDefault(MAXF, 256)(); // A_MAXFREE
      c.f64Const(Infinity); // A_MAXTOTAL
      c.f64Const(0); // A_TOTAL
      c.localGet(FIFO); // A_FIFO
      orDefault(TMO, 0)(); // A_TIMEOUT
      $.do($.sel(F64, $.l(SECURE), $.d(443), $.d(80))); // A_DEFPORT (options.defaultPort || 80)
      // A_PROTOCOL (INC-29 U4: an https.Agent's is 'https:')
      if (this.deps.tls !== undefined) $.do($.sel(this.strRef, $.l(SECURE), this.lit($, "https:"), this.lit($, "http:")));
      else this.deps.pushStrLit(c, "http:");
      c.i32Const(1); // A_NODELAY
      c.f64Const(1000); // A_KABUFFER
      c.refNull(this.amapArrT);
      c.i32Const(0);
      c.refNull(this.amapArrT);
      c.i32Const(0);
      c.refNull(this.amapArrT);
      c.i32Const(0);
      c.localGet(PORT); // A_OPTPORT
      c.localGet(SECURE);
      c.localGet(HASPORT); // A_HASOPTPORT
      c.structNew(this.AT);
    });
  },

  /** getTimerDuration(msecs, name)'s checks: 1, or 0 with the error
   * pending — ERR_OUT_OF_RANGE for a negative or non-finite number; above
   * TIMEOUT_MAX Node warns (TimeoutOverflowWarning) and truncates, which
   * has no machinery here, so that is a named Error. */
  timerDurationFn(name: string): number {
    return this.fn(`timerDuration.${name}`, [F64], [I32], (f, $) => {
      const MS = 0;
      $.if($.or($.dlt($.l(MS), $.d(0)), $.not($.deq($.dsub($.l(MS), $.l(MS)), $.d(0)))), () => {
        this.throwErr($, "%RangeError", this.cat($, this.lit($, `The value of "${name}" is out of range. It must be a non-negative finite number. Received `), $.call(this.deps.numReceived(), $.l(MS))), "ERR_OUT_OF_RANGE");
        $.ret($.i(0));
      });
      $.if($.dgt($.l(MS), $.d(2147483647)), () => {
        this.fenceErr($, "an http timeout above 2147483647 ms (Node truncates it with a TimeoutOverflowWarning)");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** The global agent: new Agent({ keepAlive: true, scheduling: 'lifo',
   * timeout: 5000 }). */
  globalAgentFn(): number {
    return this.fn("globalAgent", [], [this.agentRef()], (f, $) => {
      const g = this.g();
      $.if($.isNull($.g(g.globalAgent)), () => $.gput(g.globalAgent, $.call(this.agentNewFn(), $.i(1), $.d(0), $.d(0), $.d(0), $.d(5000), $.d(0), $.i(0), $.i(0), this.lit($, ""))));
      $.do($.g(g.globalAgent));
    });
  },

  /** getName(options) for the request options (host, port; no
   * localAddress / family / socketPath reach here). */
  agentNameFn(): number {
    return this.fn("agentName", [this.agentRef(), this.creqRef()], [this.strRef], (f, $) => {
      const [AG, Q] = [0, 1];
      const PORT = f.local(F64);
      // options = { ...options, ...this.options }: an agent's own port wins.
      $.put(PORT, $.sel(F64, $.get(this.AT, A_HASOPTPORT, $.l(AG)), $.get(this.AT, A_OPTPORT, $.l(AG)), $.get(this.CT, C_PORT, $.l(Q))));
      // if (options.port) name += options.port
      $.do(this.cat($, $.get(this.CT, C_HOST, $.l(Q)), this.lit($, ":"), $.sel(this.strRef, $.both($.dne($.l(PORT), $.d(0)), $.deq($.l(PORT), $.l(PORT))), this.num2str($, $.l(PORT)), this.lit($, "")), this.lit($, ":")));
      // INC-29 U4: https.Agent.prototype.getName's TLS fields
      if (this.deps.tls !== undefined) {
        const TT = this.deps.tls.tlsoT();
        const TO = f.local(this.ref(TT));
        const SN = f.local(this.strRef);
        const NAME = f.local(this.strRef);
        f.c.localSet(NAME);
        $.if($.notNull($.get(this.CT, C_TLSO, $.l(Q))), () => {
          $.put(TO, $.cast(TT, $.get(this.CT, C_TLSO, $.l(Q))));
          $.put(SN, $.call(this.serverNameFn(), $.l(Q)));
          $.put(NAME, this.cat($, $.l(NAME), this.lit($, ":"), $.get(TT, 2, $.l(TO)), this.lit($, "::::::"), $.sel(this.strRef, $.get(TT, 0, $.l(TO)), this.lit($, ""), this.lit($, "false")), this.lit($, ":"),
            $.sel(this.strRef, $.both($.gt($.alen($.l(SN)), $.i(0)), $.not(this.streq($, $.l(SN), $.get(this.CT, C_HOST, $.l(Q))))), $.l(SN), this.lit($, "")), this.lit($, "::::::::::::")));
        });
        $.do($.l(NAME));
      }
    });
  },

  /** INC-29 U4: normalizeServerName's calculateServerName(options, req):
   * the Host header's name (options.host without one), '' for an IP. */
  serverNameFn(): number {
    return this.fn("serverName", [this.creqRef()], [this.strRef], (f, $) => {
      const Q = 0;
      const HV = f.local(this.ref(this.hvT));
      const SN = f.local(this.strRef);
      const I = f.local(I32);
      $.put(SN, $.get(this.CT, C_HOST, $.l(Q)));
      $.put(HV, $.call(this.getHeaderFn(), $.l(Q), this.lit($, "host")));
      $.if($.notNull($.l(HV)), () => {
        $.if($.ne($.get(this.hvT, V_KIND, $.l(HV)), $.i(0)), () => {
          this.fenceErr($, "an https request whose Host header is not a string");
          $.ret(this.lit($, ""));
        });
        $.put(SN, $.get(this.hvT, V_STR, $.l(HV)));
        $.if($.andThen($.gt($.alen($.l(SN)), $.i(0)), $.eq($.agetU(this.strT, $.l(SN), $.i(0)), $.i(91))), () => {
          $.put(I, $.call(this.indexOfFn(), $.l(SN), $.i(93), $.i(0)));
          $.if($.ne($.l(I), $.i(-1)), () => $.put(SN, $.call(this.substrFn(), $.l(SN), $.i(1), $.l(I))));
        }, () => {
          $.put(I, $.call(this.indexOfFn(), $.l(SN), $.i(58), $.i(0)));
          $.if($.ne($.l(I), $.i(-1)), () => $.put(SN, $.call(this.substrFn(), $.l(SN), $.i(0), $.l(I))));
        });
      });
      $.if($.call(this.net.isIPHelper(), $.l(SN)), () => $.ret(this.lit($, "")));
      $.do($.l(SN));
    });
  },

  httpsGlobalAgentFn(): number {
    return this.fn("httpsGlobalAgent", [], [this.agentRef()], (f, $) => {
      const agentT = this.agentT();
      this.httpsAgentGlobal ??= this.mb.addGlobal(this.ref(agentT), true, (w) => {
        w.u8(0xd0);
        w.sleb(agentT);
      });
      const g = this.httpsAgentGlobal;
      $.if($.isNull($.g(g)), () => $.gput(g, $.call(this.agentNewFn(), $.i(1), $.d(0), $.d(0), $.d(0), $.d(5000), $.d(0), $.i(1), $.i(0), this.lit($, ""))));
      $.do($.g(g));
    });
  },

  /* the requests / sockets / freeSockets objects: ordered keys */

  /** The $amap for `name` in the table at `field`, or null. */
  amapGetFn(field: number): number {
    return this.fn(`amapGet${field}`, [this.agentRef(), this.strRef], [this.ref(this.amapT)], (f, $) => {
      const [AG, N] = [0, 1];
      const I = f.local(I32);
      $.for(I, $.i(0), $.get(this.AT, field + 1, $.l(AG)), () => {
        const e = $.aget(this.amapArrT, $.get(this.AT, field, $.l(AG)), $.l(I));
        $.if(this.streq($, $.get(this.amapT, M_NAME, e), $.l(N)), () => $.ret(e));
      });
      $.do($.nul(this.amapT));
    });
  },

  /** this[table][name] ||= [] -> the $amap. */
  amapEnsureFn(field: number): number {
    return this.fn(`amapEnsure${field}`, [this.agentRef(), this.strRef], [this.ref(this.amapT)], (f, $) => {
      const [AG, N] = [0, 1];
      const E = f.local(this.ref(this.amapT));
      const NA = f.local(this.ref(this.amapArrT));
      $.put(E, $.call(this.amapGetFn(field), $.l(AG), $.l(N)));
      $.if($.notNull($.l(E)), () => $.ret($.l(E)));
      $.put(E, $.new_(this.amapT, $.l(N), $.anew(this.eqArrT, $.i(2)), $.i(0), $.i(0)));
      $.if($.isNull($.get(this.AT, field, $.l(AG))), () => $.set(this.AT, field, $.l(AG), $.anew(this.amapArrT, $.i(2))));
      const arr = $.get(this.AT, field, $.l(AG));
      const n = $.get(this.AT, field + 1, $.l(AG));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.amapArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.amapArrT, this.amapArrT);
        $.set(this.AT, field, $.l(AG), $.l(NA));
      });
      $.aset(this.amapArrT, arr, n, $.l(E));
      $.set(this.AT, field + 1, $.l(AG), $.add(n, $.i(1)));
      $.do($.l(E));
    });
  },

  /** delete this[table][name] */
  amapDeleteFn(field: number): number {
    return this.fn(`amapDelete${field}`, [this.agentRef(), this.strRef], [], (f, $) => {
      const [AG, N] = [0, 1];
      const I = f.local(I32);
      const arr = $.get(this.AT, field, $.l(AG));
      const n = $.get(this.AT, field + 1, $.l(AG));
      $.for(I, $.i(0), n, () => {
        $.if(this.streq($, $.get(this.amapT, M_NAME, $.aget(this.amapArrT, arr, $.l(I))), $.l(N)), () => {
          $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub(n, $.l(I)), $.i(1)));
          f.c.arrayCopy(this.amapArrT, this.amapArrT);
          $.set(this.AT, field + 1, $.l(AG), $.sub(n, $.i(1)));
          $.ret();
        });
      });
    });
  },

  /** list.push(v) on an $amap */
  amapPushFn(): number {
    return this.fn("amapPush", [this.ref(this.amapT), EQ_REF], [], (f, $) => {
      const [E, V] = [0, 1];
      const NA = f.local(this.ref(this.eqArrT));
      const arr = $.get(this.amapT, M_ARR, $.l(E));
      const n = $.get(this.amapT, M_N, $.l(E));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.eqArrT, $.add($.shl($.alen(arr), $.i(1)), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.eqArrT, this.eqArrT);
        $.set(this.amapT, M_ARR, $.l(E), $.l(NA));
      });
      $.aset(this.eqArrT, $.get(this.amapT, M_ARR, $.l(E)), n, $.l(V));
      $.set(this.amapT, M_N, $.l(E), $.add(n, $.i(1)));
    });
  },

  /** list.splice(i, 1) on an $amap -> the removed value. */
  amapRemoveAtFn(): number {
    return this.fn("amapRemoveAt", [this.ref(this.amapT), I32], [EQ_REF], (f, $) => {
      const [E, I] = [0, 1];
      const V = f.local(EQ_REF);
      const arr = $.get(this.amapT, M_ARR, $.l(E));
      const n = $.get(this.amapT, M_N, $.l(E));
      $.put(V, $.aget(this.eqArrT, arr, $.l(I)));
      $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub(n, $.l(I)), $.i(1)));
      f.c.arrayCopy(this.eqArrT, this.eqArrT);
      $.set(this.amapT, M_N, $.l(E), $.sub(n, $.i(1)));
      $.aset(this.eqArrT, arr, $.get(this.amapT, M_N, $.l(E)), $.nul(EQ_HEAP));
      $.do($.l(V));
    });
  },

  /** list.indexOf(v) on an $amap */
  amapIndexOfFn(): number {
    return this.fn("amapIndexOf", [this.ref(this.amapT), EQ_REF], [I32], (f, $) => {
      const [E, V] = [0, 1];
      const I = f.local(I32);
      $.for(I, $.i(0), $.get(this.amapT, M_N, $.l(E)), () => {
        $.if($.refEq($.aget(this.eqArrT, $.get(this.amapT, M_ARR, $.l(E)), $.l(I)), $.l(V)), () => $.ret($.l(I)));
      });
      $.do($.i(-1));
    });
  },

  amapLen($: A, e: X): X {
    return $.sel(I32, $.isNull(e), $.i(0), $.get(this.amapT, M_N, e));
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    agentNewFn: (typeof httpbAgentPart)["agentNewFn"];
    timerDurationFn: (typeof httpbAgentPart)["timerDurationFn"];
    globalAgentFn: (typeof httpbAgentPart)["globalAgentFn"];
    agentNameFn: (typeof httpbAgentPart)["agentNameFn"];
    serverNameFn: (typeof httpbAgentPart)["serverNameFn"];
    httpsGlobalAgentFn: (typeof httpbAgentPart)["httpsGlobalAgentFn"];
    amapGetFn: (typeof httpbAgentPart)["amapGetFn"];
    amapEnsureFn: (typeof httpbAgentPart)["amapEnsureFn"];
    amapDeleteFn: (typeof httpbAgentPart)["amapDeleteFn"];
    amapPushFn: (typeof httpbAgentPart)["amapPushFn"];
    amapRemoveAtFn: (typeof httpbAgentPart)["amapRemoveAtFn"];
    amapIndexOfFn: (typeof httpbAgentPart)["amapIndexOfFn"];
    amapLen: (typeof httpbAgentPart)["amapLen"];
  }
}
