/* RegexInterpreterBuilder part: its support — the fixed \s / \S range
 * tables (buildFixedRangeTable), the cache of built functions
 * (cached), the ref types of the capture array, the bytecode and the
 * subject, and the little-endian bytecode operand reads (readU8,
 * readU16, readU32).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32, type ValType } from "../module.js";
import { Code } from "../code.js";
import type { CharRange } from "../regex-compiler-tables.js";
import type { FixedRangeTable } from "./range-table.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpSupportPart = {
  /** Builds a FIXED range table for REOP_space/REOP_not_space (see
   * FixedRangeTable's own doc comment on why they need one at all): the
   * (low, high) operand pairs of the REOP_range / REOP_range32 the
   * compiler would emit for this class (re_emit_range, libregexp.c) —
   * 16-bit pairs when the highest real bound fits, else 32-bit; a high
   * bound is inclusive, and the 0xffffffff sentinel of an inverted set
   * reads as 0xffff in a 16-bit table. The runtime reads only the pairs
   * (n travels as a compile-time constant), never an opcode or a length. */
  buildFixedRangeTable(cr: CharRange): FixedRangeTable {
    const n = cr.length / 2;
    let high = cr[cr.length - 1]!;
    if (high === 0xffffffff) high = cr[cr.length - 2]!;
    const is32 = high > 0xffff;
    const bytes = new Uint8Array(n * (is32 ? 8 : 4));
    const dv = new DataView(bytes.buffer);
    for (let i = 0; i < n; i++) {
      const lo = cr[2 * i]!;
      let hi = cr[2 * i + 1]! - 1;
      if (is32) {
        dv.setUint32(i * 8, lo, true);
        dv.setUint32(i * 8 + 4, hi >>> 0, true);
      } else {
        if (hi === 0xfffffffe) hi = 0xffff;
        dv.setUint16(i * 4, lo, true);
        dv.setUint16(i * 4 + 2, hi, true);
      }
    }
    const offset = this.mb.internData(bytes);
    return { offset, length: bytes.length, n, is32 };
  },

  cached(name: string, build: () => number): number {
    const existing = this.fns.get(name);
    if (existing !== undefined) return existing;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  },

  capRefType(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.capType };
  },

  bcRefType(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bcType };
  },

  strRefType(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  },

  /** readU8/readU16/readU32 — little-endian operand reads from the
   * bytecode array at a given position, matching RegexByteWriter's own
   * readU16/readU32 (the retired regex-bytewriter.ts) but reading from a wasm GC
   * array instead of a JS number[]. Each returns a FUNCTION INDEX
   * (declared once, cached) taking (bc, pos) as its OWN wasm-level
   * params — this TS method has no parameters itself, it just builds
   * (or returns the already-built) callee. */
  readU8(): number {
    return this.cached("readU8", () => {
      const BC = 0;
      const POS = 1;
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), I32], [I32]), "%w.re.readU8");
      const c = new Code();
      c.localGet(BC);
      c.localGet(POS);
      c.arrayGetU(this.bcType);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  readU16(): number {
    return this.cached("readU16", () => {
      const BC = 0;
      const POS = 1;
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), I32], [I32]), "%w.re.readU16");
      const c = new Code();
      c.localGet(BC);
      c.localGet(POS);
      c.arrayGetU(this.bcType);
      c.localGet(BC);
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.bcType);
      c.i32Const(8);
      c.i32Shl();
      c.i32Or();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  readU32(): number {
    return this.cached("readU32", () => {
      const BC = 0;
      const POS = 1;
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), I32], [I32]), "%w.re.readU32");
      const c = new Code();
      for (let byteIdx = 0; byteIdx < 4; byteIdx++) {
        c.localGet(BC);
        c.localGet(POS);
        if (byteIdx > 0) {
          c.i32Const(byteIdx);
          c.i32Add();
        }
        c.arrayGetU(this.bcType);
        if (byteIdx > 0) {
          c.i32Const(byteIdx * 8);
          c.i32Shl();
        }
        if (byteIdx > 0) c.i32Or();
      }
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    buildFixedRangeTable: (typeof reInterpSupportPart)["buildFixedRangeTable"];
    cached: (typeof reInterpSupportPart)["cached"];
    capRefType: (typeof reInterpSupportPart)["capRefType"];
    bcRefType: (typeof reInterpSupportPart)["bcRefType"];
    strRefType: (typeof reInterpSupportPart)["strRefType"];
    readU8: (typeof reInterpSupportPart)["readU8"];
    readU16: (typeof reInterpSupportPart)["readU16"];
    readU32: (typeof reInterpSupportPart)["readU32"];
  }
}
