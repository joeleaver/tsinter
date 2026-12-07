/* Reference instructions and the 0xfb (GC) prefix, in each profile's
 * object model (RxObj for regex, the runner's WObj for whole programs). */
import { readHeapType } from "../wasm-decode.js";
import { type BodyTx, atom, merge, type SE, nnc } from "./body-state.js";
import { STORAGE_CT, STORAGE_SIZE, ACC } from "./layout.js";
import { REGEX_GC_OPS } from "./regex-subset.js";

/** Reference instructions and the 0xfb (GC) prefix, which each profile
 * translates against its own object model. Answers whether `op` is one of
 * them. */
export function translateReference(tx: BodyTx, op: number): boolean {
  switch (op) {
    // ── references
    case 0xd0: {
      if (!tx.whole) {
        tx.r.sleb();
        tx.stack.push(atom("((RxObj *)0)", "ref"));
      } else {
        readHeapType(tx.r);
        tx.stack.push(atom("((WObj *)0)", "ref"));
      }
      break;
    }
    case 0xd1: {
      const a = tx.pop();
      tx.pushPure(merge(`(${a.c} == 0)`, "i32", a));
      break;
    }
    case 0xd2: {
      const fidx = tx.r.uleb();
      tx.stack.push(atom(`((WObj *)(void *)&${tx.cx.fnName.get(fidx)!})`, "ref", true));
      break;
    }
    case 0xd3: {
      tx.bin("i32", (a, b) => `(${a} == ${b})`);
      break;
    }
    case 0xd4: {
      // ref.as_non_null
      const a = tx.pop();
      if (a.nn) tx.stack.push(a);
      else tx.pushEffect(`w_nn(${a.c})`, "ref", true);
      break;
    }
    case 0xd5:
    case 0xd6: {
      // br_on_null / br_on_non_null
      const depth = tx.r.uleb();
      const a = tx.materialize(tx.pop());
      const tf = tx.frames[tx.frames.length - 1 - depth]!;
      const n = tf.kind === "loop" ? 0 : tf.results.length;
      // the branch carries the values under the reference (and, for
      // br_on_non_null, the reference itself)
      if (op === 0xd5) {
        for (let k = tx.stack.length - n; k < tx.stack.length; k++) tx.stack[k] = tx.materialize(tx.stack[k]!);
        const save = tx.lines.length;
        tx.branch(depth);
        const b = tx.lines.splice(save).map((l) => l.trim());
        tx.emit(`if (${a.c} == 0) { ${b.join(" ")} }`);
        tx.stack.push({ ...a, nn: true });
      } else {
        for (let k = tx.stack.length - (n - 1); k < tx.stack.length; k++) tx.stack[k] = tx.materialize(tx.stack[k]!);
        tx.stack.push({ ...a, nn: true });
        const save = tx.lines.length;
        tx.branch(depth);
        const b = tx.lines.splice(save).map((l) => l.trim());
        tx.emit(`if (${a.c} != 0) { ${b.join(" ")} }`);
        tx.stack.pop();
      }
      break;
    }
    case 0xfb: {
      const sub = tx.r.uleb();
      if (!tx.whole && !REGEX_GC_OPS.has(sub)) throw new Error(`wasm2c: GC instruction 0xfb ${sub} is outside the subset (function ${tx.fi})`);
      if (!tx.whole) {
        translateRegexGc(tx, sub);
        break;
      }
      translateWholeGc(tx, sub);
      break;
    }
    default:
      return false;
  }
  return true;
}

