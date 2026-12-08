/* timers.queueMicrotask's frame subtype: the synthesized mtFrame shape's
 * id and the user closure type its one field holds (increment 23 P3,
 * rider 3; emitter.ts's microtask section header has the design). */
import { type IrType, VOID } from "../../../../ir/nodes.js";

export const MT_FRAME_SHAPE_ID = "%frame.mtResume";

/** The user's zero-arg, void-returning closure type — the ONE shape
 * `adaptZeroArgTimerCallback` (lowering/calls/timers.ts) ever hands `timers.
 * queueMicrotask`, and the ONE shape `timers.queueMicrotaskDyn`'s own
 * FUNC-kind unwrap produces too (dyn.ts's own closure-unwrap idiom
 * for a boxed function value never carries parameters). */
export const MT_CLOS_TYPE: IrType & { kind: "func" } = { kind: "func", params: [], ret: VOID };
