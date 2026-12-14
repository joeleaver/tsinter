/* FsBuilder part: the error table, rendered at runtime from a numeric
 * status (emitThrowFromStatus).
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { CODES, type FsCodeOverrides } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsThrowStatusPart = {
  /* ── the error table, rendered at runtime from a numeric status ─────────
   * `emitThrowFromStatus`: a TS-level CODE GENERATOR (not itself one wasm
   * function) — called once per op-specific wrapper's own construction,
   * with `defaultSyscall`/`defaultShape`/`codeOverrides` as COMPILE-TIME
   * parameters, so every one of the fourteen branches it emits is a SINGLE
   * compile-time-known string literal up to the path. Fourteen independent
   * (never chained) `ifVoid` checks — safe because the fourteen codes are
   * mutually exclusive by construction. Requires TWO scratch locals from
   * the caller: `matchedLocal` (the fallback flag) and `nLocal` (the
   * UNKNOWN arm's numeral). NEVER branches out of its own `ifVoid`
   * bodies — every exit is a plain fallthrough, so callers may embed this
   * anywhere without block-depth bookkeeping. `codeOverrides` (INC-26 P5,
   * generalized from the single-purpose `eisdirOverride`, CP1 delta
   * 29286fa4 B-4) is looked up by the CODE's own NAME, never a numeric
   * index — `OP_TABLE`'s own contract.
   *
   * `defaultShape`'s OWN TYPE IS DELIBERATELY NARROWER THAN
   * `FsOpTableEntry["shape"]` (rev-26's 3B read, findings-rev26-3b-p5.txt
   * bdbc0b6d/256, R-2/RECORD (c)): this function's shape arm is a binary
   * `if (shape === "one") … else …`, so over the THREE-valued domain
   * `FsOpTableEntry["shape"]` actually has ("one"|"no"|"two", op 15's
   * copyFileSync), an "else" would silently render op 15's error as a
   * NO-PATH message — wrong, and with no test between it and the output.
   * `"one" | "no"` here is what makes that IMPOSSIBLE rather than merely
   * avoided: "two" is structurally unpassable, so the `else` branch can
   * only ever be "no". DO NOT WIDEN THIS PARAMETER'S TYPE to reuse this
   * helper for op 15 (copyFileSync has its own dedicated
   * `emitThrowFromStatusTwoPath` below, by design) — widening it turns
   * the `else` into a live wrong-message path this file's own tests do
   * not exercise. If a future op ever needs "two" through THIS helper,
   * the fix is a THIRD branch here, never a widened parameter type. */
  emitThrowFromStatus(
    c: Code,
    statusLocal: number,
    pathALocal: number,
    matchedLocal: number,
    nLocal: number,
    defaultSyscall: string,
    defaultShape: "one" | "no",
    codeOverrides: FsCodeOverrides,
  ): void {
    c.i32Const(0);
    c.localSet(matchedLocal);
    for (let i = 0; i < CODES.length; i++) {
      const codeNum = i + 1;
      const [name, text] = CODES[i]!;
      const override = codeOverrides[name];
      const syscall = override?.syscall ?? defaultSyscall;
      const shape = override?.shape ?? defaultShape;
      c.localGet(statusLocal);
      c.i32Const(-codeNum);
      c.i32Eq();
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%Error",
        "Error",
        (cc) => {
          if (shape === "one") {
            this.deps.pushStrLit(cc, `${name}: ${text}, ${syscall} '`);
            cc.localGet(pathALocal);
            cc.call(this.deps.concat());
            this.deps.pushStrLit(cc, `'`);
            cc.call(this.deps.concat());
          } else {
            this.deps.pushStrLit(cc, `${name}: ${text}, ${syscall}`);
          }
        },
        (cc) => this.deps.pushStrLit(cc, name),
      );
      c.i32Const(1);
      c.localSet(matchedLocal);
      c.end();
    }
    // THE UNKNOWN ARM (A-11): status <= -256 is the carrier's own band —
    // n = -status-256, code = "E<n>", text = the MODULE CONSTANT
    // "Unknown system error -<n>".
    c.localGet(matchedLocal);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(-256);
    c.localGet(statusLocal);
    c.i32Sub();
    c.localSet(nLocal); // n = -256 - status = -(status+256) = -status-256
    this.deps.throwCoded(
      c,
      "%Error",
      "Error",
      (cc) => {
        this.deps.pushStrLit(cc, "Unknown system error -");
        cc.localGet(nLocal);
        cc.f64ConvertI32S();
        cc.call(this.deps.f64ToStr());
        cc.call(this.deps.concat());
      },
      (cc) => {
        this.deps.pushStrLit(cc, "E");
        cc.localGet(nLocal);
        cc.f64ConvertI32S();
        cc.call(this.deps.f64ToStr());
        cc.call(this.deps.concat());
      },
    );
    c.end();
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    emitThrowFromStatus: (typeof fsThrowStatusPart)["emitThrowFromStatus"];
  }
}
