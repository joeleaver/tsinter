/* The node:events EventEmitter registry over WasmGC — the C runtime's
 * emitter ported. THE ABI DECISION (scratchpad/listener-abi-decision.md,
 * approved by the stage lead): every listener normalizes to a `{clos: eq,
 * thunk: (ref thunkSig)}` pair via the EXISTING dyn.ts machinery (thunkSig /
 * dynFnThunk / dynFromHelper — built for the unrelated JS-lane checked-
 * dynamic surface, reused wholesale here), so the registry is ONE shared
 * bucket/entry struct family for every event whose tuple is dyn-
 * representable. This file owns PURE RUNTIME STRUCTURE ONLY: it never
 * touches an IrType or a closure's own signature — every (clos, thunk)
 * pair it stores was already built by the caller (emitter.ts's
 * type-directed dispatch), mirroring how nexttick.ts's queue never looks
 * inside the closures it runs.
 *
 * REACHABILITY (stated once so it does not need repeating at every call
 * site): a listener's thunk unboxes its declared-prefix parameters out of
 * the dyn args array via dynCheckHelper, which THROWS on a kind mismatch
 * — but that throw is structurally UNREACHABLE for every entry this
 * registry ever builds. The frontend's mergeListener/lowerListenerArg
 * (lowering/events/) enforce byte-exact typeEquals between a listener's
 * declared prefix and the program-unified event tuple's corresponding
 * positions, and every emit site boxes tuple[i] through
 * dynFromHelper(tuple[i]) — the SAME type on both sides of every box/
 * unbox pair this registry ever exercises, and dynFromHelper(T) ->
 * dynCheckHelper(T) is a sound round-trip on that pair by the two
 * helpers' own mutual construction.
 *
 * STAGE-A SCOPE (as landed — this paragraph was stale at the gate,
 * describing the mid-stage state; the lead's spot-read corrected it at
 * landing, which is its own argument for reading headers against the
 * code below them): BUILT here — the general (dyn-array) bucket family
 * (on/addListener with once AND prepend honored, emit's snapshot
 * dispatch, off/removeListener with orig-identity for dyn-registered
 * listeners, listenerCount both forms, eventNames, removeAllListeners
 * named/whole with the meta-aware LIFO ordering), the meta events
 * (newListener before add, removeListener after each removal), the
 * dedicated 'error' bucket family (real-reference thunks, no dyn box —
 * the ABI note's "one exception"), and the maxListeners surface with its
 * Chk ladders. NOT built — named, not silently missing: the leak
 * warning and listeners()/rawListeners() (no corpus program can
 * execution-pin either today: 1677's first blocker is
 * libCall:emitter.listeners but it also needs node:assert behind that,
 * and the warning's pid-bearing text is unpinnable on exit-0 stderr —
 * the S-entry drafts for both native divergences sit unfiled in the
 * session archive until the code exists), and shape-mode reservation.
 * STAGE-B UPDATE: stream construction does NOT reserve shape-mode keys
 * either, despite REG_SHAPE existing for exactly that — stage B's claim
 * set lost its only shape-mode-observing program (2626) to the Writable-
 * contamination ruling (its `new Writable`/`new Duplex` siblings pushed
 * it to stage C), so nothing left in-tier can execution-pin the
 * reservation machinery or the eventNames() error-bucket merge shape
 * mode needs. Both land together whenever 2626 becomes claimable (stage
 * C, once Writable exists) — REG_SHAPE stays reserved-but-0 until then.
 *
 * SNAPSHOT DISPATCH NEEDS NO MANUAL REFCOUNTING under WasmGC: a snapshot
 * array of entry REFERENCES keeps every entry it holds alive regardless
 * of concurrent removal from the live list. A listener throw stops the
 * pass (C's cooperative "check pending, skip, continue" loop collapses to
 * one `break`, since GC leaves nothing to unref on the skipped tail).
 *
 * EXECUTION-PIN DISCIPLINE (the standing rule after a fence branch shipped
 * as invalid wasm from being only typechecked): every arm here is
 * exercised by an actual compiled-and-run corpus program before being
 * reported claimed. */
import { ModuleBuilder } from "./module.js";
import type { EventsDeps } from "./eventsb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { evTypesPart } from "./eventsb/types.js";
import { evRegistryPart } from "./eventsb/registry.js";
import { evAddPart } from "./eventsb/add.js";
import { evEmitPart } from "./eventsb/emit.js";
import { evIntrospectionPart } from "./eventsb/introspection.js";
import { evRemovePart } from "./eventsb/remove.js";
import { evErrorBucketPart } from "./eventsb/error-bucket.js";
import { evErrorOpsPart } from "./eventsb/error-ops.js";
import { evMaxListenersPart } from "./eventsb/max-listeners.js";

export class EventsBuilder {
  readonly fns = new Map<string, number>();
  regTField: number | null = null;
  bucketTField: number | null = null;
  entryTField: number | null = null;
  bucketErrTField: number | null = null;
  entryErrTField: number | null = null;
  errThunkSigField: number | null = null;
  listenerEnvTField: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: EventsDeps,
  ) {}

  defaultMaxG: number | null = null;
}

/* EventsBuilder's methods that live in part files (eventsb/, partial-class/install-part.ts). */
installPart(EventsBuilder, evTypesPart);
installPart(EventsBuilder, evRegistryPart);
installPart(EventsBuilder, evAddPart);
installPart(EventsBuilder, evEmitPart);
installPart(EventsBuilder, evIntrospectionPart);
installPart(EventsBuilder, evRemovePart);
installPart(EventsBuilder, evErrorBucketPart);
installPart(EventsBuilder, evErrorOpsPart);
installPart(EventsBuilder, evMaxListenersPart);
