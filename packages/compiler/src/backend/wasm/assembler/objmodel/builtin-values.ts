/* Assembler part: the standard library taken as values. Error, Object
 * and globalThis (units U3 + U4), the Function constructor (S132),
 * and String / Number / Boolean's call glue.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { A_C, A_E, A_W, HAS_CONF, HAS_ENUM, HAS_GET, HAS_VALUE, HAS_WRITABLE } from "../../om/layout.js";
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import { OBJECT_STATICS } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const objmodelBuiltinValuesPart = {
  /** Units U3 + U4: the standard library's Error, Object and globalThis
   * taken as values — one interned dynamic value each.
   *  - Error: a FUNC whose call and construct build an Error (message
   *    only), with Node's own statics: captureStackTrace (defines a
   *    non-enumerable `stack`, SEMANTICS.md S114's U3+U4 amendment),
   *    prepareStackTrace (undefined), isError, stackTraceLimit (10).
   *  - Object: a FUNC answering its object argument or a fresh object,
   *    whose `prototype` is the Object.prototype stand-in.
   *  - globalThis: an object holding what the program puts on it; every
   *    global the standard library declares is a hidden accessor that
   *    stops by name when read through this value. */
  builtinValueHelper(name: string, globals: string[]): number {
    const hit = this.builtinValueFns.get(name);
    if (hit !== undefined) return hit;
    const dyn = this.dyn;
    const om = dyn.om;
    const dynT = dyn.dynT();
    const g = this.mb.addGlobal(dyn.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(dynT);
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [dyn.dynRef()]), `%w.om.builtin:${name}`);
    this.builtinValueFns.set(name, idx);
    const marker = (x: Code): void => { x.structNew(this.fnEvalClosMarkerType()); };
    const undef = (x: Code): void => { x.globalGet(dyn.undefinedGlobal()); };
    const define = (c: Code, key: string, value: (x: Code) => void, mask: number): void => {
      c.globalGet(g);
      this.pushStrLitInto(c, key);
      value(c);
      undef(c);
      undef(c);
      c.i32Const(mask);
      c.call(om.defineOn());
      c.drop();
    };
    const DATA = HAS_VALUE | HAS_WRITABLE | HAS_ENUM | HAS_CONF;
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    if (name === "Error") {
      const errThunk = this.omThunk("ErrorCtor", [this.strRef], (x) => {
        const M = 2;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(this.strRef);
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.structGet(dynT, DYN_KIND);
        x.i32Const(DK.UNDEF);
        x.i32Eq();
        x.ifResult(this.strRef);
        this.pushStrLitInto(x, "");
        x.else_();
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.call(dyn.toStrUser());
        x.end();
        x.else_();
        this.pushStrLitInto(x, "");
        x.end();
        x.localSet(M);
        x.globalGet(this.exc().kindG);
        x.ifVoid();
        x.refNull(dynT);
        x.return_();
        x.end();
        dyn.arrLen(x, (y) => y.localGet(1));
        x.i32Const(1);
        x.i32GtU();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "the Error constructor read as a dynamic value with an options argument is not supported yet"), null);
        x.end();
        x.globalGet(this.classes.vtGlobal("%Error"));
        this.pushStrLitInto(x, "Error");
        x.localGet(M);
        x.refNull(this.strType);
        x.refNull(EQ_HEAP);
        x.structNew(this.exc().errT);
        x.call(dyn.fromError());
      });
      // the Error value's own prepareStackTrace, to tell a program's
      // replacement apart
      const prepG = this.mb.addGlobal(dyn.dynRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(dynT);
      });
      const capThunk = this.omThunk("captureStackTrace", [dyn.dynRef(), I32, this.strRef, this.strRef, dyn.dynRef()], (x) => {
        const T = 2;
        const K = 3;
        const N = 4;
        const M = 5;
        const V = 6;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(dyn.dynRef());
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.else_();
        undef(x);
        x.end();
        x.localTee(T);
        x.structGet(dynT, DYN_KIND);
        x.localSet(K);
        // a primitive: V8's TypeError
        x.i32Const(0);
        for (const k of [DK.NULL, DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.BIGINT]) {
          x.localGet(K);
          x.i32Const(k);
          x.i32Eq();
          x.i32Or();
        }
        x.ifVoid();
        this.emitSetCellError(x, "%TypeError", "TypeError", (y) => this.pushStrLitInto(y, "invalid_argument"), null);
        x.refNull(dynT);
        x.return_();
        x.end();
        // any other object but a plain object or a function (an array, a
        // typed array, a promise): Node gives it a stack too — stopped by
        // name here (no own-property table to hold it)
        x.localGet(K);
        x.i32Const(DK.OBJ);
        x.i32Ne();
        x.localGet(K);
        x.i32Const(DK.FUNC);
        x.i32Ne();
        x.i32And();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace on an array, typed array or other non-plain object held in a dynamic value is not supported yet"), null);
        x.end();
        // A program's own Error.prepareStackTrace would format this
        // stack: that stops by name (SEMANTICS.md S114).
        x.globalGet(g);
        this.pushStrLitInto(x, "prepareStackTrace");
        x.i32Const(0);
        x.call(dyn.keyGet());
        x.localTee(V);
        x.refIsNull();
        x.ifVoid();
        x.refNull(dynT);
        x.return_();
        x.end();
        x.localGet(V);
        x.structGet(dynT, DYN_KIND);
        x.i32Const(DK.UNDEF);
        x.i32Ne();
        x.localGet(V);
        x.globalGet(prepG);
        x.refEq();
        x.i32Eqz();
        x.i32And();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace after the program set its own Error.prepareStackTrace is not supported yet"), null);
        x.end();
        // The header V8 writes (ErrorUtils::ToString): `name` (undefined
        // is "Error") and `message` (undefined is ""), joined by ": "
        // when both are non-empty. An error answers its own toString.
        // An error target: Node rewrites its `stack`, which an error held
        // in a dynamic value does not carry here (redefining it is the
        // mirror's own stop) — stopped by name.
        x.localGet(T);
        x.call(dyn.isError());
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Error.captureStackTrace on an error held in a dynamic value (Node rewrites its stack) is not supported yet"), null);
        x.end();
        x.localGet(T);
        x.call(dyn.isError());
        x.ifVoid();
        x.localGet(T);
        x.call(dyn.toStr());
        x.localSet(N);
        x.else_();
        const member = (key: string, dflt: string, into: number): void => {
          x.localGet(T);
          this.pushStrLitInto(x, key);
          x.i32Const(0);
          x.call(dyn.keyGet());
          x.localTee(V);
          x.refIsNull();
          x.ifVoid();
          x.refNull(dynT);
          x.return_();
          x.end();
          x.localGet(V);
          x.structGet(dynT, DYN_KIND);
          x.i32Const(DK.UNDEF);
          x.i32Eq();
          x.ifResult(this.strRef);
          this.pushStrLitInto(x, dflt);
          x.else_();
          x.localGet(V);
          x.call(dyn.toStrUser());
          x.end();
          x.localSet(into);
          x.globalGet(this.exc().kindG);
          x.ifVoid();
          x.refNull(dynT);
          x.return_();
          x.end();
        };
        member("name", "Error", N);
        member("message", "", M);
        x.localGet(N);
        emitFlatCast(x, this.strType);
        x.arrayLen();
        x.i32Eqz();
        x.ifVoid();
        x.localGet(M);
        x.localSet(N);
        x.else_();
        x.localGet(M);
        emitFlatCast(x, this.strType);
        x.arrayLen();
        x.ifVoid();
        x.localGet(N);
        this.pushStrLitInto(x, ": ");
        x.call(this.concatHelper());
        x.localGet(M);
        x.call(this.concatHelper());
        x.localSet(N);
        x.end();
        x.end();
        x.end();
        x.localGet(T);
        this.pushStrLitInto(x, "stack");
        dyn.boxStr(x, (y) => {
          y.localGet(N);
        });
        undef(x);
        undef(x);
        x.i32Const(DATA | A_W | A_C);
        x.call(om.defineOn());
        x.drop();
        undef(x);
      });
      const isErrThunk = this.omThunk("isError", [], (x) => {
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(I32);
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.call(dyn.isError());
        x.else_();
        x.i32Const(0);
        x.end();
        x.ifResult(dyn.dynRef());
        x.globalGet(dyn.boolGlobal(true));
        x.else_();
        x.globalGet(dyn.boolGlobal(false));
        x.end();
      });
      dyn.boxFn(c, marker, (x) => x.refFunc(errThunk), -6, (x) => this.pushStrLitInto(x, "Error"), 1, undefined, (x) => x.i32Const(2));
      c.globalSet(g);
      define(c, "captureStackTrace", (x) => dyn.boxFn(x, marker, (y) => y.refFunc(capThunk), -9, (y) => this.pushStrLitInto(y, "captureStackTrace"), 2, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      const prepThunk = this.omThunk("prepareStackTrace", [], (x) => {
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "calling Error.prepareStackTrace is not supported yet"), null);
        x.refNull(dynT);
      });
      define(c, "prepareStackTrace", (x) => {
        dyn.boxFn(x, marker, (y) => y.refFunc(prepThunk), -9, (y) => this.pushStrLitInto(y, "ErrorPrepareStackTrace"), 2, undefined, (y) => y.i32Const(2));
        x.globalSet(prepG);
        x.globalGet(prepG);
      }, DATA | A_W | A_C);
      define(c, "isError", (x) => dyn.boxFn(x, marker, (y) => y.refFunc(isErrThunk), -9, (y) => this.pushStrLitInto(y, "isError"), 1, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      define(c, "stackTraceLimit", (x) => dyn.boxNum(x, (y) => y.f64Const(10)), DATA | A_W | A_E | A_C);
      // (no own `prototype` entry: its read stops by name, om.fnPrototype)
    } else if (name === "Object") {
      const objThunk = this.omThunk("ObjectCtor", [dyn.dynRef(), I32], (x) => {
        const A = 2;
        const K = 3;
        dyn.arrLen(x, (y) => y.localGet(1));
        x.ifResult(dyn.dynRef());
        dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
        x.else_();
        undef(x);
        x.end();
        x.localTee(A);
        x.structGet(dynT, DYN_KIND);
        x.localTee(K);
        x.i32Const(DK.OBJ);
        x.i32Eq();
        x.localGet(K);
        x.i32Const(DK.ARR);
        x.i32Eq();
        x.i32Or();
        x.localGet(K);
        x.i32Const(DK.FUNC);
        x.i32Eq();
        x.i32Or();
        x.ifResult(dyn.dynRef());
        x.localGet(A);
        x.else_();
        x.localGet(K);
        x.i32Const(DK.UNDEF);
        x.i32Eq();
        x.localGet(K);
        x.i32Const(DK.NULL);
        x.i32Eq();
        x.i32Or();
        x.i32Eqz();
        x.ifVoid();
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "Object(primitive) through the Object constructor read as a dynamic value is not supported yet"), null);
        x.end();
        dyn.boxObj(x, (y) => dyn.pushNewObj(y, false));
        x.end();
      });
      dyn.boxFn(c, marker, (x) => x.refFunc(objThunk), -7, (x) => this.pushStrLitInto(x, "Object"), 1, undefined, (x) => x.i32Const(2));
      c.globalSet(g);
      define(c, "prototype", (x) => x.call(om.objectProto()), HAS_VALUE | HAS_WRITABLE | HAS_ENUM | HAS_CONF);
      // Object's statics read through the value (`const O = Object;
      // O.keys(o)`): the static spelling lowers them; through the value
      // each is a non-enumerable function (typeof "function", its own
      // name) whose CALL stops by name.
      for (const st of OBJECT_STATICS) {
        const th = this.omThunk(`ObjectStatic:${st}`, [], (x) => {
          this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, `Object.${st} called through the Object constructor held as a dynamic value is not supported yet (call Object.${st} directly)`), null);
          x.refNull(dynT);
        });
        define(c, st, (x) => dyn.boxFn(x, marker, (y) => y.refFunc(th), -9, (y) => this.pushStrLitInto(y, st), 1, undefined, (y) => y.i32Const(2)), DATA | A_W | A_C);
      }
    } else {
      const fenceThunk = this.omThunk("globalFence", [], (x) => {
        this.emitFenceFatal(x, (y) => this.pushStrLitInto(y, "reading a standard global through globalThis as a dynamic value is not supported yet"), null);
        x.refNull(dynT);
      });
      dyn.boxObj(c, (x) => dyn.pushNewObj(x, false));
      c.globalSet(g);
      c.globalGet(g);
      c.globalSet(dyn.globalBoxG());
      const getterBox = (x: Code): void => dyn.boxFn(x, marker, (y) => y.refFunc(fenceThunk), -9, (y) => y.refNull(this.strType), 0, undefined, (y) => y.i32Const(2));
      for (const gname of globals) {
        if (gname === "console") {
          this.consoleSwap.defineOnBox(c, g, getterBox);
          continue;
        }
        c.globalGet(g);
        this.pushStrLitInto(c, gname);
        undef(c);
        getterBox(c);
        undef(c);
        c.i32Const(HAS_GET | HAS_ENUM | HAS_CONF | A_C);
        c.call(om.defineOn());
        c.drop();
      }
    }
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** SEMANTICS.md S132: the `Function` constructor as a value — one FUNC
   * box whose call (or construct) converts its arguments to strings and
   * throws Node's --disallow-code-generation-from-strings EvalError. */
  codegenFnHelper(): number {
    if (this.codegenFnFunc !== null) return this.codegenFnFunc;
    const g = this.mb.addGlobal(this.dyn.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dyn.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dyn.dynRef()]), "%w.om.codegenFn");
    this.codegenFnFunc = idx;
    const thunk = this.mb.declareFunc(this.dyn.thunkSig(), "%w.om.codegenThunk");
    {
      const c = new Code();
      const I = 2;
      const vec = this.dyn.arrRef();
      void vec;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      this.dyn.arrLen(c, (x) => x.localGet(1));
      c.i32GeS();
      c.brIf(1);
      this.dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(this.dyn.toStrUser());
      c.drop();
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.refNull(this.dyn.dynT());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.emitSetCellError(c, "%Error", "EvalError", (x) => this.pushStrLitInto(x, "Code generation from strings disallowed for this context"), null);
      c.refNull(this.dyn.dynT());
      this.mb.setBody(thunk, [I32], c.bytes());
    }
    this.mb.declareFuncRef(thunk);
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.dyn.boxFn(
      c,
      (x) => x.structNew(this.fnEvalClosMarkerType()),
      (x) => x.refFunc(thunk),
      -4,
      (x) => this.pushStrLitInto(x, "Function"),
      1,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The call glue of String / Number / Boolean as function values: JS
   * argument count decides (`String()` is "", `Number()` 0, `Boolean()`
   * false); otherwise the conversion of the first argument — String(v)
   * (dyn.toStrUser: the string hint, a symbol's description), Number(v)
   * (ToNumber, where a BigInt converts as the Number function converts
   * it), Boolean(v) (ToBoolean). Extra arguments are ignored, as in JS. A
   * throw inside leaves the cell pending and answers null (callFn's
   * contract). */
  convThunk(name: "String" | "Number" | "Boolean"): number {
    const hit = this.convThunks.get(name);
    if (hit !== undefined) return hit;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const thunk = this.mb.declareFunc(dyn.thunkSig(), `%w.dyn.conv:${name}`);
    this.convThunks.set(name, thunk);
    const c = new Code();
    const A = 2; // the first argument (dyn)
    const S = 3; // String's answer
    const N = 4; // Number's answer
    const pending = (): void => {
      c.globalGet(this.exc().kindG);
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
    };
    dyn.arrLen(c, (x) => x.localGet(1));
    c.i32Eqz();
    c.ifVoid();
    if (name === "String") dyn.boxStr(c, (x) => this.pushStrLitInto(x, ""));
    else if (name === "Number") dyn.boxNum(c, (x) => x.f64Const(0));
    else dyn.boxBool(c, (x) => x.i32Const(0));
    c.return_();
    c.end();
    dyn.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
    c.localSet(A);
    if (name === "String") {
      // String(v) itself: a symbol is its descriptive text (GH #600).
      c.localGet(A);
      c.call(dyn.stringCall());
      c.localSet(S);
      pending();
      dyn.boxStr(c, (x) => x.localGet(S));
    } else if (name === "Number") {
      if (this.bigModule) {
        // Number(5n) is 5: the Number FUNCTION converts a BigInt (only
        // ToNumber itself — unary +, arithmetic — throws).
        c.localGet(A);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.BIGINT);
        c.i32Eq();
        c.ifVoid();
        dyn.boxNum(c, (x) => {
          x.localGet(A);
          x.structGet(dynT, DYN_REF);
          x.refCast(this.big.bigType);
          x.call(this.big.toF64());
        });
        c.return_();
        c.end();
      }
      c.localGet(A);
      c.call(this.dynToNumberFn());
      c.localSet(N);
      pending();
      dyn.boxNum(c, (x) => x.localGet(N));
    } else {
      dyn.boxBool(c, (x) => {
        x.localGet(A);
        x.call(dyn.truthy());
      });
    }
    this.mb.setBody(thunk, [dyn.dynRef(), this.strRef, F64], c.bytes());
    this.mb.declareFuncRef(thunk);
    return thunk;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    builtinValueHelper: (typeof objmodelBuiltinValuesPart)["builtinValueHelper"];
    codegenFnHelper: (typeof objmodelBuiltinValuesPart)["codegenFnHelper"];
    convThunk: (typeof objmodelBuiltinValuesPart)["convThunk"];
  }
}
