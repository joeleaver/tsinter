/* Classes, casts, fields and records: the IrExpr members from "new" to
 * "recordKeyGet". One family of the IrExpr union (../expr.ts), which is the
 * union of its families, each a contiguous run of the members in their
 * original order. Internal: the ir barrel does not re-export this module, so
 * the family's name is not part of the public `ir` namespace. */
import type { CheckedNarrowing } from "../../checked-narrowing.js";
import type { IrType, SrcLoc } from "../types.js";
import type { Missing } from "./present.js";
import type { NarrowingAssertMark, IrExpr } from "../expr.js";

export type IrExprClass =
  /** A tuple as the array it is: the SAME object, its `type` the array of
   * the tuple's one element type (the shape's `opens` is set). The only
   * expression that turns a tuple into an array without copying it. A
   * slot's undefined passes through. */
  | { kind: "tupleOpen"; tuple: IrExpr; type: IrType; loc: SrcLoc }
  /** The live length (f64) of a tuple whose shape `opens`: its arity, or
   * what the array it also is was resized to. The lowering makes one for
   * every tuple length, with the `arity` it is if the shape never opens
   * (`dropped`: the tuple then needs no evaluation; `fromType`: nor is the
   * constant then a read of it to any analysis), and must not take it
   * for a constant; frontend tuple-length-settle.ts takes all three off, or
   * makes the node the constant. */
  | { kind: "tupleLength"; tuple: IrExpr; arity?: number; dropped?: true; fromType?: true; type: IrType; loc: SrcLoc }
  /** Lowering only: a read of the hidden local `localId`, into which
   * `value`, an expression over tuple lengths, was evaluated ahead of
   * something that may change them. The settling makes it a `varRef`, or
   * `value` itself (and drops the local) when every length in it turned
   * out to be a constant. */
  | { kind: "lengthHeld"; localId: string; value: IrExpr; type: IrType; loc: SrcLoc }
  /** The tuple itself, once its length is known to be its arity: a tuple
   * resized through the array it also is stops the program by name
   * (SEMANTICS.md S164). For readers that take the arity from the type and
   * read no element; `recordGet` checks for itself. Exists only over a
   * shape that `opens` (frontend tuple-open-pass.ts drops the others). */
  | { kind: "tupleCheck"; tuple: IrExpr; type: IrType; loc: SrcLoc }
  /** `new C(args)`: allocate (fields zeroed), then call `%C.constructor`
   * with the new object as arg 0 (retained — the ctor owns and releases its
   * `this` param like any callee). Result is owned (+1). */
  | { kind: "new"; className: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** The class itself as a value: a pointer to `className`'s immortal
   * class object (type `classval:className`, +1 — a no-op retain on the
   * immortal, kept for the uniform owned-temp discipline, the regexLit
   * pattern). The frontend notes an edge to `%className.constructor` at
   * every classRef, so a value's construct thunk always has a constructor
   * to call; backends emit class objects (and thunks) for exactly the
   * classes some classRef in the module names. */
  | { kind: "classRef"; className: string; type: IrType; loc: SrcLoc }
  /** `new X(args)` through a class VALUE: call the class object's
   * construct thunk. `callee` is classval-typed; args are completed
   * against `%<callee.className>.constructor`'s ABI — sound because every
   * legal classval flow preserves the constructor ABI (the upcast rule) —
   * and follow `call`'s ownership (callee owns, +1 in). `type` is
   * `object:<callee.className>` (a runtime descendant rides the ordinary
   * upcast story); result owned (+1). May throw whenever constructors may
   * (backends treat it like an indirect call). `missing`: what it does
   * where the class value is missing, once the arguments have run. */
  | { kind: "newValue"; callee: IrExpr; args: IrExpr[]; missing: Extract<Missing, { text: string } | { stop: string }>; checked?: number[]; type: IrType; loc: SrcLoc }
  /** `x instanceof X` with a DYNAMIC right-hand side (a classval-typed
   * value): the preorder-interval check with the interval loaded from the
   * class object — `vt(x)->pre` within `[X->pre, X->post]`. The frontend
   * emits this only when the operand's static class and the target
   * classval's class are both hierarchy members (the operand carries a
   * vt; a standalone target has exactly one possible runtime value and
   * folds statically instead). Operands borrowed; result bool. */
  | { kind: "instanceOfValue"; value: IrExpr; classValue: IrExpr; checked?: number[]; type: IrType; loc: SrcLoc }
  /** Implicit widening of a derived-class value into a base-class slot
   * (`type` is the base; the operand's class is a strict descendant).
   * Prefix layout makes this a pointer reinterpret: SAME object, no RC
   * traffic — ownership of the operand transfers to the result. Also
   * widens CLASS VALUES (`classval:D` into `classval:C`): the identical
   * pointer, type-only — legal exactly when D strictly descends from C
   * AND the two constructors' completed ABIs are equal (param-wise
   * typeEquals; validator-enforced), the invariant `newValue` completion
   * rests on. */
  | { kind: "upcast"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Implicit widening of a promise value into a VOID-promise slot (an
   * inferred Promise<never>/Promise<void> return whose body built a
   * concrete-inner promise — `return Promise.reject(value)` typed
   * promise<dyn>). One C representation (ScrPromise*), so this is a
   * type-only reinterpret: awaiting through the slot ignores the
   * fulfillment payload (scr_await_void) and rejections flow untyped.
   * Ownership of the operand transfers to the result, like upcast. */
  | { kind: "promiseVoidWiden"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** A PURE ARITY-DROP function widening (board #85): `value`'s func type
   * has STRICTLY FEWER params than `type`, every SHARED param position and
   * the return type are typeEquals-IDENTICAL (no rest on either side) —
   * the ONLY difference is trailing params `value` never sees. This is an
   * INVOCATION rule in JS (extra call arguments are simply ignored), not a
   * value-shape coercion — Node mints no new function object for it, so
   * this node must not either: `value`'s reference identity survives
   * through it. Distinct from `upcast`/`promiseVoidWiden` in that NO
   * SINGLE representation covers every arity in the wasm backend (closure
   * struct/func-ref pairs are exact-arity-typed there — see closSigFor);
   * per-backend meaning: C/LLVM (uniformly-typed opaque closure pointer,
   * calling-signature chosen fresh per call site) treat this as a literal
   * type-only reinterpret exactly like upcast, zero runtime cost. wasm
   * builds an identity-transparent marker adapter (board #75's
   * fnAdapterBase/listenerAdapterFn/universalUnwrapFn family,
   * generalized) — a thin wrapper is unavoidable there (WasmGC func-refs
   * require exact arity), but every identity-observing wasm op already
   * consulting universalUnwrapFn sees straight through it. Never produced
   * for the param/return-COERCING or STRANDED (trap-only) funcCoerceAdapter
   * dispositions — those keep minting a real wrapper (board #89 tracks
   * their own residual identity loss). An operand holding undefined
   * (SEMANTICS.md S119) stays undefined. Ownership of the operand
   * transfers to the result, like upcast. */
  | { kind: "arityWiden"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Checker-trusted narrowing of a base-class value to a subclass (`type`
   * is the subclass). The frontend emits this only where tsc's control-flow
   * narrowing has already proven the dynamic class (an `instanceof` guard)
   * — the same trust-the-checker contract as unionNarrow: no runtime check,
   * a pointer reinterpret with ownership transferring like upcast. */
  | { kind: "downcast"; value: IrExpr; type: IrType;
      /** A class union's arm taken as a descendant (GH #171): the run-time
       * class is checked, and an instance of another class stops by name. */
      classUnion?: true;
      /** Narrowing assert mode (CompileOptions.narrowingAssert, design
       * narrowing-after-calls.md unit N1): the WasmGC emitter checks the
       * run-time class exactly. An instance of another class stops with
       * SC9003 where the narrowing analysis proved the read fresh ("fresh":
       * a write the analysis missed, or a narrowing that never held), with
       * SC9004 where it called it stale ("stale": as it warned). Never set
       * outside assert mode. */
      narrowingAssert?: NarrowingAssertMark;
      /** The checked residual (narrowing-after-calls.md unit N2, §5.3;
       * ir/checked-narrowing.ts): the read may have been replaced since its
       * narrowing and its use needs `type`. The emitter checks the run-time
       * class exactly, and an instance of another class stops naming the
       * reference and the type assumed. */
      checked?: CheckedNarrowing; loc: SrcLoc }
  /** `x instanceof C` where x's static class and C are both in extends-
   * hierarchies: an O(1) preorder-interval check against the vtable the
   * value carries (`C.pre <= vt(x)->pre <= C.post`). Statically-decided
   * cases (standalone classes, and always-true/unrelated combinations)
   * never reach the IR — the frontend folds them. The operand is borrowed;
   * the result is a plain bool. */
  | { kind: "instanceOf"; value: IrExpr; className: string; type: IrType; loc: SrcLoc }
  /** Method call that must dispatch on the receiver's DYNAMIC class:
   * `className` is the receiver's static class, `args[0]` the receiver
   * (typed exactly `object:className`), and some strict subclass overrides
   * `method` — the backend calls through the vtable slot of the method's
   * root-most declaring class. Monomorphic calls (no override reachable
   * from the static class) stay ordinary `call` nodes — whole-program
   * devirtualization is the frontend's job. Ownership follows `call`:
   * callees own their params, callers pass +1. */
  | { kind: "virtualCall"; className: string; method: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** SEMANTICS.md S156: Object.freeze (level 2), seal (1) or
   * preventExtensions (0) of a typed record, tuple, class instance or
   * array (`value`, borrowed): raises the value's integrity level to at
   * least level + 1 and answers `value` itself (`type` is its type).
   * Also a Map or Set (no own properties: any level reads as sealed and
   * frozen) and a typed byte array, whose level is 0/1 only (extensible
   * or not, shared with dynamic code; the frontend raises it at level 0
   * and throws Node's TypeError itself, frontend integrity-containers.ts).
   * Identity where nothing reads the level
   * (backend/wasm/assembler/integrity/live.ts). */
  | { kind: "typedIntegrity"; value: IrExpr; level: 0 | 1 | 2; type: IrType; loc: SrcLoc }
  /** SEMANTICS.md S156: the integrity level of a typed record, tuple,
   * class instance, array, Map or Set (`value`, borrowed): 0 extensible,
   * 1 non-extensible, 2 sealed, 3 frozen (a typed byte array's: 0 or 1),
   * as an f64 — or with `nonzero`, the bool "level is
   * not 0". A representation nothing freezes answers 0. With `defined`
   * (a class instance only, a mask below 2^30), its PRESENCE word (which
   * of its hierarchy's public fields are properties so far,
   * frontend/lowering/integrity-presence.ts) and'd with the mask, as an
   * f64; 0 where nothing freezes the hierarchy. With `word` (n > 0), the
   * mask reads the hierarchy's n-th SPILL word instead: an i32 past the
   * level slot holding floating bits that did not fit in it. With
   * `anyDefined` (a class instance only), the bool "some public field is a
   * property": the presence word or any spill word is not 0. */
  | { kind: "typedLevel"; value: IrExpr; nonzero?: true; defined?: number; word?: number; anyDefined?: true; type: IrType; loc: SrcLoc }
  /** SEMANTICS.md S156: a store into the class instance `value`'s
   * presence word (void): it becomes `(word & keep) | set`. Unguarded, it
   * directly follows a successful field define (the level is 0 there);
   * `guarded`, it follows a write that may be a field's first and stores
   * only while the level is 0 (a refused sloppy write added nothing).
   * With `word` (n > 0), the store goes to the n-th spill word instead
   * (`typedLevel`). Nothing where nothing reads the level. */
  /** A prototype literal's hidden slot on a typed record (SEMANTICS.md
   * S161; frontend/types/proto-literal.ts): `value` (borrowed) is a record
   * whose shape some prototype literal's interface maps to. Without `set`,
   * the bool "the record's prototype is literal `proto`" (ids from 1; a
   * record no `Object.setPrototypeOf` reached holds 0). With `set`, stores
   * `proto` (void). The id rides the record's S156 level slot, below the
   * level (backend/wasm/assembler/integrity/typed-integrity.ts). */
  | { kind: "recordProto"; value: IrExpr; proto: number; set?: true; type: IrType; loc: SrcLoc }
  /** SEMANTICS.md S083: the two hidden slots of a record or class instance
   * that is a copy of an object whose `then` its type has no place for: the
   * original, and a number `n` (from 1) that says which of the copy type's
   * sources it is (frontend/lowering/thenables/copy-origins.ts). `is`: the
   * bool "`value` was made from source `n`". `get`: the original, of the
   * node's type, where `is` holds. `set`: links `value` to `origin` (null:
   * the number says it all); void. `value` is an object, never a slot's
   * undefined, and every operand is borrowed. Not observable otherwise
   * (backend/wasm/assembler/record/copy-origin.ts). */
  | { kind: "copyOrigin"; op: "is" | "get" | "set"; value: IrExpr; n: number; origin?: IrExpr | null; type: IrType; loc: SrcLoc }
  /** SEMANTICS.md S083: the `resolve` of a Promise<void>, a `() => void`, in
   * the hands of a caller that has an argument for it. `is`: the bool "`fn`
   * is one" (an adapter of one is). Where it holds: `promise` is its
   * promise, and `with` resolves that with what `executor` (asyncDelegate's
   * contract) settles it with, unless it was resolved before; the executor
   * is then not evaluated. Void. (frontend/lowering/thenables/
   * dropped-arguments.ts, backend/wasm/assembler/promise/void-resolve.ts) */
  | { kind: "voidResolve"; op: "is" | "promise" | "with"; fn: IrExpr; executor?: IrExpr; type: IrType; loc: SrcLoc }
  /** The store into the presence word typedLevel's `defined` reads. With
   * `member` (`set` 1, `keep` 0) it sets that field's mark instead, "the
   * instance has this property", which V8's messages ask (GH #1317,
   * backend/wasm/assembler/dyn/message-marks.ts): for a define that stores
   * nothing, as a store into the field sets the mark by itself. */
  | { kind: "typedDefined"; value: IrExpr; set: number; keep: number; word?: number; guarded?: true; member?: string; type: IrType; loc: SrcLoc }
  /** Array-extending interfaces (frontend/lowering/array-extras/): the
   * EXTRAS TABLE of the array or tuple `value` (borrowed), the dynamic
   * object holding its named properties, as a jsval: undefined while it
   * has none. With `table` (a jsval object), stores that as its table
   * instead (void). WasmGC lanes only; a representation carries the slot
   * only where some arrExtras node names its type
   * (backend/wasm/assembler/extras/live.ts). On an index-signature
   * record the table holds its keys' attributes instead
   * (frontend/lowering/record-attrs/table.ts). */
  | { kind: "arrExtras"; value: IrExpr; table?: IrExpr; type: IrType; loc: SrcLoc }
  /** Field read `obj.f`. Refcounted fields come out retained (+1). */
  | { kind: "fieldGet"; obj: IrExpr; className: string; field: string; known?: true; type: IrType; loc: SrcLoc }
  /** Record literal `{ a: 1, b: "x" }`. `type` is the record type; `fields`
   * are in SOURCE order (JS evaluates property values in source order) and
   * cover the shape's fields exactly once each (validated — a source literal
   * omitting OPTIONAL fields reaches the IR already completed: the frontend
   * appends the wrapped undefined arm for each omitted one). Allocates
   * (fields zeroed) and returns owned (+1); ownership of refcounted field
   * values MOVES into the record. */
  /** Entries flagged `overflow` are UNDECLARED keys of an index-signature
   * shape (their values have the shape's indexValue type — dyn included);
   * they insert into the overflow map in list order, interleaved with the
   * declared writes (one list keeps JS source-order evaluation). */
  /** Entries flagged `drop` are fields the shape MAPPING dropped (the
   * PromiseSettledResult honest subset — SEMANTICS.md 46): the value
   * expression still evaluates in its source-order slot (the awaited
   * mapper in `{ status: "fulfilled", value: await fn(...) }` must run and
   * may throw), but nothing is stored — the emitter releases the result
   * with the statement frame. Any value type is legal here, void included
   * (an awaited Promise<void>). `live`, on a dropped variable read: the
   * literal stands for the object the variable is a property of (a class's
   * statics), so that a later write to it counts too.
   * `spreadKeys` marks a literal with spread members (its fields are in
   * evaluation order, a spread's in its source shape's canonical order):
   * the own-key order Node creates, or null when that is a runtime fact
   * (exprs/object-literal-key-order.ts). A fresh literal built as Node's
   * object (island-views/view-of.ts) reads it; a static record renders its
   * shape's order instead. `absent` (the wasm backend's, key-copies.ts): once
   * every value is there, whether the field's key is missing. `byField` (its
   * too): the record goes into a local whose fields are read and written and
   * which is handed to functions, nothing else. It chooses a layout, never an answer. */
  | { kind: "recordLit"; fields: { name: string; value: IrExpr; absent?: IrExpr; overflow?: true; drop?: true; live?: true }[]; spreadKeys?: string[] | null; byField?: true; type: IrType; loc: SrcLoc }
  /** Record field read `r.f` — mirrors `fieldGet`: refcounted fields come
   * out retained (+1). `single`: the program's own `t[1]`, which asks for
   * one position and answers undefined past the end. Any other read of a
   * tuple's position belongs to a reader that takes the arity from the
   * type, so where the shape `opens` it stops when the length differs
   * (SEMANTICS.md S164). `spreadCopy`: a copy of the key, of a record that may
   * be undefined, which has none. `written`: a value the program's text wrote
   * into a literal's field (ir/copied-keys.ts). */
  | { kind: "recordGet"; obj: IrExpr; shapeId: string; field: string; spreadCopy?: true; written?: true; single?: true; known?: true; type: IrType; loc: SrcLoc }
  /** Dynamic-keyed record read `r[k]` (string key, evaluated at runtime).
   * Declared fields are tried FIRST (an emitted string-switch — field
   * access exactness is preserved: a declared name always answers from the
   * struct slot), then the overflow map on index-signature shapes. `type`
   * is the CHECKER's type for the access: the index signature's value type
   * (dyn for `unknown`; with noUncheckedIndexedAccess, its
   * `V | undefined` union). A MISSING key produces: the undefined dyn
   * singleton when `type` is dyn; the undefined arm when `type` is an
   * undefined-armed union; otherwise a TRAP — the checker claimed V and no
   * undefined is representable (the array OOB policy; on declared-only
   * shapes tsc's keyof check makes the trap unreachable without an `as`
   * smuggle). Declared-field values surface as `type`: V-typed fields read
   * directly, dyn results build a dyn COPY of the field value (the dynFrom
   * conversion — deep for composites, documented), union results wrap.
   * The key and object are borrowed; refcounted results are owned (+1).
   * `overflowOnly` (set when the key is a LITERAL that names no declared
   * field): the read touches only the overflow map — declared fields need
   * not surface as `type`, and the emitted helper skips the string-switch.
   * `written`: the program wrote this access, so a missing record is Node's
   * TypeError. */
  | { kind: "recordKeyGet"; obj: IrExpr; shapeId: string; key: IrExpr; overflowOnly?: true; written?: true; checked?: number[]; type: IrType; loc: SrcLoc };