/** The regex profile's GC instructions (its object model, RxObj). */
function translateRegexGc(tx: BodyTx, sub: number): void {
  switch (sub) {
    case 0x00: {
      // struct.new
      const ti = tx.r.uleb();
      const st = tx.m.types[ti];
      if (st === undefined || st.kind !== "struct") throw new Error("wasm2c: struct.new of a non-struct type");
      const vals = st.fields.map(() => tx.pop()).reverse();
      const n = tx.temp("ref");
      tx.emit(`${n} = ${tx.P}new_struct(${ti}, ${st.fields.length});`);
      vals.forEach((v, k) => tx.emit(st.fields[k] === "ref" ? `${tx.P}sf(${n})[${k}].r = ${v.c};` : `${tx.P}sf(${n})[${k}].i = ${v.c};`));
      tx.stack.push(atom(n, "ref"));
      break;
    }
    case 0x02: {
      // struct.get
      const ti = tx.r.uleb();
      const fidx = tx.r.uleb();
      const st = tx.m.types[ti];
      if (st === undefined || st.kind !== "struct") throw new Error("wasm2c: struct.get of a non-struct type");
      const a = tx.pop();
      const fk = st.fields[fidx]!;
      if (fk === "i8" || fk === "i16") throw new Error("wasm2c: packed struct fields are outside the subset");
      tx.stack.push({ ...merge(`${tx.P}sf(${tx.P}nn(${a.c}))[${fidx}].${fk === "ref" ? "r" : "i"}`, fk === "ref" ? "ref" : "i32", a), mem: true });
      break;
    }
    case 0x07: {
      // array.new_default
      const ti = tx.r.uleb();
      const len = tx.pop();
      tx.pushEffect(`${tx.P}new_array(${ti}, ${tx.cx.elemSize(tx.arrElem(ti))}, ${len.c})`, "ref");
      break;
    }
    case 0x08: {
      // array.new_fixed
      const ti = tx.r.uleb();
      const n = tx.r.uleb();
      const e = tx.arrElem(ti);
      const vals: SE[] = [];
      for (let k = 0; k < n; k++) vals.push(tx.pop());
      vals.reverse();
      const t = tx.temp("ref");
      tx.emit(`${t} = ${tx.P}new_array(${ti}, ${tx.cx.elemSize(e)}, ${n});`);
      vals.forEach((v, k) => tx.emit(`${tx.P}set_${e}(${t}, ${k}, ${v.c});`));
      tx.stack.push(atom(t, "ref"));
      break;
    }
    case 0x09: {
      // array.new_data
      const ti = tx.r.uleb();
      const di = tx.r.uleb();
      const len = tx.pop();
      const off = tx.pop();
      const seg = tx.m.datas[di];
      if (seg === undefined) throw new Error("wasm2c: array.new_data names a missing segment");
      tx.pushEffect(`${tx.P}new_data(${ti}, ${tx.cx.elemSize(tx.arrElem(ti))}, ${tx.P}data${di}, ${seg.bytes.length}, ${off.c}, ${len.c})`, "ref");
      break;
    }
    case 0x0b:
    case 0x0c:
    case 0x0d: {
      // array.get / get_s / get_u
      const ti = tx.r.uleb();
      const e = tx.arrElem(ti);
      const idx = tx.pop();
      const a = tx.pop();
      let fn: string;
      if (e === "i8") fn = sub === 0x0c ? "get_s8" : "get_u8";
      else if (e === "i16") fn = sub === 0x0c ? "get_s16" : "get_u16";
      else fn = `get_${e}`;
      if ((e === "i32" || e === "ref") && sub !== 0x0b) throw new Error("wasm2c: get_s/get_u on an unpacked array");
      tx.stack.push({ ...merge(`${tx.P}${fn}(${a.c}, ${idx.c})`, e === "ref" ? "ref" : "i32", a, idx), mem: true });
      break;
    }
    case 0x0e: {
      // array.set
      const ti = tx.r.uleb();
      const e = tx.arrElem(ti);
      const v = tx.pop();
      const idx = tx.pop();
      const a = tx.pop();
      tx.flushIf((x) => x.mem);
      tx.emit(`${tx.P}set_${e}(${a.c}, ${idx.c}, ${v.c});`);
      break;
    }
    case 0x0f: {
      // array.len
      const a = tx.pop();
      tx.stack.push(merge(`${tx.P}len(${a.c})`, "i32", a));
      break;
    }
    case 0x11: {
      // array.copy
      const dt = tx.r.uleb();
      const st = tx.r.uleb();
      const n = tx.pop();
      const si = tx.pop();
      const s = tx.pop();
      const di = tx.pop();
      const d = tx.pop();
      const de = tx.arrElem(dt);
      if (de !== tx.arrElem(st)) throw new Error("wasm2c: array.copy between element types");
      tx.flushIf((x) => x.mem);
      tx.emit(`${tx.P}copy(${d.c}, ${di.c}, ${s.c}, ${si.c}, ${n.c}, ${tx.cx.elemSize(de)});`);
      break;
    }
    default:
      throw new Error(`wasm2c: GC instruction 0xfb ${sub} is outside the subset (function ${tx.fi})`);
  }
}

/** The whole-program profile's GC instructions (the runner's object
 * model: an 8-byte header — canonical type id, array length — then the
 * fields at their natural alignment, or the elements). */
