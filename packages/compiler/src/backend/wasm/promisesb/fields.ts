/* The field indices of the promise runtime's structs: the promise
 * (promT), the waiter node, and the combinators' reaction nodes
 * (Promise.all's shared countdown and entry, Promise.race's entry). */

/* promT's fields. The first four and `observed` are exported because the
 * emitter reads them inline: %async.rejectCheck moves a rejection's
 * payload into the exception cell, which is one field-wise copy and not
 * worth a call. */
export const PROM_STATE = 0; // 0 pending, 1 fulfilled, 2 rejected
export const PROM_KIND = 1; // the payload tag (the exception cell's encoding)
export const PROM_F64 = 2; // number payloads, and bools as 0/1
export const PROM_REF = 3; // string / error / other ref payloads
export const P_WAIT_HEAD = 4;
export const P_WAIT_TAIL = 5;
export const PROM_OBSERVED = 6; // a rejection somebody looked at
export const P_NEXT = 7; // the maybe-unhandled ledger's intrusive link
/** An OBJ payload's class interval position — the exception cell's 4th
 * slot, carried here so a rejection that re-enters as an exception
 * restores the class it was thrown with. -1 when the payload is not an
 * object. Appended rather than placed beside the other payload fields so
 * no existing index moves. */
export const PROM_PRE = 8;
/** RULING P1-R3: was this rejection REPORTED as unhandled while nobody
 * had a reaction attached — distinct from `PROM_OBSERVED` (which ALSO
 * becomes 1 the instant any reaction attaches, `subscribeHandled`'s own
 * unconditional mark, and would otherwise make "was this ever reported"
 * unrecoverable by the time a later handler asks). Set ONLY at the one
 * place `report()`'s ledger walk hands a rejection to a registered
 * `onUnhandledRejection` listener instead of trapping (emitter.ts's
 * `dispatchOrReport` closure) — the DEFAULT (no-listener) path traps
 * immediately, so no later code could ever attach a handler anyway, and
 * the module ROOT's own rejection is marked OBSERVED at birth and never
 * reaches the ledger walk, so it never reaches this field either (Node's
 * own rule: a top-level-await rejection is not this event's subject).
 * Read and CLEARED (fire-once) by `subscribe`/`subscribeHandled` — the
 * two places a handler can attach. */
export const PROM_REPORTED_UNHANDLED = 9;
/** INC-27 U4: the two fields a promise carries ONLY in a module that
 * boxes a statically typed promise into dyn (or runs a dyn receiver's
 * then/catch/finally) — appended by `appendDynPromFields` at the
 * emitter's deferred finalization, after every function has been walked,
 * so every other module keeps its promise struct byte-identical. No
 * existing index moves.
 *
 * PROM_DYNVIEW: the promise's settled value as ONE dyn value, computed
 * the first time a dyn reader needs it and reused by every later one —
 * two reactions on one boxed promise see the same object (Node's
 * identity), and a composite fulfilment is converted once. anyref rather
 * than a $dyn ref: a field may only name a type interned BEFORE this one
 * outside a rec group, and the dyn tree's type can be interned later;
 * readers cast it back, and only a $dyn is ever stored.
 *
 * PROM_CONV: how a fulfilment converts — 0 is the runtime-tag route (the
 * payload's own kind tag decides: numbers, booleans, strings, void, an
 * Error, a value that is already dyn), k >= 1 names a per-type converter
 * the emitter registered for a composite inner type (array, record,
 * union), written by the boxing site when it first boxes the promise. */
export const PROM_DYNVIEW = 10;
export const PROM_CONV = 11;

/* waiterT's fields — one node type, used both for a promise's own waiter
 * list and for the microtask queue (a node moves between them). */
export const W_CLOS = 0;
export const W_FRAME = 1;
export const W_NEXT = 2;
/** The captured AsyncContextFrame — present only in an ALS module. */
export const W_CTX = 3;

/* ── the combinators' reaction nodes ──────────────────────────────────
 * Promise.all and Promise.race need NO promise-shape change: a reaction
 * is an ORDINARY WAITER — same waiterT, same FIFO, same subscribe, same
 * settle, same drain — whose "resume closure" is one of the emitter's
 * interned reaction functions and whose "frame" is one of the two nodes
 * below (both subtype %frameBase, exactly like a real async frame; the
 * runtime never reads either, it just hands them back).
 *
 * THAT IS ALSO THE RIGHT SEMANTICS, not merely the cheap one. A
 * combinator in ECMAScript is `.then(onFulfilled, onRejected)` on every
 * entry, so an entry's settlement ENQUEUES its reaction job — the result
 * promise settles one microtask turn AFTER the deciding entry, and an
 * awaiter of the result resumes a turn after that. Riding the waiter
 * queue reproduces that for free. (the deleted C runtime instead ran its
 * `cbs` synchronously inside settle, which lands the result a full turn early;
 * measured against Node, that is where the C lane and this one part
 * company — Node is the oracle, so this lane queues.)
 *
 * The `+1 for the iteration` of the spec's remaining-count needs no
 * counterpart: nothing decrements until a reaction runs, and no reaction
 * can run before the subscribing loop ends, so an EMPTY all is the only
 * case that fulfills during construction — which is what the spec says
 * too. */

/* %w.all.state's fields — the countdown one Promise.all's entries share.
 * `values` is the pre-sized result array held as a bare anyref so this
 * type stays ONE type: which vector it really is belongs to the reaction
 * function, which is interned per element representation anyway. Null for
 * a void-inner all (`Promise.all(voids)` fulfills void). */
export const ALL_REMAINING = 0;
export const ALL_RESULT = 1;
export const ALL_VALUES = 2;

/* %w.all.entry's fields — one entry's reaction frame. The index is f64
 * because that is what the vector helpers take. */
export const ALLE_STATE = 0;
export const ALLE_INDEX = 1;
export const ALLE_SRC = 2;

/* %w.race.entry's fields — one entry's reaction frame: where to settle,
 * and what settled. */
export const RACEE_DST = 0;
export const RACEE_SRC = 1;
