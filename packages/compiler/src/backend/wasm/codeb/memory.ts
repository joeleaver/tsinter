/* Code part: linear memory: the loads and stores (in our memory or a
 * named one) and the bulk memory instructions.
 *
 * Installed on Code.prototype by installPart (code.ts). */
import { emission } from "./state.js";
import type { Code } from "../code.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const codeMemoryPart = {
  i32Store8(): void {
    this.w.u8(0x3a);
    this.memarg(0, 0);
  },

  /** i32.store16 — a 2-byte little-endian write (#227: fetch's UTF-16
   * request runs). No alignment claimed, as i32Store8. */
  i32Store16(): void {
    this.w.u8(0x3b);
    this.memarg(0, 0);
  },

  /** i32.load16_u — zero-extends a 16-bit little-endian read from linear
   * memory to i32. INC-26 P1's first INBOUND read: every prior instruction
   * of Code (code.ts, now codeb/) only ever WRITES to memory (the host
   * reads it back on the JS side); hostStr's contract is the host WRITING UTF-16 code units into
   * memory for the module to read back, which needs an actual load for the
   * first time. Alignment 0 (no alignment claimed), matching i32Store8's
   * own conservative stance — the dynamic address this pairs with is not
   * guaranteed 2-byte aligned by construction. */
  i32Load16U(): void {
    this.w.u8(0x2f);
    this.memarg(0, 0);
  },

  /** i32.load8_u — zero-extends an 8-bit read from linear memory to i32.
   * INC-26 P5 3C-1 (brief-p5-delta-3c.txt 0c29d591, PERMIT-HUNK): the
   * stats record's three boolean fields (fs.ts) read a single raw byte
   * each. Same conservative alignment stance as i32Load16U/i32Store8
   * above — no claim, the dynamic address is not guaranteed aligned by
   * construction. */
  i32Load8U(): void {
    this.w.u8(0x2d);
    this.memarg(0, 0);
  },

  /** f64.load — an 8-byte little-endian read from linear memory. INC-26
   * P5 3C-1: the stats record's size/mtimeMs fields, written by the HOST
   * through a DataView (N-1 — slot B is only 2-byte aligned, so a
   * Float64Array throws on 5 of 6 bases); the MODULE's own read side is
   * unconstrained (an alignment HINT, never a requirement), so 0 here is
   * correct regardless of the field's true byte offset. */
  f64Load(): void {
    this.w.u8(0x2b);
    this.memarg(0, 0);
  },

  /** f64.store — an 8-byte little-endian write, alignment hint 0 (the
   * FileHandle ops' position/length word in slot A). */
  f64Store(): void {
    this.w.u8(0x39);
    this.memarg(0, 0);
  },

  /** i64.load — an 8-byte little-endian read, alignment hint 0. */
  i64Load(): void {
    this.w.u8(0x29);
    this.memarg(0, 0);
  },

  /** i32.store — a 4-byte little-endian write to linear memory. INC-26
   * P5 3C-1: op 14's retry record (maxRetries, retryDelay), written by
   * the MODULE for the HOST to read back through a DataView (cp1b, M-24
   * — slot B sits at 2 mod 4 on every odd-code-unit path, so an
   * Int32Array on the HOST side would throw; the module's own write side
   * is unconstrained the same way f64Load's read side is). */
  i32Store(): void {
    this.w.u8(0x36);
    this.memarg(0, 0);
  },

  /** The memarg-offset loads and stores zlib.ts's work area reads through:
   * the address on the stack plus a constant `off` (a region's offset in
   * the area). No alignment claimed, as the forms above. */
  load8UAt(off: number): void {
    this.w.u8(0x2d);
    this.memarg(0, off);
  },

  load16UAt(off: number): void {
    this.w.u8(0x2f);
    this.memarg(0, off);
  },

  load32At(off: number): void {
    this.w.u8(0x28);
    this.memarg(0, off);
  },

  store8At(off: number): void {
    this.w.u8(0x3a);
    this.memarg(0, off);
  },

  store16At(off: number): void {
    this.w.u8(0x3b);
    this.memarg(0, off);
  },

  store32At(off: number): void {
    this.w.u8(0x36);
    this.memarg(0, off);
  },

  /** memory.copy (dest, src, n) — memmove semantics. */
  memoryCopy(dst: number = emission.ourMem, src: number = emission.ourMem): void {
    this.w.u8(0xfc);
    this.w.uleb(10);
    this.w.uleb(dst);
    this.w.uleb(src);
  },

  /** memory.fill (dest, byte, n). */
  memoryFill(): void {
    this.w.u8(0xfc);
    this.w.uleb(11);
    this.w.uleb(emission.ourMem);
  },

  /** memory.init (dest, srcOffset, n) from passive data segment `seg`. */
  memoryInit(seg: number): void {
    this.w.u8(0xfc);
    this.w.uleb(8);
    this.w.uleb(seg);
    this.w.uleb(emission.ourMem);
  },

  memorySize(): void {
    this.w.u8(0x3f);
    this.w.uleb(emission.ourMem);
  },

  memoryGrow(): void {
    this.w.u8(0x40);
    this.w.uleb(emission.ourMem);
  },

  /** The island bridge's loads and stores on the ENGINE's memory
   * (memory 0 of an engine-carrying module), whatever memory the tier's
   * own instructions address. */
  load16UIn(mem: number, off: number): void {
    this.w.u8(0x2f);
    this.memarg(0, off, mem);
  },

  store16In(mem: number, off: number): void {
    this.w.u8(0x3b);
    this.memarg(0, off, mem);
  },

  load8UIn(mem: number, off: number): void {
    this.w.u8(0x2d);
    this.memarg(0, off, mem);
  },

  load32In(mem: number, off: number): void {
    this.w.u8(0x28);
    this.memarg(0, off, mem);
  },

  store8In(mem: number, off: number): void {
    this.w.u8(0x3a);
    this.memarg(0, off, mem);
  },

  store32In(mem: number, off: number): void {
    this.w.u8(0x36);
    this.memarg(0, off, mem);
  },

  /** i64.store in our memory (library mode's setF64). */
  store64At(off: number): void {
    this.w.u8(0x37);
    this.memarg(0, off);
  },

  store64In(mem: number, off: number): void {
    this.w.u8(0x37);
    this.memarg(0, off, mem);
  },
} satisfies ThisType<Code> & PartMethods;

