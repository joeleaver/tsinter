/* ProcessBuilder part: the settings that switch Node's warnings off from
 * outside the program (GH #1051): NODE_NO_WARNINGS, and --no-warnings,
 * --no-deprecation and --disable-warning in NODE_OPTIONS.
 *
 * Node reads them once, before the program starts, so they are read here from
 * the host's own environment and never from the process.env snapshot
 * (argv-env.ts), which holds what the program has written since.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { LEN } from "../vec/layout.js";
import { HOST_NUM_KIND_ENV_PAIR_COUNT, HOST_STR_KIND_ENV_KEY, HOST_STR_KIND_ENV_VALUE } from "../abi.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** warnFlags' bits: no default report is written; deprecations are off. */
export const WARN_REPORT_OFF = 1;
export const WARN_NO_DEPRECATION = 2;

export const processWarnSettingsPart = {
  /** `%w.proc.envAtStart(key)`: the variable as the program was given it, or
   * null. */
  envAtStart(): number {
    return this.cached("envAtStart", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      c.i32Const(HOST_NUM_KIND_ENV_PAIR_COUNT);
      c.i32Const(0);
      c.call(this.deps.hostNumFunc());
      c.i32TruncF64S();
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.i32Const(HOST_STR_KIND_ENV_KEY);
      c.localGet(I);
      c.call(this.readHostStr());
      c.localGet(0);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(HOST_STR_KIND_ENV_VALUE);
      c.localGet(I);
      c.call(this.readHostStr());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.refNull(this.strType());
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.proc.nodeOptions()`: NODE_OPTIONS split as Node splits it
   * (ParseNodeOptionsEnvVar): at spaces outside double quotes, the quotes
   * dropped, a backslash inside them taking the next character as it is. In
   * an option's name `_` counts as `-`. Node refuses to start on a value it
   * can't split, so none reaches a program. */
  nodeOptions(): number {
    return this.cached("nodeOptions", [], [this.deps.stringVecRef()], (idx) => {
      this.nodeOptionsGlobal ??= this.initNullVecGlobal();
      const g = this.nodeOptionsGlobal;
      const strT = this.strType();
      const c = new Code();
      const S = 0; // the variable
      const BUF = 1; // the option being read, N characters so far
      const TOK = 2;
      const I = 3;
      const N = 4;
      const CH = 5;
      const QUOTED = 6;
      const NAME = 7; // still in an option's name
      const flush = (): void => {
        c.localGet(N);
        c.ifVoid();
        c.localGet(N);
        c.arrayNewDefault(strT);
        c.localSet(TOK);
        c.localGet(TOK);
        c.i32Const(0);
        c.localGet(BUF);
        c.i32Const(0);
        c.localGet(N);
        c.arrayCopy(strT, strT);
        c.globalGet(g);
        c.localGet(TOK);
        c.call(this.deps.stringVecPushOne());
        c.i32Const(0);
        c.localSet(N);
        c.end();
      };
      const isCh = (ch: string): void => {
        c.localGet(CH);
        c.i32Const(ch.charCodeAt(0));
        c.i32Eq();
      };
      const next = (): void => {
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(strT);
        c.localSet(CH);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      };
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.call(this.deps.stringVecNewLen());
      c.globalSet(g);
      this.deps.pushStrLit(c, "NODE_OPTIONS");
      c.call(this.envAtStart());
      c.localSet(S);
      c.localGet(S);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(BUF);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      next();
      isCh('"');
      c.ifVoid();
      c.localGet(QUOTED);
      c.i32Eqz();
      c.localSet(QUOTED);
      c.br(1);
      c.end();
      isCh(" ");
      c.localGet(QUOTED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      flush();
      c.br(1);
      c.end();
      isCh("\\");
      c.localGet(QUOTED);
      c.i32And();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      next();
      c.end();
      // An option starts with a dash; its name ends at "=".
      c.localGet(N);
      c.i32Eqz();
      c.ifVoid();
      isCh("-");
      c.localSet(NAME);
      c.end();
      isCh("=");
      c.ifVoid();
      c.i32Const(0);
      c.localSet(NAME);
      c.end();
      c.localGet(NAME);
      isCh("_");
      c.i32And();
      c.ifVoid();
      c.i32Const("-".charCodeAt(0));
      c.localSet(CH);
      c.end();
      c.localGet(BUF);
      c.localGet(N);
      c.localGet(CH);
      c.arraySet(strT);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      flush();
      c.end();
      c.end();
      c.globalGet(g);
      this.mb.setBody(idx, [this.strRef(), this.strRef(), this.strRef(), I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** Runs `each` over NODE_OPTIONS' options: the option is in local `tok`,
   * its number in local `i`. */
  eachNodeOption(c: Code, tok: number, i: number, each: () => void): void {
    c.i32Const(0);
    c.localSet(i);
    c.block();
    c.loop();
    c.localGet(i);
    c.call(this.nodeOptions());
    c.structGet(this.deps.stringVecInfo().struct, LEN);
    c.i32GeS();
    c.brIf(1);
    this.nodeOptionAt(c, () => c.localGet(i));
    c.localSet(tok);
    each();
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
  },

  nodeOptionAt(c: Code, pushIndex: () => void): void {
    c.call(this.nodeOptions());
    pushIndex();
    c.f64ConvertI32S();
    c.call(this.deps.stringVecGet());
  },

  /** `%w.proc.optionIs(tok, name) -> i32`: is `tok` the option `name`, which
   * takes no value? Node takes one behind "=" and ignores it, `false` too. */
  optionIs(): number {
    return this.cached("optionIs", [this.strRef(), this.strRef()], [I32], (idx) => {
      const strT = this.strType();
      const c = new Code();
      const TOK = 0;
      const NAME = 1;
      const HEAD = 2;
      c.localGet(TOK);
      c.arrayLen();
      c.localGet(NAME);
      c.arrayLen();
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(TOK);
      c.localGet(NAME);
      c.arrayLen();
      c.arrayGetU(strT);
      c.i32Const("=".charCodeAt(0));
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(NAME);
      c.arrayLen();
      c.arrayNewDefault(strT);
      c.localSet(HEAD);
      c.localGet(HEAD);
      c.i32Const(0);
      c.localGet(TOK);
      c.i32Const(0);
      c.localGet(NAME);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(HEAD);
      c.localSet(TOK);
      c.end();
      c.localGet(TOK);
      c.localGet(NAME);
      c.call(this.deps.strEq());
      this.mb.setBody(idx, [this.strRef()], c.bytes());
    });
  },

  /** `%w.proc.warnFlags()`: WARN_REPORT_OFF and WARN_NO_DEPRECATION, worked
   * out once. Of an option and its opposite the last one counts. */
  warnFlags(): number {
    return this.cached("warnFlags", [], [I32], (idx) => {
      const g = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(-1);
      });
      const c = new Code();
      const TOK = 0;
      const I = 1;
      const F = 2;
      c.globalGet(g);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.globalGet(g);
      c.return_();
      c.end();
      this.eachNodeOption(c, TOK, I, () => {
        for (const [on, off, bit] of [
          ["--warnings", "--no-warnings", WARN_REPORT_OFF],
          ["--deprecation", "--no-deprecation", WARN_NO_DEPRECATION],
        ] as const) {
          for (const option of [on, off]) {
            c.localGet(TOK);
            this.deps.pushStrLit(c, option);
            c.call(this.optionIs());
            c.ifVoid();
            c.localGet(F);
            c.i32Const(option === off ? bit : ~bit);
            if (option === off) c.i32Or();
            else c.i32And();
            c.localSet(F);
            c.end();
          }
        }
      });
      // The variable counts whatever the options say.
      this.deps.pushStrLit(c, "NODE_NO_WARNINGS");
      c.call(this.envAtStart());
      c.localTee(TOK);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(TOK);
      this.deps.pushStrLit(c, "1");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(F);
      c.i32Const(WARN_REPORT_OFF);
      c.i32Or();
      c.localSet(F);
      c.end();
      c.end();
      c.localGet(F);
      c.globalSet(g);
      c.localGet(F);
      this.mb.setBody(idx, [this.strRef(), I32, I32], c.bytes());
    });
  },

  /** `%w.proc.warnDisabled(s) -> i32`: does `--disable-warning` name `s`, a
   * warning's code or name? Its value follows "=" or is the next option,
   * where a leading dash is written `\-`. */
  warnDisabled(): number {
    return this.cached("warnDisabled", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const TOK = 1;
      const I = 2;
      const WITH = 3;
      const NEXT = 4;
      const hit = (): void => {
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      };
      this.deps.pushStrLit(c, "--disable-warning=");
      c.localGet(0);
      c.call(this.deps.concat());
      c.localSet(WITH);
      c.localGet(0);
      c.localSet(NEXT);
      c.localGet(0);
      c.arrayLen();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(0);
      c.arrayGetU(this.strType());
      c.i32Const("-".charCodeAt(0));
      c.i32Eq();
      c.ifVoid();
      this.deps.pushStrLit(c, "\\");
      c.localGet(0);
      c.call(this.deps.concat());
      c.localSet(NEXT);
      c.end();
      c.end();
      this.eachNodeOption(c, TOK, I, () => {
        c.localGet(TOK);
        c.localGet(WITH);
        c.call(this.deps.strEq());
        hit();
        c.localGet(I);
        c.ifVoid();
        c.localGet(TOK);
        c.localGet(NEXT);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.nodeOptionAt(c, () => {
          c.localGet(I);
          c.i32Const(1);
          c.i32Sub();
        });
        this.deps.pushStrLit(c, "--disable-warning");
        c.call(this.deps.strEq());
        hit();
        c.end();
        c.end();
      });
      c.i32Const(0);
      this.mb.setBody(idx, [this.strRef(), I32, this.strRef(), this.strRef()], c.bytes());
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    envAtStart: (typeof processWarnSettingsPart)["envAtStart"];
    nodeOptions: (typeof processWarnSettingsPart)["nodeOptions"];
    eachNodeOption: (typeof processWarnSettingsPart)["eachNodeOption"];
    nodeOptionAt: (typeof processWarnSettingsPart)["nodeOptionAt"];
    optionIs: (typeof processWarnSettingsPart)["optionIs"];
    warnFlags: (typeof processWarnSettingsPart)["warnFlags"];
    warnDisabled: (typeof processWarnSettingsPart)["warnDisabled"];
  }
}
