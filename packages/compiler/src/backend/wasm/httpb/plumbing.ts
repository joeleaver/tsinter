/* HttpBuilder part: the plumbing every builder uses: declare-then-build
 * (fn), the ref type, string literals and concatenation, the module's
 * globals and the late-bodied drain, and the errors
 * (lib/internal/errors.js).
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { Code } from "../code.js";
import { A, Fn, type X } from "../asm.js";
import { F64, I32, type ValType } from "../module.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbPlumbingPart = {
  /* ── plumbing ─────────────────────────────────────────────────────── */
  /** Declare-then-build, as netb/plumbing.ts does (the machine is mutually
   * recursive). */
  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.http.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  ref(typeIndex: number): ValType {
    return { kind: "ref", nullable: true, typeIndex };
  },

  lit($: A, s: string): X {
    return () => this.deps.pushStrLit($.c, s);
  },

  cat($: A, ...parts: X[]): X {
    return () => {
      parts[0]!();
      for (let i = 1; i < parts.length; i++) {
        parts[i]!();
        $.c.call(this.deps.concat());
      }
    };
  },

  streq($: A, a: X, b: X): X {
    return $.call(this.deps.strEq(), a, b);
  },

  num2str($: A, n: X): X {
    return $.call(this.deps.f64ToStr(), n);
  },

  /* ── globals ──────────────────────────────────────────────────────── */

  g(): NonNullable<HttpBuilder["globalsField"]> {
    if (this.globalsField === null) {
      const i32 = (v: number): number =>
        this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(v);
        });
      const strT = this.deps.strType();
      const agentT = this.agentT();
      this.globalsField = {
        utc: this.mb.addGlobal(this.strRef, true, (w) => {
          w.u8(0xd0);
          w.sleb(strT);
        }),
        utcTimer: this.mb.addGlobal(F64, true, (w) => {
          w.u8(0x44);
          w.f64(0);
        }),
        parserSeq: i32(1),
        globalAgent: this.mb.addGlobal(this.ref(agentT), true, (w) => {
          w.u8(0xd0);
          w.sleb(agentT);
        }),
        drain: this.drainFn(),
        connSeq: i32(1),
      };
    }
    return this.globalsField;
  },

  drainFn(): number {
    if (this.drainField === null) {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.http.drain");
      this.drainField = idx;
      this.deps.registerLate(() => {
        const c = new Code();
        this.deps.checkpoint(c);
        this.mb.setBody(idx, [], c.bytes());
      });
    }
    return this.drainField;
  },

  /* ── errors (lib/internal/errors.js) ──────────────────────────────── */

  /** Push a fresh error of builtin class `cls` with Node's name, the
   * message and the code. */
  err($: A, cls: "%Error" | "%TypeError" | "%RangeError", msg: X, code: string): X {
    const name = cls.slice(1);
    return () => this.deps.newError($.c, cls, name, () => msg(), (c) => this.deps.pushStrLit(c, code));
  },

  /** Throw a fresh error now (fills the pending cell); the caller returns. */
  throwErr($: A, cls: "%Error" | "%TypeError" | "%RangeError", msg: X, code: string): void {
    this.err($, cls, msg, code)();
    this.deps.throwStack($.c);
  },

  /** ConnResetException(msg): Error with code ECONNRESET. */
  connReset($: A, msg: string): X {
    return this.err($, "%Error", this.lit($, msg), "ECONNRESET");
  },

  /** ERR_HTTP_HEADERS_SENT(arg) */
  throwHeadersSent($: A, arg: string): void {
    this.throwErr($, "%Error", this.lit($, `Cannot ${arg} headers after they are sent to the client`), "ERR_HTTP_HEADERS_SENT");
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    fn: (typeof httpbPlumbingPart)["fn"];
    ref: (typeof httpbPlumbingPart)["ref"];
    lit: (typeof httpbPlumbingPart)["lit"];
    cat: (typeof httpbPlumbingPart)["cat"];
    streq: (typeof httpbPlumbingPart)["streq"];
    num2str: (typeof httpbPlumbingPart)["num2str"];
    g: (typeof httpbPlumbingPart)["g"];
    drainFn: (typeof httpbPlumbingPart)["drainFn"];
    err: (typeof httpbPlumbingPart)["err"];
    throwErr: (typeof httpbPlumbingPart)["throwErr"];
    connReset: (typeof httpbPlumbingPart)["connReset"];
    throwHeadersSent: (typeof httpbPlumbingPart)["throwHeadersSent"];
  }
}
