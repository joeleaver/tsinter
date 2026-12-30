/* Intrinsics, library calls, JSON and the island boundary: the IrExpr members
 * from "intrinsic" to "jsBridgePromise". One family of the IrExpr union
 * (../expr.ts), which is the union of its families, each a contiguous run of
 * the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. */
import type { IrJsOp } from "../island.js";
import type { IrLibFn } from "../lib-fn.js";
import type { IrBytesKind, IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";

export type IrExprLibIsland =
  /** Backend-special-cased operations. console.log: f64/string/bool args,
   * void. console.error (console.warn lowers here too — Node's warn IS
   * error): the same args and formatting, written to STDERR; stdout
   * flushes first so merged (2>&1) output keeps source order.
   * promise.race: every arg is a PROMISE (the array literal's
   * entries, lowered individually — the array never materializes), the
   * type is the checker's combined result promise; the backend emits a
   * fresh promise plus one scr_promise_race_add per entry with an
   * interned per-(entry-inner → result-inner) adapter (raceAdapterFor) —
   * same-type entries share the runtime's copy adapter, arm entries wrap
   * into the result union, sub-union entries re-tag arm-wise. First
   * settle wins; rejections copy raw and count handled on the entry.
   * promise.reject: one %Error-rooted arg (the reason — rejection
   * payloads share the thrown-Error representation), type is the
   * context-named result promise; the backend mints a fresh promise and
   * rejects it through the exception cell (scr_throw_obj +
   * scr_promise_reject_pending), so the result enters the unhandled
   * ledger until observed, exactly like a reject() call.
   * promise.resolve: zero args (Promise<void>), one PLAIN value of the
   * result's inner type (the backend mints a fresh promise and fulfills it
   * immediately per the inner kind), or a promise of the result's own type:
   * that promise itself, the spec's native-promise identity, or, where its
   * slot holds undefined (SEMANTICS.md S119), a fresh promise fulfilled with
   * it. Thenables and promise-armed unions fence. */
  | { kind: "intrinsic"; name: "console.log" | "console.error" | "promise.race" | "promise.all" | "promise.allSettled" | "promise.reject" | "promise.resolve" | "module.await"; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Standard-library call (`process` members, node:fs functions). `fn` is a
   * closed union; arg/result types are fixed per member (validated against
   * LIB_FN_SIGS). Property READS (`process.argv`, `process.platform`) are
   * zero-arg libCalls. Args are BORROWED by the operation (frame temps
   * release at statement end); refcounted results come back owned (+1) —
   * `process.argv` returns +1 on ONE interned array (JS identity:
   * `process.argv === process.argv` is true; mutations persist across
   * reads), everything else is fresh. fs.* members can throw (catchable
   * string payloads formatted like Node's messages) — backends must consult
   * the table of runtime calls (runtime-throws.ts) in their analysis and emit
   * pending checks; process.* members never throw. `process.exit` flushes
   * stdout and terminates the process without running exit handlers.
   * `fmtS` (GH #134, insp.dynS only): the call is util.format's `%s`
   * specifier, which String()s an object with a user-defined toString;
   * a plain console argument (no flag) always inspects. Backends without
   * the object protocol may ignore it. `inherited` (dyn.errInstanceof* only)
   * is dynTest's. `bytesKind` (buffer.fromStr, always and only there) is what
   * the program gets for the bytes: Buffer.from's Buffer, TextEncoder's
   * Uint8Array, or an internal value. */
  /** `checked` (set by backend/shared/missing/add-presence.ts, on a bigint
   * operator): the operands that may be missing, tested once all have run. */
  | { kind: "libCall"; fn: IrLibFn; args: IrExpr[]; checked?: number[]; fmtS?: true; inherited?: true; bytesKind?: IrBytesKind; type: IrType; loc: SrcLoc }
  /** `JSON.stringify(v)` — type-DIRECTED serialization: `value`'s static IR
   * type must be JSON-safe (f64/string/bool/record/array/union of those,
   * recursively — validated), and backends emit one serializer per type used
   * in stringify position (interned, like the array-HOF desugars) instead of
   * walking any runtime tag. Output is Node-compatible byte-for-byte with
   * ONE documented divergence: record fields serialize in canonical (sorted)
   * order, not insertion order (SEMANTICS.md). NaN/±Infinity stringify as
   * `null` and -0 as `0`, exactly like JS; a record field holding the
   * undefined arm of its union (an optional field) is DROPPED from the
   * output — Node's rule for undefined-valued properties. The value is
   * BORROWED; the result string is owned (+1). Never throws. */
  | { kind: "jsonStringify"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** The dynamic-boundary check — a CHECKED cast `dynValue as T`: validate
   * the dyn value's JSON dyn against `type` (a non-dyn, JSON-representable
   * IR type) and BUILD the typed value (+1), or THROW a catchable
   * TypeError-flavored, path-annotated string ("TypeError: expected number
   * at $.items[2].price, got string") through the exception cell. Semantics:
   * numbers/strings/bools match strictly (no coercions); records are
   * WIDTH-TOLERANT (extra JSON keys are ignored — this is check-and-extract,
   * not shape equality; missing or wrong-typed fields throw, EXCEPT that a
   * missing key for an undefined-armed union field — an optional field —
   * builds the interned undefined arm instead); arrays check every element;
   * unions try arms in canonical order and the first FULL match wins (no
   * match → throw; an undefined arm matches no dyn value); JSON null matches
   * exactly the nullT arm of a union target (bare null targets cannot
   * exist). MAY THROW:
   * backends' may-throw analyses must treat it like a `throw` statement.
   * The dyn operand is borrowed; the result is owned (+1). This is
   * scriptc-specific behavior — JS `as` never checks (SEMANTICS.md
   * documents it as the headline divergence: a lying cast throws instead of
   * corrupting memory). */
  | { kind: "dynCheck"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Static → island marshal (--dynamic builds only). `value`'s type is
   * f64/string/bool (marshaled by value) or a JSON-safe composite
   * (record/array/union — marshaled as a DEEP COPY through the emitted
   * type-directed JSON serializer and the engine's JSON parser; the
   * aliasing divergence is documented in SEMANTICS.md). Result is an
   * owned (+1) jsval; the operand is borrowed. Never throws. */
  | { kind: "jsMarshal"; value: IrExpr; /** A function value only (U1a): the spelling of the binding it is marshaled from — the box's `name` (S020), as dynFrom carries it. */ fnName?: string; /** As dynFrom's. */ srcText?: string; fnProto?: number; fnLength?: number; provenBuffer?: true; type: IrType; loc: SrcLoc }
  /** An operation on island values (--dynamic builds only), executed by
   * the embedded engine with JS-exact semantics (coercions come from
   * pinned prelude closures, not C reimplementations). `args` are
   * jsval-typed and borrowed. Result `type` per op: arithmetic
   * (add/sub/mul/div/mod/pow), unary neg/plus, getProp/getIdx,
   * callMethod/callFn/globalGet → jsval (+1); comparisons
   * (lt/le/gt/ge/eq/neq), truthy, not → bool; typeof, toStr → string (+1);
   * setProp/setIdx → void. `name` carries the property/method identifier
   * for getProp/setProp/callMethod/globalGet, absent otherwise. MAY THROW
   * (engine
   * exceptions bridge into the exception cell, catchably) — backends'
   * may-throw analyses must seed on every jsOp like a `throw`. */
  | {
      kind: "jsOp";
      op: IrJsOp;
      name?: string;
      /** callMethod, callFn, construct and callSpread's function form:
       * V8's printing of the callee (`o.zz`, `o[16]`, `num`, board #243
       * review; calls/call-printer.ts), for "<x> is not a function" where
       * the backend builds that text itself. A program's callee always
       * carries it (callSpread's function form must); only a call the
       * lowering makes itself, whose callee is a function by
       * construction, leaves it out. */
      spelling?: string;
      /** getProp of the global object only (GH #1001): the read starts a use
       * of an ambient global that the program without the crossing stops at
       * (ambient-globals.ts), so nothing after it runs there. */
      crossing?: true;
      /** callFn only (GH #133, the element call `handlers[0](4)`): the
       * callee (args[0]) is a keyed read (`keyedReadRecv`) and the call
       * runs with `this` bound to that read's receiver, which evaluates
       * once (the validator checks the shape). */
      recvThis?: true;
      /** callMethod and callFn (GH #713): a compiled function called here
       * hands back its typed-composite result as that value's live VIEW
       * (IrModule.viewResults), never the copy a boxed function answers
       * other dynamic callers with: the use takes the result back by
       * reference (jsUnview). "orNew" (GH #1056): or takes a value the
       * function has just parsed for it (IrModule.newResults). */
      viewResult?: true | "orNew";
      /** arrLit only (GH #214 H3, undefSlots modules only): the ascending
       * positions of the result that are HOLES (elisions); `args` fill
       * the other positions in order — dynArrLit's `holes`. */
      holes?: readonly number[];
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** Island → static validated exit (--dynamic builds only): `value` is
   * jsval-typed, `type` is the static target. STRICT for primitives (a
   * non-number refuses to exit as number — no coercion); composite
   * targets round-trip through the engine's JSON.stringify and the
   * existing dynCheck walker for the target (width-tolerant records,
   * path-annotated failures — identical semantics to `dyn as T`). MAY
   * THROW a catchable TypeError-shaped string. The operand is borrowed;
   * the result is owned (+1) for refcounted targets. */
  | { kind: "jsExit"; value: IrExpr; type: IrType; fresh?: true; loc: SrcLoc }
  /** A typed composite (array, tuple or record) shared INTO the island as
   * a live VIEW (unit H, SEMANTICS.md S115) — no copy. `value` is the
   * static composite (borrowed; it is the view's identity: two views of
   * one static value are one island value); `fns` are island functions
   * (jsMarshal'd closures over `value`) the view's operations call — for
   * an array or tuple [len(), get(i), set(i, v), truncate(n)], for a
   * record [keys(), get(k), set(k, v)]; `typeKey` names the static type
   * (jsUnview's check). Result: an island value (+1). May throw (an
   * engine surprise minting the view). `integ`, on the WasmGC lanes only,
   * is the view's integrity accessor integ(q, k) (SEMANTICS.md S156,
   * frontend integrity-views.ts): present where dynamic code can ask or
   * raise the typed value's integrity level. */
  | { kind: "jsView"; value: IrExpr; typeKey: string; record: boolean; label: string; fns: IrExpr[]; integ?: IrExpr;
      /** A record view's inherited enumerable keys, inh() → a JS array
       * (frontend proto-literal/views.ts, SEMANTICS.md S161). */
      inherited?: IrExpr;
      /** The label where only the run-time value tells it (a class
       * instance's, frontend class-views.ts finishClassViewLabels); `label`
       * otherwise. */
      labelOf?: IrExpr;
      /** GH #683: the OPAQUE view of a thrown value with no dynamic form
       * (frontend stmts/throw-value.ts) — `value` is any reference, and
       * its four record accessors each stop by name. */
      opaque?: true; type: IrType; loc: SrcLoc }
  /** The reverse of jsView: an island value that IS a view of a `type`
   * static value (same typeKey) answers that static value itself (+1); any
   * other value throws the catchable named TypeError carrying `what`. */
  | { kind: "jsUnview"; value: IrExpr; typeKey: string; what: string; type: IrType; loc: SrcLoc;
      /** A CLASS slot (type is object:C): the view's token must be an
       * instance of C or a subclass (a class-instance view, class-views.ts),
       * not a view of exactly typeKey. */
      classTest?: true;
      /** Any other value answers the slot's null instead of throwing: a
       * test that never throws (GH #656's matchAll iterator, kept as an
       * extras table, regex/match-iterator.ts). */
      orNull?: true;
      /** GH #1056: the slot of an ambient global's use that also takes a
       * value a function has just parsed for it (IrModule.newResults), by
       * building the typed value from it: the slot, as its stop names it. */
      takesNew?: string }
  /** Is the dynamic value a class-instance VIEW whose instance is a
   * `className` (subclasses included)? `type` is bool; never throws. The
   * dynamic side of `v instanceof C` for a program class C (class-views.ts):
   * with `inherited`, exactly that test, which a byte array passes through
   * an instance on its replaced prototype chain; without it, the value itself
   * must be the view (a brand check, a method's receiver). */
  | { kind: "jsViewOfClass"; value: IrExpr; className: string; inherited?: true; type: IrType; loc: SrcLoc }
  /** Does the dynamic value hold a promise? `type` is bool; never throws. A
   * jsUnview into a promise<void> then answers that promise itself. */
  | { kind: "jsHoldsPromise"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Unit U2b (docs/design/dynamic-values.md §4.3 step 2): does the island
   * value `value` fit the typed composite `target` EXACTLY — every record
   * holding exactly its type's keys, in the order the typed record lists
   * them, every value of the declared kind — so that a typed copy of it
   * cannot be told from it? `type` is bool. Never throws, never copies.
   * `lenient`: declared keys may be missing (S119 holds them as undefined,
   * printed as Node prints the missing key); no undeclared key, order kept.
   * `width` (with lenient, a record target only): a top-level key the type
   * does not declare is skipped rather than failing — the copy is a NEW
   * object built from a fresh literal (S125: a spread a plain function
   * returns), so dropping it is #148's judgement, not this test's; nested
   * values stay exact.
   * WasmGC lanes only. */
  | { kind: "jsFits"; value: IrExpr; target: IrType; type: IrType; lenient?: true; width?: true; loc: SrcLoc }
  /** Island → static PROMISE bridge (--dynamic builds only): `value` is a
   * jsval whose declared type is Promise<T> (a package call's promise —
   * it lives in the engine); the result is a fresh pending static promise
   * the engine promise settles. `type` is promise-of-jsval (the settled
   * engine value crosses as a retained handle; typed uses exit like any
   * jsval) or promise-of-void (T mapped to void — nothing to carry).
   * Fulfillment wakes parked awaiters through the ready queue; rejection
   * crosses like a bridged exception (engine Errors become real static
   * Errors) and re-throws at the await or enters the unhandled ledger.
   * Bridging one engine promise twice makes two independent static
   * observers of the same settlement — semantically equivalent to two
   * independent `.then()`/`await` subscriptions on one Node promise
   * (each observer gets its own reaction, both see the same eventual
   * outcome), so this is NOT a registered divergence — no SEMANTICS.md
   * entry covers it because there is nothing to register; the wasm
   * backend's jsBridgePromise (increment 21 stage C) mints an
   * independent destination promise and reaction per bridge, verified
   * against this reading. Operand borrowed; result +1. MAY THROW
   * only on an engine-level surprise minting the subscription — backends
   * seed may-throw and emit the pending check like other island ops. */
  | { kind: "jsBridgePromise"; value: IrExpr; type: IrType; loc: SrcLoc };
