/* FunctionLowering part: the two emitted functions: the resume (its
 * state loop and its catch arm) and the wrapper that allocates the
 * frame and starts it.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import { type IrExpr, type IrLocal, type IrParam, type IrStmt, BOOL, CAUGHT, F64, VOID } from "../../../ir/nodes.js";
import { FRAME_BASE, widenType, type WStmt, type WExpr, type WFunction, widenBody, widenExpr } from "./wir.js";
import {
  FRAME_LOCAL,
  FRAME_ANY_LOCAL,
  EXC_LOCAL,
  GEN_LOCAL,
  DISPATCH_LABEL,
  STATE_FIELD,
  PROMISE_FIELD,
  GEN_FIELD,
  slotOf,
} from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbEmittedPart = {
  /* ── the two emitted functions ───────────────────────────────────────── */

  /** resume's catch arm: the STATIC routing table (the header's TRY/CATCH
   * section). A state inside a protected region fills that region's catch
   * binding, mirrors the live locals into the frame, points `%state` at
   * the handler and falls out — the dispatch loop's next turn is the catch
   * body. Every other state rejects this frame's own promise and leaves,
   * which in a function with no protected region at all is the whole arm.
   *
   * States sharing a handler share ONE case body: the cases ahead of it
   * have EMPTY bodies and fall through, exactly as a body-less case does
   * in the switch this pass's own dispatch already relies on.
   *
   * GENERATOR genType BRANCH (increment 19, A2c slice 3). Async's "reject
   * my own promise" default has no generator analogue — a generator's
   * uncaught exception propagates SYNCHRONOUSLY out of `.next()`/etc
   * (genResume's post-call pending check, stage A3), never through a
   * settle-style channel. The design doc's routing-table default forks on
   * the caught value's cell KIND: GENRET (an injected `.return(v)`
   * unwinding with nothing left to run) completes the generator with the
   * parked value; anything else is a real exception, which the default
   * arm re-arms (via `rethrow`) and leaves for the caller to observe —
   * `%gen.markDone`'s own doc comment has the "why not `%gen.complete`
   * here" reasoning. `genretExit()` (its own method now — stage B needs
   * it from lowerTry's finally re-raise too, which runs during
   * LOWERING, well before this method even exists to build a local
   * const) has THREE callers: this method's own true default, every
   * catch-region case's sentinel prologue (below — a GENRET unwind
   * reaching a region that would otherwise bind and dispatch to its
   * handler instead completes the generator without ever entering the
   * catch), and reraisePending's own GENRET case.
   *
   * STAGE B, ROUND 3 (F2+F4, one root cause): grouping used to be BY
   * HANDLER ALONE — any state with a non-negative handlerOf went to a
   * handler group, unconditionally, and the group's own GENRET sentinel
   * read `finallyOf` off an arbitrary REPRESENTATIVE state (`states[0]`).
   * Both were wrong. F2: handlerOf being set does not mean the handler is
   * the NEAREST protection — an inner `try/finally` wrapped by a
   * SEPARATE outer `try/catch` has its finally pushed AFTER (more
   * deeply nested than) the outer handler, so a real exception must run
   * the finally FIRST, same as JS; the old code sent it straight to the
   * handler, skipping the finally entirely. F4: two states can share a
   * handler while having DIFFERENT finallyOf (one covered by a nested
   * finally the other isn't) — the representative's finallyOf is not
   * necessarily the group's, so a GENRET at the OTHER state used the
   * WRONG detour decision. Both are closed by ONE change: group by the
   * PAIR (handlerOf[state], finallyOf[state]), not handlerOf alone —
   * every state in a resulting group now shares an identical finallyOf
   * (closing F4: `genretRouting(states[0])` is safe again, since GENRET
   * only ever reads finallyOf, never handlerOf — untouched here) AND an
   * identical handlerOf, so `nearestOf` (computed once per group, via
   * either member) correctly decides whether a REAL exception's own
   * routing is the handler (bind+saves+dispatch, `dispatchToHandler`) or
   * the finally (`parkThrow`) — closing F2. A group with only one of the
   * pair set needs no nearestOf call at all (the unambiguous cases,
   * unchanged from before: handler-only routes to the handler,
   * finally-only routes to parkThrow). */
  catchArm(): WStmt[] {
    const excRef: WExpr = { kind: "varRef", localId: EXC_LOCAL, type: CAUGHT, loc: this.loc };
    const genType = this.genType;
    const isGenret: WExpr = { kind: "%gen.excIsGenret", caught: excRef, type: BOOL, loc: this.loc };

    const trueDefault: WStmt[] =
      genType !== null
        ? [
            {
              kind: "if",
              cond: widenExpr(isGenret),
              then: widenBody(this.genretExit()),
              else_: widenBody([
                { kind: "%gen.markDone", gen: this.genRef(), loc: this.loc },
                { kind: "rethrow", localId: EXC_LOCAL, loc: this.loc },
              ]),
              loc: this.loc,
            },
          ]
        : [
            {
              kind: "%async.reject",
              promise: this.get(PROMISE_FIELD, this.promiseType),
              caught: excRef,
              loc: this.loc,
            },
            this.ret(),
          ];

    // Group by (handlerOf, finallyOf) — see this method's own doc
    // comment for why the pair, not handlerOf alone.
    const groups = new Map<string, number[]>();
    for (let state = 0; state < this.states.length; state++) {
      const handler = this.handlerOf[state] ?? -1;
      const entry = this.finallyOf[state] ?? -1;
      if (handler < 0 && entry < 0) continue; // trueDefault covers these
      const key = `${handler}|${entry}`;
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [state]);
      else group.push(state);
    }
    if (groups.size === 0) return trueDefault;

    const cases: { test: IrExpr | null; body: IrStmt[] }[] = [];
    // Sorted by each group's own lowest state number — deterministic
    // output, independent of Map insertion order.
    const orderedGroups = [...groups.values()].sort((a, b) => a[0]! - b[0]!);
    for (const states of orderedGroups) {
      const rep = states[0]!;
      const handler = this.handlerOf[rep] ?? -1;
      const entry = this.finallyOf[rep] ?? -1;
      const nearest = this.nearestOf(rep);
      // The sentinel prologue (generator only — see this method's own
      // doc comment): a GENRET unwind never binds, never saves, never
      // dispatches to a handler — genretRouting checks finallyOf first,
      // safe here because every state in this group shares one.
      const genretSentinel = genType !== null ? widenBody(this.genretRouting(rep)) : null;
      let body: WStmt[];
      if (nearest === "handler") {
        // The binding is written BEFORE the saves so the frame slot and
        // the wasm local agree about the caught value (the header's
        // second ordering fact). A bindingless `catch {}` has nothing to
        // write.
        body = [
          ...(genretSentinel === null
            ? []
            : [{ kind: "if" as const, cond: widenExpr(isGenret), then: genretSentinel, else_: null, loc: this.loc }]),
          ...this.dispatchToHandler(handler, excRef),
        ];
      } else {
        // nearest === "finally" (never "none": a group only forms when
        // at least one of handler/entry is non-negative, and nearestOf
        // only answers "none" when BOTH are -1). JS: a finally always
        // runs, even for an exception nothing (yet) catches.
        body =
          genretSentinel === null
            ? this.parkThrow(entry, excRef)
            : [
                {
                  kind: "if" as const,
                  cond: widenExpr(isGenret),
                  then: genretSentinel,
                  else_: widenBody(this.parkThrow(entry, excRef)),
                  loc: this.loc,
                },
              ];
      }
      states.forEach((state, i) => {
        cases.push({ test: this.num(state), body: widenBody(i === states.length - 1 ? body : []) });
      });
    }
    cases.push({ test: null, body: widenBody(trueDefault) });
    return [{ kind: "switch", disc: widenExpr(this.get(STATE_FIELD, F64)), cases, loc: this.loc }];
  },

  buildResume(): WFunction {
    const frameAnyLocal: IrLocal = {
      id: FRAME_ANY_LOCAL,
      name: FRAME_ANY_LOCAL,
      type: widenType(FRAME_BASE),
      mutable: false,
    };
    const frameLocal: IrLocal = { id: FRAME_LOCAL, name: FRAME_LOCAL, type: this.frameType, mutable: false };
    const excLocal: IrLocal = { id: EXC_LOCAL, name: EXC_LOCAL, type: CAUGHT, mutable: false };
    const param: IrParam = { localId: FRAME_ANY_LOCAL, name: FRAME_ANY_LOCAL, type: widenType(FRAME_BASE) };
    const states: WStmt = {
      kind: "switch",
      disc: widenExpr(this.get(STATE_FIELD, F64)),
      cases: [
        ...this.states.map((body, i) => ({ test: this.num(i), body: widenBody(body) })),
        // Unreachable: this pass is the only writer of %state, and the
        // default's job is to keep the switch total.
        { test: null, body: widenBody([this.ret()]) },
      ],
      loc: this.loc,
    };
    // The one tryCatch is load-bearing three times: a synchronous throw in
    // the body becomes this frame's REJECTION rather than unwinding into
    // whoever pumped the microtask, the awaited-rejection re-throw
    // (%async.rejectCheck) lands here too, and its arm is the routing
    // table for every protected state.
    //
    // It sits INSIDE the loop, not around it, so an exception a region
    // catches can hand control back to the dispatch instead of ending it.
    const guarded: WStmt = {
      kind: "tryCatch",
      tryBody: widenBody([states]),
      catchBody: widenBody(this.catchArm()),
      catchLocalId: EXC_LOCAL,
      finallyBody: null,
      ...(this.genType === null ? { rejects: true as const } : {}),
      loc: this.loc,
    };
    const dispatch: WStmt = {
      kind: "while",
      cond: { kind: "boolLit", value: true, type: BOOL, loc: this.loc },
      body: widenBody([guarded]),
      labels: [DISPATCH_LABEL],
      loc: this.loc,
    };
    // The cast prologue sits outside both: narrowing the parameter cannot
    // fail (the runtime hands back the frame this function parked), and
    // inside the try it would be one more statement between every state
    // and its handler for no gain.
    const body: WStmt[] = [
      {
        kind: "varDecl",
        localId: FRAME_LOCAL,
        init: widenExpr({
          kind: "%async.frameCast",
          value: { kind: "varRef", localId: FRAME_ANY_LOCAL, type: widenType(FRAME_BASE), loc: this.loc },
          type: this.frameType,
          loc: this.loc,
        }),
        loc: this.loc,
      },
      dispatch,
    ];
    const caps = this.resumeCaptures();
    return {
      name: this.resumeName,
      params: [param],
      returnType: VOID,
      // The async function's own locals ride along (plus the hoisting
      // rewrite's temps): params become plain locals restored from the
      // frame, and every boxed entry — received or body-owned — keeps its
      // flags so the emitter's box-access gates still apply.
      locals: [frameAnyLocal, frameLocal, ...this.locals, excLocal],
      ...(caps.length > 0 || this.fn.captures !== undefined ? { captures: caps } : {}),
      body,
      loc: this.fn.loc,
    };
  },

  /** The spawn wrapper — EAGER for async (mint, store params, boxInit, kick
   * resume once, return the promise), LAZY for a generator (allocate
   * frame + $gen together, store params, boxInit, $gen.state=UNSTARTED,
   * NO resume call, return the $gen — the header's "A GENERATOR'S SIBLING
   * PROTOCOL"). One genType branch, not two copies: params/captures/
   * boxInit selection (`keep`) and the boxInit statements themselves are
   * IDENTICAL machinery either way, so only the frame literal's fields
   * and the tail (kick+cache-publish+return-promise vs.
   * build-$gen+write-back+return-$gen) differ. Module-initializer cache
   * handling (`asyncCacheGlobal`/`asyncCycleCacheGlobal`) is
   * unconditionally SKIPPED for a generator: those fields are an async
   * concept the frontend never sets on a generator function, so the
   * check simply never fires — no explicit generator exclusion needed.
   *
   * run()'s guard (above) still keeps every generator from reaching this
   * method until catchArm also has its genType branch — this wrapper
   * alone does not make `.run()` safe to call. */
  buildWrapper(): WFunction {
    const frameLocal: IrLocal = { id: FRAME_LOCAL, name: FRAME_LOCAL, type: this.frameType, mutable: false };
    const captured = new Set((this.fn.captures ?? []).map((c) => c.localId));
    // Params, received captures, and the boxes the body owns: the wrapper
    // stores the arguments, makes those boxes and hands the frame over, so
    // every other local — hoist temps included — belongs to resume alone.
    const keep = this.locals.filter(
      (l) =>
        captured.has(l.id) ||
        this.bodyBoxedIds.has(l.id) ||
        this.fn.params.some((p) => p.localId === l.id),
    );
    const paramFields = this.fn.params
      .filter((p) => !this.bodyBoxedIds.has(p.localId))
      .map((p) => ({
        name: slotOf(p.localId),
        value: { kind: "varRef" as const, localId: p.localId, type: p.type, loc: this.loc },
      }));
    const frameInit: IrExpr = {
      kind: "recordLit",
      // Fields the literal omits take struct.new_default: %state is 0 (the
      // entry state) and the %await/%l_/%gen slots are filled later — the
      // %await<k> slots at their first suspend, %gen (generator only)
      // right after this literal builds, once $gen itself exists to point
      // at. A BOXED param has no %l_ field to fill either way — it rides
      // the env as a box ref like any other capture, not the frame as a
      // value.
      fields:
        this.genType !== null
          ? paramFields
          : [
              { name: PROMISE_FIELD, value: widenExpr({ kind: "%async.mint", type: this.promiseType, loc: this.loc }) },
              ...paramFields,
            ],
      type: this.frameType,
      loc: this.loc,
    };

    if (this.genType !== null) {
      const genLocal: IrLocal = { id: GEN_LOCAL, name: GEN_LOCAL, type: this.genType, mutable: false };
      const genRefLocal: WExpr = { kind: "varRef", localId: GEN_LOCAL, type: this.genType, loc: this.loc };
      return {
        name: this.fn.name,
        params: this.fn.params,
        // Call sites already carry the generator type (the validator's
        // callSiteReturnType, same rule async's promise wrapping follows);
        // the wrapper is where that becomes literal.
        returnType: this.genType,
        locals: [...keep, frameLocal, genLocal],
        ...(this.fn.captures !== undefined ? { captures: this.fn.captures } : {}),
        body: [
          // Before the frame and before the closure %gen.new captures:
          // resumeClosure() reads these slots, so the boxes must exist by
          // the time $gen packs the env — the identical ordering
          // constraint async's kick has, for the identical reason.
          ...this.boxInits.map((l) => ({ kind: "%async.boxInit" as const, localId: l.id, loc: this.loc })),
          { kind: "varDecl", localId: FRAME_LOCAL, init: frameInit, loc: this.loc },
          // $gen needs the frame reference to exist (its own `frame`
          // field), so it is built SECOND — then the frame's `%gen`
          // back-reference (resume's own way to reach $gen, genRef()'s
          // whole reason for existing) is written in as a separate step,
          // since nothing can embed a reference to itself's future
          // sibling in one literal. NO resume call: a generator body runs
          // NOTHING until the first `.next()`.
          {
            kind: "varDecl",
            localId: GEN_LOCAL,
            init: widenExpr({
              kind: "%gen.new",
              frame: this.frameRef(),
              resume: this.resumeClosure(),
              type: this.genType,
              loc: this.loc,
            }),
            loc: this.loc,
          },
          this.set(GEN_FIELD, genRefLocal),
          { kind: "return", value: widenExpr(genRefLocal), loc: this.loc },
        ],
        loc: this.fn.loc,
      };
    }

    // JS runs an async body EAGERLY to its first await, so the wrapper
    // calls resume once before answering. A capturing resume must be
    // reached through its closure (its prologue casts arg0 down to the env
    // struct); with no captures the direct call is the cheaper shape and
    // arg0 is the dead ref.null every direct call passes.
    const kick: WStmt =
      this.resumeCaptures().length === 0
        ? {
            kind: "exprStmt",
            expr: {
              kind: "call",
              callee: this.resumeName,
              args: [widenExpr(this.frameRef())],
              type: VOID,
              keepThis: true,
              loc: this.loc,
            },
            loc: this.loc,
          }
        : {
            kind: "exprStmt",
            expr: {
              kind: "callValue",
              callee: widenExpr(this.resumeClosure()),
              args: [widenExpr(this.frameRef())],
              type: VOID,
              keepThis: true,
              loc: this.loc,
            },
            loc: this.loc,
          };
    // A module initializer wears emit-async.ts's cache protocol on top of
    // the plain wrapper — guard first, stores after the spawn (see the
    // header for why the order is load-bearing under an import cycle).
    const cache = this.fn.asyncCacheGlobal;
    const cycleCache = this.fn.asyncCycleCacheGlobal;
    const publish = (globalId: string): WStmt => ({
      kind: "assign",
      localId: globalId,
      value: widenExpr(this.get(PROMISE_FIELD, this.promiseType)),
      loc: this.loc,
    });
    return {
      name: this.fn.name,
      params: this.fn.params,
      // Call sites already carry promise<T> (the validator's
      // callSiteReturnType); the wrapper is where that becomes literal.
      returnType: this.promiseType,
      locals: [...keep, frameLocal],
      ...(this.fn.captures !== undefined ? { captures: this.fn.captures } : {}),
      body: [
        ...(cache !== undefined
          ? [{ kind: "%async.cacheCheck" as const, globalId: cache, loc: this.loc }]
          : []),
        // Before the frame and before the closure that captures them:
        // resumeClosure() reads these slots, so the boxes must exist by
        // the time the kick packs the env.
        ...this.boxInits.map((l) => ({ kind: "%async.boxInit" as const, localId: l.id, loc: this.loc })),
        { kind: "varDecl", localId: FRAME_LOCAL, init: frameInit, loc: this.loc },
        kick,
        ...(cache !== undefined
          ? [
              {
                kind: "%async.markHandled" as const,
                promise: this.get(PROMISE_FIELD, this.promiseType),
                loc: this.loc,
              },
              publish(cache),
            ]
          : []),
        ...(cycleCache !== undefined ? [publish(cycleCache)] : []),
        { kind: "return", value: widenExpr(this.get(PROMISE_FIELD, this.promiseType)), loc: this.loc },
      ],
      loc: this.fn.loc,
    };
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    catchArm: (typeof smbEmittedPart)["catchArm"];
    buildResume: (typeof smbEmittedPart)["buildResume"];
    buildWrapper: (typeof smbEmittedPart)["buildWrapper"];
  }
}
