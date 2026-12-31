/* Code part: references (function references, casts and tests, null)
 * and the GC structs and arrays.
 *
 * Installed on Code.prototype by installPart (code.ts). */
import { countDynAlloc } from "../ic-stats.js";
import type { OtherStructType } from "./bytes-struct.js";
import { emission, guardChars, isOwnAllocatorType, NULL_TAIL } from "./state.js";
import type { Code } from "../code.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

function refuseOwnAllocator(typeIndex: number, instruction: string): void {
  if (!isOwnAllocatorType(typeIndex)) return;
  throw new Error(`wasm emitter bug: a direct ${instruction} of $bytes — make it with BytesBuilder.alloc (typedarrays.ts), which takes the kind of value the program gets`);
}

export const codeGcPart = {
  refFunc(funcIndex: number): void {
    this.w.u8(0xd2);
    this.w.uleb(funcIndex);
  },

  /** ref.cast (ref $t) — traps when the value isn't a $t (the closure
   * env downcast can never fail by construction). Never to the flat
   * string array type: see castChars. */
  refCast(typeIndex: number): void {
    guardChars(typeIndex);
    this.w.u8(0xfb);
    this.w.uleb(0x16);
    this.w.sleb(typeIndex);
  },

  /** ref.cast (ref null $t) — refCast that passes null through. */
  refCastNull(typeIndex: number): void {
    guardChars(typeIndex);
    this.w.u8(0xfb);
    this.w.uleb(0x17);
    this.w.sleb(typeIndex);
  },

  /** ref.cast to the flat string array type — strings.ts and ropes.ts
   * ONLY (the flatten boundary, where the operand is known flat). Every
   * other site turns a string value into `$chars` through strings.ts
   * emitFlat/emitFlatCast: a raw cast traps on a concatenation node
   * (strings unit S2). */
  castChars(typeIndex: number, nullable: boolean): void {
    this.w.u8(0xfb);
    this.w.uleb(nullable ? 0x17 : 0x16);
    this.w.sleb(typeIndex);
  },

  /** ref.test (ref $t) → i32 — refCast's total twin, for the one place
   * that ASKS rather than knows: a type-erased exception payload, where
   * the answer decides which arm runs. Null answers 0 (the non-nullable
   * form), which is what every caller wants. */
  refTest(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x14);
    this.w.sleb(typeIndex);
  },

  /** ref.test (ref null $t) → i32 — refTest that answers 1 for null. */
  refTestNull(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x15);
    this.w.sleb(typeIndex);
  },

  refEq(): void {
    this.w.u8(0xd3);
  },

  refNull(typeIndex: number): void {
    this.w.u8(0xd0);
    this.w.sleb(typeIndex);
  },

  refIsNull(): void {
    this.w.u8(0xd1);
  },

  /** Traps on null, yields the non-null ref — the absent-slot read trap. */
  refAsNonNull(): void {
    this.w.u8(0xd4);
  },

  structNew(typeIndex: OtherStructType): void {
    refuseOwnAllocator(typeIndex, "struct.new");
    this.structNewOwn(typeIndex);
  },

  /** struct.new, for a type's own allocator (addOwnAllocatorType) and
   * structNew above; everything else calls structNew. */
  structNewOwn(typeIndex: number): void {
    countDynAlloc(this, typeIndex); // SCRIPTC_WASM_IC_STATS=1 only (ic-stats.ts)
    const tail = emission.zeroTail.get(typeIndex) ?? 0;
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
  },

  structNewDefault(typeIndex: OtherStructType): void {
    refuseOwnAllocator(typeIndex, "struct.new_default");
    this.w.u8(0xfb);
    this.w.uleb(0x01);
    this.w.uleb(typeIndex);
  },

  structGet(typeIndex: number, fieldIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x02);
    this.w.uleb(typeIndex);
    this.w.uleb(fieldIndex);
  },

  structSet(typeIndex: number, fieldIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x05);
    this.w.uleb(typeIndex);
    this.w.uleb(fieldIndex);
  },

  /** array.new_fixed — pops N operands, the literal fast path. */
  arrayNewFixed(typeIndex: number, count: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x08);
    this.w.uleb(typeIndex);
    this.w.uleb(count);
  },

  arrayNewDefault(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x07);
    this.w.uleb(typeIndex);
  },

  arrayNewData(typeIndex: number, dataIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x09);
    this.w.uleb(typeIndex);
    this.w.uleb(dataIndex);
  },

  arraySet(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0e);
    this.w.uleb(typeIndex);
  },

  arrayCopy(destTypeIndex: number, srcTypeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x11);
    this.w.uleb(destTypeIndex);
    this.w.uleb(srcTypeIndex);
  },

  /** Plain array.get — unpacked element types (i64 table entries). */
  arrayGet(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0b);
    this.w.uleb(typeIndex);
  },

  arrayGetU(typeIndex: number): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0d);
    this.w.uleb(typeIndex);
  },

  arrayLen(): void {
    this.w.u8(0xfb);
    this.w.uleb(0x0f);
  },
} satisfies ThisType<Code> & PartMethods;

declare module "../code.js" {
  interface Code {
    refFunc: (typeof codeGcPart)["refFunc"];
    refCast: (typeof codeGcPart)["refCast"];
    refCastNull: (typeof codeGcPart)["refCastNull"];
    castChars: (typeof codeGcPart)["castChars"];
    refTest: (typeof codeGcPart)["refTest"];
    refTestNull: (typeof codeGcPart)["refTestNull"];
    refEq: (typeof codeGcPart)["refEq"];
    refNull: (typeof codeGcPart)["refNull"];
    refIsNull: (typeof codeGcPart)["refIsNull"];
    refAsNonNull: (typeof codeGcPart)["refAsNonNull"];
    structNew: (typeof codeGcPart)["structNew"];
    structNewOwn: (typeof codeGcPart)["structNewOwn"];
    structNewDefault: (typeof codeGcPart)["structNewDefault"];
    structGet: (typeof codeGcPart)["structGet"];
    structSet: (typeof codeGcPart)["structSet"];
    arrayNewFixed: (typeof codeGcPart)["arrayNewFixed"];
    arrayNewDefault: (typeof codeGcPart)["arrayNewDefault"];
    arrayNewData: (typeof codeGcPart)["arrayNewData"];
    arraySet: (typeof codeGcPart)["arraySet"];
    arrayCopy: (typeof codeGcPart)["arrayCopy"];
    arrayGet: (typeof codeGcPart)["arrayGet"];
    arrayGetU: (typeof codeGcPart)["arrayGetU"];
    arrayLen: (typeof codeGcPart)["arrayLen"];
  }
}