function translateWholeGc(tx: BodyTx, sub: number): void {
  const Wc = tx.W!;
  switch (sub) {
    case 0x00:
    case 0x01: {
      // struct.new / struct.new_default
      const ti = tx.r.uleb();
      const st = tx.structType(ti);
      const L = Wc.layouts.get(ti)!;
      const vals = sub === 0x00 ? st.fields.map(() => tx.pop()).reverse() : [];
      const n = tx.temp("ref");
      tx.emit(`${n} = w_new_struct(${Wc.C.cid[ti]}u, ${L.size}u);`);
      vals.forEach((v, k) => tx.emit(`W_FLD(${n}, ${STORAGE_CT[st.fields[k]!]}, ${L.offs[k]}) = ${st.fields[k] === "i8" || st.fields[k] === "i16" ? `(${STORAGE_CT[st.fields[k]!]})(${v.c})` : v.c};`));
      tx.stack.push(atom(n, "ref", true));
      break;
    }
    case 0x02:
    case 0x03:
    case 0x04: {
      // struct.get / get_s / get_u
      const ti = tx.r.uleb();
      const fidx = tx.r.uleb();
      const st = tx.structType(ti);
      const L = Wc.layouts.get(ti)!;
      const a = tx.pop();
      const fk = st.fields[fidx]!;
      let x = `W_FLD(${nnc(a)}, ${STORAGE_CT[fk]}, ${L.offs[fidx]})`;
      if (fk === "i8") x = sub === 0x03 ? `(int32_t)(int8_t)${x}` : `(int32_t)${x}`;
      else if (fk === "i16") x = sub === 0x03 ? `(int32_t)(int16_t)${x}` : `(int32_t)${x}`;
      tx.pushEffect(x, fk === "i8" || fk === "i16" ? "i32" : fk, st.fieldNN[fidx]);
      break;
    }
    case 0x05: {
      // struct.set
      const ti = tx.r.uleb();
      const fidx = tx.r.uleb();
      const st = tx.structType(ti);
      const L = Wc.layouts.get(ti)!;
      const v = tx.pop();
      const a = tx.pop();
      tx.flushIf((x) => x.mem);
      const fk = st.fields[fidx]!;
      tx.emit(`W_FLD(${nnc(a)}, ${STORAGE_CT[fk]}, ${L.offs[fidx]}) = ${fk === "i8" || fk === "i16" ? `(${STORAGE_CT[fk]})(${v.c})` : v.c};`);
      break;
    }
    case 0x06:
    case 0x07: {
      // array.new (fill value) / array.new_default
      const ti = tx.r.uleb();
      const at = tx.arrType(ti);
      const len = tx.pop();
      const v = sub === 0x06 ? tx.pop() : null;
      const n = tx.temp("ref");
      tx.emit(`${n} = w_new_array(${Wc.C.cid[ti]}u, ${STORAGE_SIZE[at.elem]}u, ${len.c});`);
      if (v !== null) tx.emit(`w_afill_${ACC[at.elem]}(${n}, 0, ${v.c}, ${len.c});`);
      tx.stack.push(atom(n, "ref", true));
      break;
    }
    case 0x08: {
      // array.new_fixed
      const ti = tx.r.uleb();
      const cnt = tx.r.uleb();
      const at = tx.arrType(ti);
      const vals: SE[] = [];
      for (let k = 0; k < cnt; k++) vals.push(tx.pop());
      vals.reverse();
      const n = tx.temp("ref");
      tx.emit(`${n} = w_new_array(${Wc.C.cid[ti]}u, ${STORAGE_SIZE[at.elem]}u, ${cnt});`);
      vals.forEach((v, k) => tx.emit(`W_EL(${n}, ${STORAGE_CT[at.elem]})[${k}] = ${at.elem === "i8" || at.elem === "i16" ? `(${STORAGE_CT[at.elem]})(${v.c})` : v.c};`));
      tx.stack.push(atom(n, "ref", true));
      break;
    }
    case 0x09: {
      // array.new_data
      const ti = tx.r.uleb();
      const di = tx.r.uleb();
      const at = tx.arrType(ti);
      const len = tx.pop();
      const off = tx.pop();
      if (Wc.m.datas[di] === undefined) throw new Error("wasm2c: array.new_data names a missing segment");
      tx.pushEffect(`w_new_array_data(${Wc.C.cid[ti]}u, ${STORAGE_SIZE[at.elem]}u, w_data${di}, w_dlen${di}, ${off.c}, ${len.c})`, "ref", true);
      break;
    }
    case 0x0b:
    case 0x0c:
    case 0x0d: {
      // array.get / get_s / get_u
      const ti = tx.r.uleb();
      const at = tx.arrType(ti);
      const e = at.elem;
      const idx = tx.pop();
      const a = tx.pop();
      let acc: string;
      if (e === "i8") acc = sub === 0x0c ? "i8s" : "i8u";
      else if (e === "i16") acc = sub === 0x0c ? "i16s" : "i16u";
      else acc = ACC[e];
      tx.pushEffect(`w_aget${a.nn ? "n" : ""}_${acc}(${a.c}, ${idx.c})`, e === "i8" || e === "i16" ? "i32" : e, at.elemNN);
      break;
    }
    case 0x0e: {
      // array.set
      const ti = tx.r.uleb();
      const e = tx.arrElem(ti);
      const v = tx.pop();
      const idx = tx.pop();
      const a = tx.pop();
      tx.flushIf((x) => x.mem);
      tx.emit(`w_aset${a.nn ? "n" : ""}_${ACC[e]}(${a.c}, ${idx.c}, ${v.c});`);
      break;
    }
    case 0x0f: {
      // array.len
      const a = tx.pop();
      if (a.nn) tx.pushPure(merge(`(int32_t)W_LEN(${a.c})`, "i32", a));
      else tx.pushEffect(`(int32_t)W_LEN(w_nn(${a.c}))`, "i32");
      break;
    }
    case 0x10: {
      // array.fill (a, off, v, n)
      const ti = tx.r.uleb();
      const e = tx.arrElem(ti);
      const n = tx.pop();
      const v = tx.pop();
      const off = tx.pop();
      const a = tx.pop();
      tx.flushIf((x) => x.mem);
      tx.emit(`w_afill_${ACC[e]}(${nnc(a)}, ${off.c}, ${v.c}, ${n.c});`);
      break;
    }
    case 0x11: {
      // array.copy
      const dt = tx.r.uleb();
      const stt = tx.r.uleb();
      const n = tx.pop();
      const si = tx.pop();
      const s = tx.pop();
      const di = tx.pop();
      const d = tx.pop();
      const de = tx.arrElem(dt);
      if (STORAGE_SIZE[de] !== STORAGE_SIZE[tx.arrElem(stt)]) throw new Error("wasm2c: array.copy between element types");
      tx.flushIf((x) => x.mem);
      tx.emit(`w_acopy(${d.c}, ${di.c}, ${s.c}, ${si.c}, ${n.c}, ${STORAGE_SIZE[de]}u);`);
      break;
    }
    case 0x12: {
      // array.init_data (a, d, s, n)
      const ti = tx.r.uleb();
      const di = tx.r.uleb();
      const e = tx.arrElem(ti);
      const n = tx.pop();
      const s = tx.pop();
      const d = tx.pop();
      const a = tx.pop();
      tx.flushIf((x) => x.mem);
      tx.emit(`w_ainit_data(${a.c}, ${d.c}, w_data${di}, w_dlen${di}, ${s.c}, ${n.c}, ${STORAGE_SIZE[e]}u);`);
      break;
    }
    case 0x14:
    case 0x15: {
      // ref.test (ref ht) / ref.test (ref null ht)
      const ht = readHeapType(tx.r);
      const a = tx.materialize(tx.pop());
      const test = tx.castTest(ht, a.c);
      tx.pushPure(merge(a.nn ? `(${test})` : `(${a.c} ? ${test} : ${sub === 0x15 ? 1 : 0})`, "i32", a));
      break;
    }
    case 0x16:
    case 0x17: {
      // ref.cast (ref ht) / ref.cast (ref null ht)
      const ht = readHeapType(tx.r);
      const a = tx.materialize(tx.pop());
      const test = tx.castTest(ht, a.c);
      if (test !== "1" || sub === 0x16) {
        const cond = a.nn ? `!(${test})` : `(${a.c} ? !(${test}) : ${sub === 0x16 ? 1 : 0})`;
        if (cond !== "!(1)") tx.emit(`if (W_UNLIKELY(${cond})) w_trap(W_TRAP_CAST);`);
      }
      tx.stack.push({ ...a, nn: sub === 0x16 || a.nn === true });
      break;
    }
    default:
      tx.outside(`GC instruction 0xfb ${sub}`);
  }
}
