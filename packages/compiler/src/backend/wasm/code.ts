/* The instruction-level opcode knowledge, one method per instruction the
 * tier emits — shared by the emitter walk and the runtime-helper builders
 * (numfmt.ts). Declaration-level bytes live in ModuleBuilder; integer
 * encodings in ByteWriter. */
import { ByteWriter } from "./bytes.js";
import { countDynAlloc } from "./ic-stats.js";
import type { ValType } from "./module.js";

/** The memory index of the module's OWN linear memory: 0, except in a
 * module that carries the island engine (ModuleBuilder.
 * reserveEngineMemory), where the engine owns memory 0 and ours is 1. A
 * memarg naming memory 0 keeps the single-memory encoding, so a module
 * without the engine is byte-identical to one built before multi-memory
 * existed here. Set by ModuleBuilder only. */
let ourMem = 0;

export function setOurMemoryIndex(n: number): void {
  ourMem = n;
}

/** The memory index memory instructions are being built for right now —
 * ModuleBuilder.setBody checks it against its own, so a body built while
 * a DIFFERENT builder's setting was live fails loudly instead of naming
 * the wrong memory. */
export function currentOurMemoryIndex(): number {
  return ourMem;
}

/** The flat string array type (`$chars`) of the module being emitted —
 * set by the Assembler for the length of one emission (like `ourMem`),
 * null otherwise. refCast/refCastNull refuse it: a string value may be a
 * concatenation node (strings unit S2), so the only crossing to `$chars`
 * is strings.ts emitFlat/emitFlatCast (castChars, inside it). */
let charsType: number | null = null;

export function setCharsType(t: number | null): void {
  charsType = t;
}

function guardChars(typeIndex: number): void {
  if (charsType !== null && typeIndex === charsType) {
    throw new Error("wasm emitter bug: a raw ref.cast to the flat string type — route it through strings.ts emitFlat/emitFlatCast (a string value may be a concatenation node)");
  }
}

/** The struct types whose LAST fields are i32 slots that start 0, and how
 * many: the identity-hash slot (`idh`; docs/design/object-keys.md) of
 * vectors, records and errT, and the S156 integrity level of a live record
 * or $bytes — and, flagged (addNullTailType), a last `(ref null eq)`
 * slot that starts null. Every `struct.new` of one pushes the zeros here,
 * so no allocation site spells them. Set per emission, like `charsType`. */
let zeroTail: Map<number, number> = new Map();

export function resetZeroTailTypes(): void {
  zeroTail = new Map();
}

/** Installs `s`, answering the map it replaces (a nested module build —
 * regex-engine-module.ts — runs with its own, empty). */
export function swapZeroTailTypes(s: Map<number, number>): Map<number, number> {
  const old = zeroTail;
  zeroTail = s;
  return old;
}

/** The zeroTail flag of a type whose very last field, past its zero i32
 * slots, is a nullable `eq` ref that starts null: an array-extending
 * interface's extras table (assembler/extras/extras.ts). */
const NULL_TAIL = 1 << 16;

/** Type `t` ends in `count` zero-started i32 slots. */
export function addZeroTailType(t: number, count = 1): void {
  zeroTail.set(t, (zeroTail.get(t) ?? 0) & NULL_TAIL | count);
}

/** Type `t` ends in one null-started `(ref null eq)` slot, after its zero
 * i32 slots (if any). */
export function addNullTailType(t: number): void {
  zeroTail.set(t, (zeroTail.get(t) ?? 0) | NULL_TAIL);
}

/** The engine's memory (memory 0 of an engine-carrying module). */
export const ENGINE_MEMORY = 0;

/** Library mode (docs/design/wasm-library-mode.md §2.5): every trap the
 * module emits first calls the failure reporter (`%lib.trap`, which hands
 * the failure's text to the profile's report import and marks the instance
 * stopped). Null outside library mode — the bytes are then unchanged. */
let trapHook: number | null = null;

export function setTrapHook(funcIndex: number | null): void {
  trapHook = funcIndex;
}

