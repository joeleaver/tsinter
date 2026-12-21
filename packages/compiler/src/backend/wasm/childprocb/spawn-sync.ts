/* ChildProcBuilder part: spawnSync, with its stdio as modes or as one
 * runtime string.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpSpawnSyncPart = {
  /* ── the spawnSync family ───────────────────────────────────────────── */

  /** `%w.cp.spawnSync(file, argv, timeout, killSignalName, stdinMode,
   * stdoutMode, stderrMode) -> spawnRes` — validation in Node's order
   * (file, args, timeout, killSignal), then the child with the module's
   * own environment; never throws after validation (spawn failures and
   * timeouts are data on the result). On a validation failure the cell is
   * set and a null placeholder returned (the caller's check unwinds). */
  spawnSyncHelper(): number {
    return this.cached(
      "spawnSync",
      [this.strRef(), this.deps.stringVecRef(), F64, this.strRef(), I32, I32, I32],
      [this.spawnResRef()],
      (idx) => {
        const c = new Code();
        const FILE = 0;
        const ARGV = 1;
        const TIMEOUT = 2;
        const KILLNAME = 3;
        const IN_MODE = 4;
        const OUT_MODE = 5;
        const ERR_MODE = 6;
        const KILL = 7;
        const fail = (): void => {
          c.i32Eqz();
          c.ifVoid();
          c.refNull(this.spawnResType());
          c.return_();
          c.end();
        };
        c.localGet(FILE);
        c.call(this.checkFileHelper());
        fail();
        c.localGet(ARGV);
        c.i32Const(0);
        c.call(this.checkArgsHelper());
        fail();
        c.localGet(TIMEOUT);
        c.call(this.checkTimeoutHelper());
        fail();
        c.localGet(KILLNAME);
        c.call(this.deps.killSignalByName());
        c.i32TruncF64S();
        c.localTee(KILL);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.throwCoded(
          c,
          "%TypeError",
          "TypeError",
          (c2) => {
            this.deps.pushStrLit(c2, "Unknown signal: ");
            c2.localGet(KILLNAME);
            c2.call(this.deps.concat());
          },
          (c2) => this.deps.pushStrLit(c2, "ERR_UNKNOWN_SIGNAL"),
        );
        c.refNull(this.spawnResType());
        c.return_();
        c.end();
        c.localGet(FILE);
        c.localGet(ARGV);
        this.deps.pushStrLit(c, "");
        c.call(this.deps.envPairs());
        c.refNull(this.deps.strType());
        c.localGet(IN_MODE);
        c.localGet(OUT_MODE);
        c.localGet(ERR_MODE);
        c.localGet(KILL);
        c.localGet(TIMEOUT);
        c.i32Const(0); // Node's default maxBuffer
        c.i32Const(0); // no echo
        c.i32Const(1); // the module's own map: cut at U+0000
        c.call(this.runHelper());
        this.mb.setBody(idx, [I32], c.bytes());
      },
    );
  },

  /** `%w.cp.spawnSyncStdioStr(file, argv, timeout, killSignalName, stdio)`
   * — the runtime stdio string ("pipe" | "ignore" | "inherit") mapped to
   * the three modes; "ignore" gives the child /dev/null on stdin (mode 3),
   * Node-exact. It tells the three apart by length and first character
   * only: the call site (`builtins/spawn.ts`) stops by name on any other
   * held string before it gets here (SEMANTICS.md S162 item 8). */
  spawnSyncStdioStrHelper(): number {
    return this.cached(
      "spawnSyncStdioStr",
      [this.strRef(), this.deps.stringVecRef(), F64, this.strRef(), this.strRef()],
      [this.spawnResRef()],
      (idx) => {
        const c = new Code();
        const STDIO = 4;
        const call = (inMode: number, outMode: number): void => {
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.localGet(3);
          c.i32Const(inMode);
          c.i32Const(outMode);
          c.i32Const(outMode);
          c.call(this.spawnSyncHelper());
          c.return_();
        };
        const is = (lit: string): void => {
          c.localGet(STDIO);
          c.arrayLen();
          c.i32Const(lit.length);
          c.i32Eq();
          c.ifResult(I32);
          c.localGet(STDIO);
          c.i32Const(0);
          c.arrayGetU(this.deps.strType());
          c.i32Const(lit.charCodeAt(0));
          c.i32Eq();
          c.else_();
          c.i32Const(0);
          c.end();
        };
        is("pipe");
        c.ifVoid();
        call(0, 0);
        c.end();
        is("ignore");
        c.ifVoid();
        call(3, 1);
        c.end();
        is("inherit");
        c.ifVoid();
        call(2, 2);
        c.end();
        this.deps.namedTrap(c, "spawnSync: stdio string outside its proven type");
        c.refNull(this.spawnResType());
        this.mb.setBody(idx, [], c.bytes());
      },
    );
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    spawnSyncHelper: (typeof cpSpawnSyncPart)["spawnSyncHelper"];
    spawnSyncStdioStrHelper: (typeof cpSpawnSyncPart)["spawnSyncStdioStrHelper"];
  }
}
