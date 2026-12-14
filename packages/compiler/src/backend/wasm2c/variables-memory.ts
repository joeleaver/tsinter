/* Locals, globals, table.get, linear memory, and the 0xfc prefix
 * (saturating truncations, bulk memory). */
import { type BodyTx, type SE, NO_LOCALS } from "./body-state.js";

/** Locals, globals, table.get, linear memory (loads, stores, size, grow)
 * and the 0xfc prefix (saturating truncations, bulk memory). Answers
 * whether `op` is one of them. */
export function translateVariablesMemory(tx: BodyTx, op: number): boolean {
  switch (op) {
    case 0x20: {
      const k = tx.r.uleb();
      const e: SE = { c: tx.lname(k), t: tx.localTypes[k]!, locals: new Set([k]), glob: false, mem: false };
      if (tx.whole && tx.localNN[k]) e.nn = true;
      tx.stack.push(e);
      break;
    }
    case 0x21:
    case 0x22: {
      const k = tx.r.uleb();
      const v = tx.pop();
      tx.flushIf((e) => e.locals.has(k));
      tx.emit(`${tx.lname(k)} = ${v.c};`);
      if (op === 0x22) {
        const e: SE = { c: tx.lname(k), t: tx.localTypes[k]!, locals: new Set([k]), glob: false, mem: false };
        if (tx.whole && (tx.localNN[k] || v.nn)) e.nn = true;
        tx.stack.push(e);
      }
      break;
    }
    case 0x23: {
      const g = tx.r.uleb();
      const e: SE = { c: `${tx.P}g${g}`, t: tx.m.globals[g]!.t, locals: NO_LOCALS, glob: true, mem: false };
      if (tx.whole && tx.m.globals[g]!.nn) e.nn = true;
      tx.stack.push(e);
      break;
    }
    case 0x24: {
      const g = tx.r.uleb();
      const v = tx.pop();
      tx.flushIf((e) => e.glob);
      tx.emit(`${tx.P}g${g} = ${v.c};`);
      break;
    }
    case 0x25: {
      // table.get
      const tb = tx.r.uleb();
      const tab = tx.W!.m.tables[tb]!;
      const i = tx.pop();
      tx.pushEffect(`(WObj *)w_tbl_at(w_tbl${tb}, ${Math.max(1, tab.min)}u, ${i.c})`, "ref");
      break;
    }
    // ── linear memory (whole-program)
    case 0x28:
      tx.load("i32", "w_ld_i32");
      break;
    case 0x29:
      tx.load("i64", "w_ld_i64");
      break;
    case 0x2a:
      tx.load("f32", "w_ld_f32");
      break;
    case 0x2b:
      tx.load("f64", "w_ld_f64");
      break;
    case 0x2c:
      tx.load("i32", "w_ld_u8", (x) => `(int32_t)(int8_t)${x}`);
      break;
    case 0x2d:
      tx.load("i32", "w_ld_u8", (x) => `(int32_t)${x}`);
      break;
    case 0x2e:
      tx.load("i32", "w_ld_u16", (x) => `(int32_t)(int16_t)${x}`);
      break;
    case 0x2f:
      tx.load("i32", "w_ld_u16", (x) => `(int32_t)${x}`);
      break;
    case 0x30:
      tx.load("i64", "w_ld_u8", (x) => `(int64_t)(int8_t)${x}`);
      break;
    case 0x31:
      tx.load("i64", "w_ld_u8", (x) => `(int64_t)${x}`);
      break;
    case 0x32:
      tx.load("i64", "w_ld_u16", (x) => `(int64_t)(int16_t)${x}`);
      break;
    case 0x33:
      tx.load("i64", "w_ld_u16", (x) => `(int64_t)${x}`);
      break;
    case 0x34:
      tx.load("i64", "w_ld_i32", (x) => `(int64_t)${x}`);
      break;
    case 0x35:
      tx.load("i64", "w_ld_i32", (x) => `(int64_t)(uint32_t)${x}`);
      break;
    case 0x36:
      tx.store("w_st_i32");
      break;
    case 0x37:
      tx.store("w_st_i64");
      break;
    case 0x38:
      tx.store("w_st_f32");
      break;
    case 0x39:
      tx.store("w_st_f64");
      break;
    case 0x3a:
      tx.store("w_st_i8");
      break;
    case 0x3b:
      tx.store("w_st_i16");
      break;
    case 0x3c:
      tx.store("w_st_i8");
      break;
    case 0x3d:
      tx.store("w_st_i16");
      break;
    case 0x3e:
      tx.store("w_st_i32");
      break;
    case 0x3f: {
      const mi = tx.r.uleb();
      tx.pushEffect(`(int32_t)w_mem${mi}_pages`, "i32");
      break;
    }
    case 0x40: {
      const mi = tx.r.uleb();
      const d = tx.pop();
      tx.flushIf((e) => e.glob || e.mem);
      const mx = tx.W!.m.mems[mi]!.max ?? 65536;
      tx.pushEffect(`w_mem_grow(&w_mem${mi}, &w_mem${mi}_pages, ${d.c}, ${mx}u)`, "i32");
      tx.emit(`w_mem${mi}_len = (uint64_t)w_mem${mi}_pages << 16;`);
      break;
    }
    case 0xfc: {
      const sub = tx.r.uleb();
      if (sub <= 7) {
        const fns = ["w_sat_i32_f32", "w_sat_u32_f32", "w_sat_i32_f64", "w_sat_u32_f64", "w_sat_i64_f32", "w_sat_u64_f32", "w_sat_i64_f64", "w_sat_u64_f64"];
        tx.un(sub < 4 ? "i32" : "i64", (a) => `${fns[sub]}(${a})`);
        break;
      }
      switch (sub) {
        case 8: {
          // memory.init seg mem (d, s, n)
          const seg = tx.r.uleb();
          const mi = tx.r.uleb();
          const n = tx.pop();
          const s = tx.pop();
          const d = tx.pop();
          tx.flushIf((e) => e.mem);
          tx.emit(`w_mem_init(w_mem${mi}, w_mem${mi}_pages, ${d.c}, w_data${seg}, w_dlen${seg}, ${s.c}, ${n.c});`);
          break;
        }
        case 9: {
          const seg = tx.r.uleb();
          tx.emit(`w_dlen${seg} = 0;`);
          break;
        }
        case 10: {
          // memory.copy dst src (d, s, n)
          const md = tx.r.uleb();
          const ms = tx.r.uleb();
          const n = tx.pop();
          const s = tx.pop();
          const d = tx.pop();
          tx.flushIf((e) => e.mem);
          tx.emit(`w_mem_copy(w_mem${md}, w_mem${md}_pages, ${d.c}, w_mem${ms}, w_mem${ms}_pages, ${s.c}, ${n.c});`);
          break;
        }
        case 11: {
          // memory.fill mem (d, v, n)
          const mi = tx.r.uleb();
          const n = tx.pop();
          const v = tx.pop();
          const d = tx.pop();
          tx.flushIf((e) => e.mem);
          tx.emit(`w_mem_fill(w_mem${mi}, w_mem${mi}_pages, ${d.c}, ${v.c}, ${n.c});`);
          break;
        }
        default:
          tx.outside(`instruction 0xfc ${sub}`);
      }
      break;
    }
    default:
      return false;
  }
  return true;
}