/** Library mode (SEMANTICS.md S146): `%lib.canonNaN(f64) → f64`, called
 * where a float's bits become observable (a typed-array or DataView store,
 * the boundary), so every NaN has the one payload 0x7ff8000000000000 on
 * every engine. Null outside library mode — nothing is emitted. */
let canonNaNFunc: number | null = null;

export function setCanonNaNFunc(funcIndex: number | null): void {
  canonNaNFunc = funcIndex;
}

export class Code {
  readonly w = new ByteWriter();

  /** memarg: alignment exponent, then (multi-memory) the memory index
   * flagged by bit 6 when it is not 0, then the offset. */
  private memarg(align: number, off: number, mem: number = ourMem): void {
    if (mem === 0) {
      this.w.uleb(align);
    } else {
      this.w.uleb(align | 0x40);
      this.w.uleb(mem);
    }
    this.w.uleb(off);
  }

  bytes(): Uint8Array {
    return this.w.bytes();
  }

  /** A Code whose traps must not call the reporter (the reporter itself). */
  noTrapHook = false;
  /** Library mode's call-depth counter (SEMANTICS.md S142): code run
   * before every `return` of a user function's body. */
  returnHook: ((c: Code) => void) | null = null;

  /** [f64] → [f64] with a NaN made canonical (library mode only). */
  canonNaN(): void {
    if (canonNaNFunc === null) return;
    this.w.u8(0x10);
    this.w.uleb(canonNaNFunc);
  }

