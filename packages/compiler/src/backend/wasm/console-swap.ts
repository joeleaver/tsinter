/* A console the program puts on globalThis (SEMANTICS.md S155).
 *
 * In Node `console` is a writable, configurable data property of the
 * global object, and `console.log(...)` reads it at every call. Here the
 * global object exists only as the globalThis box
 * (assembler/objmodel/builtin-values.ts builtinValueHelper), built when a program takes `globalThis` as a value.
 * Its `console` starts as a hidden accessor whose getter stops by name (the
 * builtin console is not a value here). While it is that accessor it
 * stands for Node's data property {value: console, writable: true,
 * enumerable, configurable} (the last two the accessor's own): its setter
 * replaces the value, the way Node's assignment does, and
 * Object.defineProperty / defineProperties go through `define` (defineFn),
 * which applies the descriptor over that data property as Node does. A
 * delete removes the entry, as Node's does.
 *
 * The front end (frontend/lowering/console-swap.ts) lowers each console
 * call of such a program to a check of that entry before the arguments
 * run: while it is still the hidden accessor the builtin call runs (in
 * library mode, which has no console, that stops by name); otherwise the
 * program's console is read, its member read, the arguments evaluated, and
 * the member called with `this` the console, as Node does. The libCalls:
 *
 *  - console.swapped() → bool: the box exists and its `console` entry is
 *    not the hidden accessor (absent counts: the read then throws);
 *  - console.receiver() → the program's console (its getter runs if it
 *    defined one); Node's ReferenceError when the entry was deleted;
 *  - console.call(recv, fn, spelling, ...args) → the member's result:
 *    the call, with Node's "<spelling> is not a function" for a member
 *    that is not callable;
 *  - console.builtin(swapped, call): the builtin call unless swapped;
 *  - console.stop(text): a run-time fence with the front end's text;
 *  - console.voidResult(value, text): that fence unless `value` (a
 *    member's result, read where its type is void) is undefined. */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_REF, ENTRY_VALUE } from "./dynb/layout.js";
import { Code } from "./code.js";
import { A_C, A_E, A_W, F_HID, F_NC, HAS_CONF, HAS_ENUM, HAS_GET, HAS_SET, HAS_VALUE, HAS_WRITABLE } from "./om/layout.js";
import type { IrExpr } from "../../ir/nodes.js";
import type { SrcLoc } from "../../ir/nodes.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";

/** The stop a library-mode console call reaches before the program put its
 * own console on globalThis (S155; SC4026's wording). */
export const LIBRARY_CONSOLE_STOP =
  "the console is not available in library mode: a library module writes through its host's imports (a log import, or a console object the program puts on globalThis before its first console call) (SEMANTICS.md S155)";

/** What the emitter lends this module. */
export interface ConsoleSwapDeps {
  dyn: DynBuilder;
  mb: ModuleBuilder;
  /** The function being emitted's code. */
  code(): Code;
  walkExpr(e: IrExpr): void;
  /** Open / close an `if` in the function being emitted, counted in its
   * nesting depth: an exception unwinding from an expression walked
   * inside (emitUnwind) branches by that depth to the innermost try. */
  openIf(): void;
  close(): void;
  emitPendingCheck(): void;
  emitFenceFatal(c: Code, pushMessage: (c: Code) => void): void;
  emitFenceFatalLit(message: string): void;
  emitSetCellErrorLit(className: string, name: string, message: string): void;
  pushStrLitInto(c: Code, value: string): void;
  /** A boxed-closure thunk built from `body` (assembler/objmodel/lib-call.ts omThunk). */
  thunk(name: string, locals: ValType[], body: (c: Code) => void): number;
  /** A FUNC box over a thunk (the getter and setter of an accessor). */
  boxThunk(c: Code, thunk: number): void;
  acquireScratch(t: ValType): number;
  releaseScratch(t: ValType, index: number): void;
  /** Library mode: no stdout, no stderr. */
  library: boolean;
  refuse(kind: string, loc: SrcLoc): void;
}

export class ConsoleSwap {
  private getterGl: number | null = null;
  private swappedFn: number | null = null;
  private defineFnIdx: number | null = null;

  constructor(private readonly d: ConsoleSwapDeps) {}

