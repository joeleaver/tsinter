/* EventsBuilder part: the maxListeners surface: the process-wide
 * default, the range check's throw, and the getters and setters of
 * the default and the per-instance cap.
 *
 * Installed on EventsBuilder.prototype by installPart (events.ts). */
import { Code } from "../code.js";
import { F64 } from "../module.js";
import { REG_MAX, EMITTER_REG } from "./layout.js";
import type { EventsBuilder } from "../events.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const evMaxListenersPart = {
  /* ── maxListeners ──────────────────────────────────────────────────────
   * Ladder texts oracle-measured against Node (node --experimental-
   * transform-types, CJS require — the ESM `import * as events` spelling
   * answers a FROZEN namespace object instead and throws a completely
   * different "Cannot assign to read only property" TypeError, which is
   * NOT what the corpus's require()-based programs observe):
   *   RangeError/ERR_OUT_OF_RANGE: 'The value of "<name>" is out of
   *   range. It must be >= 0. Received <n>' — <name> is "setMaxListeners"
   *   for both the instance form and the static call form, "default
   *   MaxListeners" for the `events.defaultMaxListeners = v` property
   *   write (Node's own two-slot split, threaded through by the caller).
   * The Chk (type-check) ladder's non-number rendering lives in
   * emitter.ts (dyn-kind-directed, not this file's business) — this
   * class only does the RANGE half, reused by both the unchecked
   * (statically f64) and checked (post-unbox) call sites. */
  /** `EventEmitter.defaultMaxListeners` — one process-wide global,
   * default 10 (scr_emitter_default_max). */
  defaultMaxGlobal(): number {
    if (this.defaultMaxG !== null) return this.defaultMaxG;
    this.defaultMaxG = this.mb.addGlobal(F64, true, (w) => {
      w.u8(0x44); // f64.const
      w.f64(10);
    });
    return this.defaultMaxG;
  },

  /** Shared message build + throw: 'The value of "<name>" is out of
   * range. It must be >= 0. Received <n>' then an immediate `return_()`
   * (void) — the CALLER's ordinary post-call pending check unwinds. */
  throwOutOfRange(c: Code, pushName: (c: Code) => void, nLocal: number): void {
    this.deps.throwCoded(
      c,
      "%RangeError",
      "RangeError",
      (m) => {
        this.deps.lit(m, 'The value of "');
        pushName(m);
        m.call(this.deps.concat());
        this.deps.lit(m, '" is out of range. It must be >= 0. Received ');
        m.call(this.deps.concat());
        m.localGet(nLocal);
        m.call(this.deps.f64ToStr());
        m.call(this.deps.concat());
      },
      "ERR_OUT_OF_RANGE",
    );
    c.return_();
  },

  /** `() -> f64` — EventEmitter.defaultMaxListeners (read). */
  getDefaultMax(): number {
    return this.cached("getDefaultMax", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [F64]), "%w.ee.getDefaultMax");
      const c = new Code();
      c.globalGet(this.defaultMaxGlobal());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> f64` — getMaxListeners(): the per-instance cap if one was
   * ever set (>= 0), else a LIVE read of the default (2321's own pin:
   * an emitter that never called setMaxListeners tracks the default as
   * it changes, not a snapshot taken at construction). */
  getMaxOf(): number {
    return this.cached("getMaxOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [F64]), "%w.ee.getMaxOf");
      const c = new Code();
      const ROOT = 0, REG = 1, M = 2;
      c.localGet(ROOT);
      c.structGet(this.deps.rootStruct(), EMITTER_REG);
      c.localTee(REG);
      c.refIsNull();
      c.ifResult(F64);
      c.globalGet(this.defaultMaxGlobal());
      c.else_();
      c.localGet(REG);
      c.structGet(this.regT(), REG_MAX);
      c.localTee(M);
      c.f64Const(0);
      c.f64Ge();
      c.ifResult(F64);
      c.localGet(M);
      c.else_();
      c.globalGet(this.defaultMaxGlobal());
      c.end();
      c.end();
      this.mb.setBody(idx, [this.regRef(), F64], c.bytes());
      return idx;
    });
  },

  /** `(root, n) -> void` — setMaxListeners(n): range-validated
   * (`!(n>=0)` catches NaN too — IEEE754 comparisons against NaN are
   * false either way, so testing `n>=0` and negating is the ONLY correct
   * form; `n<0` alone would miss NaN), else stored on the per-instance
   * registry. The message's name slot is always "setMaxListeners" for
   * this receiver form (oracle-measured). */
  setMaxOf(): number {
    return this.cached("setMaxOf", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), F64], []), "%w.ee.setMaxOf");
      const c = new Code();
      const ROOT = 0, N = 1, REG = 2;
      c.localGet(N);
      c.f64Const(0);
      c.f64Ge();
      c.i32Eqz();
      c.ifVoid();
      this.throwOutOfRange(c, (m) => this.deps.lit(m, "setMaxListeners"), N);
      c.end();
      c.localGet(ROOT);
      c.call(this.regEnsure());
      c.localSet(REG);
      c.localGet(REG);
      c.localGet(N);
      c.structSet(this.regT(), REG_MAX);
      this.mb.setBody(idx, [this.regRef()], c.bytes());
      return idx;
    });
  },

  /** `(n) -> void` — the STATIC unchecked form (`EventEmitter.
   * setMaxListeners(<numeric literal>)`, the ONLY site that reaches this
   * without a name argument — Node's own name slot there is always
   * "setMaxListeners" too). */
  setDefaultMax(): number {
    return this.cached("setDefaultMax", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.ee.setDefaultMax");
      const c = new Code();
      const N = 0;
      c.localGet(N);
      c.f64Const(0);
      c.f64Ge();
      c.i32Eqz();
      c.ifVoid();
      this.throwOutOfRange(c, (m) => this.deps.lit(m, "setMaxListeners"), N);
      c.end();
      c.localGet(N);
      c.globalSet(this.defaultMaxGlobal());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(n, name) -> void` — the Chk ladder's post-type-validation range
   * setter, RUNTIME name (the module-property write's own slot,
   * "defaultMaxListeners", vs. the static call forms' "setMaxListeners"
   * — Node's exact split, threaded by the caller). */
  setDefaultMaxNamed(): number {
    return this.cached("setDefaultMaxNamed", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64, this.deps.strRef()], []), "%w.ee.setDefaultMaxNamed");
      const c = new Code();
      const N = 0, NAME = 1;
      c.localGet(N);
      c.f64Const(0);
      c.f64Ge();
      c.i32Eqz();
      c.ifVoid();
      this.throwOutOfRange(c, (m) => m.localGet(NAME), N);
      c.end();
      c.localGet(N);
      c.globalSet(this.defaultMaxGlobal());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<EventsBuilder> & PartMethods;

declare module "../events.js" {
  interface EventsBuilder {
    defaultMaxGlobal: (typeof evMaxListenersPart)["defaultMaxGlobal"];
    throwOutOfRange: (typeof evMaxListenersPart)["throwOutOfRange"];
    getDefaultMax: (typeof evMaxListenersPart)["getDefaultMax"];
    getMaxOf: (typeof evMaxListenersPart)["getMaxOf"];
    setMaxOf: (typeof evMaxListenersPart)["setMaxOf"];
    setDefaultMax: (typeof evMaxListenersPart)["setDefaultMax"];
    setDefaultMaxNamed: (typeof evMaxListenersPart)["setDefaultMaxNamed"];
  }
}