  unreachable(): void {
    if (trapHook !== null && !this.noTrapHook) {
      this.w.u8(0x10);
      this.w.uleb(trapHook);
    }
    this.w.u8(0x00);
  }
  loop(): void {
    this.w.u8(0x03);
    this.w.u8(0x40); // void block type
  }
  block(): void {
    this.w.u8(0x02);
    this.w.u8(0x40);
  }
  /** A block with one result of any value type (the if-result encoding). */
  blockResult(t: ValType): void {
    this.w.u8(0x02);
    this.blockTypeOf(t);
  }
  /** br_on_non_null: branch with the non-null reference, else fall
   * through with nothing left (the null is dropped). */
  brOnNonNull(depth: number): void {
    this.w.u8(0xd6);
    this.w.uleb(depth);
  }
  /** A block with one f64 result. */
  blockF64(): void {
    this.w.u8(0x02);
    this.w.u8(0x7c);
  }
  /** select (untyped: both operands numeric), the i32 condition on top. */
  select(): void {
    this.w.u8(0x1b);
  }
  ifVoid(): void {
    this.w.u8(0x04);
    this.w.u8(0x40);
  }
  /** if with one result — blocktype is the valtype encoding (allowed by
   * the blocktype grammar alongside 0x40 and s33 type indices). */
  ifResult(t: ValType): void {
    this.w.u8(0x04);
    this.blockTypeOf(t);
  }
  private blockTypeOf(t: ValType): void {
    switch (t.kind) {
      case "i32":
        this.w.u8(0x7f);
        break;
      case "i64":
        this.w.u8(0x7e);
        break;
      case "f64":
        this.w.u8(0x7c);
        break;
      case "ref":
        this.w.u8(t.nullable ? 0x63 : 0x64);
        this.w.sleb(t.typeIndex);
        break;
    }
  }
  else_(): void {
    this.w.u8(0x05);
  }
  end(): void {
    this.w.u8(0x0b);
  }
  br(depth: number): void {
    this.w.u8(0x0c);
    this.w.uleb(depth);
  }
  brIf(depth: number): void {
    this.w.u8(0x0d);
    this.w.uleb(depth);
  }
  /** br_table — an indexed branch: the top-of-stack i32 selects an entry in
   * `labels` by position (out-of-range selects `defaultLabel`, per the
   * br_table spec — no separate bounds check needed at a call site). Every
   * label is a RAW relative depth, same convention as br/brIf above — the
   * regex interpreter's opcode dispatch is this method's first caller. */
  brTable(labels: number[], defaultLabel: number): void {
    this.w.u8(0x0e);
    this.w.uleb(labels.length);
    for (const l of labels) this.w.uleb(l);
    this.w.uleb(defaultLabel);
  }
  return_(): void {
    if (this.returnHook !== null) this.returnHook(this);
    this.w.u8(0x0f);
  }
  call(funcIndex: number): void {
    this.w.u8(0x10);
    this.w.uleb(funcIndex);
  }
  /** Indirect call through a typed function reference. */
  callRef(typeIndex: number): void {
    this.w.u8(0x14);
    this.w.uleb(typeIndex);
  }
  refFunc(funcIndex: number): void {
    this.w.u8(0xd2);
    this.w.uleb(funcIndex);
  }
  /** ref.cast (ref $t) — traps when the value isn't a $t (the closure
   * env downcast can never fail by construction). Never to the flat
   * string array type: see castChars. */
  refCast(typeIndex: number): void {
    guardChars(typeIndex);
    this.w.u8(0xfb);
    this.w.uleb(0x16);
    this.w.sleb(typeIndex);
  }
  /** ref.cast (ref null $t) — refCast that passes null through. */
  refCastNull(typeIndex: number): void {
    guardChars(typeIndex);
    this.w.u8(0xfb);
    this.w.uleb(0x17);
    this.w.sleb(typeIndex);
  }
  /** ref.cast to the flat string array type — strings.ts and ropes.ts
   * ONLY (the flatten boundary, where the operand is known flat). Every
   * other site turns a string value into `$chars` through strings.ts
   * emitFlat/emitFlatCast: a raw cast traps on a concatenation node
   * (strings unit S2). */
  castChars(typeIndex: number, nullable: boolean): void {
    this.w.u8(0xfb);
    this.w.uleb(nullable ? 0x17 : 0x16);
    this.w.sleb(typeIndex);
  }
  /** ref.test (ref $t) → i32 — refCast's total twin, for the one place
   * that ASKS rather than knows: a type-erased exception payload, where
   * the answer decides which arm runs. Null answers 0 (the non-nullable
   * form), which is what every caller wants. */
  refTest(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x14);
    this.w.sleb(typeIndex);
  }
  /** ref.test (ref null $t) → i32 — refTest that answers 1 for null. */
  refTestNull(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x15);
    this.w.sleb(typeIndex);
  }
  drop(): void {
    this.w.u8(0x1a);
  }
  localGet(i: number): void {
    this.w.u8(0x20);
    this.w.uleb(i);
  }
  localSet(i: number): void {
    this.w.u8(0x21);
    this.w.uleb(i);
  }
  globalGet(i: number): void {
    this.w.u8(0x23);
    this.w.uleb(i);
  }
  globalSet(i: number): void {
    this.w.u8(0x24);
    this.w.uleb(i);
  }
  i32Store8(): void {
    this.w.u8(0x3a);
    this.memarg(0, 0);
  }
  /** i32.store16 — a 2-byte little-endian write (#227: fetch's UTF-16
   * request runs). No alignment claimed, as i32Store8. */
  i32Store16(): void {
    this.w.u8(0x3b);
    this.memarg(0, 0);
  }
  /** i32.load16_u — zero-extends a 16-bit little-endian read from linear
   * memory to i32. INC-26 P1's first INBOUND read: every prior instruction
   * in this file only ever WRITES to memory (the host reads it back on the
   * JS side); hostStr's contract is the host WRITING UTF-16 code units into
   * memory for the module to read back, which needs an actual load for the
   * first time. Alignment 0 (no alignment claimed), matching i32Store8's
   * own conservative stance — the dynamic address this pairs with is not
   * guaranteed 2-byte aligned by construction. */
  i32Load16U(): void {
    this.w.u8(0x2f);
    this.memarg(0, 0);
  }
  /** i32.load8_u — zero-extends an 8-bit read from linear memory to i32.
   * INC-26 P5 3C-1 (brief-p5-delta-3c.txt 0c29d591, PERMIT-HUNK): the
   * stats record's three boolean fields (fs.ts) read a single raw byte
   * each. Same conservative alignment stance as i32Load16U/i32Store8
   * above — no claim, the dynamic address is not guaranteed aligned by
   * construction. */
  i32Load8U(): void {
    this.w.u8(0x2d);
    this.memarg(0, 0);
  }
  /** f64.load — an 8-byte little-endian read from linear memory. INC-26
   * P5 3C-1: the stats record's size/mtimeMs fields, written by the HOST
   * through a DataView (N-1 — slot B is only 2-byte aligned, so a
   * Float64Array throws on 5 of 6 bases); the MODULE's own read side is
   * unconstrained (an alignment HINT, never a requirement), so 0 here is
   * correct regardless of the field's true byte offset. */
  f64Load(): void {
    this.w.u8(0x2b);
    this.memarg(0, 0);
  }
  /** f64.store — an 8-byte little-endian write, alignment hint 0 (the
   * FileHandle ops' position/length word in slot A). */
  f64Store(): void {
    this.w.u8(0x39);
    this.memarg(0, 0);
  }
  /** i64.load — an 8-byte little-endian read, alignment hint 0. */
  i64Load(): void {
    this.w.u8(0x29);
    this.memarg(0, 0);
  }
  /** i32.store — a 4-byte little-endian write to linear memory. INC-26
   * P5 3C-1: op 14's retry record (maxRetries, retryDelay), written by
   * the MODULE for the HOST to read back through a DataView (cp1b, M-24
   * — slot B sits at 2 mod 4 on every odd-code-unit path, so an
   * Int32Array on the HOST side would throw; the module's own write side
   * is unconstrained the same way f64Load's read side is). */
  i32Store(): void {
    this.w.u8(0x36);
    this.memarg(0, 0);
  }
  /** The memarg-offset loads and stores zlib.ts's work area reads through:
   * the address on the stack plus a constant `off` (a region's offset in
   * the area). No alignment claimed, as the forms above. */
  load8UAt(off: number): void {
    this.w.u8(0x2d);
    this.memarg(0, off);
  }
  load16UAt(off: number): void {
    this.w.u8(0x2f);
    this.memarg(0, off);
  }
  load32At(off: number): void {
    this.w.u8(0x28);
    this.memarg(0, off);
  }
  store8At(off: number): void {
    this.w.u8(0x3a);
    this.memarg(0, off);
  }
  store16At(off: number): void {
    this.w.u8(0x3b);
    this.memarg(0, off);
  }
  store32At(off: number): void {
    this.w.u8(0x36);
    this.memarg(0, off);
  }
  /** memory.copy (dest, src, n) — memmove semantics. */
  memoryCopy(dst: number = ourMem, src: number = ourMem): void {
    this.w.u8(0xfc);
    this.w.uleb(10);
    this.w.uleb(dst);
    this.w.uleb(src);
  }
  /** memory.fill (dest, byte, n). */
  memoryFill(): void {
    this.w.u8(0xfc);
    this.w.uleb(11);
    this.w.uleb(ourMem);
  }
  /** memory.init (dest, srcOffset, n) from passive data segment `seg`. */
  memoryInit(seg: number): void {
    this.w.u8(0xfc);
    this.w.uleb(8);
    this.w.uleb(seg);
    this.w.uleb(ourMem);
  }
  memorySize(): void {
    this.w.u8(0x3f);
    this.w.uleb(ourMem);
  }
  memoryGrow(): void {
    this.w.u8(0x40);
    this.w.uleb(ourMem);
  }
  /** The island bridge's loads and stores on the ENGINE's memory
   * (memory 0 of an engine-carrying module), whatever memory the tier's
   * own instructions address. */
  load16UIn(mem: number, off: number): void {
    this.w.u8(0x2f);
    this.memarg(0, off, mem);
  }
  store16In(mem: number, off: number): void {
    this.w.u8(0x3b);
    this.memarg(0, off, mem);
  }
  load8UIn(mem: number, off: number): void {
    this.w.u8(0x2d);
    this.memarg(0, off, mem);
  }
  load32In(mem: number, off: number): void {
    this.w.u8(0x28);
    this.memarg(0, off, mem);
  }
  store8In(mem: number, off: number): void {
    this.w.u8(0x3a);
    this.memarg(0, off, mem);
  }
  store32In(mem: number, off: number): void {
    this.w.u8(0x36);
    this.memarg(0, off, mem);
  }
  /** i64.store in our memory (library mode's setF64). */
  store64At(off: number): void {
    this.w.u8(0x37);
    this.memarg(0, off);
  }
  store64In(mem: number, off: number): void {
    this.w.u8(0x37);
    this.memarg(0, off, mem);
  }
  /** i32.trunc_sat_f64_s — saturating (never traps; NaN gives 0). */
  i32TruncSatF64S(): void {
    this.w.u8(0xfc);
    this.w.uleb(2);
  }
  /** i64.trunc_sat_f64_s — saturating (never traps; NaN gives 0). */
  i64TruncSatF64S(): void {
    this.w.u8(0xfc);
    this.w.uleb(6);
  }
  /** i64.trunc_sat_f64_u — saturating (never traps). */
  i64TruncSatF64U(): void {
    this.w.u8(0xfc);
    this.w.uleb(7);
  }
  localTee(i: number): void {
    this.w.u8(0x22);
    this.w.uleb(i);
  }
  i32Const(n: number): void {
    this.w.u8(0x41);
    this.w.sleb(n);
  }
  i64Const(n: bigint): void {
    this.w.u8(0x42);
    this.w.sleb64(n);
  }
  f64Const(v: number): void {
    this.w.u8(0x44);
    this.w.f64(v);
  }
  i32Eqz(): void {
    this.w.u8(0x45);
  }
  i32Eq(): void {
    this.w.u8(0x46);
  }
  i32Ne(): void {
    this.w.u8(0x47);
  }
  i32LtS(): void {
    this.w.u8(0x48);
  }
  i32LtU(): void {
    this.w.u8(0x49);
  }
  i32GtS(): void {
    this.w.u8(0x4a);
  }
  i32GtU(): void {
    this.w.u8(0x4b);
  }
  i32LeS(): void {
    this.w.u8(0x4c);
  }
  i32LeU(): void {
    this.w.u8(0x4d);
  }
  i32GeS(): void {
    this.w.u8(0x4e);
  }
  i32GeU(): void {
    this.w.u8(0x4f);
  }
  i64Eqz(): void {
    this.w.u8(0x50);
  }
  i64Eq(): void {
    this.w.u8(0x51);
  }
  i64Ne(): void {
    this.w.u8(0x52);
  }
  i64LtS(): void {
    this.w.u8(0x53);
  }
  i64LtU(): void {
    this.w.u8(0x54);
  }
  i64GtU(): void {
    this.w.u8(0x56);
  }
  i64LeU(): void {
    this.w.u8(0x58);
  }
  i64GeS(): void {
    this.w.u8(0x59);
  }
  i64GtS(): void {
    this.w.u8(0x55);
  }
  i64DivS(): void {
    this.w.u8(0x7f);
  }
  i64RemS(): void {
    this.w.u8(0x81);
  }
  i64LeS(): void {
    this.w.u8(0x57);
  }
  i64GeU(): void {
    this.w.u8(0x5a);
  }
  f64Eq(): void {
    this.w.u8(0x61);
  }
  f64Ne(): void {
    this.w.u8(0x62);
  }
  f64Lt(): void {
    this.w.u8(0x63);
  }
  f64Gt(): void {
    this.w.u8(0x64);
  }
  f64Le(): void {
    this.w.u8(0x65);
  }
  f64Ge(): void {
    this.w.u8(0x66);
  }
  i32Add(): void {
    this.w.u8(0x6a);
  }
  i32Sub(): void {
    this.w.u8(0x6b);
  }
  i32Mul(): void {
    this.w.u8(0x6c);
  }
  i32DivS(): void {
    this.w.u8(0x6d);
  }
  i32RemS(): void {
    this.w.u8(0x6f);
  }
  i32DivU(): void {
    this.w.u8(0x6e);
  }
  i32RemU(): void {
    this.w.u8(0x70);
  }
  i32And(): void {
    this.w.u8(0x71);
  }
  i32Or(): void {
    this.w.u8(0x72);
  }
  i32Xor(): void {
    this.w.u8(0x73);
  }
  i32Clz(): void {
    this.w.u8(0x67);
  }
  i32Shl(): void {
    this.w.u8(0x74);
  }
  i32ShrS(): void {
    this.w.u8(0x75);
  }
  i32ShrU(): void {
    this.w.u8(0x76);
  }
  i64Add(): void {
    this.w.u8(0x7c);
  }
  i64Sub(): void {
    this.w.u8(0x7d);
  }
  i64Mul(): void {
    this.w.u8(0x7e);
  }
  i64DivU(): void {
    this.w.u8(0x80);
  }
  i64RemU(): void {
    this.w.u8(0x82);
  }
  i64And(): void {
    this.w.u8(0x83);
  }
  i64Or(): void {
    this.w.u8(0x84);
  }
  i64Xor(): void {
    this.w.u8(0x85);
  }
  i64Shl(): void {
    this.w.u8(0x86);
  }
  i64ShrS(): void {
    this.w.u8(0x87);
  }
  i64ShrU(): void {
    this.w.u8(0x88);
  }
  f64Abs(): void {
    this.w.u8(0x99);
  }
  f64Neg(): void {
    this.w.u8(0x9a);
  }
  f64Ceil(): void {
    this.w.u8(0x9b);
  }
  f64Floor(): void {
    this.w.u8(0x9c);
  }
  /** IEEE754-2008 roundToIntegralTiesToEven — round-HALF-TO-EVEN, NOT JS's
   * Math.round (half-toward-+Infinity). A naive port of Math.round onto
   * this instruction reddens on 2.5/-1.5 (INC-25 P1's own negative
   * control — see wasm-math.test.ts). */
  f64Nearest(): void {
    this.w.u8(0x9e);
  }
  f64Copysign(): void {
    this.w.u8(0xa6);
  }
  f64Sqrt(): void {
    this.w.u8(0x9f);
  }
  f64Add(): void {
    this.w.u8(0xa0);
  }
  f64Sub(): void {
    this.w.u8(0xa1);
  }
  f64Mul(): void {
    this.w.u8(0xa2);
  }
  f64Div(): void {
    this.w.u8(0xa3);
  }
  /** NaN-propagating, like `Math.min` — NOT C's `fmin`, which returns the
   * non-NaN operand. Node's layout math uses MathMin. */
  f64Min(): void {
    this.w.u8(0xa4);
  }
  /** NaN-propagating, like `Math.max` (see f64Min). */
  f64Max(): void {
    this.w.u8(0xa5);
  }
  i32WrapI64(): void {
    this.w.u8(0xa7);
  }
  i64ExtendI32S(): void {
    this.w.u8(0xac);
  }
  i64ExtendI32U(): void {
    this.w.u8(0xad);
  }
  f64ConvertI32S(): void {
    this.w.u8(0xb7);
  }
  f64ConvertI32U(): void {
    this.w.u8(0xb8);
  }
  f64ConvertI64S(): void {
    this.w.u8(0xb9);
  }
  f64ConvertI64U(): void {
    this.w.u8(0xba);
  }
  i64ReinterpretF64(): void {
    this.w.u8(0xbd);
  }
  f64ReinterpretI64(): void {
    this.w.u8(0xbf);
  }
  /** f32.demote_f64 — round-to-nearest-even, exactly Float32Array's
   * element-write coercion (the bytes runtime's f32 element store). */
  f32DemoteF64(): void {
    this.w.u8(0xb6);
  }
  /** f64.promote_f32 — exact (every f32 value is exactly representable in
   * f64), the bytes runtime's f32 element-read widen. */
  f64PromoteF32(): void {
    this.w.u8(0xbb);
  }
  /** i32.reinterpret_f32 — the f32 bit pattern as i32, for scattering an
   * f32 element into its 4 little-endian storage bytes. */
  i32ReinterpretF32(): void {
    this.w.u8(0xbc);
  }
  /** f32.reinterpret_i32 — the inverse: 4 assembled LE bytes' bit pattern
   * read back as f32 (then f64PromoteF32 widens). */
  f32ReinterpretI32(): void {
    this.w.u8(0xbe);
  }
  refEq(): void {
    this.w.u8(0xd3);
  }
  refNull(typeIndex: number): void {
    this.w.u8(0xd0);
    this.w.sleb(typeIndex);
  }
  refIsNull(): void {
    this.w.u8(0xd1);
  }
  /** Traps on null, yields the non-null ref — the absent-slot read trap. */
  refAsNonNull(): void {
    this.w.u8(0xd4);
  }
  structNew(typeIndex: number): void {
    countDynAlloc(this, typeIndex); // SCRIPTC_WASM_IC_STATS=1 only (ic-stats.ts)
    const tail = zeroTail.get(typeIndex) ?? 0;
    for (let n = tail & (NULL_TAIL - 1); n > 0; n--) {
      this.w.u8(0x41); // i32.const 0 — an idh or level slot (zeroTail)
      this.w.sleb(0);
    }
    if ((tail & NULL_TAIL) !== 0) {
      this.w.u8(0xd0); // ref.null eq — an extras table slot (addNullTailType)
      this.w.sleb(-0x13);
    }
    this.w.u8(0xfb);
    this.w.uleb(0x00);
    this.w.uleb(typeIndex);
  }
  structNewDefault(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x01);
    this.w.uleb(typeIndex);
  }
  structGet(typeIndex: number, fieldIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x02);
    this.w.uleb(typeIndex);
    this.w.uleb(fieldIndex);
  }
  structSet(typeIndex: number, fieldIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x05);
    this.w.uleb(typeIndex);
    this.w.uleb(fieldIndex);
  }
  /** array.new_fixed — pops N operands, the literal fast path. */
  arrayNewFixed(typeIndex: number, count: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x08);
    this.w.uleb(typeIndex);
    this.w.uleb(count);
  }
  f64Trunc(): void {
    this.w.u8(0x9d);
  }
  /** Traps on NaN/out-of-range — callers bound-check first. */
  i32TruncF64S(): void {
    this.w.u8(0xaa);
  }
  /** Traps on NaN/negative/out-of-range — callers bound-check first (INC-25
   * P3's own arm (d): the ToInt32 radix conversion reduces to a NON-
   * NEGATIVE f64 remainder in [0, 2^32) before this call, which is exactly
   * this instruction's safe domain — i32TruncF64S would trap on any
   * remainder >= 2^31). */
  i32TruncF64U(): void {
    this.w.u8(0xab);
  }
  /** Traps on NaN/out-of-range — callers bound-check (or explicitly zero
   * NaN) first, same discipline as i32TruncF64S. */
  i64TruncF64S(): void {
    this.w.u8(0xb0);
  }
  /** Traps on NaN/negative/out-of-range — same discipline as i32TruncF64U. */
  i64TruncF64U(): void {
    this.w.u8(0xb1);
  }
  arrayNewDefault(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x07);
    this.w.uleb(typeIndex);
  }
  arrayNewData(typeIndex: number, dataIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x09);
    this.w.uleb(typeIndex);
    this.w.uleb(dataIndex);
  }
  arraySet(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0e);
    this.w.uleb(typeIndex);
  }
  arrayCopy(destTypeIndex: number, srcTypeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x11);
    this.w.uleb(destTypeIndex);
    this.w.uleb(srcTypeIndex);
  }
  /** Plain array.get — unpacked element types (i64 table entries). */
  arrayGet(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0b);
    this.w.uleb(typeIndex);
  }
  arrayGetU(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0d);
    this.w.uleb(typeIndex);
  }
  arrayLen(): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0f);
  }
}
