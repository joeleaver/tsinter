/* Assembler part: process.stdout / process.stderr as dynamic values (a
 * HANDLE tagged by fd): their handle arms composed in front of a
 * module's own handle family, and their key reads, `in` and calls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { HOST_NUM_KIND_COLUMNS, HOST_NUM_KIND_IS_TTY } from "../../abi.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import type { DynHandleDeps } from "../../dynb/deps.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { PS_TAG_STDOUT, PS_TAG_STDERR } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processOutputStreamsPart = {
  /* ── process output streams as dynamic values ─────────────────────────
   * process.stdout / process.stderr crossing into a dynamic value box as a
   * HANDLE tagged PS_TAG_STDOUT / PS_TAG_STDERR (fd + 10), no payload. The
   * surface is what @clack/prompts reads off its `output` option: write(one
   * string), isTTY and columns (absent off a terminal, as Node's piped
   * streams have neither), fd, and `in` over those. Everything else stops
   * by name. The functions here run FIRST on any HANDLE of a module that
   * holds a process stream as a value, delegating every other tag to the
   * module's own handle family (net/http/fetch), when it has one. */

  /** The DynDeps handle entry with the process-stream arms in front of
   * the module's own family (or alone), in a module that holds a process
   * stream as a value; otherwise the family's entry unchanged. */
  composeProcStreamHandle(family: { handle?: DynHandleDeps; bytesMethods?: { bufType: () => number } }): { handle?: DynHandleDeps; bytesMethods?: { bufType: () => number } } {
    if (!this.procStreamModule) return family;
    const fam = family.handle;
    const famKeySet = fam?.keySet;
    return {
      ...family,
      handle: {
        keyGet: () => this.psKeyGetFn(fam ? fam.keyGet : null),
        invoke: (m: string) => this.psInvokeFn(m, fam ? fam.invoke : null),
        ...(famKeySet !== undefined ? { keySet: famKeySet } : {}),
        classNames: [...(fam?.classNames ?? []), [PS_TAG_STDOUT, "WriteStream"], [PS_TAG_STDERR, "WriteStream"]],
        noun: fam?.noun ?? (fam ? "net handle" : "process stream"),
        ...(fam?.toStringTags === true ? { toStringTags: true } : {}),
      },
    };
  },

  /** Pushes i32: is local `d`'s HANDLE one of the process streams? */
  psIsStream(c: Code, d: number): void {
    c.localGet(d);
    c.structGet(this.dyn.dynT(), DYN_NUM);
    c.f64Const(PS_TAG_STDOUT);
    c.f64Ge();
    c.localGet(d);
    c.structGet(this.dyn.dynT(), DYN_NUM);
    c.f64Const(PS_TAG_STDERR);
    c.f64Le();
    c.i32And();
  },

  /** Pushes i32: the fd of local `d`'s process-stream HANDLE. */
  psFd(c: Code, d: number): void {
    c.localGet(d);
    c.structGet(this.dyn.dynT(), DYN_NUM);
    c.f64Const(PS_TAG_STDOUT - 1);
    c.f64Sub();
    c.i32TruncF64S();
  },

  psFence(c: Code, what: (c: Code) => void): void {
    this.emitFenceFatal(c, (c2) => {
      what(c2);
    }, null);
  },

  /** `(d, key) -> dyn` over the module's HANDLEs: the process streams'
   * members, else the family's keyGet (`delegate`), else a fence. */
  psKeyGetFn(delegate: (() => number) | null): number {
    if (this.psKeyGetField !== null) return this.psKeyGetField;
    const dynRefT = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, this.strRef], [dynRefT]), "%w.ps.handleKeyGet");
    this.psKeyGetField = idx;
    const c = new Code();
    const D = 0;
    const KEY = 1;
    const V = 2;
    const dynT = this.dyn.dynT();
    const is = (key: string): void => {
      c.localGet(KEY);
      this.pushStrLitInto(c, key);
      c.call(this.strEqHelper());
    };
    this.psIsStream(c, D);
    c.ifVoid();
    // isTTY: true on a terminal; Node's non-TTY stream has no isTTY
    // property at all (undefined).
    is("isTTY");
    c.ifVoid();
    c.i32Const(HOST_NUM_KIND_IS_TTY);
    this.psFd(c, D);
    c.call(this.hostNumFuncOrThrow());
    c.f64Const(0);
    c.f64Ne();
    c.ifResult(dynRefT);
    this.dyn.boxBool(c, (x) => x.i32Const(1));
    c.else_();
    c.globalGet(this.dyn.undefinedGlobal());
    c.end();
    c.return_();
    c.end();
    // columns: the terminal's width; absent off a terminal (the host's -1).
    is("columns");
    c.ifVoid();
    c.i32Const(HOST_NUM_KIND_COLUMNS);
    this.psFd(c, D);
    c.call(this.hostNumFuncOrThrow());
    c.localTee(V);
    c.f64Const(-1);
    c.f64Eq();
    c.ifResult(dynRefT);
    c.globalGet(this.dyn.undefinedGlobal());
    c.else_();
    this.dyn.boxNum(c, (x) => x.localGet(V));
    c.end();
    c.return_();
    c.end();
    is("fd");
    c.ifVoid();
    this.dyn.boxNum(c, (x) => {
      this.psFd(x, D);
      x.f64ConvertI32S();
    });
    c.return_();
    c.end();
    this.psFence(c, (x) => {
      this.pushStrLitInto(x, "reading the property '");
      x.localGet(KEY);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, "' of a process stream is not supported yet");
      x.call(this.concatHelper());
    });
    c.refNull(dynT);
    c.return_();
    c.end();
    if (delegate !== null) {
      c.localGet(D);
      c.localGet(KEY);
      c.call(delegate());
    } else {
      c.unreachable();
    }
    this.mb.setBody(idx, [F64], c.bytes());
    return idx;
  },

  /** `(d, key) -> i32` — `key in d` over a process-stream HANDLE: isTTY
   * and columns are own properties exactly on a terminal (Node's piped
   * streams have neither), fd and write always answer; any other key
   * stops by name. The caller has established the stream tag. */
  psInFn(): number {
    if (this.psInField !== null) return this.psInField;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef(), this.strRef], [I32]), "%w.ps.handleIn");
    this.psInField = idx;
    const c = new Code();
    const D = 0;
    const KEY = 1;
    const is = (key: string): void => {
      c.localGet(KEY);
      this.pushStrLitInto(c, key);
      c.call(this.strEqHelper());
    };
    is("isTTY");
    is("columns");
    c.i32Or();
    c.ifVoid();
    c.i32Const(HOST_NUM_KIND_IS_TTY);
    this.psFd(c, D);
    c.call(this.hostNumFuncOrThrow());
    c.f64Const(0);
    c.f64Ne();
    c.return_();
    c.end();
    is("fd");
    is("write");
    c.i32Or();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    this.psFence(c, (x) => {
      this.pushStrLitInto(x, "'in' with the key '");
      x.localGet(KEY);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, "' on a process stream is not supported yet");
      x.call(this.concatHelper());
    });
    c.i32Const(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `(d, args, what) -> dyn` for `d.<method>(...args)` over the module's
   * HANDLEs: on a process stream, write(one string) writes it to the fd
   * and answers Node's `true` (this runtime never applies backpressure);
   * any other method or argument shape stops by name. Other tags go to
   * the family's invoke (`delegate`), or its fence. */
  psInvokeFn(method: string, delegate: ((m: string) => number | null) | null): number {
    const hit = this.psInvokeFns.get(method);
    if (hit !== undefined) return hit;
    const dynRefT = this.dyn.dynRef();
    const arrRefT = this.dyn.arrRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, arrRefT, this.strRef], [dynRefT]), `%w.ps.handleInvoke:${method}`);
    this.psInvokeFns.set(method, idx);
    const c = new Code();
    const D = 0;
    const ARGS = 1;
    const A0 = 3;
    const dynT = this.dyn.dynT();
    this.psIsStream(c, D);
    c.ifVoid();
    if (method === "write") {
      // exactly one argument, a string
      this.dyn.arrLen(c, (x) => x.localGet(ARGS));
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      this.dyn.arrOwn(c, (x) => x.localGet(ARGS), (x) => x.i32Const(0), "arg");
      c.localTee(A0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A0);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.strType);
      const helpers = this.ensureHelpers();
      c.call(helpers.stage);
      this.psFd(c, D);
      c.call(helpers.flush);
      this.dyn.boxBool(c, (x) => x.i32Const(1));
      c.return_();
      c.end();
      c.end();
      this.psFence(c, (x) => this.pushStrLitInto(x, "write() on a process stream with other than one string argument is not supported yet"));
    } else {
      this.psFence(c, (x) => this.pushStrLitInto(x, `'${method}' on a process stream is not supported yet`));
    }
    c.refNull(dynT);
    c.return_();
    c.end();
    const fam = delegate === null ? null : delegate(method);
    if (fam !== null) {
      c.localGet(D);
      c.localGet(ARGS);
      c.localGet(2);
      c.call(fam);
    } else if (delegate !== null) {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `'${method}' on a ${this.dyn.handleNoun()} is not supported yet`), null);
      c.refNull(dynT);
    } else {
      c.unreachable();
    }
    this.mb.setBody(idx, [dynRefT], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    composeProcStreamHandle: (typeof processOutputStreamsPart)["composeProcStreamHandle"];
    psIsStream: (typeof processOutputStreamsPart)["psIsStream"];
    psFd: (typeof processOutputStreamsPart)["psFd"];
    psFence: (typeof processOutputStreamsPart)["psFence"];
    psKeyGetFn: (typeof processOutputStreamsPart)["psKeyGetFn"];
    psInFn: (typeof processOutputStreamsPart)["psInFn"];
    psInvokeFn: (typeof processOutputStreamsPart)["psInvokeFn"];
  }
}
