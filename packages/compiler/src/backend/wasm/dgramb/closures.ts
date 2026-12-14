/* DgramBuilder part: the closures the state machines defer work in:
 * their environments, a tick's body, building one, process.nextTick
 * and calling a void closure.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { A, Fn, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { EQ_HEAP, EQ_REF, E_A, E_B, E_C, E_N, E_X, type Env } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramClosuresPart = {
  /* ── closures ─────────────────────────────────────────────────────── */

  envT(): number {
    const pair = this.deps.voidClos();
    return this.type("env", () =>
      this.mb.subStructType(
        "%w.dgram.env",
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: I32, mutable: false },
          { storage: F64, mutable: false },
        ],
        pair.clos,
      ),
    );
  },

  errEnvT(): number {
    const pair = this.deps.errClos();
    return this.type("errEnv", () =>
      this.mb.subStructType(
        "%w.dgram.errEnv",
        [
          { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: EQ_REF, mutable: false },
          { storage: I32, mutable: false },
          { storage: F64, mutable: false },
        ],
        pair.clos,
      ),
    );
  },

  tick(name: string, body: ($: A, e: Env, f: Fn) => void, kind: "void" | "err" = "void"): number {
    const key = `clos.${name}`;
    const hit = this.fns.get(key);
    if (hit !== undefined) return hit;
    const pair = kind === "void" ? this.deps.voidClos() : this.deps.errClos();
    const idx = this.mb.declareFunc(pair.fn, `%w.dgram.${name}`);
    this.fns.set(key, idx);
    const env = kind === "void" ? this.envT() : this.errEnvT();
    const f = new Fn(kind === "void" ? 1 : 2);
    const $ = new A(f);
    const e: Env = { a: f.local(EQ_REF), b: f.local(EQ_REF), cc: f.local(EQ_REF), n: f.local(I32), x: f.local(F64) };
    $.put(e.a, $.get(env, E_A, $.cast(env, $.l(0))));
    $.put(e.b, $.get(env, E_B, $.cast(env, $.l(0))));
    $.put(e.cc, $.get(env, E_C, $.cast(env, $.l(0))));
    $.put(e.n, $.get(env, E_N, $.cast(env, $.l(0))));
    $.put(e.x, $.get(env, E_X, $.cast(env, $.l(0))));
    body($, e, f);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  clos($: A, fn: number, parts: { a?: X; b?: X; c?: X; n?: X; x?: X }, kind: "void" | "err" = "void"): X {
    return () => {
      this.mb.declareFuncRef(fn);
      $.c.refFunc(fn);
      (parts.a ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.b ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.c ?? (() => $.c.refNull(EQ_HEAP)))();
      (parts.n ?? (() => $.c.i32Const(0)))();
      (parts.x ?? (() => $.c.f64Const(0)))();
      $.c.structNew(kind === "void" ? this.envT() : this.errEnvT());
    };
  },

  nextTick($: A, fn: number, parts: { a?: X; b?: X; c?: X; n?: X; x?: X }): void {
    this.clos($, fn, parts)();
    $.c.call(this.deps.nextTickEnqueue());
  },

  /** Call a void closure. */
  callVoid($: A, cl: X): void {
    const pair = this.deps.voidClos();
    $.do($.cast(pair.clos, cl), $.get(pair.clos, 0, $.cast(pair.clos, cl)));
    $.c.callRef(pair.fn);
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    envT: (typeof dgramClosuresPart)["envT"];
    errEnvT: (typeof dgramClosuresPart)["errEnvT"];
    tick: (typeof dgramClosuresPart)["tick"];
    clos: (typeof dgramClosuresPart)["clos"];
    nextTick: (typeof dgramClosuresPart)["nextTick"];
    callVoid: (typeof dgramClosuresPart)["callVoid"];
  }
}
