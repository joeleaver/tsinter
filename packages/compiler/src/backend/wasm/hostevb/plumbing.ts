/* HostEvBuilder part: the plumbing every builder uses: declare-then-build
 * (fn), the ref types, structured if / while, the named trap, evPoll
 * record reads, the death check and a `() => void` listener call.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import { HOST_FAILURE } from "./abi.js";
import { Fn } from "./fn.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevPlumbingPart = {
  /* ── plumbing ──────────────────────────────────────────────────────── */

  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.hev.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  ref(typeIndex: number): ValType {
    return { kind: "ref", nullable: true, typeIndex };
  },

  if_(c: Code, cond: () => void, then: () => void, els?: () => void): void {
    cond();
    c.ifVoid();
    then();
    if (els !== undefined) {
      c.else_();
      els();
    }
    c.end();
  },

  /** while (cond) body — `body` must not branch out of the loop. */
  while_(c: Code, cond: () => void, body: () => void): void {
    c.block();
    c.loop();
    cond();
    c.i32Eqz();
    c.brIf(1);
    body();
    c.br(0);
    c.end();
    c.end();
  },

  trap(c: Code): void {
    this.deps.namedTrap(c, HOST_FAILURE);
  },

  /** u32 little-endian load at local `addr` + off (two 16-bit loads, no
   * alignment claimed — childasync.ts's emitLoadU32). */
  loadU32(c: Code, addr: number, off: number): void {
    c.localGet(addr);
    c.i32Const(off);
    c.i32Add();
    c.i32Load16U();
    c.localGet(addr);
    c.i32Const(off + 2);
    c.i32Add();
    c.i32Load16U();
    c.i32Const(16);
    c.i32Shl();
    c.i32Or();
  },

  /** The stage base: the cursor rounded up to 4. */
  base(c: Code, local: number): void {
    c.globalGet(this.deps.stageCursor());
    c.i32Const(3);
    c.i32Add();
    c.i32Const(-4);
    c.i32And();
    c.localSet(local);
  },

  /** The death check after a listener: an uncaught throw ends the program. */
  deathCheck(c: Code): void {
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.call(this.deps.reportUncaught());
    c.end();
  },

  /** Call the `() => void` closure in local `cb`. */
  callVoid(c: Code, cb: number): void {
    const pair = this.deps.voidClos();
    c.localGet(cb);
    c.localGet(cb);
    c.structGet(pair.clos, 0);
    c.callRef(pair.fn);
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    fn: (typeof hevPlumbingPart)["fn"];
    ref: (typeof hevPlumbingPart)["ref"];
    if_: (typeof hevPlumbingPart)["if_"];
    while_: (typeof hevPlumbingPart)["while_"];
    trap: (typeof hevPlumbingPart)["trap"];
    loadU32: (typeof hevPlumbingPart)["loadU32"];
    base: (typeof hevPlumbingPart)["base"];
    deathCheck: (typeof hevPlumbingPart)["deathCheck"];
    callVoid: (typeof hevPlumbingPart)["callVoid"];
  }
}
