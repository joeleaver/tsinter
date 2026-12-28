/* The resumable-function lowering: async functions (and, once the shape
 * proves out, generators) rewritten from bodies that SUSPEND into ordinary
 * IR the rest of this backend already compiles.
 *
 * WHY A PASS AND NOT AN EMISSION MODE. Upstream runs every async body on a
 * stackful fiber — a heap ucontext on POSIX, a Win32 Fiber on Windows
 * (upstream's C async runtime) — and baseline WasmGC has no stack switching, so there is
 * nothing to port and the suspension has to be MATERIALIZED. The IR is
 * structured statements, which is exactly the input regenerator-style
 * lowering wants: flatten the body to numbered states, keep the live
 * values in a frame, and drive it with `while (true) switch (state)`.
 * Doing that as IR→IR means the emitter needs no resumable control flow at
 * all — the output is loops, switches, records, and calls, every one of
 * which increments 5, 6 and 10 already emit.
 *
 * WHERE IT IS ALLOWED TO RUN. compile() validates the module ONCE and then
 * hands it to emitWasmModule (driver/compile.ts), so this pass is POST-validation:
 * it may produce shapes the frontend never would, and no validator sees
 * them. That is the whole reason the design works, and it is also the
 * reason the pass lives HERE — under the backend that consumes it — rather
 * than in ir/ where it would look like part of the frontend contract.
 *
 * THE SEAM (settled the hard way — do not re-derive it). The pass has to
 * emit operations no IR node spells: "subscribe this frame to that promise
 * and return", "settle my promise with this value". Three seams were
 * considered:
 *
 *   1. Widen IrLibFn with `%async.*` names. REJECTED — LIB_FN_SIGS is a
 *      `Record<IrLibFn, ...>`, so the union is exhaustive by construction:
 *      widening it FORCES signature entries, which makes the names legal
 *      frontend output and drags arg types (frame refs, funcrefs) that
 *      have no IrType spelling into the shared contract.
 *   2. A new IrExpr/IrStmt kind in nodes.ts. REJECTED — every backend
 *      switches exhaustively over those unions, so a backend-private node
 *      would force dead cases into the C and LLVM emitters.
 *   3. A SUPERSET type owned by this backend: the pass returns IR whose
 *      statement/expression unions are `IrStmt | AsyncOp` etc., and the
 *      wasm emitter's walk widens to accept it. CHOSEN — the extra kinds
 *      stay inside backend/wasm, the emitter's `never` exhaustiveness
 *      check keeps them honest, and no shared file changes at all.
 *
 * The superset is deliberately SHALLOW: `WStmt = IrStmt | AsyncStmt`, not
 * a deep structural mirror of IrStmt/IrExpr (IrExpr alone has ~100 arms —
 * mirroring it would be a second copy of nodes.ts to keep in sync). The
 * consequence is that a nested body still SAYS `IrStmt[]` while carrying
 * `AsyncStmt`s at runtime. That costs nothing on the consumer side — the
 * emitter re-widens at every `walkStmt`/`walkExpr` boundary, which is the
 * only place it inspects a node — and on the producer side it is confined
 * to the two `widen*` helpers below, the single spot where the two views
 * are reconciled.
 *
 * GENERATORS RIDE THIS SAME SEAM, NOT A PARALLEL ONE (increment 19's
 * yield-lowering unit). The `%gen.*` kinds (suspend/sent/injectCheck)
 * grow the SAME AsyncStmt/AsyncExpr unions rather than a sibling
 * GenStmt/GenExpr pair — deliberately, not merely for naming symmetry
 * with async's own `%async.*` prefix. The emitter's six exhaustiveness
 * sites (`const rest: never = e` / `= s`, paired with a loud named
 * refusal — never a bare compile-time-only assertNever) are typed over
 * WStmt/WExpr, so a kind added to AsyncStmt/AsyncExpr becomes a compile
 * error at every one of those sites automatically, the moment it is
 * added here — no separate union to widen, no site that could silently
 * forget it. A parallel GenStmt/GenExpr pair would only inherit that
 * protection if the emitter's own WStmt/WExpr unions AND all six sites
 * were ALSO widened by hand alongside it — a second, easy-to-skip step
 * this choice makes unnecessary. The upshot: the `%async.` PREFIX on the
 * shared type names is a residue of async landing first in this file,
 * not a claim that the seam mechanism itself is async-specific —
 * `%gen.*` kinds living inside `AsyncStmt`/`AsyncExpr` is the seam
 * working exactly as designed, not an awkward fit.
 *
 * THE PROTOCOL. Each async `f(params) -> T` becomes three things: a frame
 * record shape ({ %state, one field per live local, one PER-AWAIT-SITE
 * field for the resumed value — typed by that site, so no dyn is needed
 * anywhere }), a `%f.resume(frame)` holding the state loop, and `f` itself
 * demoted to a spawn wrapper (allocate the frame, store the params, mint
 * the promise, call resume once — JS runs an async body EAGERLY to its
 * first await — and return the promise).
 *
 * A GENERATOR'S SIBLING PROTOCOL (increment 19). `function* f(): Generator
 * <Y,R,N>` becomes the SAME three things with two deltas the design doc
 * fixes precisely: the frame carries a `%gen` field (GEN_FIELD, mirroring
 * `%promise`/PROMISE_FIELD, mutually exclusive with it — buildFrameFields'
 * own branch) holding the function's `$gen<Y,R,N>` struct
 * (generators.ts's GeneratorBuilder — a wasm-backend-owned struct, never
 * an IR record, exactly like promT is for async); and the wrapper is
 * LAZY, the opposite of async's eager kick — it allocates frame + $gen,
 * stores params, runs boxInit, sets `$gen.state = UNSTARTED`, and returns
 * the $gen WITHOUT calling resume at all (a generator body runs NOTHING
 * until the first `.next()`). A `yield e` suspends through the exact
 * SAME state-splitting machinery an `await` does — state field write,
 * save, return; case k: restore, re-entry check, resumed value — with
 * `%gen.suspend`/`%gen.injectCheck`/`%gen.sent` (AsyncStmt/AsyncExpr
 * above, each documented at its own definition) standing in for
 * `%async.subscribe`/`%async.rejectCheck`/`%async.settled`. `return v`
 * retags into `$gen.out` and sets `$gen.state = DONE` through a fourth
 * seam op, `%gen.complete` — mirrors `%async.settle` exactly, the
 * return-statement counterpart to `%gen.suspend`'s yield-statement one
 * (both documented at their own AsyncStmt definitions above).
 *
 * BUILD STATUS, checked against the code below rather than assumed (the
 * stale-header lesson): the frame's `%gen` field, the yield-site
 * suspend/resume split, `completion()`/`fellThrough()`'s generator
 * branches, `buildWrapper`'s lazy generator branch, `catchArm`'s genType
 * branch (the GENRET routing-table fork AND the catch-region sentinel
 * prologue), and all eight `%gen.*` seam kinds' real emitter
 * implementations are ALL BUILT — stage A is complete, both the pass and
 * the emitter. genResume's CONSUMER-side state ladder is ALSO built in
 * full: `.next()`/`.return()`/`.throw()` all three real emission (stage
 * A3), the reentrancy TypeError, and the fast/resuming paths for every
 * state. Stage B adds finalizer linearization, GENERICALLY over both
 * lanes (`completeOrPark`/`genretRouting`/`parkThrow`/`reraisePending`,
 * the TRY/CATCH section's own "STAGE B ADDITION" above): a suspension —
 * or a return/uncaught-throw/GENRET crossing — inside a try/catch/
 * FINALLY now linearizes instead of declining, for either lane. Stage
 * C-1 adds two more: `lowerSwitch` reuses the source "switch" shape
 * itself as the dispatch (same disc, same tests, verbatim — only each
 * case's body becomes a goto into its own new state), with the
 * discriminant hoisting like an `if`'s condition (a fourth position
 * worth naming, alongside the three below) and a synthetic
 * `{test:null, goto(exitS)}` arm covering a missing default; and
 * `hoistStmt`'s own "forOf" case desugars an array-typed, suspension-
 * containing for-of into an ordinary index-based `for` BEFORE
 * checkPositions ever runs, so the existing for-machinery does the rest
 * with zero changes of its own — a for-of over a GENERATOR was never
 * this pass's problem in the first place (lower-generators.ts's
 * lowerForOfGenerator already desugars it to a while loop at the
 * frontend, unconditionally, so no "forOf" IR node survives for one).
 * Stage C-1 also fixed a latent stage A2c bug found live via 2454:
 * lowerSuspension's "yield" case now hoists its operand into its own
 * frame slot before saves() runs, mirroring "await"'s own pattern
 * (`awaitSlot`) exactly — before the fix, a side-effecting yield operand
 * (`yield i++`) lost its effect on every suspend/resume round trip.
 *
 * WHAT REMAINS UNBUILT, stated exactly once here: a case TEST suspending
 * inside a switch still declines by name
 * (`fn:generator:yield-in-switch-test`/the async mirror) — the
 * conditional, lazily-evaluated part of a switch, needing a multi-state
 * dispatch chain neither lane builds. For-of over anything but an array
 * — a string, a dyn value, any iterable this backend does not walk —
 * still declines under the ordinary forOf name, as does a suspension IN
 * the for-of's own iterable expression (the iterable stays a "clean"
 * position, like every other header/cond slot below); a for-of over a
 * GENERATOR was never in this bucket at all (see BUILD STATUS above). A
 * break/continue LEAVING a finally-protected region also still declines
 * (`fn:async:jump-out-of-trycatch`, narrowed by stage B to exactly that
 * shape) — the completion-parking machinery stage B built covers
 * return/throw/GENRET/normal completion, never a jump target.
 * Loop-header yield positions decline under mirrored names
 * (`linearizationRefusal` below) the same as async's own always have.
 * None of these are oversights left implicit — every one refuses loudly
 * under its own named construct, never silently.
 *
 * ONE RESUME SIGNATURE. Resume takes `%frameBase` — an empty OPEN struct
 * every concrete frame subtypes — and casts it down to its own shape in a
 * one-statement prologue (`%async.frameCast`); everything after is
 * concretely typed and unchanged. Without that the waiter queue could not
 * be typed at all: each resume would name its own frame struct, so the
 * (closure, frame) pairs the runtime parks would have as many wasm
 * signatures as there are async functions. The runtime never READS a
 * frame — it only carries one back to the function that made it — so the
 * base struct is deliberately empty.
 *
 * THE RESUME CLOSURE IS NOT IN THE FRAME. The obvious layout gives the
 * frame a `%resume` field typed `(frame) => void`. When this was written
 * that did not work: recordInfo mapped a shape's fields with mapTypeSoft,
 * a func-typed field mapped its SIGNATURE, and the signature named the
 * frame, so the recursion guard poisoned the shape into
 * `record:recursive`. (record/layout.ts now builds such a shape and its
 * signature as one rec group.) Typing the field `() => void` instead would
 * be a lie closSigFor turns into a mismatched call_ref. So the resume
 * closure is MATERIALIZED at each suspend site (and once in the wrapper)
 * as a `closure` node over `%f.resume`, and rides the suspend ops as an
 * operand. Zero-capture closures intern per function, so the common case
 * allocates nothing; a capturing async function re-packs its (unchanged)
 * boxes per suspend, which the runtime only ever calls.
 *
 * EVERY AWAIT SUSPENDS — with ONE exception, `module.await`, below. JS
 * spends a microtask turn even awaiting an already-settled promise, so
 * there is deliberately no settled fast path; the protocol is uniform,
 * which is what keeps the state numbering and the resume dispatch simple:
 *
 *     frame.%await<k> = <the awaited promise>;
 *     <save every non-boxed local into the frame>;
 *     frame.%state = k;
 *     %async.subscribe(frame.%await<k>, frame, closure(%f.resume));
 *     return;                       // suspend
 *   case k:                         // resumed
 *     <restore every non-boxed local from the frame>;
 *     %async.rejectCheck(frame.%await<k>);   // a rejected await re-throws
 *     ... %async.settled(frame.%await<k>) ...
 *
 * ORDER-PRESERVING HOISTING. A suspension only splits a state when it
 * sits at the ROOT of a statement's value slot, and the corpus is full of
 * `console.log(await p)`. So each statement is REWRITTEN before it is
 * lowered: its value expression is walked in EVALUATION order, everything
 * that must run before a later suspension is bound to a `%hoist.<n>`
 * temp, and each suspension lands as its own varDecl root that the
 * splitter below already knows how to take apart:
 *
 *     g(a(), await p, b())
 *   ⇒ %hoist.1 = a(); %hoist.2 = await p; g(%hoist.1, %hoist.2, b())
 *
 * What was already evaluated stays evaluated (in a temp), and what
 * follows the LAST suspension stays in place — it runs after the
 * resumption, which is exactly where JS puts it — so the interleaving is
 * source order. Literals are the one thing never hoisted: re-evaluating
 * one after the suspension is unobservable. Hoisting more than order
 * requires costs a frame field and nothing else; hoisting LESS is a
 * miscompile, which is why the rewrite is total over the positions it
 * accepts and refuses outright everywhere else.
 *
 * A dynamic method call evaluates one thing that is no operand of its node:
 * the member, read between the receiver and the arguments. When an argument
 * suspends it gets a temp of its own (hoist.ts splitDynCallee), or the
 * emitter would read it after the resumption.
 *
 * An array literal's spread is read out where it stands, so before a later
 * suspension its temp is a copy of the source (hoist.ts spreadToTemp).
 *
 * The positions it accepts are the ones whose evaluation order is STATIC.
 * HOIST_SLOTS and STMT_HOIST_SLOTS are the register — one entry per node
 * kind, operands in JS order (nodes.ts documents that order for the
 * writes and the literals; where it is silent the C emitter is the
 * reference for what the backends implement). Both tables are partial ON
 * PURPOSE: a kind with no entry refuses, so growing the IR can never
 * silently grow the hoister.
 *
 * CONDITIONAL POSITIONS become statements (smb/conditional.ts): the right
 * operand of `&&`/`||`/`??`, a ternary arm, an optChain continuation and an
 * orDefault default may all never evaluate, and a temp ahead of the
 * statement would evaluate them unconditionally. When one of them holds a
 * suspension, the operator is taken apart into its head and an `if` whose
 * arms write one local:
 *
 *     g(a(), c() ? await p : b())
 *   ⇒ %hoist.1 = a();
 *     if (c()) { %hoist.2 = await p; } else { %hoist.2 = b(); }
 *     g(%hoist.1, %hoist.2)
 *
 * and the `if` splits like the program's own: the arm not taken runs
 * nothing and passes no microtask turn. An operator whose head alone
 * suspends (`(await p)?.m()`) stays whole over the head's temp. Loop and
 * for headers refuse for the mirror-image reason — a hoist ahead of the
 * loop would evaluate once what the loop evaluates per iteration.
 *
 * Four positions are worth naming because they are not expressions in an
 * argument list: an `if` CONDITION hoists (it evaluates exactly once,
 * before either arm — the arms are statement lists the pass explodes); a
 * switch DISCRIMINANT hoists the same way, for the same reason (stage
 * C-1) — it is if-cond-shaped, not while/for-header-shaped, evaluating
 * exactly once, unconditionally, before any test; the CASE TESTS are the
 * switch's own conditional part and stay refused instead (a case is no
 * operator to take apart). A WRITE statement hoists every operand it
 * has, because JS evaluates `arr[i] = await p` as reference, then index,
 * then value, and moving only the value would put the other two behind
 * the suspension; and a `seqExpr` is SPLICED, its straight-line
 * statements landing in the host list at the point the expression itself
 * would have run.
 *
 * The rewrite runs BEFORE checkPositions, which is left as the checker of
 * what hoisting could not fix.
 *
 * SAVE/RESTORE IS TOTAL, NOT LIVE. Every non-boxed local (params and
 * `%hoist.<n>` temps included) is written at every suspend and read back
 * at every re-entry — STATE 0 INCLUDED, because the wrapper passes the
 * arguments through the frame's %l_ slots rather than through resume's
 * signature, so the entry state is where params become locals. No
 * liveness analysis: a value that was never assigned restores as the
 * slot's zero, which a read answers as undefined (S119; a union that may be
 * read first was given its own, unassigned-unions.ts). Received CAPTURES are excluded on purpose — they are
 * boxes, they ride resume's own closure environment, and the box identity
 * is what aliasing across a suspension depends on.
 *
 * BOXES THE BODY OWNS RIDE THE ENV TOO. A local the body declares and a
 * nested closure captures lives in a one-field mutable box (increment 5),
 * and every access — the declaring function's included — goes through it.
 * By-value save/restore cannot carry one: two closures and the frame must
 * see ONE box, so copying its contents into a frame slot and back would
 * fork the binding at every suspension. The fix is to make a body box
 * look exactly like a RECEIVED one, which the protocol already carries:
 *
 *   1. The WRAPPER pre-creates it (`%async.boxInit`), with the payload
 *      struct.new_default gives — which is precisely what the sync
 *      `varDecl` emits for an uninitialized boxed local, TDZ sentinel
 *      included (a tdz box's empty state IS its null inner slot).
 *   2. resume's `captures` grow by one entry per box, so every re-entry
 *      unpacks the SAME wrapper-made box out of the env. Order is
 *      RECEIVED captures first (fn.captures order), then the body's own
 *      in `locals` order — the frontend's declaration order, so the
 *      layout is a function of the input alone.
 *   3. The body's `varDecl` becomes an `assign`, which stores THROUGH the
 *      box instead of minting a new one (storeVar), so the identity the
 *      closures captured is the identity the declaration fills — and for
 *      a tdz local that assign is the same statement the sync path uses
 *      to leave the dead zone.
 *
 * A boxed PARAM needs no boxInit: the wrapper still declares the
 * parameter, and the emitter's prologue re-boxes every boxed argument
 * into its own slot. Both kinds drop out of the frame (they are box refs
 * in an env, not values in a struct), which is why the wrapper's frame
 * literal skips a boxed param's `%l_` field — there is none.
 *
 * A box declared INSIDE A LOOP of an ASYNC body keeps its `varDecl`
 * instead (INC-27 U4): the emitter's boxed varDecl mints a fresh box on
 * every execution, which is JS's per-iteration binding, and the next
 * await packs whichever box the slot holds by then (every async
 * suspension builds a new resume closure). The wrapper still pre-creates
 * one, so the env is never packed with a null box. A GENERATOR has no
 * such repack — it re-enters through the one resume closure its wrapper
 * built, so after a yield the slot would hold the wrapper's box, not the
 * iteration's — and any loop box in a generator body still refuses
 * (`fn:async:boxed-in-loop`; board #179).
 *
 * WHAT PRE-CREATION CANNOT SERVE is refused by name rather than aliased
 * together; see `fn:async:boxed-in-loop` and `fn:async:boxed-forward-
 * capture` in the refusal list.
 *
 * COMPLETION AND FAILURE. `return v` becomes `%async.settle(frame.%promise,
 * v)` + `return`, wherever it appears (returns inside statements the pass
 * keeps VERBATIM are rewritten in place). A synchronous throw anywhere in
 * the body has to become a rejection instead of unwinding into the
 * caller, which is what resume's one tryCatch is for. `return p` of a
 * promise inside a try leaves the try first and adopts `p` in states of
 * its own, which no try covers (smb/leave.ts).
 *
 * TRY/CATCH ACROSS A SUSPENSION — AND WHY THE FRAME NEEDS NOTHING FOR IT.
 * regenerator carries an explicit try-entry STACK in the generator object,
 * pushed and popped at runtime, because it re-derives the handler from the
 * program counter at throw time. This pass does not need one: the states
 * are numbered AT COMPILE TIME, so "which handler covers this state" is a
 * static map, and the map compiles into the catch arm as an ordinary
 * dispatch. Nothing about a region survives into the frame — no push, no
 * pop, no depth counter, nothing to save or restore.
 *
 * That map is what decides resume's skeleton. The tryCatch moves INSIDE
 * the dispatch loop, so the loop can keep running after it fires:
 *
 *     while (%dispatch) {
 *       tryCatch {
 *         switch (frame.%state) { ...the states... }
 *       } catch (%async.exc) {
 *         switch (frame.%state) {           // the STATIC routing table
 *           case <a state in a protected region>:
 *             <that region's catch binding> = %async.exc;
 *             <save every local>;           // binding first — see below
 *             frame.%state = <that region's handler state>;
 *             break;                        // fall out; the loop re-dispatches
 *           default:                        // no region covers this state
 *             %async.reject(frame.%promise, %async.exc);
 *             return;
 *         }
 *       }
 *     }
 *
 * The restructure is UNIFORM — a function with no try at all gets the same
 * skeleton, its catch arm being the reject default alone — because a
 * second shape would be a second thing to reason about for no gain.
 *
 * A try/catch some suspension crosses LINEARIZES: the try body becomes
 * states, the catch body becomes states, and both meet at a join state.
 * The region stack is open only while the TRY body is lowered, so every
 * state created there — including states from nested constructs the pass
 * explodes — maps to that try's handler, and the catch body's states map
 * to whatever encloses the statement instead (a catch body is not
 * protected by its own try). Nested trys nest, innermost wins, for free.
 *
 * TWO ORDERING FACTS, both load-bearing:
 *
 *   - The try body opens a state of its OWN. `cur` may already hold the
 *     statements that ran BEFORE the try, and those are not protected;
 *     a state's handler is fixed when the state is created, so the region
 *     can only start at a state boundary.
 *   - The catch arm writes the BINDING before it saves. The arm is reached
 *     by a BRANCH, never a re-entry, so every wasm local is still live and
 *     current — a mid-state throw never left resume, and on the
 *     rejectCheck path the re-entry's restores have already run — which is
 *     why the handler state needs no restore prologue and reads the locals
 *     directly. The saves are what keep the frame current at the state
 *     boundary anyway; writing the binding first is what makes the slot
 *     and the local agree rather than disagree.
 *
 * `rethrow` inside a lowered catch body needs no special case: it refills
 * the cell from the caught snapshot and unwinds into the SAME per-iteration
 * catch, whose table routes it to the enclosing handler — or to the reject
 * default, which is the rejection the `.finally` desugar wants.
 *
 * A break or continue LEAVING a protected region is a plain state jump.
 * With no finalizer there is nothing to run on the way out, and the target
 * state was created before the region opened, so it already carries the
 * outer handler.
 *
 * STAGE B ADDITION: that is still true for a NO-finalizer region — the
 * paragraph above is unchanged for it. A finalizer is different: RETURN,
 * an uncaught THROW, and (generator only) GENRET crossing a
 * finally-protected region no longer complete/propagate directly —
 * `completeOrPark`/the routing table's `genretRouting`/`parkThrow` park
 * the completion (kind + value, in FRAME slots — `%pending.kind`/
 * `%pending.value`, lazy per function) and detour into the finally's own
 * linearized states instead; its natural end re-raises whatever got
 * parked (`reraisePending`), chaining into a STILL-open OUTER finally if
 * one exists (nested finallys — probe-gen-cell.ts's case C) rather than
 * completing right there. `lowerTry`'s own doc comment has the region-
 * nesting shape (a finally's region covers BOTH the try and catch
 * bodies; the handler, if any, covers only the try body, nested inside).
 * A break/continue LEAVING a finally-protected region is the ONE case
 * this stage does NOT build (`fn:async:jump-out-of-trycatch`, narrowed
 * to exactly that shape now rather than declining every finally-bearing
 * try) — a named, accepted gap, not a silent one.
 *
 * ROUND 3 (the reviewer's substance gate, four findings, F1/F2/F3/F4):
 * the paragraph above was only TRUE for RETURN and GENRET when it first
 * shipped — THROW's own re-raise (`reraisePending`'s THROW arm) never
 * consulted `finallyOf` at all, unwinding straight out instead of
 * chaining into a still-open outer finally (F1). Separately, "the
 * handler, if any, covers only the try body, nested inside [the
 * finally's region]" is the nesting for a SINGLE full try/catch/finally
 * — it does NOT generalize to "a handler always wins over a finally,"
 * which is what catchArm's own routing assumed (F2: an inner
 * try/finally wrapped by a SEPARATE outer try/catch nests the OTHER
 * way, finally nearer, and must run before the outer catch ever sees
 * the exception) and what let a shared handler-group's GENRET sentinel
 * read the wrong representative state's `finallyOf` when the group
 * spanned states with different finallyOf (F4). `protectionSeq`/
 * `nearestOf` (below) are what F1/F2/F4 share: a genuine "which
 * protection is closer" comparison, not a fixed handler-over-finally
 * priority — RETURN/GENRET still never consult handlerOf (a return
 * completion is never caught by a handler, only run through finally
 * chains), so nothing about their OWN routing changed. F3 (a compiler
 * crash: `reraisePending` reading `%pending.*` fields the frame
 * shape might not carry if no park call happened to run first) is
 * closed at the read site, unconditionally, independent of F1/F2/F4.
 *
 * THE ONE AWAIT THAT DOES NOT HOP. `module.await` is ECMAScript's INTERNAL
 * module-dependency wait (the frontend emits it for an import edge inside
 * an async import CYCLE; an ordinary async dependency gets a real
 * `awaitExpr`, which is why 2658's "dep micro" still beats "main"). A
 * dependency that has ALREADY settled continues SYNCHRONOUSLY into the
 * importer — no promise job, no turn — while a pending one parks like any
 * other await and a rejected one propagates like any other await
 * (as the former C runtime's `scr_module_await` did). Both paths still go through ONE
 * resume point, so saves/restores stay uniform:
 *
 *     frame.%await<k> = <the dependency's promise>;
 *     <save>; frame.%state = k;
 *     %async.subscribeIfPending(frame.%await<k>, frame, closure);  // parks
 *     continue %dispatch;             // settled: fall into case k NOW
 *   case k:
 *     <restore>; %async.rejectCheck(frame.%await<k>);
 *
 * MODULE INITIALIZERS. An async `%init.N` carries `asyncCacheGlobal` (its
 * module evaluation promise) and, inside an import cycle, an
 * `asyncCycleCacheGlobal` shared by the whole SCC. Its wrapper is the
 * plain wrapper wearing emit-async.ts's protocol, in this exact order:
 *
 *   1. CACHE GUARD FIRST (`%async.cacheCheck`): a non-null global means
 *      this module is already evaluating or evaluated — hand that promise
 *      back instead of running the body twice.
 *   2. Spawn (mint + kick), eagerly, like every other wrapper.
 *   3. `%async.markHandled` on the minted promise: the LOADER owns a
 *      module evaluation promise, so its rejection is never an unhandled
 *      rejection — it becomes the root-rejection exit instead.
 *   4. Store the cache AFTER the spawn returns, not before. An admitted
 *      cycle re-enters this initializer between the guard and the spawn's
 *      return (the body's `%loaded` flag is what makes that re-entry a
 *      no-op body), and that guarded inner spawn temporarily fills the
 *      cache; the outer store is the LAST write, which is what makes the
 *      outermost member the promise everyone ends up waiting on.
 *   5. The cycle cache, when present, is the same last-wins store, and
 *      records the SCC member that actually rooted evaluation — an
 *      importer outside the cycle awaits that global directly.
 *
 * NOT YET LOWERED, REFUSED BY NAME (the loud-refusal contract — these are
 * real work, not oversights). A refusal names the WHOLE function and
 * leaves it untransformed, so the emitter's own `fn:async` still fires
 * behind it:
 *   - `fn:async:module-init-global` — an initializer whose cache global is
 *     not a module global of promise type. Unreachable from today's
 *     frontend (it emits both globals with the function); the wrapper's
 *     stores would otherwise land on a local slot that does not exist.
 *   - `fn:async:module-await-position` — a `module.await` anywhere but at
 *     the root of an `exprStmt`. The wait is VOID-valued and its re-entry
 *     produces nothing, so no temp can stand in for it: hoisting rewrites
 *     its dependency operand, never the wait itself. The frontend emits
 *     exactly the statement shape, and the two names are kept apart so
 *     the census keeps naming the construct that actually needs work.
 *   - `fn:async:await-in-finally` (generator: `fn:generator:yield-in-
 *     finally`) — STAGE B BUILT THIS: a suspension anywhere inside a
 *     try/catch/FINALLY now linearizes (checkPositions/hoistStmt/
 *     lowerTry, above the TRY/CATCH section's own "STAGE B ADDITION"),
 *     so this name no longer fires for that shape at all — kept here
 *     (not deleted) because it can still show up on OTHER unlowerable
 *     positions the census may yet measure, and the entry documents
 *     what the construct WAS, for anyone reading a stale trace. A
 *     finalizer takes part in COMPLETION: a return, an uncaught throw,
 *     and (generator only) a GENRET unwind each have to run it before
 *     they leave, which `completeOrPark`/`genretRouting`/`parkThrow`
 *     handle by parking the completion in frame slots and detouring
 *     into the finally's own states, re-raising at its natural end. A
 *     break/continue leaving a finally-protected region is the ONE
 *     shape this stage still declines — see `fn:async:jump-out-of-
 *     trycatch`, below, narrowed to exactly that case now.
 *   - `fn:async:await-position` (generator: `fn:generator:yield-
 *     position`) — an await in a slot the hoisting rewrite cannot move
 *     it out of: a loop or for header (hoisting would evaluate once
 *     what the loop evaluates per iteration), a statement kind whose
 *     operand order this pass has no contract for, or an expression
 *     kind absent from HOIST_SLOTS. Ordinary operand positions no
 *     longer refuse — they hoist (see ORDER-PRESERVING HOISTING above).
 *
 *   The three entries above FORK their census name on genType
 *   (`linearizationRefusal`, A2c slice 5): the underlying hoisting/
 *   position-checking machinery is fully shared between await and
 *   yield, but a generator body containing no `await` at all reported
 *   under an `fn:async:*` name would mislead a census reader — the
 *   design doc's own "mirrored names" requirement, unobservable before
 *   gate-widening (no generator ever reached these sites until then).
 *   `fn:async:module-await-position`, above, stays UNFORKED on purpose:
 *   `module.await` is frontend-fenced to async module initializers and
 *   can never appear in a generator body.
 *   - `fn:async:hoist-void` — NARROWED in INC-27 U4: a void operand the
 *     hoister has to move now runs as a statement of its own (a void
 *     await at the root of an `exprStmt` is an ordinary split), and its
 *     slot is resolved by its parent — a unionWrap's undefined arm takes
 *     the interned unit, a dropped recordLit field is removed (VOID_DONE's
 *     own doc comment). The name survives for a void operand in any OTHER
 *     position, which no program reaches today.
 *   - `fn:async:await-dyn` — `await` of a checked-dynamic value
 *     (`async.awaitDyn`): the runtime decides between adoption and the
 *     one-hop non-thenable path, which needs the dyn surface.
 *   - `fn:async:nested-promise` — a promise whose INNER type is itself a
 *     promise, awaited or returned. JS flattens thenables by ADOPTION (a
 *     promise resolved with a promise subscribes to it and costs two
 *     extra microtask turns), and this tier has no adoption: settling
 *     with a promise payload would hand the inner promise back as the
 *     awaited value, which is a miscompile, not a slower answer.
 *   - `fn:async:await-in-forof` / `fn:async:await-in-switch` (generator:
 *     `fn:generator:yield-in-forof` / `fn:generator:yield-in-switch` —
 *     also forked via `linearizationRefusal`) — a suspension inside a
 *     for-of or a switch. Both linearize, neither is free: for-of hides
 *     an index and a per-iteration binding, switch hides lazy test
 *     evaluation and fallthrough.
 *   - `fn:async:jump-out-of-<kind>` — a break/continue that leaves a
 *     construct this pass keeps verbatim (a for-of, a switch) for a
 *     construct it exploded. Keeping the jump would retarget it at the
 *     dispatch switch; exploding the container is the same work as the
 *     two entries above. A plain try/catch is not in that set — it
 *     linearizes, and a jump out of one leaves nothing to run.
 *     `fn:async:jump-out-of-trycatch` specifically (stage B) NARROWED
 *     rather than widened: a try/finally that a break/continue leaves,
 *     with nothing inside it suspending, still declines here (running
 *     the finalizer on the way out needs jump-routing this stage did
 *     not build — a named, accepted gap, not a silent one); a
 *     SUSPENDING try/finally no longer reaches this name at all — see
 *     `fn:async:await-in-finally`, above.
 *   - `fn:async:boxed-in-loop` — NARROWED in INC-27 U4, for ASYNC bodies
 *     only: a body-boxed local declared inside a loop (body, `for` header,
 *     for-of binding) keeps its `varDecl`, which mints a fresh box per
 *     execution (JS's per-iteration binding; loopBoxIds), and lowerFor
 *     copies a captured head variable into a fresh box before each
 *     update; each await's new resume closure packs the current box. In
 *     an async body the name survives only for a loop box some closure
 *     captures BEFORE its declaration: that closure would need the
 *     current iteration's box before the declaration has minted it. In a
 *     GENERATOR body the name covers EVERY loop box, unnarrowed: a yield
 *     builds no resume closure (the generator re-enters through the one
 *     its wrapper built), so nothing would repack the iteration's box and
 *     a read or write after the yield would reach the wrapper's box
 *     instead (board #179).
 *   - `fn:async:boxed-forward-capture` — a NON-tdz body box some closure
 *     captures ahead of its declaration. Such a closure would read the
 *     box's default payload where JS says `undefined`. The frontend does
 *     not emit the shape (a forward-captured `const` becomes a tdz box,
 *     whose sentinel answers with Node's ReferenceError; a forward-
 *     captured `var` gets its hoisted `undefined` initializer pushed
 *     AHEAD of the capturing closure; a forward-captured `let` is fenced
 *     in the frontend), so this is the structural proof of that, not a
 *     measured rock.
 *   - `fn:async:boxed-local` — a body-boxed local this pass cannot place:
 *     no declaration at all, more than one, or one nested somewhere the
 *     placement walk does not reach. Unreachable from today's frontend
 *     (one boxed binding has exactly one `varDecl`); it refuses rather
 *     than pre-create a box whose declaration it could not find.
 *   - `fn:async:self-ref` — `selfRef` in the body. It means "the running
 *     closure", and after the split the running closure is resume's, not
 *     the wrapper's; rewriting it to `closure(f)` is future work.
 *   - `fn:async:return-in-finally` — NARROWED in INC-27 U4 to one shape:
 *     a `return` that must run a finally first from inside a for-of the
 *     pass cannot turn into an index-based `for` (a non-array iterable).
 *     Every other statement whose return crosses a finally is EXPLODED
 *     (returnCrossesFinally) rather than kept verbatim, so the return
 *     reaches `completeOrPark`, which parks the value and runs the
 *     finally's own states first — the verbatim-kept finally included,
 *     where rewriteReturns' settle-then-return splice used to settle
 *     before the finally ran. (`fn:async:return-in-<kind>` is its open-
 *     ended sibling: a `return` inside a container the return rewrite
 *     has never met.)
 *   - `fn:async:void-local` / `fn:async:local-id-clash` — shapes the
 *     frame cannot represent (a void-typed local has no field slot; a
 *     source local already named `%async.frame`/`%async.exc` would
 *     collide with the pass's own bindings). Neither is reachable from
 *     today's frontend; both refuse rather than assume. */
