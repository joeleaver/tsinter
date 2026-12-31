/* Assembler part: library mode, the module's shape. The poisoned-instance
 * check at an export's entry, and runLibrary, which builds module
 * evaluation, the exports and the recursion audit.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrWasmLib, wasmLibListElemSize } from "../../../../ir/nodes.js";
import { directCallees } from "../../../wasm-decode.js";
import { countRecursion } from "../../lib-passes.js";
import { budgetFunctionNames } from "../../lib-budget.js";
import { EXPORT_MEMORY } from "../../abi.js";
import { Code } from "../../code.js";
import { I32, I64, type ValType } from "../../module.js";
import {
  LIB_ERR_BASE,
  LIB_CODE_POISONED,
  LIB_IDLE,
  LIB_IN_CALL,
  isPointerCls,
  wasmLibValTypes,
} from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libRunPart = {
  /** The poisoned-instance check at an export's entry. */
  libPoisonCheck(c: Code, name: string): void {
    c.globalGet(this.libStateG);
    c.i32Const(LIB_IN_CALL);
    c.i32GeU();
    c.ifVoid();
    this.libStageFailure(c, LIB_CODE_POISONED, (stage) => {
      this.pushStrLitInto(c, `tsinter: ${name}: the instance stopped at an earlier failure`);
      stage();
    }, true);
    c.unreachable();
    c.end();
  },

  runLibrary(lib: IrWasmLib): void {
    const entry = this.funcIndexByName.get(this.mod.entry);
    const entryFn = this.funcByName.get(this.mod.entry);
    if (entry === undefined || entryFn === undefined) throw new Error(`entry function "${this.mod.entry}" not in module`);
    if (this.rootGlobal() !== null) this.refuse("library:tla");
    // Module evaluation: every module's top level, then a drain (Node's
    // order: the evaluation finishes, its microtasks run, then the call).
    const evalIdx = this.mb.declareFunc(this.mb.funcType([], []), "%lib.eval");
    {
      const c = new Code();
      c.refNull(this.fnClosPair(entryFn).clos);
      c.call(entry);
      if (this.mayThrow.has(this.mod.entry)) {
        c.globalGet(this.exc().kindG);
        c.ifVoid();
        c.call(this.reportUncaughtHelper());
        c.end();
      }
      this.emitFirstCheckpoint(c);
      this.mb.setBody(evalIdx, [], c.bytes());
    }
    // SEMANTICS.md S153: the functions the budget never charges (the
    // host-control exports), and the export wrappers, charged inside but
    // not at their entry (they first record which export runs).
    const budget = this.libBudget;
    const unmetered = new Set<number>();
    const noEntry = new Set<number>();
    const enter = (c: Code, name: string, checked = false): void => {
      if (!checked) this.libPoisonCheck(c, name);
      c.globalGet(this.libStateG);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(LIB_IN_CALL);
      c.globalSet(this.libStateG);
      c.call(evalIdx);
      c.end();
      c.i32Const(LIB_IN_CALL);
      c.globalSet(this.libStateG);
      c.i32Const(0);
      c.globalSet(this.libDepthG);
    };
    const leave = (c: Code): void => {
      c.i32Const(LIB_IDLE);
      c.globalSet(this.libStateG);
    };
    if (lib.initialize) {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%lib._initialize");
      const c = new Code();
      if (budget !== null) {
        budget.enterExport(c, "_initialize");
        noEntry.add(idx);
      }
      enter(c, "_initialize");
      this.libResetScratch(c);
      leave(c);
      this.mb.setBody(idx, [], c.bytes());
      this.mb.exportFunc("_initialize", idx);
    }
    for (const ex of lib.exports) {
      const fn = this.funcByName.get(ex.fnName);
      const fidx = this.funcIndexByName.get(ex.fnName);
      if (fn === undefined || fidx === undefined) throw new Error(`emitter bug: library export ${ex.name} has no function`);
      const params: ValType[] = [];
      for (const p of ex.params) params.push(...wasmLibValTypes(p));
      const results = ex.result === null || isPointerCls(ex.result) ? [] : wasmLibValTypes(ex.result);
      const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%lib.export.${ex.name}`);
      const c = new Code();
      const extraLocals: ValType[] = [];
      if (ex.constant !== undefined && ex.result !== null && typeof ex.constant !== "string") {
        // A constant export answers without evaluating anything.
        const v = typeof ex.constant === "boolean" ? (ex.constant ? 1 : 0) : ex.constant;
        switch (ex.result) {
          case "f64":
            c.f64Const(v);
            break;
          case "f32":
            c.f64Const(v);
            c.f32DemoteF64();
            break;
          case "s64":
          case "u64":
            c.i64Const(BigInt(v));
            break;
          default:
            c.i32Const(v | 0);
        }
        this.mb.setBody(idx, [], c.bytes());
        this.mb.exportFunc(ex.name, idx);
        unmetered.add(idx);
        continue;
      }
      if (budget !== null) {
        budget.enterExport(c, ex.name);
        noEntry.add(idx);
      }
      // The arguments are decoded first, before module evaluation can run:
      // an inbound buffer (the alloc export's, in the scratch arena) is
      // copied out, and the arena is this call's from then on.
      this.libPoisonCheck(c, ex.name);
      const argLocals: number[] = [];
      let k = 0;
      for (const [i, p] of ex.params.entries()) {
        const n = wasmLibValTypes(p).length;
        for (let j = 0; j < n; j++) c.localGet(k + j);
        k += n;
        this.libInbound(c, p, ex.buffers?.includes(i) === true, fn.loc);
        const l = params.length + extraLocals.length;
        extraLocals.push(this.mapTypeSoft(fn.params[i]!.type));
        c.localSet(l);
        argLocals.push(l);
      }
      this.libResetScratch(c);
      enter(c, ex.name, true);
      c.refNull(this.fnClosPair(fn).clos);
      for (const l of argLocals) c.localGet(l);
      c.call(fidx);
      let resLocal = -1;
      if (ex.result !== null) {
        resLocal = params.length + extraLocals.length;
        extraLocals.push(this.mapTypeSoft(fn.returnType));
        c.localSet(resLocal);
      }
      if (this.mayThrow.has(ex.fnName)) {
        c.globalGet(this.exc().kindG);
        c.ifVoid();
        c.call(this.reportUncaughtHelper());
        c.end();
      }
      this.emitCheckpoint(c);
      if (ex.result !== null && isPointerCls(ex.result)) {
        // the result buffer: <name>_result_ptr / _result_len, valid until
        // the next call of this export
        const ptrG = this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        });
        const capG = this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        });
        const lenG = this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(0);
        });
        const es = ex.result === "string" ? 1 : wasmLibListElemSize(ex.result)!;
        const bl = params.length + extraLocals.length;
        extraLocals.push(this.bytesB.bytesRef(), I32);
        c.localGet(resLocal);
        if (ex.mayMiss === true) {
          c.refIsNull();
          c.ifVoid();
          this.pushStrLitInto(c, `the result of ${ex.name}`);
          this.pushStrLitInto(c, ex.result);
          this.pushStrLitInto(c, "undefined");
          c.call(this.libFence());
          c.end();
          c.localGet(resLocal);
        }
        if (ex.result === "string") {
          this.emitFlat(c);
          c.call(this.bytesB.fromStrHelper("utf8", "internal"));
        }
        c.localSet(bl);
        c.localGet(bl);
        c.structGet(this.bytesB.bytesType(), 2);
        c.i32Const(es);
        c.i32Mul();
        c.localSet(bl + 1);
        this.libResetScratch(c);
        c.localGet(bl + 1);
        c.globalGet(capG);
        c.i32GtU();
        c.ifVoid();
        c.globalGet(ptrG);
        c.call(this.libFree());
        c.localGet(bl + 1);
        c.call(this.libAlloc());
        c.globalSet(ptrG);
        c.localGet(bl + 1);
        c.globalSet(capG);
        c.end();
        c.localGet(bl);
        c.globalGet(ptrG);
        c.i32Const(es);
        c.call(this.libBytesToMem());
        c.localGet(bl);
        c.structGet(this.bytesB.bytesType(), 2);
        c.globalSet(lenG);
        leave(c);
        for (const [suffix, g] of [["_result_ptr", ptrG], ["_result_len", lenG]] as const) {
          const gi = this.mb.declareFunc(this.mb.funcType([], [I32]), `%lib.export.${ex.name}${suffix}`);
          const gc = new Code();
          gc.globalGet(g);
          this.mb.setBody(gi, [], gc.bytes());
          this.mb.exportFunc(`${ex.name}${suffix}`, gi);
          unmetered.add(gi);
        }
      } else if (ex.result !== null) {
        c.localGet(resLocal);
        this.libOutbound(c, ex.result, `the result of ${ex.name}`, fn.loc);
        const rl = params.length + extraLocals.length;
        extraLocals.push(...results);
        c.localSet(rl);
        leave(c);
        c.localGet(rl);
      } else {
        leave(c);
      }
      this.mb.setBody(idx, extraLocals, c.bytes());
      this.mb.exportFunc(ex.name, idx);
    }
    // The inbound-buffer export: n bytes of the scratch arena for the host
    // to write a string or list argument into, valid until the next export
    // call has copied its arguments.
    const allocName = lib.alloc ?? (lib.exports.some((e) => e.params.some(isPointerCls)) ? "tsinter_alloc" : null);
    if (allocName !== null) {
      const ai = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%lib.allocExport");
      const c = new Code();
      // the host's call between export calls: never charged (S153)
      budget?.suspend(c, 1);
      c.localGet(0);
      c.call(this.libScratch());
      budget?.restore(c, 1);
      this.mb.setBody(ai, budget !== null ? [I64] : [], c.bytes());
      this.mb.exportFunc(allocName, ai);
      unmetered.add(ai);
    }
    // The error buffer, readable after a trap (memory survives it).
    {
      const p = this.mb.declareFunc(this.mb.funcType([], [I32]), "%lib.errorPtr");
      const c = new Code();
      c.i32Const(LIB_ERR_BASE);
      this.mb.setBody(p, [], c.bytes());
      this.mb.exportFunc("tsinter_error_ptr", p);
      const l = this.mb.declareFunc(this.mb.funcType([], [I32]), "%lib.errorLen");
      const d = new Code();
      d.globalGet(this.libErrLenG);
      this.mb.setBody(l, [], d.bytes());
      this.mb.exportFunc("tsinter_error_len", l);
      unmetered.add(p).add(l);
    }
    if (budget !== null) {
      // A stop names the functions the program wrote by name.
      const names = new Map<number, string>();
      const shown = budgetFunctionNames(this.funcIndexByName.keys(), this.mod.classes ?? []);
      for (const [irName, fi] of this.funcIndexByName) {
        const s = shown.get(irName);
        if (s !== undefined) names.set(fi, s);
      }
      unmetered.add(budget.buildFail(names));
      for (const x of budget.buildExports()) unmetered.add(x);
    }
    for (let i = 0; i < this.lateBuilds.length; i++) this.lateBuilds[i]!();
    this.lateBuildsDone = true;
    this.dynField?.finishCtorFns(this.builtinCtorBoxes);
    this.finalizeListenerUnwrap();
    this.libBuildWrite();
    this.libBuildTrap(lib);
    // SEMANTICS.md S153: the budget's charges, over every finished body
    // but the stops' own and the host-control exports'.
    if (budget !== null) {
      unmetered.add(this.libDepthFail()).add(this.libTrapFunc);
      budget.meter(unmetered, noEntry);
    }
    // SEMANTICS.md S142: the runtime's own recursive helpers (structured
    // clone, dynamic checks and copies, inspect, JSON, comparators, ...)
    // count depth like compiled functions do; the IR functions already
    // count in their prologue. Audited from the finished call graph, so a
    // helper added later is covered without a list to maintain.
    countRecursion(this.mb, this.libDepthG, lib.maxDepth, this.libDepthFail(), new Set(this.funcIndexByName.values()), directCallees, budget !== null ? [budget.fail] : []);
    this.mb.exportMemory(EXPORT_MEMORY);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libPoisonCheck: (typeof libRunPart)["libPoisonCheck"];
    runLibrary: (typeof libRunPart)["runLibrary"];
  }
}
