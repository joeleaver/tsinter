/* Assembler part: Node's default report of a warning (lib/internal/process/
 * warning.js, onWarning), and what it can take from an Error's own code and
 * detail (GH #1051).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { FD_STDERR, HOST_NUM_KIND_PID } from "../../abi.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { WARN_NO_DEPRECATION, WARN_REPORT_OFF } from "../../processb/warn-settings.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processWarningReportPart = {
  /** Set once the hint naming the trace option is written: Node writes it
   * under the first reported warning only. */
  warnHintPrintedG(): number {
    this.warnHintPrintedGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.warnHintPrintedGlobal;
  },

  /** Set once an argument is written onto an Error, which Node never does.
   * From then on a value found on one may be such an argument: on the same
   * Error, or copied by the program from it to another. So every argument is
   * written, and what an Error shows is the last one given. */
  warnWroteOntoErrorG(): number {
    this.warnWroteOntoErrorGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.warnWroteOntoErrorGlobal;
  },

  /** Local `dst` = the raw member `key` of the warning in local `warning`,
   * an accessor still its cell, or null when there is none. */
  warnMemberInto(c: Code, warning: number, pushKey: (c: Code) => void, dst: number): void {
    this.dyn.objPayload(c, (x) => x.localGet(warning));
    pushKey(c);
    c.call(this.dyn.memberLookup());
    c.localSet(dst);
  },

  /** `%w.proc.warnIsDeprecation(warning) -> i32`: is its name
   * "DeprecationWarning"? */
  warnIsDeprecation(): number {
    if (this.warnIsDeprecationFunc !== null) return this.warnIsDeprecationFunc;
    const dynRefT = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT], [I32]), "%w.proc.warnIsDeprecation");
    this.warnIsDeprecationFunc = idx;
    const c = new Code();
    const NAMED = 1;
    this.warnMemberInto(c, 0, (x) => this.pushStrLitInto(x, "name"), NAMED);
    this.warnIsStr(c, NAMED);
    c.ifResult(I32);
    c.localGet(NAMED);
    c.structGet(this.dyn.dynT(), DYN_REF);
    emitFlatCast(c, this.strType);
    this.pushStrLitInto(c, "DeprecationWarning");
    c.call(this.strEqHelper());
    c.else_();
    c.i32Const(0);
    c.end();
    this.mb.setBody(idx, [dynRefT], c.bytes());
    return idx;
  },

  /** Pushes i32: does local `d` hold a string (and not null)? */
  warnIsStr(c: Code, d: number): void {
    c.localGet(d);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(d);
    c.structGet(this.dyn.dynT(), DYN_KIND);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.end();
  },

  /** `%w.proc.warnTakesArgument(error, key, converted) -> i32`: is the
   * `code` or `detail` given to emitWarning written onto the Error?
   *
   * Never in Node. Here it is, unless the Error certainly has a value of its
   * own that is shown in the argument's place: an own primitive. Everything
   * else could be a value that Node shows and this tier doesn't see, and the
   * argument is what may stand in for it:
   * - nothing own: Node finds an inherited one, from Object.prototype or a
   *   `__proto__` that was set, or one that only Node's errors have;
   * - a getter and, where the report converts the value (`converted`: the
   *   code), an object, array or function: showing it runs the program's code
   *   or a conversion that may stop;
   * - an own primitive under a prototype the program changed: in Node a
   *   setter there may have taken the assignment;
   * - any value once an argument has been written onto some Error
   *   (warnWroteOntoErrorG). */
  warnTakesArgument(): number {
    if (this.warnTakesArgumentFunc !== null) return this.warnTakesArgumentFunc;
    const dyn = this.dyn;
    const dynRefT = dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, this.strRef, I32], [I32]), "%w.proc.warnTakesArgument");
    this.warnTakesArgumentFunc = idx;
    const c = new Code();
    const KEY = 1;
    const CONVERTED = 2;
    const OWN = 3;
    /** Pushes the object's own member, null when it has none. */
    const own = (pushObject: () => void, pushKey: () => void): void => {
      dyn.objPayload(c, pushObject);
      pushKey();
      c.call(dyn.objGetRaw());
    };
    const yesIf = (): void => {
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
    };
    c.globalGet(this.warnWroteOntoErrorG());
    yesIf();
    own(() => c.localGet(0), () => c.localGet(KEY));
    c.localTee(OWN);
    c.refIsNull();
    yesIf();
    own(() => c.localGet(0), () => this.pushStrLitInto(c, "__proto__"));
    c.refIsNull();
    c.i32Eqz();
    yesIf();
    if (dyn.objModelLive) {
      own(() => c.call(dyn.om.objectProto()), () => c.localGet(KEY));
      c.refIsNull();
      c.i32Eqz();
      yesIf();
    }
    if (dyn.accessorsLive) {
      c.localGet(OWN);
      dyn.isAccessorCell(c);
      yesIf();
    }
    c.localGet(CONVERTED);
    c.localGet(OWN);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.call(dyn.kindIsPrim());
    c.i32Eqz();
    c.i32And();
    this.mb.setBody(idx, [dynRefT], c.bytes());
    return idx;
  },

  /** `%w.proc.defaultWarningReport(warning)`: writes Node's report to
   * stderr, `(node:PID) [CODE] Name: message`, a string `detail` on its own
   * line and once the hint, unless the settings say not to
   * (warn-settings.ts). A code, name or message of another kind is converted
   * as Node converts it, and a getter read as often and in the order Node
   * reads it; when either throws, the function returns with the error
   * pending. An own `toString`, which Node calls, is not (GH #1051).
   *
   * A function with locals of its own: processb/warning.ts's
   * dispatchWarnings calls it, before the program's listeners. */
  defaultWarningReportHelper(): number {
    if (this.defaultWarningReportFunc !== null) return this.defaultWarningReportFunc;
    const dyn = this.dyn;
    const dynRefT = dyn.dynRef();
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT], []), "%w.proc.defaultWarningReport");
    this.defaultWarningReportFunc = idx;
    const c = new Code();
    const W = 0;
    const V = 1;
    const DEPRECATION = 2;
    const REPORT = 3;
    const NAME = 4;
    const MESSAGE = 5;
    const append = (push: () => void): void => {
      c.localGet(REPORT);
      push();
      c.call(this.concatHelper());
      c.localSet(REPORT);
    };
    const lit = (s: string) => (): void => this.pushStrLitInto(c, s);
    const read = (key: string): void => {
      this.warnMemberInto(c, W, (x) => this.pushStrLitInto(x, key), V);
      if (!dyn.accessorsLive) return;
      c.localGet(V);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      dyn.resolveCellInto(c, W, V, () => {});
      c.end();
    };
    const truthy = (): void => {
      c.localGet(V);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(V);
      c.call(dyn.truthy());
      c.end();
    };
    /** Node tests a member and then reads it again to use it. */
    const readTested = (key: string, test: () => void, use: () => void): void => {
      read(key);
      test();
      c.ifVoid();
      if (dyn.accessorsLive) read(key);
      use();
      c.end();
    };
    /** Local `dst` = the member in V as text, `none` when it is undefined. */
    const textInto = (dst: number, none: string): void => {
      c.localGet(V);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(V);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.end();
      c.ifVoid();
      this.pushStrLitInto(c, none);
      c.localSet(dst);
      c.else_();
      c.localGet(V);
      c.call(dyn.toStrUser());
      c.localTee(dst);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.end();
    };

    c.call(this.proc.warnFlags());
    c.i32Const(WARN_REPORT_OFF);
    c.i32And();
    c.ifVoid();
    c.return_();
    c.end();
    for (const key of ["code", "name"]) {
      readTested(key, truthy, () => {
        this.warnIsStr(c, V);
        c.ifVoid();
        c.localGet(V);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.strType);
        c.call(this.proc.warnDisabled());
        c.ifVoid();
        c.return_();
        c.end();
        c.end();
      });
    }
    c.localGet(W);
    c.call(this.warnIsDeprecation());
    c.localTee(DEPRECATION);
    c.call(this.proc.warnFlags());
    c.i32Const(WARN_NO_DEPRECATION);
    c.i32And();
    c.i32Const(0);
    c.i32Ne();
    c.i32And();
    c.ifVoid();
    c.return_();
    c.end();

    this.pushStrLitInto(c, "(node:");
    c.localSet(REPORT);
    append(() => {
      c.i32Const(HOST_NUM_KIND_PID);
      c.i32Const(0);
      c.call(this.hostNumFuncOrThrow());
      c.call(this.f64ToStrHelper());
    });
    append(lit(") "));
    readTested("code", truthy, () => {
      textInto(NAME, "undefined");
      append(lit("["));
      append(() => c.localGet(NAME));
      append(lit("] "));
    });

    // Error.prototype.toString: the colon joins two parts that both have
    // text.
    read("name");
    textInto(NAME, "Error");
    read("message");
    textInto(MESSAGE, "");
    append(() => c.localGet(NAME));
    c.localGet(NAME);
    c.arrayLen();
    c.i32Const(0);
    c.i32Ne();
    c.localGet(MESSAGE);
    c.arrayLen();
    c.i32Const(0);
    c.i32Ne();
    c.i32And();
    c.ifVoid();
    append(lit(": "));
    c.end();
    append(() => c.localGet(MESSAGE));

    readTested("detail", () => this.warnIsStr(c, V), () => {
      textInto(NAME, "undefined");
      append(lit("\n"));
      append(() => c.localGet(NAME));
    });

    c.globalGet(this.warnHintPrintedG());
    c.i32Eqz();
    c.ifVoid();
    append(lit("\n(Use `node --trace-"));
    append(() => {
      c.localGet(DEPRECATION);
      c.ifResult(this.strRef);
      this.pushStrLitInto(c, "deprecation");
      c.else_();
      this.pushStrLitInto(c, "warnings");
      c.end();
    });
    append(lit(" ...` to show where the warning was created)"));
    c.i32Const(1);
    c.globalSet(this.warnHintPrintedG());
    c.end();
    append(lit("\n"));

    c.localGet(REPORT);
    c.call(this.ensureHelpers().stage);
    c.i32Const(FD_STDERR);
    c.call(this.ensureHelpers().flush);

    this.mb.setBody(idx, [dynRefT, I32, this.strRef, this.strRef, this.strRef], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    warnHintPrintedG: (typeof processWarningReportPart)["warnHintPrintedG"];
    warnWroteOntoErrorG: (typeof processWarningReportPart)["warnWroteOntoErrorG"];
    warnMemberInto: (typeof processWarningReportPart)["warnMemberInto"];
    warnIsDeprecation: (typeof processWarningReportPart)["warnIsDeprecation"];
    warnIsStr: (typeof processWarningReportPart)["warnIsStr"];
    warnTakesArgument: (typeof processWarningReportPart)["warnTakesArgument"];
    defaultWarningReportHelper: (typeof processWarningReportPart)["defaultWarningReportHelper"];
  }
}
