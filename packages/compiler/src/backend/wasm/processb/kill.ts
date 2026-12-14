/* ProcessBuilder part: process.kill's signal-name lookup (INC-26 P3).
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processKillPart = {
  // ── end INC-26 P2 (path lives in path.ts) ───────────────────────────
  // ── INC-26 pass P3 — the process tail (brief-p3-v2.md ffbf2fdf/371;
  // design-host-v7.txt cccf7d6e §2.7/§3.2/§4.3/§9 P3; DECISIONS.md
  // P3-J1..J4, P3-L1..L4, CP1 delta D-1/D-2/D-3): kill/killNum's IN-MODULE
  // signal-name table (below); the rest of the arms — chdir/umask, the
  // host-fact reads, cpuPrevValidate, activeResources, the warning
  // surface, stdin's two keys, and Joe's five widened #138 keys — are
  // built INLINE at the emitter's own dispatch (cpuPrevValidate's own P1
  // precedent: idiosyncratic-enough validation logic stays at the call
  // site rather than becoming a one-caller process.ts method).

  /** `%w.proc.killSignalByName(name: str) -> f64`: the host OS's number
   * for SIGTERM if `name` is the EMPTY STRING (CP1 delta D-2 — Node
   * applies `sig = sig || 'SIGTERM'` BEFORE the table lookup, so an empty
   * string sends SIGTERM rather than throwing "Unknown signal: "), else the
   * host OS's number for an EXACT-CASE match of one of its
   * os.constants.signals names, else -1 (unknown on this OS — the caller
   * renders Node's `Unknown signal: <name>` TypeError). SEMANTICS.md S118:
   * the names are os-names.ts's, every number the HOST's (ostables.ts) —
   * the module bakes in no OS's table. */
  killSignalByNameHelper(): number {
    return this.cached("killSignalByName", [this.strRef()], [F64], (idx) => {
      const c = new Code();
      const NAME = 0;
      const NUM = 1;
      c.localGet(NAME);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      this.deps.osSignalNum(c, "SIGTERM");
      c.f64ConvertI32S();
      c.return_();
      c.end();
      c.localGet(NAME);
      c.call(this.deps.osSignalByName());
      c.localTee(NUM);
      c.i32Eqz();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(NUM);
      c.f64ConvertI32S();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    killSignalByNameHelper: (typeof processKillPart)["killSignalByNameHelper"];
  }
}
