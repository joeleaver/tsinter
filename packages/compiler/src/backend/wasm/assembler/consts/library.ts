/* Library mode's constants (docs/design/wasm-library-mode.md): the linear
 * memory map, the failure codes, the instance states, the heap's block
 * tags, and the wasm parameters of a library class. */
import type { IrWasmLibClass } from "../../../../ir/nodes.js";
import { F32, F64, I32, I64, type ValType } from "../../module.js";

/* ── library mode (docs/design/wasm-library-mode.md) ─────────────────────
 * Linear memory, library mode: [0, LIB_ERR_BASE) holds the report prefix
 * (written right below the text when a failure reports), [LIB_ERR_BASE,
 * LIB_ERR_BASE + LIB_ERR_CAP) the failure text (the error buffer the
 * `tsinter_error_ptr/len` exports point at), and the output stage — the
 * scratch arena — starts at LIB_STAGE_BASE. */
export const LIB_ERR_BASE = 256;

export const LIB_ERR_CAP = 4096;

export const LIB_STAGE_BASE = LIB_ERR_BASE + LIB_ERR_CAP;

/** The failure codes (the report import's first argument). */
export const LIB_CODE_UNCAUGHT = 1;

export const LIB_CODE_FENCE = 2;

export const LIB_CODE_DEPTH = 3;

export const LIB_CODE_POISONED = 4;

/** The instance's state (the `%lib.state` global). */
export const LIB_FRESH = 0; // module evaluation has not run

export const LIB_IDLE = 1; // evaluated, no export call running

export const LIB_IN_CALL = 2; // an export call is running (seen at entry: it trapped)

export const LIB_STOPPED = 3; // a failure reported and trapped

/** S147: the library contract's memory limit (1 GiB) and the heap's block
 * tags. */
export const LIB_MEM_CAP_PAGES = 16384;

export const LIB_TAG_LIVE = 0xa110c8ed | 0;

export const LIB_TAG_FREE = 0xf4eeb10c | 0;

/** The module name of the linear-memory intrinsics (design §3.2). */
export const MEMORY_MODULE = "tsinter:memory";

export function isPointerCls(cls: IrWasmLibClass): boolean {
  return cls === "string" || cls.startsWith("list<");
}

/** The wasm parameters of one library class (a pointer class is two). */
export function wasmLibValTypes(cls: IrWasmLibClass): ValType[] {
  switch (cls) {
    case "f64":
      return [F64];
    case "f32":
      return [F32];
    case "s64":
    case "u64":
      return [I64];
    case "string":
    case "list<u8>":
    case "list<s32>":
    case "list<u32>":
    case "list<f32>":
    case "list<f64>":
      return [I32, I32];
    default:
      return [I32];
  }
}