import type {
  IrModule,
  IrRecordShape,
  SrcLoc,
} from "../../ir/nodes.js";
import type {
  WFunction,
  WModule,
} from "./smb/wir.js";
import { AsyncBail } from "./smb/bail.js";
import { FunctionLowering } from "./smb/function-lowering.js";

/** What the emitter's walk does with a construct outside the tier — the
 * pass shares the sink so a function it declines names itself in exactly
 * the same census. */
export type Refuse = (kind: string, loc?: SrcLoc) => void;

/* ── the pass ──────────────────────────────────────────────────────────── */

/** Rewrite every resumable function in `mod` into ordinary IR.
 *
 * Async functions whose bodies the pass can linearize become a frame
 * shape, a `%<name>.resume` state loop, and a spawn wrapper in place of
 * the original; everything else — generators, and the async shapes listed
 * in the header — is returned untouched, having named itself through
 * `refuse` first, so the emitter's own whole-function gate still reports
 * it. A module with nothing resumable in it comes back by identity. */
export function lowerResumableFunctions(mod: IrModule, refuse: Refuse): WModule {
  // Gate widened (A2c slice 5): a module with generators but no async
  // functions used to skip this whole pass, which was fine only while
  // FunctionLowering declined every generator immediately (run()'s own
  // guard, now lifted below) — a decline still counts as "handled," so
  // the early return never hid a real miscompile even then, but it WOULD
  // have hidden one the moment the guard lifted without this line moving
  // too. Both conditions now agree with the per-function check below.
  if (!mod.functions.some((fn) => fn.async === true || fn.generator !== undefined)) return mod;

  const functions: WFunction[] = [];
  const records: IrRecordShape[] = [...(mod.records ?? [])];
  let changed = false;

  for (const fn of mod.functions) {
    // A plain function (neither async nor generator) passes through
    // unchanged — everything else (async, generator, or in principle
    // both were the frontend ever to allow it, which it does not) goes
    // through FunctionLowering.run(), which decides for itself whether
    // it can produce a resumable lowering or must decline by name.
    if (fn.async !== true && fn.generator === undefined) {
      functions.push(fn);
      continue;
    }
    let lowered: { wrapper: WFunction; resume: WFunction; frame: IrRecordShape } | null = null;
    try {
      lowered = new FunctionLowering(mod, fn, refuse).run();
    } catch (err) {
      if (!(err instanceof AsyncBail)) throw err;
    }
    if (lowered === null) {
      functions.push(fn);
      continue;
    }
    changed = true;
    records.push(lowered.frame);
    functions.push(lowered.wrapper, lowered.resume);
  }

  if (!changed) return mod;
  return { ...mod, functions, records };
}
