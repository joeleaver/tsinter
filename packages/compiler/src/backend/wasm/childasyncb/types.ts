/* ChildAsyncBuilder part: the build-once memo, the ChildProcess and
 * ChildStream struct types and their refs, the module's globals and the
 * event loop's liveness global.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { F64, I32, type ValType } from "../module.js";
import { EV_FIRST_CAPACITY } from "./abi.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaTypesPart = {
  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.cpa.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },

  /** type:child — the module's own ChildProcess. */
  childType(): number {
    if (this.childTField === null) {
      const exitArr: ValType = { kind: "ref", nullable: true, typeIndex: this.exitArrT };
      const errArr: ValType = { kind: "ref", nullable: true, typeIndex: this.errArrT };
      this.childTField = this.mb.structType([
        { storage: I32, mutable: true },
        { storage: F64, mutable: false },
        { storage: I32, mutable: false },
        { storage: I32, mutable: true },
        { storage: F64, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: this.deps.strRef(), mutable: false },
        { storage: exitArr, mutable: true },
        { storage: I32, mutable: true },
        { storage: errArr, mutable: true },
        { storage: I32, mutable: true },
        // INC-28 U3: the streams, appended in pipe modules only.
        ...(this.deps.pipes
          ? [
              { storage: this.streamRef(), mutable: false },
              { storage: this.streamRef(), mutable: false },
              { storage: I32, mutable: true },
              { storage: I32, mutable: true },
              { storage: I32, mutable: true },
            ]
          : []),
      ]);
    }
    return this.childTField;
  },

  /** type:childStream — a piped stdout or stderr (child.stdout /
   * child.stderr's non-null arm). */
  streamType(): number {
    if (this.streamTField === null) {
      // A module the pipe prescan did not mark can still DECLARE a
      // childStream slot whose producer never made it into the IR (`const
      // out = child.stdout;` in a statement fenced at runtime — esbuild's
      // service setup, GH #107: this threw out of compile). The type is
      // minted for the slot's declaration; no value of it can exist, since
      // no reachable child.stdout/stderr read produces one.
      this.streamTField = this.mb.structType([
        { storage: I32, mutable: false },
        { storage: I32, mutable: false },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: { kind: "ref", nullable: true, typeIndex: this.dataArrT }, mutable: true },
        { storage: I32, mutable: true },
        { storage: { kind: "ref", nullable: true, typeIndex: this.endArrT }, mutable: true },
        { storage: I32, mutable: true },
        { storage: I32, mutable: true },
        { storage: { kind: "ref", nullable: true, typeIndex: this.heldArrT }, mutable: true },
        { storage: I32, mutable: true },
      ]);
    }
    return this.streamTField;
  },

  streamRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.streamType() };
  },

  childRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.childType() };
  },

  g(): { refLive: number; table: number; cap: number } {
    if (this.globalsField === null) {
      const tableT = this.tableT;
      this.globalsField = {
        refLive: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        }),
        table: this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: tableT }, true, (w) => {
          w.u8(0xd0);
          w.sleb(tableT);
        }),
        cap: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(EV_FIRST_CAPACITY);
        }),
      };
    }
    return this.globalsField;
  },

  /** The i32 global counting ref'd children whose exit is undelivered —
   * the event loop's third liveness term (timers.ts). */
  refLiveGlobal(): number {
    return this.g().refLive;
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    cached: (typeof cpaTypesPart)["cached"];
    childType: (typeof cpaTypesPart)["childType"];
    streamType: (typeof cpaTypesPart)["streamType"];
    streamRef: (typeof cpaTypesPart)["streamRef"];
    childRef: (typeof cpaTypesPart)["childRef"];
    g: (typeof cpaTypesPart)["g"];
    refLiveGlobal: (typeof cpaTypesPart)["refLiveGlobal"];
  }
}
