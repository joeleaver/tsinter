/* InspectBuilder part: the error leaf: the stackless `[Name: message]`
 * rendering of a builtin error (error, errorImpl) and of an error held
 * in a dynamic value (dynError).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { ERR_MSG_UNSURE, ERR_OWN_NAME } from "../../../ir/nodes.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { DK, DYN_KIND, DYN_REF } from "../dynb/layout.js";
import { F64, I32, type ValType } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

const OWN_BEYOND = "inspecting an error held in a dynamic value with own properties beyond name, message and code is not supported yet";

export const inspErrorsPart = {
  /* ── errors ───────────────────────────────────────────────────────────
   * The STACKLESS rendering: a compiled module carries no JS stack, so the
   * base is formatError's bracket form — `[Name: message]`, or `[Name]`
   * when the message is empty — which is exactly what Node prints for an
   * error whose `stack` is empty (measured). A stamped `code` slot is the
   * one extra own property, rendered through the frame engine so it breaks
   * and indents like any other object: `[Error: m] { code: 'X' }`.
   * SEMANTICS.md S027 covers the difference from a stack-carrying Node.
   *
   * The NAME comes straight out of the slot, which is sound because only
   * the BUILTIN classes get here — inspect of an error subclass is fenced
   * in the frontend. Node reconstructs a subclass's header from its
   * constructor (`[AppError: m]`, `[MyType [TypeError]: m]`), and this
   * reads the stamped builtin base instead, so unfencing subclasses means
   * porting that rule first. */

  /** GH #137: `%w.insp.dynError(box, recurse, depth)` → an error held in
   * a dynamic value, rendered as Node renders it with an emptied stack
   * (S027): `[Header: message]` through `error()`, over a stand-in error
   * carrying the header improveStack gives (errDyn.head), the `message`
   * member and a string `code`. Node shows an own `name` that is a string
   * inside the header, so only a NON-string `name`, and any member beyond
   * name/message/code, would print as properties: those, an own `stack`
   * (Node prints it as the base), a `cause` or `errors` member (Node's
   * `[cause]` / `[errors]` keys) and an empty header are named fences. */
  dynError(): number {
    const dx = this.deps.errDyn!;
    const dyn = this.deps.dyn();
    return this.cached("dynError", [dyn.dynRef(), F64, F64], [this.deps.strRef()], (idx) => {
      const dynT = dyn.dynT();
      const errT = this.deps.errT();
      const strT = this.deps.strType();
      const c = new Code();
      const D = 0;
      const RECURSE = 1;
      const DEPTH = 2;
      const O = 3;
      const ENTS = 4;
      const V = 5;
      const N = 6;
      const I = 7;
      const P = 8;
      const KS = 9;
      const VAL = 10;
      const H = 11;
      const CODE = 12;
      const ER = 13;
      const fence = (text: string): void => {
        this.deps.fence(c, (x) => this.deps.lit(x, text));
        c.refNull(strT);
        c.return_();
      };
      const keyIs = (name: string): void => {
        c.localGet(KS);
        this.deps.lit(c, name);
        c.call(dx.strEq());
      };
      dyn.objPayload(c, (x) => x.localGet(D));
      c.localSet(O);
      const domex = this.deps.domex;
      if (domex !== undefined) {
        // A DOMException renders from the error itself, through the
        // static renderer's DOMException rules (`[DOMException [Name]:
        // m] { [cause]: … }`): its name and message cannot be written,
        // and its code is a prototype getter Node does not list. Only an
        // own member beyond those (and an emptied stack) is a fence.
        c.localGet(D);
        c.call(dyn.toError());
        c.localTee(ER);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        domex.isDomex(c, ER);
        c.ifVoid();
        c.localGet(D);
        c.i32Const(2);
        c.call(dyn.objWalk());
        c.localSet(ENTS);
        dyn.arrPayload(c, (x) => x.localGet(ENTS));
        c.localSet(V);
        dyn.arrLen(c, (x) => x.localGet(V));
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
        dyn.arrPayload(c, (x) => x);
        c.localSet(P);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.localSet(KS);
        dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
        c.localSet(VAL);
        keyIs("%error");
        keyIs("name");
        c.i32Or();
        keyIs("message");
        c.i32Or();
        keyIs("code");
        c.i32Or();
        keyIs("cause");
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        keyIs("stack");
        c.ifResult(I32);
        c.localGet(VAL);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.ifResult(I32);
        c.localGet(VAL);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, strT);
        c.arrayLen();
        c.i32Eqz();
        c.else_();
        c.i32Const(0);
        c.end();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.ifVoid();
        fence("inspecting a DOMException held in a dynamic value with own properties beyond its name, message, code and cause is not supported yet");
        c.end();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(ER);
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.call(this.error());
        c.return_();
        c.end();
        c.end();
        c.i32Const(0);
        c.localSet(I);
      }
      c.localGet(D);
      c.i32Const(2); // Object.entries mode
      c.call(dyn.objWalk());
      c.localSet(ENTS);
      if (dyn.accessorsLive && this.deps.checked) {
        // A getter that throws ends the walk with its error pending. Node
        // runs none and prints `[Getter]`: an own property this renderer
        // can't write, as below, and no error of the program's, which the
        // check after this call would raise.
        c.localGet(ENTS);
        c.refIsNull();
        c.ifVoid();
        this.deps.clearExc(c);
        fence(OWN_BEYOND);
        c.end();
      }
      dyn.arrPayload(c, (x) => x.localGet(ENTS));
      c.localSet(V);
      dyn.arrLen(c, (x) => x.localGet(V));
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      dyn.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "pair");
      dyn.arrPayload(c, (x) => x);
      c.localSet(P);
      dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(0), "pair");
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, strT);
      c.localSet(KS);
      dyn.arrOwn(c, (x) => x.localGet(P), (x) => x.i32Const(1), "pair");
      c.localSet(VAL);
      const valIsStr = (): void => {
        c.localGet(VAL);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
      };
      keyIs("%error");
      keyIs("message");
      c.i32Or();
      // GH #191, GH #193: the own-name and message markers (err-own.ts)
      keyIs(ERR_OWN_NAME);
      c.i32Or();
      keyIs(ERR_MSG_UNSURE);
      c.i32Or();
      c.ifVoid();
      c.else_();
      keyIs("name");
      c.ifVoid();
      valIsStr();
      c.i32Eqz();
      c.ifVoid();
      fence("inspecting an error held in a dynamic value whose 'name' is not a string is not supported yet");
      c.end();
      c.else_();
      keyIs("code");
      c.ifVoid();
      valIsStr();
      c.i32Eqz();
      c.ifVoid();
      fence("inspecting an error held in a dynamic value whose 'code' is not a string is not supported yet");
      c.end();
      c.localGet(VAL);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, strT);
      c.localSet(CODE);
      c.else_();
      keyIs("stack");
      c.ifVoid();
      // An emptied stack is the form S027 renders; any other is printed.
      valIsStr();
      c.ifResult(I32);
      c.localGet(VAL);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, strT);
      c.arrayLen();
      c.i32Eqz();
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Eqz();
      c.ifVoid();
      fence("inspecting an error held in a dynamic value with its own 'stack' (Node prints the stack) is not supported yet");
      c.end();
      c.else_();
      fence(OWN_BEYOND);
      c.end();
      c.end();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // Beyond the depth budget an error with an extra property collapses
      // to its CONSTRUCTOR's name (Node's getCtxName), whatever its name.
      c.localGet(CODE);
      c.refIsNull();
      c.i32Eqz();
      c.localGet(RECURSE);
      c.localGet(DEPTH);
      c.f64Gt();
      c.i32And();
      c.ifVoid();
      this.deps.lit(c, "[");
      c.localGet(D);
      c.call(dx.ctorName());
      c.call(dx.concat());
      this.deps.lit(c, "]");
      c.call(dx.concat());
      c.return_();
      c.end();
      c.localGet(D);
      // GH #147: a header that prints empty is Node's `[message]`, which
      // errorRaw renders.
      c.call(dx.head());
      c.localSet(H);
      dx.vt(c);
      c.localGet(H);
      c.localGet(O);
      c.call(dyn.errMsgPart());
      c.localGet(CODE);
      c.refNull(-0x13); // errT's encoding slot (GH #146): none
      c.structNew(errT);
      c.localGet(RECURSE);
      c.localGet(DEPTH);
      c.call(this.errorRaw());
      this.mb.setBody(
        idx,
        [dyn.objRef(), dyn.dynRef(), dyn.arrRef(), I32, I32, dyn.arrRef(), this.deps.strRef(), dyn.dynRef(), this.deps.strRef(), this.deps.strRef(), this.errRef()],
        c.bytes(),
      );
    });
  },

  /** `%w.insp.error(e, recurse, depth)` → the error's rendering. GH #147:
   * its header is Node's (improveStack over Error.prototype.toString's
   * name side: deps.errHead), and beyond the depth budget an error with a
   * code names its constructor (deps.errCtor), as Node's getCtxName does. */
  error(): number {
    return this.errorImpl(false);
  },

  /** `%w.insp.errorRaw(e, recurse, depth)` → error()'s rendering with the
   * `name` slot printed as the header as it stands: dynError's stand-in,
   * whose slot already holds the header improveStack gave. */
  errorRaw(): number {
    return this.errorImpl(true);
  },

  errorImpl(raw: boolean): number {
    return this.cached(raw ? "errorRaw" : "error", [this.errRef(), F64, F64], [this.deps.strRef()], (idx) => {
      const errT = this.deps.errT();
      const c = new Code();
      const E = 0;
      const RECURSE = 1;
      const DEPTH = 2;
      const MARK = 3;
      const I = 4;
      const U = 5;
      const M = 6;
      const BASE = 7;
      const CODE = 8;
      // The DOMException view (INC-27 U5), only where one can exist.
      const dx = this.deps.domex;
      const D = 9;
      const HC = 10;
      const HD = dx !== undefined ? 11 : 9;
      // GH #147: a non-DOMException's header (raw: the slot as it stands)
      // and its beyond-depth name (its constructor's).
      const nameOf = (which: "head" | "ctor"): void => {
        c.localGet(E);
        if (raw) {
          c.structGet(errT, this.deps.errName());
        } else {
          c.call(which === "head" ? this.deps.errHead() : this.deps.errCtor());
        }
      };
      c.localGet(E);
      c.structGet(errT, this.deps.errCode());
      c.localSet(CODE);
      if (dx !== undefined) {
        dx.isDomex(c, E);
        c.localTee(D);
        c.ifResult(I32);
        dx.hasCause(c, E);
        c.else_();
        c.i32Const(0);
        c.end();
        c.localSet(HC);
      }
      // GH #193: a typed error a program gave own members through its
      // encoding (a written `code`, `stack`, `cause` or expando —
      // errExtraGlobal says some error has one) renders as that encoding
      // does: its written code shown, the rest stopped by name. A
      // DOMException keeps its own rendering (dynError's arm for it comes
      // back here).
      const delegate = !raw && this.deps.errDyn !== undefined;
      const BX = dx !== undefined ? 12 : 10;
      if (delegate) {
        const dyn = this.deps.dyn();
        c.globalGet(dyn.errExtraGlobal());
        if (dx !== undefined) {
          c.localGet(D);
          c.i32Eqz();
          c.i32And();
        }
        c.ifVoid();
        c.localGet(E);
        c.call(dyn.errBoxOf());
        c.localTee(BX);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(BX);
        c.localGet(RECURSE);
        c.localGet(DEPTH);
        c.call(this.dynError());
        c.return_();
        c.end();
        c.end();
      }
      // Beyond the depth budget an error with extra properties collapses to
      // `[Name]`; one WITHOUT them still prints its full base, because the
      // bracket form IS its stack rather than a property dump (measured
      // against Node with an emptied stack, both ways).
      c.localGet(CODE);
      c.refIsNull();
      c.i32Eqz();
      if (dx !== undefined) {
        // A DOMException's cause is its one extra property.
        c.localGet(HC);
        c.i32Or();
      }
      c.ifVoid();
      c.localGet(RECURSE);
      c.localGet(DEPTH);
      c.f64Gt();
      c.ifVoid();
      c.globalGet(this.len());
      c.localSet(MARK);
      c.i32Const(0x5b); // '['
      c.call(this.ibPutc());
      if (dx !== undefined) {
        // Beyond the depth budget Node names the CONSTRUCTOR, and a
        // DOMException's is "DOMException" whatever its name (measured).
        c.localGet(D);
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "DOMException");
        c.else_();
        nameOf("ctor");
        c.end();
      } else {
        nameOf("ctor");
      }
      c.call(this.ibPuts());
      c.i32Const(0x5d); // ']'
      c.call(this.ibPutc());
      c.localGet(MARK);
      c.call(this.ibTake());
      c.return_();
      c.end();
      c.end();
      // The base. Embedded newlines in the message indent to the CURRENT
      // level, which is formatError's closing replaceAll.
      c.globalGet(this.len());
      c.localSet(MARK);
      c.i32Const(0x5b);
      c.call(this.ibPutc());
      if (dx !== undefined) {
        // Node's header rule for a DOMException (improveStack against the
        // constructor name, measured per branch): see the head helper.
        c.localGet(D);
        c.ifResult(this.deps.strRef());
        c.localGet(E);
        c.structGet(errT, this.deps.errName());
        c.call(dx.head());
        c.else_();
        nameOf("head");
        c.end();
      } else {
        nameOf("head");
      }
      c.localTee(HD);
      c.call(this.ibPuts());
      c.localGet(E);
      c.structGet(errT, this.deps.errMessage());
      c.localSet(M);
      c.localGet(M);
      c.arrayLen();
      c.ifVoid();
      // Error.prototype.toString: an empty header drops the ": " (`[m]`).
      c.localGet(HD);
      c.arrayLen();
      c.ifVoid();
      this.deps.lit(c, ": ");
      c.call(this.ibPuts());
      c.end();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(M);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(M);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localSet(U);
      c.localGet(U);
      c.call(this.ibPutc());
      c.localGet(U);
      c.i32Const(0x0a);
      c.i32Eq();
      c.ifVoid();
      c.globalGet(this.indentGlobal());
      c.call(this.ibSpaces());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.i32Const(0x5d);
      c.call(this.ibPutc());
      c.localGet(MARK);
      c.call(this.ibTake());
      c.localSet(BASE);
      if (dx !== undefined) {
        // `[…] { [cause]: <value> }` — the cause through the dyn walker at
        // the child level, in the same frame engine the code slot uses.
        c.localGet(HC);
        c.ifVoid();
        c.localGet(RECURSE);
        c.f64Const(1);
        c.f64Add();
        c.call(this.begin());
        c.globalGet(this.len());
        c.localSet(MARK);
        this.deps.lit(c, "[cause]: ");
        c.call(this.ibPuts());
        dx.cause(c, E);
        c.localGet(RECURSE);
        c.f64Const(1);
        c.f64Add();
        c.localGet(DEPTH);
        c.call(this.dyn());
        c.localTee(M);
        c.refIsNull();
        c.ifVoid();
        dx.pending(c);
        c.end();
        c.localGet(M);
        c.call(this.ibPuts());
        c.localGet(MARK);
        c.call(this.ibTake());
        c.i32Const(0);
        c.call(this.entry());
        c.localGet(BASE);
        this.deps.lit(c, "{");
        this.deps.lit(c, "}");
        c.localGet(RECURSE);
        c.f64Const(1);
        c.f64Add();
        c.i32Const(0);
        c.i32Const(0);
        c.call(this.end());
        c.return_();
        c.end();
      }
      c.localGet(CODE);
      c.refIsNull();
      c.ifVoid();
      c.localGet(BASE);
      c.return_();
      c.end();
      // `{ code: 'X' }` through the engine, so it breaks like any object.
      c.localGet(RECURSE);
      c.f64Const(1);
      c.f64Add();
      c.call(this.begin());
      c.globalGet(this.len());
      c.localSet(MARK);
      this.deps.lit(c, "code: ");
      c.call(this.ibPuts());
      c.localGet(CODE);
      c.i32Const(0);
      c.localGet(CODE);
      c.arrayLen();
      c.call(this.quoteInto());
      c.localGet(MARK);
      c.call(this.ibTake());
      c.i32Const(0);
      c.call(this.entry());
      if (this.deps.syscall !== undefined) {
        this.deps.syscall(c, E);
        c.localTee(CODE);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.globalGet(this.len());
        c.localSet(MARK);
        this.deps.lit(c, "syscall: ");
        c.call(this.ibPuts());
        c.localGet(CODE);
        c.i32Const(0);
        c.localGet(CODE);
        c.arrayLen();
        c.call(this.quoteInto());
        c.localGet(MARK);
        c.call(this.ibTake());
        c.i32Const(0);
        c.call(this.entry());
        c.end();
      }
      c.localGet(BASE);
      this.deps.lit(c, "{");
      this.deps.lit(c, "}");
      c.localGet(RECURSE);
      c.f64Const(1);
      c.f64Add();
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.end());
      this.mb.setBody(
        idx,
        [
          ...(dx !== undefined
            ? [I32, I32, I32, this.deps.strRef(), this.deps.strRef(), this.deps.strRef(), I32, I32, this.deps.strRef()]
            : [I32, I32, I32, this.deps.strRef(), this.deps.strRef(), this.deps.strRef(), this.deps.strRef()]),
          ...(delegate ? [this.deps.dyn().dynRef()] : []),
        ],
        c.bytes(),
      );
    });
  },

  errRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    dynError: (typeof inspErrorsPart)["dynError"];
    error: (typeof inspErrorsPart)["error"];
    errorRaw: (typeof inspErrorsPart)["errorRaw"];
    errorImpl: (typeof inspErrorsPart)["errorImpl"];
    errRef: (typeof inspErrorsPart)["errRef"];
  }
}