declare module "../code.js" {
  interface Code {
    i32Store8: (typeof codeMemoryPart)["i32Store8"];
    i32Store16: (typeof codeMemoryPart)["i32Store16"];
    i32Load16U: (typeof codeMemoryPart)["i32Load16U"];
    i32Load8U: (typeof codeMemoryPart)["i32Load8U"];
    f64Load: (typeof codeMemoryPart)["f64Load"];
    f64Store: (typeof codeMemoryPart)["f64Store"];
    i64Load: (typeof codeMemoryPart)["i64Load"];
    i32Store: (typeof codeMemoryPart)["i32Store"];
    load8UAt: (typeof codeMemoryPart)["load8UAt"];
    load16UAt: (typeof codeMemoryPart)["load16UAt"];
    load32At: (typeof codeMemoryPart)["load32At"];
    store8At: (typeof codeMemoryPart)["store8At"];
    store16At: (typeof codeMemoryPart)["store16At"];
    store32At: (typeof codeMemoryPart)["store32At"];
    memoryCopy: (typeof codeMemoryPart)["memoryCopy"];
    memoryFill: (typeof codeMemoryPart)["memoryFill"];
    memoryInit: (typeof codeMemoryPart)["memoryInit"];
    memorySize: (typeof codeMemoryPart)["memorySize"];
    memoryGrow: (typeof codeMemoryPart)["memoryGrow"];
    load16UIn: (typeof codeMemoryPart)["load16UIn"];
    store16In: (typeof codeMemoryPart)["store16In"];
    load8UIn: (typeof codeMemoryPart)["load8UIn"];
    load32In: (typeof codeMemoryPart)["load32In"];
    store8In: (typeof codeMemoryPart)["store8In"];
    store32In: (typeof codeMemoryPart)["store32In"];
    store64At: (typeof codeMemoryPart)["store64At"];
    store64In: (typeof codeMemoryPart)["store64In"];
  }
}
