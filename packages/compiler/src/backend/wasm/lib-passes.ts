/* Library mode's whole-module passes over finished function bodies
 * (docs/design/wasm-library-mode.md §4). Both run once every body exists,
 * so a runtime helper added later is covered without a list to maintain:
 *
 *  - countRecursion (SEMANTICS.md S142): the call-depth counter on every
 *    function that can recurse;
 *  - meterBudget (SEMANTICS.md S153): the execution budget's charges, at
 *    every loop header, every non-leaf function entry and every bulk
 *    instruction (per 64 elements or bytes).
 *
 * The budget counts the module's own wasm control flow, so the count is a
 * property of the bytes: V8 and wasmtime execute the same loop headers,
 * calls and bulk instructions the same number of times, whatever either
 * engine optimises. */
import { Code } from "./code.js";
import type { ModuleBuilder } from "./module.js";
import { I32 } from "./valtypes.js";
import { readBlockType, Reader, skipImmediates } from "../wasm-decode.js";

/** Library mode (SEMANTICS.md S142): every defined function that can
 * recurse (it sits on a cycle of direct calls) and is not in `counted`
 * gets the call-depth counter: its body moves to a new function and it
 * becomes a wrapper that counts one level in, stops past `maxDepth`
 * (`fail`), calls the body and counts one level out. Returns how many were
 * wrapped. `callees` decodes a body's direct calls. `stops` are the other
 * stop functions (the budget's): like `fail`, nothing on their paths is
 * counted. */
export function countRecursion(
  mb: ModuleBuilder,
  depthGlobal: number,
  maxDepth: number,
  fail: number,
  counted: ReadonlySet<number>,
  callees: (code: Uint8Array) => number[],
  stops: readonly number[] = [],
): number {
  const base = mb.importCount;
  const funcs = mb.definedFuncs();
  const n = funcs.length;
  const edges: number[][] = [];
  for (let i = 0; i < n; i++) {
    const b = funcs[i]!.body;
    edges.push(b === null ? [] : callees(b.code).filter((c) => c >= base).map((c) => c - base));
  }
  const cyclic = cyclicFunctions(edges);
  // The stops' own paths (each fail function and all it calls: staging the
  // text, the reporter) are never counted, or a stop would recurse.
  const failPath = new Set<number>();
  const todo = [fail - base, ...stops.map((s) => s - base)];
  while (todo.length > 0) {
    const f = todo.pop()!;
    if (f < 0 || failPath.has(f)) continue;
    failPath.add(f);
    for (const g of edges[f] ?? []) todo.push(g);
  }
  let wrapped = 0;
  for (const i of [...cyclic].sort((a, b) => a - b)) {
    const idx = base + i;
    if (counted.has(idx) || idx === fail || failPath.has(i)) continue;
    const decl = funcs[i]!;
    if (decl.body === null) continue;
    const params = mb.funcTypeParams(decl.typeIndex);
    if (params === null) continue;
    const inner = mb.declareFunc(decl.typeIndex, `${decl.name}%counted`);
    mb.definedFuncs()[inner - base]!.body = decl.body;
    const c = new Code();
    c.globalGet(depthGlobal);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(depthGlobal);
    c.globalGet(depthGlobal);
    c.i32Const(maxDepth);
    c.i32GtU();
    c.ifVoid();
    c.call(fail);
    c.end();
    for (let p = 0; p < params.length; p++) c.localGet(p);
    c.call(inner);
    c.globalGet(depthGlobal);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(depthGlobal);
    decl.body = { locals: [], code: c.bytes() };
    wrapped++;
  }
  return wrapped;
}

/** The functions on a cycle of `edges` (Tarjan's strongly connected
 * components, iteratively): a component of two or more, or one that calls
 * itself. */
function cyclicFunctions(edges: readonly number[][]): Set<number> {
  const n = edges.length;
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const cyclic = new Set<number>();
  let next = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    const work: [number, number][] = [[root, 0]];
    index[root] = low[root] = next++;
    stack.push(root);
    onStack[root] = 1;
    while (work.length > 0) {
      const top = work[work.length - 1]!;
      const [v, ei] = top;
      if (ei < edges[v]!.length) {
        top[1]++;
        const w = edges[v]![ei]!;
        if (index[w] === -1) {
          index[w] = low[w] = next++;
          stack.push(w);
          onStack[w] = 1;
          work.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const u = work[work.length - 1]![0];
        low[u] = Math.min(low[u]!, low[v]!);
      }
      if (low[v] === index[v]) {
        const comp: number[] = [];
        let w: number;
        do {
          w = stack.pop()!;
          onStack[w] = 0;
          comp.push(w);
        } while (w !== v);
        if (comp.length > 1 || edges[v]!.includes(v)) for (const c of comp) cyclic.add(c);
      }
    }
  }
  return cyclic;
}

/** The budget meter's inputs (SEMANTICS.md S153). */
export interface BudgetPlan {
  /** The mutable i64 budget global. */
  fuel: number;
  /** `(i32 funcIndex) -> ()`: the stop; never returns. */
  fail: number;
  /** Functions left exactly as they are: the stop's own functions and the
   * host-control exports (the error buffer, the budget's own setter and
   * getter, the result buffers, constant exports). */
  unmetered: ReadonlySet<number>;
  /** Functions metered inside but not charged at their entry: the export
   * wrappers, which record which export is running before anything can
   * charge (the stop names it). */
  noEntryCharge: ReadonlySet<number>;
}

