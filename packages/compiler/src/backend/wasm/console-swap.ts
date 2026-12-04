/* A console the program puts on globalThis (SEMANTICS.md S155).
 *
 * In Node `console` is a writable, configurable data property of the
 * global object, and `console.log(...)` reads it at every call. Here the
 * global object exists only as the globalThis box (emitter.ts
 * builtinValueHelper), built when a program takes `globalThis` as a value.
 * Its `console` starts as a hidden accessor whose getter stops by name (the
 * builtin console is not a value here) and whose setter turns it into the
 * data property the program wrote, the way Node's assignment replaces the
 * value. A defineProperty or a delete changes the box's entry directly.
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
 *  - console.call(recv, fn, spelling, ...args): the call, with Node's
 *    "<spelling> is not a function" for a member that is not callable;
 *  - console.builtin(swapped, call): the builtin call unless swapped;
 *  - console.stop(text): a run-time fence with the front end's text. */
import type { DynBuilder } from "./dyn.js";
import { DYN_REF, ENTRY_VALUE } from "./dyn.js";
import { Code } from "./code.js";
import { A_C, HAS_CONF, HAS_ENUM, HAS_GET, HAS_SET, HAS_VALUE, HAS_WRITABLE, A_W } from "./objmodel.js";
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
  emitPendingCheck(): void;
  emitFenceFatal(c: Code, pushMessage: (c: Code) => void): void;
  emitFenceFatalLit(message: string): void;
  emitSetCellErrorLit(className: string, name: string, message: string): void;
  pushStrLitInto(c: Code, value: string): void;
  /** A boxed-closure thunk built from `body` (emitter.ts omThunk). */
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
      // the attributes (non-enumerable, configurable) stay.
      x.globalGet(boxG);
      this.d.pushStrLitInto(x, "console");
      x.localGet(V);
      x.globalGet(dyn.undefinedGlobal());
      x.globalGet(dyn.undefinedGlobal());
      x.i32Const(HAS_VALUE | HAS_WRITABLE | A_W | HAS_ENUM | HAS_CONF | A_C);
      x.call(om.defineOn());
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
        code.call(dyn.callFn());
        code.drop();
        code.call(dyn.thisPop());
        d.releaseScratch(dyn.arrRef(), A);
        d.emitPendingCheck();
        return;
      }
      case "console.builtin":
        d.walkExpr(args[0]!);
        code.i32Eqz();
        code.ifVoid();
        if (d.library) d.emitFenceFatalLit(LIBRARY_CONSOLE_STOP);
        else d.walkExpr(args[1]!);
        code.end();
        return;
      case "console.stop": {
        const text = args[0];
        if (text === undefined || text.kind !== "strLit") throw new Error("emitter bug: console.stop takes a literal text");
        d.emitFenceFatalLit(text.value);
        return;
      }
      default:
        d.refuse(`expr:libCall:${fn}`, loc);
        code.unreachable();
    }
  }
}
