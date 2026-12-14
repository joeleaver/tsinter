/* NetBuilder part: the plumbing every builder uses: declare-then-build
 * (fn), the ref types, structured if / while, the named trap, string
 * literals and concatenation.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import { HOST_FAILURE } from "./abi.js";
import { Fn } from "./fn.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbPlumbingPart = {
  /* ── plumbing ──────────────────────────────────────────────────────── */

  /** Declare-then-build (the machine is mutually recursive: a function
   * may name itself, directly or through others, while its body is being
   * built). */
  fn(name: string, params: ValType[], results: ValType[], build: (f: Fn) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.net.${name}`);
    this.fns.set(name, idx);
    const f = new Fn(params.length);
    build(f);
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  ref(typeIndex: number): ValType {
    return { kind: "ref", nullable: true, typeIndex };
  },

  eclosRef(): ValType {
    return this.ref(this.deps.errClos().clos);
  },

  /** if (cond) then [else els] */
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

  lit(c: Code, s: string): void {
    this.deps.pushStrLit(c, s);
  },

  concat(c: Code): void {
    c.call(this.deps.concat());
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    fn: (typeof netbPlumbingPart)["fn"];
    ref: (typeof netbPlumbingPart)["ref"];
    eclosRef: (typeof netbPlumbingPart)["eclosRef"];
    if_: (typeof netbPlumbingPart)["if_"];
    while_: (typeof netbPlumbingPart)["while_"];
    trap: (typeof netbPlumbingPart)["trap"];
    lit: (typeof netbPlumbingPart)["lit"];
    concat: (typeof netbPlumbingPart)["concat"];
  }
}
