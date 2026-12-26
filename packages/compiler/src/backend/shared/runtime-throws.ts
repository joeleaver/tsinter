/* Which runtime calls can leave an exception pending (GH #1051): the one
 * answer that the may-throw analysis (may-throw.ts) and the emitter's shared
 * check (wasm/assembler/errors/runtime-calls.ts) both read. Every call
 * (IrLibFn) has an entry: `throws`, why it cannot, or "throws, and only the
 * shared check sees it". A call without one, or with two, does not compile.
 *
 * A new call that can throw is a THROWS: the shared check stands after it.
 * When in doubt it throws: a needless check costs a few bytes, a
 * missing one lets the program run on and raises the exception somewhere else.
 *
 * test/pending-calls.test.ts follows the calls in finished modules and holds
 * the table to them. A new call needs a program there that makes it, or, if it
 * is not declared `cannot`, its name in test/pending-calls/unreached.ts. */
import type { IrLibFn } from "../../ir/nodes.js";
import { joined, THROWS, THROWS_COPIED, THROWS_NET, type RuntimeThrow } from "./runtime-throws/entry.js";
import { ASSERT_INSPECT_THROWS } from "./runtime-throws/assert-inspect.js";
import { BIGINT_THROWS } from "./runtime-throws/bigint.js";
import { BUFFER_PROCESS_THROWS } from "./runtime-throws/buffer-process.js";
import { DATE_BYTES_THROWS } from "./runtime-throws/date-bytes.js";
import { EMITTER_STREAM_THROWS } from "./runtime-throws/emitter-stream.js";
import { ERROR_OBJECT_THROWS } from "./runtime-throws/error-object.js";
import { FILE_CHILD_THROWS } from "./runtime-throws/file-child.js";
import { FS_PATH_OS_THROWS } from "./runtime-throws/fs-path-os.js";
import { FS_SYNC_CP_THROWS } from "./runtime-throws/fs-sync-cp.js";
import { ISLAND_DYN_THROWS } from "./runtime-throws/island-dyn.js";
import { MATH_NUM_STR_THROWS } from "./runtime-throws/math-num-str.js";
import { NET_HTTP_THROWS } from "./runtime-throws/net-http.js";
import { TIMERS_STDIN_THROWS } from "./runtime-throws/timers-stdin.js";
import { TLS_HTTP2_THROWS } from "./runtime-throws/tls-http2.js";
import { URL_SYMBOL_THROWS } from "./runtime-throws/url-symbol.js";

export const RUNTIME_THROWS = joined<IrLibFn>()([
  ASSERT_INSPECT_THROWS,
  BIGINT_THROWS,
  BUFFER_PROCESS_THROWS,
  DATE_BYTES_THROWS,
  EMITTER_STREAM_THROWS,
  ERROR_OBJECT_THROWS,
  FILE_CHILD_THROWS,
  FS_PATH_OS_THROWS,
  FS_SYNC_CP_THROWS,
  ISLAND_DYN_THROWS,
  MATH_NUM_STR_THROWS,
  NET_HTTP_THROWS,
  TIMERS_STDIN_THROWS,
  TLS_HTTP2_THROWS,
  URL_SYMBOL_THROWS,
]);

/** Are the checks written in the one shared place (runtime-calls.ts)? On for
 * every family together: with one call left unchecked, a check after another
 * call would raise its exception there. A module whose stream hooks may throw
 * a value that is no Error goes without them all the same
 * (wasm/stray-throws.ts). Only a test turns them off for every module. */
export const SHARED_CHECKS: { on: boolean } = { on: true };

/** How the may-throw analysis reads a module: `copied` as a copy (see
 * THROWS_NET), `checked` with the shared checks. */
export interface CallsRead {
  readonly copied: boolean;
  readonly checked: boolean;
}

/** The call's entry. The table is complete for IrLibFn, so a name outside it
 * was built as a string and cast. */
function entryOf(fn: IrLibFn): RuntimeThrow {
  const entry: RuntimeThrow | undefined = Object.hasOwn(RUNTIME_THROWS, fn) ? RUNTIME_THROWS[fn] : undefined;
  if (entry === undefined) throw new Error(`emitter bug: the runtime call "${String(fn)}" is not in the table of calls that can throw (shared/runtime-throws.ts)`);
  return entry;
}

/** Do the callers of a function that makes this call have to check? In a
 * module without the shared checks they do only where they did before those
 * existed: a check in a caller that meets an exception still pending from an
 * earlier call would raise it there. */
export function libFnThrows(fn: IrLibFn, { copied, checked }: CallsRead): boolean {
  const entry = entryOf(fn);
  if (entry === THROWS || entry === THROWS_COPIED) return true;
  if (entry === THROWS_NET) return copied || checked;
  return "sharedCheck" in entry && (entry.callersKnow || checked);
}

/** Can the runtime call that this node makes itself, not one of its operands,
 * leave an exception pending? */
export function nodeThrows(node: { kind: string }): boolean {
  switch (node.kind) {
    case "libCall":
      return !("cannot" in Object(entryOf((node as unknown as { fn: IrLibFn }).fn)));
    case "mapIntrinsic":
    case "setIntrinsic": {
      // A weak collection refuses a key that is no object, which only a key
      // of a dynamic type can be. Without the shared checks the analysis
      // doesn't ask.
      const n = node as unknown as { method: string; receiver: { type: { kind: string; weak?: true; key?: { kind: string }; elem?: { kind: string } } } };
      const t = n.receiver.type;
      const key = (t.kind === "map" ? t.key : t.elem)?.kind;
      return t.weak === true && (n.method === "set" || n.method === "add") && (key === "dyn" || key === "jsval");
    }
    default:
      return false;
  }
}
