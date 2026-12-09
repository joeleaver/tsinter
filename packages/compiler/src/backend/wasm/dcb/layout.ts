/* The diagnostics_channel / AsyncLocalStorage records' layout: the anyref
 * type, the five tracing events (and their indices), and the field
 * indices of the channel record, the ALS frame and the runStores body,
 * with the body ops. */
import type { ValType } from "../module.js";

export const ANY_HEAP = -0x12;
export const ANY_REF: ValType = { kind: "ref", nullable: true, typeIndex: ANY_HEAP };

/** The five tracing events, in Node's `traceEvents` order — also the
 * frontend's `dc.tcChannel` index order (DC_TRACE_EVENTS). */
export const TRACE_EVENTS = ["start", "end", "asyncStart", "asyncEnd", "error"] as const;
export const EV_START = 0;
export const EV_END = 1;
export const EV_ASYNC_START = 2;
export const EV_ASYNC_END = 3;
export const EV_ERROR = 4;

/* The channel record's fields. */
export const CH_NAME = 0;
export const CH_ACTIVE = 1;
export const CH_SUBS = 2;
export const CH_SIDS = 3;
export const CH_SFNS = 4;

/* The ALS frame's fields: parallel exact-length arrays. */
export const FR_IDS = 0;
export const FR_VALS = 1;

/* The runStores body record's fields. */
export const B_OP = 0;
export const B_TC = 1;
export const B_FN = 2;
export const B_CTX = 3;
export const B_THIS = 4;
export const B_ARGS = 5;

/* runStores body ops — the innermost closure each caller hands Node's
 * runStores. */
export const OP_APPLY = 0; // Channel.runStores: ReflectApply(fn, thisArg, args)
export const OP_SYNC = 1; // traceSync's try/catch/finally
export const OP_PROMISE = 2; // tracePromise's try/catch/finally
export const OP_CALLBACK = 3; // traceCallback's try/catch/finally
export const OP_WRAPPED = 4; // wrappedCallback's try/finally
