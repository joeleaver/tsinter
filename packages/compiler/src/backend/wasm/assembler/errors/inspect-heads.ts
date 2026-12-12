/* Assembler part: GH #137, an error's printed header. Its class name,
 * the header util.inspect prints, Node's improveStack over it, and the
 * live toString text; and a builtin error class's interval global.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { CI_PRE } from "../../classes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { ERR_NAME } from "../consts/layout.js";
import { RUNTIME_PLAIN_ERROR_TAGS, FOREIGN_ERROR_TAG } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsInspectHeadsPart = {
  /** GH #137: `(err) -> str | null` — the JS name of the class an error was
   * built from (what Node's inspect calls its constructor): the builtin, a
   * plain Error's built class (its class tag, GH #141: one of the runtime's
   * five, else Error), a user class's NamedEvaluation name. NULL where this
   * tier cannot say (a class with a static `name`, a DOMException, an error
   * rebuilt from a foreign name, an error outside the program's class
   * graph). */
  errClassNameHelper(): number {
    if (this.errClassNameFn !== null) return this.errClassNameFn;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [this.strRef]), "%w.err.className");
    this.errClassNameFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    const pre = this.wlocal(w, I32);
    c.localGet(0);
    c.structGet(exc.errT, 0);
    c.structGet(this.classes.ci(), CI_PRE);
    c.localSet(pre);
    for (const meta of this.classes.errorClasses()) {
      const rt = RUNTIME_ERROR_CLASSES.get(meta.def.name);
      const jsName = rt !== undefined ? rt.lib : meta.def.jsName;
      if (jsName === undefined || meta.def.staticNameOrLength === true || jsName === "DOMException") continue;
      c.localGet(pre);
      c.i32Const(meta.pre);
      c.i32Eq();
      c.ifVoid();
      if (meta.def.name === "%Error") {
        // GH #141: the class tag the runtime built it under.
        for (const nm of RUNTIME_PLAIN_ERROR_TAGS) {
          this.emitErrHasTag(c, 0, nm);
          c.ifVoid();
          this.pushStrLitInto(c, nm);
          c.return_();
          c.end();
        }
        this.emitErrHasTag(c, 0, FOREIGN_ERROR_TAG);
        c.ifVoid();
        c.refNull(this.strType);
        c.return_();
        c.end();
        this.pushStrLitInto(c, "Error");
      } else {
        this.pushStrLitInto(c, jsName);
      }
      c.return_();
      c.end();
    }
    c.refNull(this.strType);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** GH #137: `(box) -> str` — the class name of an error held in a
   * dynamic value (errClassNameHelper), a named fence where it has none. */
  errDynCtorNameHelper(): number {
    if (this.errDynCtorNameFn !== null) return this.errDynCtorNameFn;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [this.strRef]), "%w.err.dynClassName");
    this.errDynCtorNameFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    const er = this.wlocal(w, { kind: "ref", nullable: true, typeIndex: this.exc().errT });
    const nm = this.wlocal(w, this.strRef);
    c.localGet(0);
    c.call(this.dyn.toError());
    c.localTee(er);
    c.refIsNull();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "inspecting an error held in a dynamic value whose class this tier cannot name is not supported yet"), null);
    c.end();
    c.localGet(er);
    c.call(this.errClassNameHelper());
    c.localTee(nm);
    c.refIsNull();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "inspecting an error held in a dynamic value whose class this tier cannot name (a DOMException, a class with a static 'name') is not supported yet"), null);
    c.end();
    c.localGet(nm);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** GH #137: `(box) -> str` — the header util.inspect prints for an error
   * held in a dynamic value, before `: message`: Error.prototype.toString's
   * name side, rewritten by Node's improveStack (lib/internal/util/
   * inspect.js) when the `name` ends in "Error" and differs from the
   * constructor's: the constructor alone when it contains the name
   * (`class AppError extends Error {}` → `AppError`), else
   * `Constructor [name]` (`TypeError [MyError]`). A constructor this tier
   * cannot name is a named fence (errImproveHeadHelper, shared with the
   * typed path, GH #147). */
  errInspectHeadHelper(): number {
    if (this.errInspectHeadFn !== null) return this.errInspectHeadFn;
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], [this.strRef]), "%w.err.inspectHead");
    this.errInspectHeadFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    const hs = this.wlocal(w, this.strRef);
    const fname = this.wlocal(w, this.strRef);
    const m = this.wlocal(w, dynRef);
    this.dyn.objPayload(c, (x) => x.localGet(0));
    c.call(this.dyn.errNamePart());
    c.localSet(hs);
    // formatError's own `name`: String(err.name), "Error" when nullish.
    this.dyn.objPayload(c, (x) => x.localGet(0));
    this.pushStrLitInto(c, "name");
    c.call(this.dyn.objGet());
    c.localTee(m);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.localGet(m);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NULL);
    c.i32Eq();
    c.i32Or();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "Error");
    c.else_();
    c.localGet(hs);
    c.end();
    c.localSet(fname);
    c.localGet(0);
    c.call(this.dyn.toError());
    c.localGet(hs);
    c.localGet(fname);
    c.call(this.errImproveHeadHelper("dyn"));
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** GH #137, #147: `(err | null, header, name) -> str` — Node's
   * improveStack (lib/internal/util/inspect.js) over an error's printed
   * header (Error.prototype.toString's name side) and its `name`: when
   * the header IS the name (stack.startsWith(name)) and the name ends in
   * "Error" and differs from the constructor's, the constructor alone
   * when it contains the name (`class AppError extends Error {}` →
   * `AppError`), else `Constructor [name]` (`TypeError [MyError]`). Where
   * the rule fires and this tier cannot name the constructor (no error,
   * errClassNameHelper's null), a named fence; `where` picks its words
   * (an error held in a dynamic value, or a typed one). */
  errImproveHeadHelper(where: "dyn" | "typed"): number {
    const hit = this.errImproveHeadFns.get(where);
    if (hit !== undefined) return hit;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef, this.strRef, this.strRef], [this.strRef]), `%w.err.improveHead:${where}`);
    this.errImproveHeadFns.set(where, idx);
    const w = this.newWalker(3);
    const c = w.c;
    const ER = 0;
    const HS = 1;
    const FNAME = 2;
    const ctor = this.wlocal(w, this.strRef);
    const fence = (text: string): void => {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text), null);
      c.refNull(this.strType);
      c.return_();
    };
    // The rewrite applies only when the printed header IS that name
    // (stack.startsWith(name)) and the name ends in "Error".
    c.localGet(HS);
    c.localGet(FNAME);
    c.call(this.strEqHelper());
    c.localGet(FNAME);
    this.pushStrLitInto(c, "Error");
    c.call(this.strs.endsWith());
    c.i32And();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(HS);
    c.return_();
    c.end();
    c.localGet(ER);
    c.refIsNull();
    c.ifVoid();
    fence("inspecting an error held in a dynamic value whose class this tier cannot name is not supported yet");
    c.end();
    c.localGet(ER);
    c.call(this.errClassNameHelper());
    c.localTee(ctor);
    c.refIsNull();
    c.ifVoid();
    fence(
      where === "dyn"
        ? "inspecting an error held in a dynamic value whose class this tier cannot name (a DOMException, a class with a static 'name') is not supported yet"
        : "inspecting an error renamed to a name ending in 'Error' whose class this tier cannot name (one rebuilt from a host's or the embedded engine's name and message, a class with a static 'name') is not supported yet",
    );
    c.end();
    c.localGet(ctor);
    c.localGet(FNAME);
    c.call(this.strEqHelper());
    c.ifVoid();
    c.localGet(HS);
    c.return_();
    c.end();
    c.localGet(ctor);
    c.localGet(FNAME);
    c.f64Const(0);
    c.call(this.strs.indexOf());
    c.f64Const(-1);
    c.f64Ne();
    c.ifResult(this.strRef);
    c.localGet(ctor);
    c.else_();
    c.localGet(ctor);
    this.pushStrLitInto(c, " [");
    c.call(this.concatHelper());
    c.localGet(FNAME);
    c.call(this.concatHelper());
    this.pushStrLitInto(c, "]");
    c.call(this.concatHelper());
    c.end();
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** GH #147: `(err) -> str` — the header util.inspect prints for an error
   * before `: message` (inspb/errors.ts error()): its `name` slot, which is
   * Error.prototype.toString's name side for a string name ("" prints
   * `[message]`), under Node's improveStack rule (errImproveHeadHelper). */
  errTypedHeadHelper(): number {
    if (this.errTypedHeadFn !== null) return this.errTypedHeadFn;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [this.strRef]), "%w.err.typedHead");
    this.errTypedHeadFn = idx;
    const c = new Code();
    c.localGet(0);
    c.localGet(0);
    c.structGet(this.exc().errT, ERR_NAME);
    c.localGet(0);
    c.structGet(this.exc().errT, ERR_NAME);
    c.call(this.errImproveHeadHelper("typed"));
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** GH #147: `(err) -> str` — the constructor's name Node prints for an
   * error with extra properties beyond the depth budget (getCtxName:
   * `[TypeError]` for a renamed TypeError with a code), a named fence
   * where this tier cannot name the class. */
  errTypedCtorHelper(): number {
    if (this.errTypedCtorFn !== null) return this.errTypedCtorFn;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [this.strRef]), "%w.err.typedCtor");
    this.errTypedCtorFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    const nm = this.wlocal(w, this.strRef);
    c.localGet(0);
    c.call(this.errClassNameHelper());
    c.localTee(nm);
    c.refIsNull();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "inspecting an error with a code beyond the depth limit whose class this tier cannot name (one rebuilt from a host's or the embedded engine's name and message, a class with a static 'name') is not supported yet"), null);
    c.end();
    c.localGet(nm);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** GH #137: an error's text where it may also live as a dynamic value.
   * Its `name` and `message` slots are current (dyn.errWriteThrough), so
   * the slots answer — unless its encoding was given an own `toString`
   * (dyn.errExtraGlobal says whether any encoding was given a member
   * beyond the two; until then nothing is looked up). Then String(e) of
   * the catch binding (`caught`) converts through it (GH #134's protocol;
   * it may throw), and a typed String(e) / e.toString() (`typed`, sites
   * that do not throw) is a named fence. */
  errToStrLiveHelper(mode: "caught" | "typed"): number {
    const hit = this.errToStrLiveFns.get(mode);
    if (hit !== undefined) return hit;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [this.strRef]), `%w.err.toStrLive:${mode}`);
    this.errToStrLiveFns.set(mode, idx);
    const w = this.newWalker(1);
    const c = w.c;
    const b = this.wlocal(w, dynRef);
    c.globalGet(this.dyn.errExtraGlobal());
    c.ifVoid();
    c.localGet(0);
    c.call(this.dyn.errBoxOf());
    c.localTee(b);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.dyn.objPayload(c, (x) => x.localGet(b));
    this.pushStrLitInto(c, "toString");
    c.call(this.accessorsLive || this.objCreateLive ? this.dyn.memberLookup() : this.dyn.objGet());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    if (mode === "caught") {
      c.localGet(b);
      c.call(this.dyn.toStrUser());
      c.return_();
    } else {
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "converting a typed error whose dynamic value has its own 'toString' is not supported yet"), null);
      c.refNull(this.strType);
      c.return_();
    }
    c.end();
    c.end();
    c.end();
    c.localGet(0);
    c.call(this.errToStrHelper());
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** A builtin error class's interval global — errT's `vt` operand. */
  pushErrVt(className: string): void {
    this.fn.code.globalGet(this.classes.vtGlobal(className));
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    errClassNameHelper: (typeof errorsInspectHeadsPart)["errClassNameHelper"];
    errDynCtorNameHelper: (typeof errorsInspectHeadsPart)["errDynCtorNameHelper"];
    errInspectHeadHelper: (typeof errorsInspectHeadsPart)["errInspectHeadHelper"];
    errImproveHeadHelper: (typeof errorsInspectHeadsPart)["errImproveHeadHelper"];
    errTypedHeadHelper: (typeof errorsInspectHeadsPart)["errTypedHeadHelper"];
    errTypedCtorHelper: (typeof errorsInspectHeadsPart)["errTypedCtorHelper"];
    errToStrLiveHelper: (typeof errorsInspectHeadsPart)["errToStrLiveHelper"];
    pushErrVt: (typeof errorsInspectHeadsPart)["pushErrVt"];
  }
}
