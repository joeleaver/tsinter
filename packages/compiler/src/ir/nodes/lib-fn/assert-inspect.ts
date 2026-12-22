/* node:assert, util.inspect, string_decoder, readline, diagnostics_channel
 * and async_hooks: the IrLibFn members from "assert.ok" to
 * "process.offRejectionHandled". One family of the IrLibFn union
 * (../lib-fn.ts), which is the union of its families, each a contiguous run
 * of the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. Member prefixes, in order of first appearance: assert, insp,
 * strdec, rl, tp, dc, timers, async, als, process. */

export type IrLibFnAssertInspect =
  /** node:assert (a port of the deleted C runtime's assert module;
   * assert.match was in its regex module).
   * Failures throw a catchable AssertionError — a runtime %Error whose
   * name is "AssertionError" and whose code slot is "ERR_ASSERTION" — so
   * `instanceof Error`, `.name`, `.message`, and `.code` all answer like
   * Node's. Generated messages are Node's assertion_error.js scalar forms
   * byte-exactly (the short `a !== b` form, the stacked `+ actual
   * - expected` diff with the string `^` indicator, the inline-vs-block
   * not-equal split); composite deep failures carry the header line
   * without the rendered inspect diff (documented divergence).
   *
   * assert.ok: (pass, message) — the frontend computed the truthiness AND
   * the full message (the user's, or the compile-time source-text form —
   * assert.fail lowers here too with pass=false). assert.eqF64/eqStr/
   * eqBool: (a, b, negated, deep, msg, hasMsg) — Object.is comparison,
   * covering strictEqual/notStrictEqual and the scalar deepStrictEqual
   * pair; msg is a typed dummy ("" literal) when hasMsg is false (Node
   * distinguishes an omitted message from an empty one per operator).
   * assert.deepResult: (equal, negated, msg, hasMsg) — the verdict of a
   * frontend-synthesized structural comparison, turned into Node's throw.
   * assert.sameValue: Object.is over doubles (the deep-equal helpers'
   * number leaf; never throws). assert.match: (s, regex, negated, msg,
   * hasMsg) — a fresh exec from index 0. assert.throwsNone: (rejection,
   * ename, hasEname, msg, hasMsg) — the "Missing expected
   * exception|rejection" throw of assert.throws/rejects whose callback
   * returned (fulfilled) normally, with Node's ` (${expected.name})`
   * detail when the expected class or shape carries a name.
   * assert.throwsMismatch: (expectedName, error) — the wrong-class throw
   * of the assert.throws(fn, ErrorClass) form. assert.eqSym:
   * (a, b, negated, deep, msg, hasMsg) — strict equality over symbol
   * values, pointer identity with v24's "Symbol(desc)" stacked-diff
   * messages (the assert.match pattern). assert.eqDyn:
   * (a, b, negated, deep, msg, hasMsg) — the whole quartet over
   * checked-dynamic operands (both slots dyn; the frontend boxes a
   * static side with dynFrom first): SameValue for the strict pair over
   * the dyn kinds (boxed-closure identity for functions), the structural
   * dyn walk for the deep pair, with assertion_error.js's messages —
   * scalar forms byte-exact, composites rendered compact:false/sorted
   * through the checked-dynamic tree and diffed with the real myers line printer.
   *
   * The assert.throws(fn, {name/code/message}) shape check
   * (expectedException over the static error surface): shapeBegin
   * stashes the caught error, shapeStr/shapeRe add one expected key each
   * (key ids 0 code / 1 message / 2 name; shapeRe tests eagerly), then
   * shapeEnd throws Node's
   * deep-equal Comparison diff BYTE-EXACTLY (the bounded key set makes
   * the rendering enumerable) or the custom message.
   * assert.throwsRegex: (regex, error, msg, hasMsg) — the
   * assert.throws(fn, /re/) check over String(error), Node's
   * regex-mismatch message. assert.regexErrTest: doesNotReject's silent
   * regex predicate over String(error) (never throws).
   * assert.unwantedRejection: (error, msg, hasMsg) — doesNotReject's
   * "Got unwanted rejection" throw.
   * assert.ifErrorErr/F64/Str/Bool: assert.ifError's per-type throws
   * ("ifError got unwanted exception: " + the error's message/name or
   * the value's inspection) — the frontend routes null/undefined to a
   * no-op and everything else here (Node throws for falsy values too).
   * All arguments are borrowed. */
  | "assert.ok"
  | "assert.eqF64"
  | "assert.eqStr"
  | "assert.eqBool"
  | "assert.eqSym"
  | "assert.eqDyn"
  | "assert.deepResult"
  | "assert.sameValue"
  /* deepStrictEqual's cycle memo over cycle-capable types — Node's REAL
   * memo (lib/internal/util/comparisons.js, handleCycles, lifted
   * directly; SEMANTICS.md S056 has the full measured record). It is
   * NOT one rule but TWO, gated by phase within the CURRENT top-level
   * comparison — increment 23's fix round F1 got this wrong (a single
   * "set of values" rule applied from the first comparison), which F2
   * corrected after the gate caught it (F1 fixed a real bug — a plain
   * pair-memo answering equal for same-labeled cyclic structures of
   * DIFFERENT period — but introduced a new one, this doc comment's own
   * prior text having wrongly called the unported fast path "a pure
   * allocation optimization with identical semantics"; it is not: it is
   * part of the memo's semantics and changes the verdict on a crossed
   * depth-2 pair). The two rules: depth 1 (Node: memos===undefined)
   * records the pair (a,b) as "top" and WALKS unconditionally — nothing
   * to compare against yet. Depth 2 (set===undefined, deep===false) is
   * PAIR rules against the top pair ONLY: a===top.a → answer
   * (b===top.b); b===top.b → UNEQUAL; otherwise record (c,d) as "mid",
   * deep=true, WALK. Depth ≥3, on the FIRST call reached while deep
   * (set still undefined) — PROMOTE: seed one Set with {a,b,c,d}, then
   * for THIS call and EVERY later one in the comparison, regardless of
   * nominal depth, apply the 3-way SET rule: both present → 1
   * (definitively EQUAL, the coinductive step); exactly one present →
   * 2 (definitively UNEQUAL — the arm a plain pair-memo lacks
   * entirely); neither → push both, answer 0 (WALK), popped by the
   * matching deqLeave. deqEnter(a,b) → F64 (0=WALK/1=EQUAL/2=UNEQUAL —
   * an F64-carried small enum, the shapeStr keyId precedent) carries
   * this state across calls; deqLeave undoes exactly its matching
   * deqEnter (see the wasm backend's own doc comment on the state
   * fields for the depth-classified cleanup) and resets everything when
   * the outermost frame closes, so a thrown assertion never leaks state
   * into the next comparison. Node's PUBLIC entry (detectCycles) also
   * gates this whole memo behind a stack-overflow catch — a fresh
   * process runs NO memo at all until one genuinely overflows, then
   * rebinds itself to always use the memo for the rest of the process.
   * That gate is NOT portable (S056: it fires on V8's real, unobservable
   * stack limit) and is NOT ported here, except where getters show it
   * (compareOpen below) — Joe's ruling, option A: this
   * memo runs on every comparison, deterministically, matching Node's
   * OWN post-overflow behavior exactly and diverging from a truly fresh
   * Node process on one narrow, unreachable-by-the-corpus shape (S056
   * has the table). */
  | "assert.deqEnter"
  | "assert.deqLeave"
  /* The getter walk's path stack (assert/getter-runs.ts): pathEnter(v) is
   * false when v is already on the path, else pushes it; pathLeave pops.
   * pathOpen starts an empty path for one inspection and answers what
   * pathClose needs to go back to the one before it. */
  | "assert.pathEnter"
  | "assert.pathLeave"
  | "assert.pathOpen"
  | "assert.pathClose"
  /* One comparison's ownership of the cycle memo (Node's `memos`, one per
   * detectCycles call; wasm backend compare-owner.ts). compareOpen(first) sets
   * the open comparison's memo aside, starts an empty one, and is true for a
   * first walk while the process still has detectCycles' one retry: it runs
   * without the memo, and compareOverflowed is true once it stopped where
   * Node's would overflow the stack. compareRetry spends the retry and starts the memo empty.
   * compareClose puts the memo set aside back, however the walk ended. */
  | "assert.compareOpen"
  | "assert.compareOverflowed"
  | "assert.compareRetry"
  | "assert.compareClose"
  | "assert.match"
  | "assert.throwsNone"
  | "assert.throwsMismatch"
  | "assert.throwsRegex"
  | "assert.shapeBegin"
  | "assert.shapeStr"
  | "assert.shapeRe"
  | "assert.shapeEnd"
  | "assert.regexErrTest"
  | "assert.unwantedRejection"
  /** Node's expectsError over an error-INSTANCE expected (assert.throws/
   * rejects second argument): walk the expected dyn error's keys (name,
   * message, code — the %error marker skipped) and deep-compare each
   * against the caught value's; a mismatch throws the deep-equal
   * AssertionError. MAY THROW by design. */
  | "assert.expectsErrDyn"
  | "assert.ifErrorErr"
  | "assert.ifErrorF64"
  | "assert.ifErrorStr"
  | "assert.ifErrorBool"
  | "assert.ifErrorDyn"
  | "assert.refEqBytes"
  | "assert.refEqFn"
  | "assert.bytesDeepEq"
  /** util.inspect (a port of the deleted C runtime's inspect module):
   * the runtime half of the static rendering. Scalar formatters return +1
   * strings (insp.f64: JS ToString except -0; insp.str: the quoting
   * ladder + line splitting; insp.regex: /source/flags; insp.buffer:
   * <Buffer aa ..>). insp.error renders the STACKLESS [Name: message]
   * form with the code slot as its one property. insp.dyn walks the
   * checked-dynamic tree entirely in the runtime (its shape lives in the
   * value); insp.dynS is format's %s twin (dyn strings pass verbatim).
   * insp.jsval ([value, recurse, depth], --dynamic only) renders the
   * island scalars and THROWS a catchable TypeError on composites (the
   * may-throw seed set). begin/entry/moreItems/end drive the frame
   * engine from the compiler-synthesized per-type traversal helpers
   * (%util.insp.N — the deepStrictEqual precedent). */
  | "insp.f64"
  /** util.format %j over a checked-dynamic argument: the runtime dyn
   * walk (JS-exact stringify; root undefined/function prints
   * "undefined"; a handle in the tree throws the loud fence). */
  | "insp.jsonDyn"
  | "insp.str"
  | "insp.regex"
  | "insp.buffer"
  | "insp.error"
  | "insp.dyn"
  | "insp.dynS"
  /** util.format's %o over a checked-dynamic argument ([value, depth]):
   * the dyn walk with showHidden (an array's hidden `[length]` entry);
   * kinds whose hidden members are not modelled throw a loud fence. */
  | "insp.dynHidden"
  | "insp.jsval"
  | "insp.begin"
  | "insp.entry"
  | "insp.key"
  | "insp.moreItems"
  /* Circular references over cycle-capable composites (recursive record/
   * class types): circCheck answers a value's circular id when it is
   * already on the traversal stack (0 otherwise), seenPush/refWrap
   * bracket the frame (refWrap adds Node's "<ref *N> " prefix to values
   * the walk found circular), circular renders "[Circular *N]". */
  | "insp.circCheck"
  | "insp.seenPush"
  | "insp.refWrap"
  | "insp.circular"
  | "insp.end"
  /** node:string_decoder's utf8 StringDecoder: the decoder
   * value is a one-field record whose f64 PACKS the pending partial
   * sequence (count + up to 3 raw bytes — Node buffers at most 3 for
   * every encoding); the frontend's interned %strdec helpers thread it,
   * with the decoder's CANONICAL encoding name first, through these pure
   * functions. write: (enc, pending, chunk) → the decoded complete
   * prefix of pending+chunk (+1); next: (enc, pending, chunk) → the
   * packed NEW pending; end: (enc, pending) → the buffered partial's
   * flush (+1). Node-exact per encoding (oracle-pinned); none throws. */
  | "strdec.write"
  | "strdec.next"
  | "strdec.end"
  /** node:readline's question/close slice. The interface value is an
   * f64 handle (the Timeout-id precedent).
   * rl.create: [hasOutput bool, crlfDelay f64] → f64 —
   * createInterface({ input: process.stdin, output?: process.stdout,
   * crlfDelay? }) (crlfDelay 0 when absent; Node's effective delay is
   * `crlfDelay ? max(100, crlfDelay) : 100`; without output no prompt is
   * written), registering the unit's shared stdin
   * consumer (an OPEN interface keeps the loop alive until close/EOF,
   * Node's semantics). rl.question: [handle, query, cb] — writes the
   * query to stdout (Node writes under pipes too) and delivers the next
   * line's text through a backend-picked adapter (zero-param or
   * (answer: string)); THROWS Node's "readline was closed" on a closed
   * interface (may-throw). rl.close: [handle] — fires 'close' listeners
   * SYNCHRONOUSLY (Node's inline emit) and detaches the consumer (the
   * loop stops waiting on fd 0). rl.onClose: [handle, cb] — a zero-arg
   * listener (moves); stdin EOF closes every open interface with the
   * buffered partial line DISCARDED, like Node. */
  | "rl.create"
  | "rl.question"
  | "rl.close"
  | "rl.onClose"
  /** node:timers/promises — the promisified pair (riding the
   * timer heap): tp.setTimeout: [ms] → a pending void
   * promise a one-shot heap timer fulfills (the loop's timer phase, FIFO
   * against equal deadlines like Node); tp.setImmediate: [] → the same
   * through the immediate queue (fires before due timers of later loop
   * turns, Node's check phase). Neither throws. */
  | "tp.setTimeout"
  | "tp.setImmediate"
  /** node:diagnostics_channel: a process-global name→channel registry;
   * channel values are f64 handles (types.ts maps Channel to F64, the
   * readline.Interface pattern). Subscribers are dyn function values —
   * identity-compared by unsubscribe, called (message, name) by publish
   * over a SNAPSHOT of the list (a subscriber unsubscribing itself
   * mid-publish still lets its siblings fire, Node's behavior). dc.publish
   * MAY THROW: a subscriber's throw propagates out of publish (catchable
   * there) where Node routes it to triggerUncaughtException — the
   * documented divergence. subscribe/unsubscribe throw Node's
   * ERR_INVALID_ARG_TYPE TypeError for non-function subscribers. */
  | "dc.channel"
  | "dc.subscribe"
  | "dc.unsubscribe"
  | "dc.hasSubscribers"
  | "dc.publish"
  | "dc.chanSubscribe"
  | "dc.chanUnsubscribe"
  | "dc.chanHasSubscribers"
  | "dc.chanName"
  /** TracingChannel (dc.tracingChannel): a registry entry of the five
   * event channels, an f64 handle like Channel (types.ts). tcSubscribe/
   * tcUnsubscribe walk a dyn handlers object's five event keys (truthy
   * non-function slots throw the per-channel ERR_INVALID_ARG_TYPE);
   * tcTraceSync/tcTraceCallback/tcTracePromise run Node's publish choreography over
   * dyn values (fn, ctx, thisArg, args-array) with thisArg bound as the
   * ambient receiver — the traced call's throw and any subscriber throw
   * both propagate (MAY THROW). tcTraceCallback wraps args[position] in a
   * native error/result + asyncStart/asyncEnd publisher and throws Node's
   * TypeError when that slot is not callable. tracingChannelOf is the
   * five-Channel collection form of the constructor. */
  /** setImmediate as a first-class dyn value: a minted dyn
   * callable scheduling args[0](args[1..]) on the immediate queue — the
   * Node-suite traceCallback shape (`traceCallback(setImmediate, ...)`).
   * Calling it validates the callback (the dyn call machinery); minting
   * never throws. */
  | "timers.setImmediateFnValue"
  /** `new Promise(setImmediate)` (the Node-suite early-exit shape): a
   * fresh promise an immediate fulfills with the undefined dyn value —
   * the executor IS setImmediate, so resolve rides the immediate queue.
   * Never throws. */
  | "timers.immediatePromise"
  | "dc.tracingChannel"
  | "dc.tracingChannelOf"
  | "dc.tcChannel"
  | "dc.tcHasSubscribers"
  | "dc.tcSubscribe"
  | "dc.tcUnsubscribe"
  | "dc.tcTraceSync"
  | "dc.tcTraceCallback"
  /** tracePromise: start publish, the traced call, a wrap of
   * non-promise results, the end publish, and a REACTION FIBER that
   * awaits the traced promise and publishes asyncStart/asyncEnd (error
   * first on rejection) before settling the returned promise<dyn> with
   * the passed-through outcome. MAY THROW (the traced call and the
   * synchronous publishes). */
  | "dc.tcTracePromise"
  /** AsyncLocalStorage (node:async_hooks): stores are f64
   * handles; contexts are immutable fiber-carried snapshots (spawned
   * fibers inherit the spawner's — Node's init-time capture). run/exit
   * enter (or clear) the store, call the dyn function with forwarded
   * arguments, and restore (the finally); getStore answers the current
   * dyn value or undefined; enterWith installs with no restore point.
   * run/exit MAY THROW (the callback's own throws propagate). */
  /** `await v` over a checked-dynamic VALUE: a dyn promise
   * adopts (rejections re-throw — MAY THROW), anything else takes JS's
   * one-microtask non-thenable await and answers itself. Only emitted
   * inside async bodies (the frontend's isAsync gate). */
  | "async.awaitDyn"
  /** The bare one-microtask hop (scr_await_hop): `await v` over a typed
   * NON-promise value — JS awaits non-thenables through exactly one
   * microtask turn and yields the value itself. Never throws. */
  | "async.hop"
  | "als.new"
  | "als.get"
  | "als.run"
  | "als.exitRun"
  | "als.enterWith"
  | "als.disable"
  /** Channel.bindStore/unbindStore/runStores: the
   * AsyncLocalStorage integration — set-semantics bindings per store,
   * runStores entering every bound store with transform(data) around the
   * publish and the callback (MAY THROW: transforms, subscribers, and
   * the callback all run). */
  | "dc.chanBindStore"
  | "dc.chanUnbindStore"
  | "dc.chanRunStores"
  /** process warnings: onWarning/offWarning register dyn
   * listeners; emitWarning applies Node's full argument grammar over the
   * call's dyn argument vector (ERR_INVALID_ARG_TYPE TypeErrors — MAY
   * THROW; a listener throw propagates too) and always prints Node's
   * stderr report. Emission is synchronous (SEMANTICS.md). */
  | "process.onWarning"
  | "process.offWarning"
  | "process.emitWarning"
  /** process.on/once('unhandledRejection', fn): registers a dyn listener
   * the checkpoint report dispatches per never-observed rejection —
   * (reason, promise) — instead of printing and exiting 1.
   * The bool second arg is `once` (auto-removed after one delivery,
   * Node's once); off/removeListener remove by closure identity, the
   * offWarning stance. Throws Node's ERR_INVALID_ARG_TYPE on a
   * non-function. */
  | "process.onUnhandledRejection"
  | "process.offUnhandledRejection"
  /** process.on/once/off('rejectionHandled', fn): the sibling registry.
   * A handler attached after unhandledRejection delivery fires the event
   * once. Dispatch is synchronous at the attach, with the promise,
   * Node's payload. */
  | "process.onRejectionHandled"
  | "process.offRejectionHandled";