  /** The hidden accessor's getter box (null until the box is built). */
  private getterG(): number {
    const dyn = this.d.dyn;
    this.getterGl ??= this.d.mb.addGlobal(dyn.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(dyn.dynT());
    });
    return this.getterGl;
  }

  /** builtinValueHelper's `console`: with the box in global `boxG`, define
   * the hidden accessor: `getter` pushes the fencing getter box. */
  defineOnBox(c: Code, boxG: number, getter: (c: Code) => void): void {
    const dyn = this.d.dyn;
    const om = dyn.om;
    const dynT = dyn.dynT();
    const setter = this.d.thunk("consoleSet", [dyn.dynRef()], (x) => {
      const V = 2;
      // `this` must be the box: an object inheriting from globalThis
      // would get an own property of its own (stopped by name).
      x.call(dyn.thisGet());
      x.structGet(dynT, DYN_REF);
      x.globalGet(boxG);
      x.structGet(dynT, DYN_REF);
      x.refEq();
      x.i32Eqz();
      x.ifVoid();
      this.d.emitFenceFatal(x, (y) => this.d.pushStrLitInto(y, "writing 'console' through an object that inherits from globalThis is not supported yet (SEMANTICS.md S155)"));
      x.end();
      dyn.arrLen(x, (y) => y.localGet(1));
      x.ifResult(dyn.dynRef());
      dyn.arrOwn(x, (y) => y.localGet(1), (y) => y.i32Const(0), "arg");
      x.else_();
      x.globalGet(dyn.undefinedGlobal());
      x.end();
      x.localSet(V);
      // Node's [[Set]] of a writable data property: the value changes,
      // the attributes (enumerable, configurable) stay (defineFn).
      x.globalGet(boxG);
      this.d.pushStrLitInto(x, "console");
      x.localGet(V);
      x.globalGet(dyn.undefinedGlobal());
      x.globalGet(dyn.undefinedGlobal());
      x.i32Const(HAS_VALUE);
      x.call(this.defineFn());
      x.drop();
      x.globalGet(dyn.undefinedGlobal());
    });
    getter(c);
    c.globalSet(this.getterG());
    c.globalGet(boxG);
    this.d.pushStrLitInto(c, "console");
    c.globalGet(dyn.undefinedGlobal());
    c.globalGet(this.getterG());
    this.d.boxThunk(c, setter);
    c.i32Const(HAS_GET | HAS_SET | HAS_ENUM | HAS_CONF | A_C);
    c.call(om.defineOn());
    c.drop();
  }

  /** %w.console.define(target, key, value, get, set, mask) → i32 ok, with
   * om.defineOn's signature: what Object.defineProperty and
   * defineProperties call where the box exists (om/define.ts
   * defineFromDesc), and the hidden setter. A define of anything but the
   * box's `console` while it is the hidden accessor goes to defineOn as
   * given. That one applies over Node's {value: console, writable: true,
   * enumerable: e, configurable: c} (e and c the accessor's own):
   *  - get or set: an accessor whose missing half is undefined, not the
   *    hidden one's; non-configurable, Node's TypeError;
   *  - value: a data property, writable unless the descriptor says not
   *    (defineOn's default for an accessor turned data is read-only).
   *    Non-configurable, Node's checks (configurable: true or a changed
   *    enumerable throw), then the entry's value is replaced in place: a
   *    writable data property's value may change;
   *  - neither: attributes only (defineOn keeps the accessor); writable:
   *    true changes nothing, and writable: false, which would freeze the
   *    builtin console, stops by name. */
  defineFn(): number {
    if (this.defineFnIdx !== null) return this.defineFnIdx;
    const dyn = this.d.dyn;
    const om = dyn.om;
    const mb = this.d.mb;
    const kit = dyn.omKit().deps;
    const dynT = dyn.dynT();
    const idx = mb.declareFunc(mb.funcType([dyn.dynRef(), kit.strRef(), dyn.dynRef(), dyn.dynRef(), dyn.dynRef(), I32], [I32]), "%w.console.define");
    this.defineFnIdx = idx;
    const c = new Code();
    const [T, K, V, G, S, M, E, CF] = [0, 1, 2, 3, 4, 5, 6, 7];
    const has = (bit: number): void => {
      c.localGet(M);
      c.i32Const(bit);
      c.i32And();
      c.i32Const(0);
      c.i32Ne();
    };
    const flag = (bit: number): void => {
      c.localGet(CF);
      c.i32Const(bit);
      c.i32And();
      c.i32Const(0);
      c.i32Ne();
    };
    const defineOn = (get: () => void, set: () => void, mask: () => void): void => {
      c.localGet(T);
      c.localGet(K);
      c.localGet(V);
      get();
      set();
      mask();
      c.call(om.defineOn());
      c.return_();
    };
    const redefineFails = (): void => {
      c.ifVoid();
      kit.throwTypeError(c, (x) => kit.lit(x, "Cannot redefine property: console"));
      c.i32Const(0);
      c.return_();
      c.end();
    };
    // Is it the box's `console`, still the hidden accessor?
    c.block();
    c.globalGet(dyn.globalBoxG());
    c.refIsNull();
    c.brIf(0);
    c.localGet(T);
    c.structGet(dynT, DYN_REF);
    c.globalGet(dyn.globalBoxG());
    c.structGet(dynT, DYN_REF);
    c.refEq();
    c.i32Eqz();
    c.brIf(0);
    c.localGet(K);
    kit.lit(c, "console");
    c.call(kit.strEq());
    c.i32Eqz();
    c.brIf(0);
    dyn.objPayload(c, (x) => x.globalGet(dyn.globalBoxG()));
    c.localGet(K);
    c.call(om.ownEntry());
    c.localTee(E);
    c.refIsNull();
    c.brIf(0);
    c.localGet(E);
    c.structGet(dyn.entryT(), ENTRY_VALUE);
    dyn.isAccessorCell(c);
    c.i32Eqz();
    c.brIf(0);
    c.localGet(E);
    c.structGet(dyn.entryT(), ENTRY_VALUE);
    om.cellGetter(c);
    c.globalGet(this.getterG());
    c.refEq();
    c.i32Eqz();
    c.brIf(0);
    c.localGet(E);
    om.entryFlags(c);
    c.localSet(CF);
    // An accessor descriptor: Node turns the data property into one.
    has(HAS_GET | HAS_SET);
    c.ifVoid();
    flag(F_NC);
    redefineFails();
    const half = (bit: number, local: number) => (): void => {
      has(bit);
      c.ifResult(dyn.dynRef());
      c.localGet(local);
      c.else_();
      c.globalGet(dyn.undefinedGlobal());
      c.end();
    };
    defineOn(half(HAS_GET, G), half(HAS_SET, S), () => {
      c.localGet(M);
      c.i32Const(HAS_GET | HAS_SET);
      c.i32Or();
    });
    c.end();
    // Non-configurable: what Node's data property refuses.
    flag(F_NC);
    c.ifVoid();
    has(HAS_CONF);
    has(A_C);
    c.i32And();
    redefineFails();
    has(HAS_ENUM);
    has(A_E);
    flag(F_HID);
    c.i32Eqz();
    c.i32Ne();
    c.i32And();
    redefineFails();
    c.end();
    // Attributes only.
    has(HAS_VALUE);
    c.i32Eqz();
    c.ifVoid();
    has(HAS_WRITABLE);
    has(A_W);
    c.i32Eqz();
    c.i32And();
    c.ifVoid();
    this.d.emitFenceFatal(c, (x) => this.d.pushStrLitInto(x, "Object.defineProperty making the builtin console read-only (writable: false with no value) is not supported yet (SEMANTICS.md S155)"));
    c.end();
    defineOn(() => c.localGet(G), () => c.localGet(S), () => {
      c.localGet(M);
      c.i32Const(~(HAS_WRITABLE | A_W));
      c.i32And();
    });
    c.end();
    // A value: writable unless the descriptor says otherwise.
    has(HAS_WRITABLE);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.i32Const(HAS_WRITABLE | A_W);
    c.i32Or();
    c.localSet(M);
    c.end();
    flag(F_NC);
    c.i32Eqz();
    c.ifVoid();
    defineOn(() => c.localGet(G), () => c.localGet(S), () => c.localGet(M));
    c.end();
    dyn.objPayload(c, (x) => x.globalGet(dyn.globalBoxG()));
    c.localGet(K);
    c.localGet(V);
    has(A_W);
    c.i32Eqz();
    c.call(om.replaceData());
    c.i32Const(1);
    c.return_();
    c.end();
    defineOn(() => c.localGet(G), () => c.localGet(S), () => c.localGet(M));
    mb.setBody(idx, [dyn.entryRef(), I32], c.bytes());
    return idx;
  }

  /** %w.console.swapped() → i32 (see the header). */
  private swapped(): number {
    if (this.swappedFn !== null) return this.swappedFn;
    const dyn = this.d.dyn;
    const om = dyn.om;
    const mb = this.d.mb;
    const idx = mb.declareFunc(mb.funcType([], [I32]), "%w.console.swapped");
    this.swappedFn = idx;
    const c = new Code();
    const E = 0;
    const V = 1;
    c.globalGet(dyn.globalBoxG());
    c.refIsNull();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    dyn.objPayload(c, (x) => x.globalGet(dyn.globalBoxG()));
    this.d.pushStrLitInto(c, "console");
    c.call(om.ownEntry());
    c.localTee(E);
    c.refIsNull();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    c.localGet(E);
    c.structGet(dyn.entryT(), ENTRY_VALUE);
    c.localTee(V);
    dyn.isAccessorCell(c);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    c.localGet(V);
    om.cellGetter(c);
    c.globalGet(this.getterG());
    c.refEq();
    c.i32Eqz();
    mb.setBody(idx, [dyn.entryRef(), dyn.dynRef()], c.bytes());
    return idx;
  }

  /** One of the console.* libCalls (the header lists them). */
  emit(fn: string, args: IrExpr[], loc: SrcLoc): void {
    const d = this.d;
    const dyn = d.dyn;
    const code = d.code();
    switch (fn) {
      case "console.swapped":
        // No box in this module: nothing can have replaced the console.
        if (!dyn.globalBoxLive) code.i32Const(0);
        else code.call(this.swapped());
        return;
      case "console.receiver": {
        if (!dyn.globalBoxLive) {
          // No box in this module (the program's every write of globalThis
          // stopped before building one): console.swapped is a constant
          // false, so the read it guards never runs.
          code.unreachable();
          return;
        }
        dyn.objPayload(code, (x) => x.globalGet(dyn.globalBoxG()));
        d.pushStrLitInto(code, "console");
        code.call(dyn.om.ownEntry());
        code.refIsNull();
        code.ifResult(dyn.dynRef());
        d.emitSetCellErrorLit("%Error", "ReferenceError", "console is not defined");
        code.globalGet(dyn.undefinedGlobal());
        code.else_();
        code.globalGet(dyn.globalBoxG());
        d.pushStrLitInto(code, "console");
        code.i32Const(0);
        code.call(dyn.keyGet());
        code.end();
        d.emitPendingCheck();
        return;
      }
      case "console.call": {
        const spelling = args[2];
        if (spelling === undefined || spelling.kind !== "strLit") throw new Error("emitter bug: console.call takes a literal spelling");
        // The argument vector (every argument is already evaluated: the
        // front end bound them before the console was read).
        const A = d.acquireScratch(dyn.arrRef());
        dyn.pushNewArr(code);
        code.localSet(A);
        for (const a of args.slice(3)) {
          code.localGet(A);
          d.walkExpr(a);
          code.call(dyn.arrPush());
        }
        d.walkExpr(args[0]!);
        code.call(dyn.thisPush());
        d.walkExpr(args[1]!);
        code.localGet(A);
        d.pushStrLitInto(code, spelling.value);
        // The member's result is the call's value (dropped by the
        // statement when the front end does not read it).
        code.call(dyn.callFn());
        code.call(dyn.thisPop());
        d.releaseScratch(dyn.arrRef(), A);
        d.emitPendingCheck();
        return;
      }
      case "console.builtin":
        // The builtin call is walked INSIDE the `if`, and what it
        // evaluates can throw (a module-TDZ check the IR pass put on an
        // argument's read): the `if` must count in the nesting depth, or
        // the unwind's branch lands one level short of the enclosing
        // try's handler and the exception escapes it.
        d.walkExpr(args[0]!);
        code.i32Eqz();
        d.openIf();
        if (d.library) d.emitFenceFatalLit(LIBRARY_CONSOLE_STOP);
        else d.walkExpr(args[1]!);
        d.close();
        return;
      case "console.stop": {
        const text = args[0];
        if (text === undefined || text.kind !== "strLit") throw new Error("emitter bug: console.stop takes a literal text");
        d.emitFenceFatalLit(text.value);
        return;
      }
      case "console.voidResult": {
        const text = args[1];
        if (text === undefined || text.kind !== "strLit") throw new Error("emitter bug: console.voidResult takes a literal text");
        d.walkExpr(args[0]!);
        code.structGet(dyn.dynT(), DYN_KIND);
        code.i32Const(DK.UNDEF);
        code.i32Ne();
        code.ifVoid();
        d.emitFenceFatalLit(text.value);
        code.end();
        return;
      }
      default:
        d.refuse(`expr:libCall:${fn}`, loc);
        code.unreachable();
    }
  }
}
