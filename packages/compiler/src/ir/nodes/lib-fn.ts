/* The standard-library call surface: the IrLibFn union (every libCall
 * member). */

import type { IrLibFnIslandDyn } from "./lib-fn/island-dyn.js";
import type { IrLibFnFsPathOs } from "./lib-fn/fs-path-os.js";
import type { IrLibFnMathNumStr } from "./lib-fn/math-num-str.js";
import type { IrLibFnUrlSymbol } from "./lib-fn/url-symbol.js";
import type { IrLibFnBigint } from "./lib-fn/bigint.js";
import type { IrLibFnFileChild } from "./lib-fn/file-child.js";
import type { IrLibFnNetHttp } from "./lib-fn/net-http.js";
import type { IrLibFnTlsHttp2 } from "./lib-fn/tls-http2.js";
import type { IrLibFnBufferProcess } from "./lib-fn/buffer-process.js";
import type { IrLibFnTimersStdin } from "./lib-fn/timers-stdin.js";
import type { IrLibFnErrorObject } from "./lib-fn/error-object.js";
import type { IrLibFnEmitterStream } from "./lib-fn/emitter-stream.js";
import type { IrLibFnAssertInspect } from "./lib-fn/assert-inspect.js";
import type { IrLibFnDateBytes } from "./lib-fn/date-bytes.js";
import type { IrLibFnFsSyncCp } from "./lib-fn/fs-sync-cp.js";

/** The complete standard-library surface (mirrors ambient/scriptc.d.ts: the
 * `process` and `JSON` globals and `declare module "node:fs"`). A closed
 * union — every member has a signature in the validator's LIB_FN_SIGS, and
 * the WasmGC backend (backend/wasm) lowers the members it supports and
 * refuses the rest by name. fs.* failures and json.parse syntax errors
 * THROW (catchable, via the exception cell); process.* members never throw.
 *
 * History: these members were first written for the C runtime, and many
 * member comments in lib-fn/ still name the `scr_*.c` unit that implemented
 * one, or its ownership contract (borrowed / owned / +1 arguments). That
 * runtime and the c and llvm lanes were deleted at N4; the units can be
 * read at commit 16658d6d. They describe the semantics the member was
 * built to, not code in this tree. JSON.stringify is NOT a
 * libCall — it lowers to the type-directed `jsonStringify` node below.
 * island.eval (the internal __island_eval testing hook) exists only in
 * --dynamic builds — the frontend rejects it otherwise, so backends may
 * assume the island runtime is linked when they see it; island exceptions
 * bridge into the exception cell as catchable strings (may-throw). */
export type IrLibFn =
  | IrLibFnIslandDyn
  | IrLibFnFsPathOs
  | IrLibFnMathNumStr
  | IrLibFnUrlSymbol
  | IrLibFnBigint
  | IrLibFnFileChild
  | IrLibFnNetHttp
  | IrLibFnTlsHttp2
  | IrLibFnBufferProcess
  | IrLibFnTimersStdin
  | IrLibFnErrorObject
  | IrLibFnEmitterStream
  | IrLibFnAssertInspect
  | IrLibFnDateBytes
  | IrLibFnFsSyncCp;
