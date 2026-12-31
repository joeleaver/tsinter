/* The runtime calls of IrLibFnIslandDyn (ir/nodes/lib-fn/island-dyn.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnIslandDyn } from "../../../ir/nodes/lib-fn/island-dyn.js";
import { THROWS, THROWS_COPIED, cannot, unsure, type RuntimeThrow } from "./entry.js";

const UNREAD = unsure("callers don't know", "no program of the corpus uses it, so it was not read");

export const ISLAND_DYN_THROWS = {
  "island.eval": THROWS,
  "island.import": THROWS,
  "island.importDyn": UNREAD,
  "island.caughtToJsval": THROWS,
  "island.castFail": THROWS,
  "json.parse": THROWS,
  "dyn.keySet": THROWS,
  // the destructuring pack throws V8's TypeError on non-iterable dyn kinds
  "dyn.iterPack": THROWS,
  "dyn.iterLive": THROWS,
  "dyn.iterLiveStop": THROWS,
  "dyn.delegateSrc": THROWS,
  "dyn.iterOpen": THROWS,
  "dyn.iterClose": THROWS,
  // GH #655: a class instance's own iterator runs here
  "dyn.arrLen": THROWS,
  "dyn.arrAt": unsure("callers don't know", "a view of a typed value is read through its compiled accessors, and one of them may refuse"),
  "dyn.iterHole": cannot("compares a reference with the marker of a deleted slot"),
  "dyn.iterDone": cannot("releases the Map table that the finished walk held"),
  // GH #91: `k in obj` with a runtime key: Node's TypeError on a primitive receiver, the named
  // refusals
  "dyn.hasKey": THROWS_COPIED,
  "dyn.earlyKey": THROWS,
  "dyn.inKey": THROWS,
  // GH #86 review: Node's ERR_INVALID_ARG_TYPE at a builtin's parameter.
  "dyn.argStr": THROWS_COPIED,
  "dyn.defineProps": THROWS,
  "dyn.typeof": cannot("turns the value's kind into a fixed string"),
  "dyn.toString": THROWS,
} satisfies Readonly<Record<IrLibFnIslandDyn, RuntimeThrow>>;
