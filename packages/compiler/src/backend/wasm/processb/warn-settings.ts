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
import { NODE_OPTIONS_WITH_VALUE } from "./node-options.js";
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

  /** `%w.proc.takesValue(option) -> i32`: is the next word its value? */
  takesValue(): number {
    return this.cached("takesValue", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      for (const option of NODE_OPTIONS_WITH_VALUE) {
        c.localGet(0);
        this.deps.pushStrLit(c, option);
        c.call(this.deps.strEq());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      }
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.proc.nodeOptions()`: the options in NODE_OPTIONS that Node takes,
   * each one string: `--name`, or `--name=value` also where the value was the
   * next word.
   *
   * The words are split as in Node's ParseNodeOptionsEnvVar: at spaces outside
   * double quotes, the quotes dropped, a backslash inside them taking the next
   * character as it is. They are read as in its OptionsParser::Parse
   * (src/node_options-inl.h):
   * - in an option's name `_` counts as `-`;
   * - an option that takes a value and has no "=" uses up the next word, in
   *   which a leading `\-` stands for a dash;
   * - the first other word that doesn't start with a dash, or is only one,
   *   ends it: whatever follows is ignored, without an error.
   * Where Node refuses to start, no answer has to be matched. */
  nodeOptions(): number {
    return this.cached("nodeOptions", [], [this.deps.stringVecRef()], (idx) => {
      this.nodeOptionsGlobal ??= this.initNullVecGlobal();
      const g = this.nodeOptionsGlobal;
      const strT = this.strType();
      const c = new Code();
      const S = 0; // the variable
      const BUF = 1; // the word being read, N characters so far
      const TOK = 2; // the word
      const I = 3;
      const N = 4;
      const CH = 5;
      const QUOTED = 6;
      const NAME = 7; // still in an option's name
      const OPTION = 8; // an option whose value is the next word
      /** Pushes i32: does the word have more than `len` characters, and
       * `ch` at `at`? */
      const longerWith = (len: number, at: number, ch: string): void => {
        c.localGet(N);
        c.i32Const(len);
        c.i32GtS();
        c.ifResult(I32);
        c.localGet(TOK);
        c.i32Const(at);
        c.arrayGetU(strT);
        c.i32Const(ch.charCodeAt(0));
        c.i32Eq();
        c.else_();
        c.i32Const(0);
        c.end();
      };
      /** Local TOK = the characters read so far, from `from` on. */
      const wordFrom = (from: number): void => {
        c.localGet(N);
        c.i32Const(from);
        c.i32Sub();
        c.arrayNewDefault(strT);
        c.localSet(TOK);
        c.localGet(TOK);
        c.i32Const(0);
        c.localGet(BUF);
        c.i32Const(from);
        c.localGet(N);
        c.i32Const(from);
        c.i32Sub();
        c.arrayCopy(strT, strT);
      };
      const push = (): void => {
        c.globalGet(g);
        c.localGet(TOK);
        c.call(this.deps.stringVecPushOne());
      };
      const flush = (): void => {
        c.localGet(N);
        c.ifVoid();
        wordFrom(0);
        c.localGet(OPTION);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        longerWith(1, 0, "\\");
        longerWith(1, 1, "-");
        c.i32And();
        c.ifVoid();
        wordFrom(1);
        c.end();
        c.localGet(OPTION);
        this.deps.pushStrLit(c, "=");
        c.call(this.deps.concat());
        c.localGet(TOK);
        c.call(this.deps.concat());
        c.localSet(TOK);
        push();
        c.refNull(strT);
        c.localSet(OPTION);
        c.else_();
        longerWith(1, 0, "-");
        c.ifVoid();
        c.localGet(TOK);
        c.call(this.takesValue());
        c.ifVoid();
        c.localGet(TOK);
        c.localSet(OPTION);
        c.else_();
        push();
        c.end();
        c.else_();
        // Node reads no further.
        c.localGet(S);
        c.arrayLen();
        c.localSet(I);
        c.end();
        c.end();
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
      this.mb.setBody(idx, [this.strRef(), this.strRef(), this.strRef(), I32, I32, I32, I32, I32, this.strRef()], c.bytes());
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
    c.call(this.nodeOptions());
    c.localGet(i);
    c.f64ConvertI32S();
    c.call(this.deps.stringVecGet());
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
   * warning's code or name? */
  warnDisabled(): number {
    return this.cached("warnDisabled", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const TOK = 1;
      const I = 2;
      this.deps.pushStrLit(c, "--disable-warning=");
      c.localGet(0);
      c.call(this.deps.concat());
      c.localSet(0);
      this.eachNodeOption(c, TOK, I, () => {
        c.localGet(TOK);
        c.localGet(0);
        c.call(this.deps.strEq());
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      });
      c.i32Const(0);
      this.mb.setBody(idx, [this.strRef(), I32], c.bytes());
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    envAtStart: (typeof processWarnSettingsPart)["envAtStart"];
    takesValue: (typeof processWarnSettingsPart)["takesValue"];
    nodeOptions: (typeof processWarnSettingsPart)["nodeOptions"];
    eachNodeOption: (typeof processWarnSettingsPart)["eachNodeOption"];
    optionIs: (typeof processWarnSettingsPart)["optionIs"];
    warnFlags: (typeof processWarnSettingsPart)["warnFlags"];
    warnDisabled: (typeof processWarnSettingsPart)["warnDisabled"];
  }
}