export interface BudgetStats {
  /** Functions rewritten. */
  functions: number;
  /** Entry charges, loop-header charges and bulk charges inserted. */
  entries: number;
  loops: number;
  bulk: number;
}

/** A bulk instruction scales with the i32 count on top of the stack:
 * `array.new`, `array.new_default`, `array.new_data`, `array.new_elem`,
 * `array.fill`, `array.copy`, `array.init_data`, `array.init_elem` (0xfb),
 * and `memory.init`, `memory.copy`, `memory.fill` (0xfc). */
const BULK_GC = new Set([0x06, 0x07, 0x09, 0x0a, 0x10, 0x11, 0x12, 0x13]);
const BULK_MEM = new Set([0x08, 0x0a, 0x0b]);
/** `call`, `call_indirect`, `return_call`, `return_call_indirect`,
 * `call_ref`, `return_call_ref`. */
const CALL_OPS = new Set([0x10, 0x11, 0x12, 0x13, 0x14, 0x15]);
/** One unit per this many elements (or bytes) of a bulk instruction. */
export const BULK_SHIFT = 6;

interface Insn {
  start: number;
  end: number;
  op: number;
  /** The 0xfb / 0xfc sub-opcode, else -1. */
  sub: number;
}

function decodeBody(code: Uint8Array): Insn[] {
  const r = new Reader(code);
  const out: Insn[] = [];
  while (r.pos < code.length) {
    const start = r.pos;
    const op = r.u8();
    let sub = -1;
    if (op === 0x02 || op === 0x03 || op === 0x04) readBlockType(r);
    else if (op !== 0x05 && op !== 0x0b) {
      if (op === 0xfb || op === 0xfc) {
        const at = r.pos;
        sub = r.uleb();
        r.pos = at;
      }
      skipImmediates(op, r, true);
    }
    out.push({ start, end: r.pos, op, sub });
  }
  return out;
}

/** SEMANTICS.md S153: inserts the budget's charges into every defined
 * function's body. One unit is charged
 *
 *   - at the entry of every function that makes a call (a leaf function
 *     runs a bounded number of instructions between its own charges, so
 *     charging it would only cost time),
 *   - at every loop header (the loop's entry and each back-edge: every
 *     iteration),
 *   - per 64 elements or bytes of a bulk instruction (len >>> 6, before it
 *     runs).
 *
 * A charge of k: fuel -= k; fuel < 0 → `fail(funcIndex)`. Every unbounded
 * execution passes a loop header or enters a non-leaf function (recursion
 * needs a call), so a budget of n bounds any export call. */
export function meterBudget(mb: ModuleBuilder, plan: BudgetPlan): BudgetStats {
  const stats: BudgetStats = { functions: 0, entries: 0, loops: 0, bulk: 0 };
  const base = mb.importCount;
  const funcs = mb.definedFuncs();
  for (let i = 0; i < funcs.length; i++) {
    const idx = base + i;
    const decl = funcs[i]!;
    if (decl.body === null || idx === plan.fail || plan.unmetered.has(idx)) continue;
    const params = mb.funcTypeParams(decl.typeIndex);
    if (params === null) continue;
    const code = decl.body.code;
    const insns = decodeBody(code);
    const charged = insns.some((x) => CALL_OPS.has(x.op)) && !plan.noEntryCharge.has(idx);
    const bulk = insns.some((x) => (x.op === 0xfb && BULK_GC.has(x.sub)) || (x.op === 0xfc && BULK_MEM.has(x.sub)));
    if (!charged && !bulk && !insns.some((x) => x.op === 0x03)) continue;
    // the bulk charge's count local, after the parameters and locals
    const countLocal = params.length + decl.body.locals.length;
    const c = new Code();
    const check = (): void => {
      c.globalSet(plan.fuel);
      c.globalGet(plan.fuel);
      c.i64Const(0n);
      c.i64LtS();
      c.ifVoid();
      c.i32Const(idx);
      c.call(plan.fail);
      c.end();
    };
    const chargeOne = (): void => {
      c.globalGet(plan.fuel);
      c.i64Const(1n);
      c.i64Sub();
      check();
    };
    if (charged) {
      chargeOne();
      stats.entries++;
    }
    let from = 0;
    for (const x of insns) {
      const isBulk = (x.op === 0xfb && BULK_GC.has(x.sub)) || (x.op === 0xfc && BULK_MEM.has(x.sub));
      if (isBulk) {
        c.w.raw(code.subarray(from, x.start));
        from = x.start;
        c.localTee(countLocal);
        c.globalGet(plan.fuel);
        c.localGet(countLocal);
        c.i32Const(BULK_SHIFT);
        c.i32ShrU();
        c.i64ExtendI32U();
        c.i64Sub();
        check();
        stats.bulk++;
      } else if (x.op === 0x03) {
        c.w.raw(code.subarray(from, x.end));
        from = x.end;
        chargeOne();
        stats.loops++;
      }
    }
    c.w.raw(code.subarray(from));
    decl.body = { locals: bulk ? [...decl.body.locals, I32] : decl.body.locals, code: c.bytes() };
    stats.functions++;
  }
  return stats;
}
