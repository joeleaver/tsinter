/* The control instructions: blocks, branches, return, calls, drop and
 * select. */
import { readValType } from "../wasm-decode.js";
import { type BodyTx, type Frame, type SE, atom, nnc, merge } from "./body-state.js";

/** Control instructions: unreachable, nop, block/loop/if/else/end, the
 * branches, return, the calls, drop and select. Answers whether `op` is
 * one of them. */
export function translateControl(tx: BodyTx, op: number, f: Frame): boolean {
  switch (op) {
    case 0x00: // unreachable
      tx.emit(tx.whole ? `w_trap(W_TRAP_UNREACHABLE);` : `${tx.P}trap();`);
      f.dead = true;
      tx.stack.length = f.height;
      break;
    case 0x01:
      break;
    case 0x02: // block
    case 0x03: // loop
    case 0x04: {
      // if
      const bs = tx.blockSig(tx.r);
      if (bs.params.length > 0) throw new Error("wasm2c: block parameters are outside the subset");
      let cond: SE | null = null;
      if (op === 0x04) cond = tx.pop();
      tx.spillAll();
      const id = tx.frameN++;
      const fr: Frame = {
        kind: op === 0x02 ? "block" : op === 0x03 ? "loop" : "if",
        id,
        height: tx.stack.length,
        results: bs.results,
        resultNN: bs.resultNN,
        resultVars: bs.results.map((t) => tx.temp(t)),
        hasElse: false,
        dead: false,
      };
      tx.frames.push(fr);
      if (op === 0x03) {
        tx.lines.push(`L${id}:;`);
      } else if (op === 0x04) {
        tx.emit(`if (!(${cond!.c})) ${tx.goto(`E${id}e`)}`);
      }
      break;
    }
    case 0x05: {
      // else
      if (f.kind !== "if") throw new Error("wasm2c: else outside an if");
      if (!f.dead) {
        tx.assignResults(f);
        tx.emit(tx.goto(`E${f.id}x`));
      }
      tx.stack.length = f.height;
      tx.lines.push(`E${f.id}e:;`);
      tx.labelUses.set(`E${f.id}e`, (tx.labelUses.get(`E${f.id}e`) ?? 0) + 1);
      f.hasElse = true;
      f.dead = false;
      break;
    }
    case 0x0b: {
      // end
      tx.frames.pop();
      if (f.kind === "func") {
        tx.lastDead = f.dead;
        if (!f.dead) tx.returnStmt();
        if (tx.r.pos !== tx.r.b.length) throw new Error("wasm2c: code after the function's end");
        break;
      }
      if (!f.dead) tx.assignResults(f);
      tx.stack.length = f.height;
      if (f.kind === "if" && !f.hasElse) {
        tx.lines.push(`E${f.id}e:;`);
        tx.labelUses.set(`E${f.id}e`, (tx.labelUses.get(`E${f.id}e`) ?? 0) + 1);
      }
      if (f.kind !== "loop") tx.lines.push(`E${f.id}x:;`);
      for (let k = 0; k < f.results.length; k++) tx.stack.push(atom(f.resultVars[k]!, f.results[k]!, tx.whole ? f.resultNN[k] : undefined));
      break;
    }
    case 0x0c: {
      tx.branch(tx.r.uleb());
      f.dead = true;
      tx.stack.length = f.height;
      break;
    }
    case 0x0d: {
      // br_if
      const depth = tx.r.uleb();
      const cond = tx.pop();
      const tf = tx.frames[tx.frames.length - 1 - depth]!;
      const n = tf.kind === "loop" ? 0 : tf.results.length;
      if (n > 0) {
        for (let k = tx.stack.length - n; k < tx.stack.length; k++) tx.stack[k] = tx.materialize(tx.stack[k]!);
      }
      const c = tx.materialize(cond);
      const save = tx.lines.length;
      tx.branch(depth);
      const body2 = tx.lines.splice(save).map((l) => l.trim());
      tx.emit(`if (${c.c}) { ${body2.join(" ")} }`);
      break;
    }
    case 0x0e: {
      // br_table
      const n = tx.r.uleb();
      const labels: number[] = [];
      for (let k = 0; k < n; k++) labels.push(tx.r.uleb());
      const dflt = tx.r.uleb();
      const idx = tx.materialize(tx.pop());
      // Every target takes the same values (validation); materialize them
      // once, so each arm can assign them to its own target.
      const arity = (d: number): number => {
        const tf = tx.frames[tx.frames.length - 1 - d];
        if (tf === undefined) throw new Error("wasm2c: branch depth out of range");
        return tf.kind === "loop" ? 0 : tf.results.length;
      };
      const nv = arity(dflt);
      for (const d of labels) if (arity(d) !== nv) throw new Error("wasm2c: br_table targets of different arity");
      for (let k = tx.stack.length - nv; k < tx.stack.length; k++) tx.stack[k] = tx.materialize(tx.stack[k]!);
      tx.emit(`switch ((uint32_t)${idx.c}) {`);
      labels.forEach((d, k) => {
        const save = tx.lines.length;
        tx.branch(d);
        const b = tx.lines.splice(save).map((l) => l.trim());
        tx.emit(`  case ${k}u: ${b.join(" ")}`);
      });
      {
        const save = tx.lines.length;
        tx.branch(dflt);
        const b = tx.lines.splice(save).map((l) => l.trim());
        tx.emit(`  default: ${b.join(" ")}`);
      }
      tx.emit(`}`);
      f.dead = true;
      tx.stack.length = f.height;
      break;
    }
    case 0x0f:
      tx.returnStmt();
      f.dead = true;
      tx.stack.length = f.height;
      break;
    case 0x10: {
      const callee = tx.r.uleb();
      if (tx.whole && callee >= tx.W!.nImp) tx.calls = true;
      const cft = tx.cx.ftOf(tx.m.funcTypes[callee]!);
      const args = cft.params.map(() => tx.pop()).reverse();
      tx.flushIf((e) => e.glob || e.mem);
      tx.callResults(cft, `${tx.cx.fnName.get(callee)!}(${args.map((a) => a.c).join(", ")})`);
      break;
    }
    case 0x11: {
      // call_indirect
      tx.calls = true;
      const ti = tx.r.uleb();
      const tb = tx.r.uleb();
      const cft = tx.cx.ftOf(ti);
      const idx = tx.pop();
      const args = cft.params.map(() => tx.pop()).reverse();
      tx.flushIf((e) => e.glob || e.mem);
      const tab = tx.W!.m.tables[tb];
      if (tab === undefined) throw new Error("wasm2c: call_indirect names a missing table");
      const c = tx.W!.C.cid[ti]!;
      const fp = tx.temp("ref");
      tx.emit(`${fp} = (WObj *)w_tbl_get(w_tbl${tb}, w_tblt${tb}, ${Math.max(1, tab.min)}u, ${idx.c}, ${c}u, ${tx.W!.depth[c]}u);`);
      tx.callResults(cft, `((${tx.W!.fnPtrType(cft)})(void *)${fp})(${args.map((a) => a.c).join(", ")})`);
      break;
    }
    case 0x14: {
      // call_ref
      tx.calls = true;
      const ti = tx.r.uleb();
      const cft = tx.cx.ftOf(ti);
      const fpe = tx.pop();
      const args = cft.params.map(() => tx.pop()).reverse();
      tx.flushIf((e) => e.glob || e.mem);
      tx.callResults(cft, `((${tx.W!.fnPtrType(cft)})(void *)${nnc(fpe)})(${args.map((a) => a.c).join(", ")})`);
      break;
    }
    case 0x1a: {
      // drop
      tx.pop();
      break;
    }
    case 0x1b:
    case 0x1c: {
      // select / select t*
      if (op === 0x1c) {
        const n = tx.r.uleb();
        for (let k = 0; k < n; k++) readValType(tx.r);
      }
      const c = tx.pop();
      const b = tx.pop();
      const a = tx.pop();
      const e = merge(`(${c.c} ? ${a.c} : ${b.c})`, a.t, a, b, c);
      if (a.nn && b.nn) e.nn = true;
      tx.pushPure(e);
      break;
    }
    default:
      return false;
  }
  return true;
}
