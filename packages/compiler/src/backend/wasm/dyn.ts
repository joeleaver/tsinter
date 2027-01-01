/* The checked-dynamic value (`unknown`) over WasmGC: ONE struct with an
 * explicit KIND TAG, plus the interned helpers that dispatch on it. The
 * increment's design doc, distilled — read this before changing layout.
 *
 * THE STRUCT. `mapType(dyn)` is `(ref null $dyn)`, and `$dyn` is
 * `{ kind: i32, num: f64, ref: (ref null eq) }` with every field
 * IMMUTABLE: a dyn value is construction-complete, so the box can be
 * interned, shared, and compared without a single write after
 * `struct.new`. That is the exception cell's shape (a tag plus one
 * numeric and one reference slot), which the increment-10 work already
 * proved carries every payload this tier has. The C runtime's ScrDyn is
 * the same idea with a refcount head the GC makes unnecessary.
 *
 * The reference slot is `eq`, not `any`, and that is the one deliberate
 * departure from the cell's spelling: `scr_dyn_strict_eq` compares
 * PROMISE payloads (and, later, every composite payload) by pointer, and
 * `ref.eq` only accepts eq-comparable operands. Every payload this
 * representation can ever hold — the string array, a promise struct, a
 * future entry-table struct — is a GC object and therefore eq; the only
 * things `any` admits that `eq` does not are host externrefs, which no
 * payload is. So `eq` costs nothing and buys identity comparison without
 * a cast at every site that needs it.
 *
 * THE KIND IDS ARE A CROSS-LANE CONTRACT. They are ScrDynKind's numeric
 * values (from the deleted C runtime), the same table it switched on.
 * NEVER renumber them: a value built by one lane's rules and read by
 * another's must agree, and the numbers are the agreement.
 *
 * PAYLOAD CONVENTIONS. NUM keeps its double in `num`. BOOL keeps 0 or 1
 * there too (so strict equality and truthiness read one slot for both
 * scalar kinds, exactly as the C union does). STR puts the tier's string
 * — the raw `(array (mut i16))` of UTF-16 code units, S002 — directly in
 * `ref`. NULL and UNDEF carry no payload at all.
 *
 * COMPOSITE PAYLOADS RIDE `ref` AS TYPED STRUCTS, and FLAGS RIDE
 * PAYLOADS — never extra kind ids. C's ScrDyn carries `null_proto` and
 * `buffer` as bits beside the kind; here OBJ's payload struct carries the
 * null-prototype flag and BYTES' will carry the Buffer flag, because a
 * new kind id would break the cross-lane numbering above and would make
 * every kind compare in the tier wrong by one arm.
 *
 * ARR's payload is the tier's ORDINARY VECTOR (arrays.ts) over a
 * `(ref null $dyn)` element — not a private array type. Any two vectors
 * over the same element are one wasm type because the module builder
 * interns struct/array types BY SHAPE (module.ts), so nothing here can
 * drift from what a static vector of dyn boxes would be — and the
 * growth, push and slice helpers come free. (A static `dyn[]` never
 * actually exists: the frontend collapses `unknown[]` to a bare dyn.)
 *
 * OBJ's payload is a flat entry table walked by LINEAR SCAN, which is
 * what the C runtime does: `scr_dyn_obj_get` is a memcmp walk, and the
 * dyn path has no hashmap and no shape cache. Porting one would be a
 * different data structure answering a different question about
 * iteration order, and iteration order here is OBSERVABLE (Object.keys,
 * for-in, JSON). `scr_dyn_obj_put`'s rule comes with it: a repeated key
 * replaces the VALUE in place and the surviving entry keeps its ORIGINAL
 * key — later duplicates win, insertion order is the first insertion's.
 *
 * THE TYPE-DIRECTED WALKERS LIVE AT THE EMITTER, not here. Converting a
 * record into an OBJ or validating an ARR back into a typed vector needs
 * record structs, vector types and union tags — emitter knowledge. This
 * file owns the representation and the primitives over it; assembler/dyn/walker-kit.ts's
 * `dynFromHelper` / `dynCheckHelper` / `dynMatchHelper` own the type
 * direction, interned per typeKey exactly as the C emitter interns
 * sc_td_N / sc_dc_N / sc_dm_N.
 *
 * INTERNED CONSTANTS. `undefined` is THE immortal undefined — one
 * module-level constant global, the direct analog of the C runtime's
 * `scr_dyn_undefined()` singleton (rc == SIZE_MAX, allocated never).
 * `null`, `true` and `false` intern beside it for the same reason it is
 * free to do so: `scr_dyn_strict_eq` answers for scalar kinds BY VALUE,
 * so sharing one box among every `true` is unobservable. `struct.new` is
 * a constant expression in WasmGC (the interned union unit-arm trick,
 * proven in increment 7), so all four are const-initialized globals with
 * no runtime construction anywhere.
 *
 * DYNCHECK'S FAILURE PATH. `scr_dyn_check_fail` renders
 * "expected <want> at <path>, got <kind>" and throws a catchable
 * TypeError. `want` is a compile-time string (the C emitter's `dynDesc`,
 * ported at the emitter); the PATH is a runtime linked list, because a
 * nested walker has to name where in the tree it failed. C stack-
 * allocates those nodes and LLVM used entry allocas; the GC heap is our
 * answer — `$dynPath` is a self-referential struct and the nodes are
 * ordinary garbage. A null path renders as the root `$`, which is what
 * every scalar call site passes.
 *
 * WHAT IS NOT HERE. HANDLE values are unconstructible on this tier (they
 * enter only through libCalls the wasm backend refuses), so the arms
 * that would read their payload are `unreachable` rather than guesses.
 * BYTES arrives with the typed-array work; until then its arms say so.
 *
 * JSVAL — the payload TAG (DK.JSVAL), not the IR type — stays
 * unconstructible here too, but by DESIGN rather than by gap (increment
 * 21's static island). There is no embedded engine on wasm and never
 * will be, so no dyn box is ever built with kind DK.JSVAL, and the arms
 * above that would read one stay `unreachable` PERMANENTLY — this is
 * not a future producer's TODO the way HANDLE/BYTES are. A `jsval`-
 * TYPED IR value, though, is a REAL, ordinary dyn payload from birth:
 * `mapType(jsval)` answers this SAME `(ref null $dyn)` mapType(dyn)
 * does, `dynFromJsval` is identity, and every any-world value a program
 * builds already carries the NUM/BOOL/STR/NULL/UNDEF/OBJ/ARR/FUNC tag
 * any other dyn value would — never a wrapper kind. Dyn operations on a
 * jsval-origin value therefore hit the ordinary arms above, not a
 * DK.JSVAL one, which is exactly what Node does too (Node has no
 * provenance distinction between "came from the engine" and "was always
 * data" at all — jsval ≡ dyn is Node-exactness by construction, not an
 * approximation of the native lane's engine-handle representation).
 *
 * THE ERROR ENCODING is an OBJ carrying the reserved "%error" key beside
 * name/message (and code where stamped), and `fromError` below is its
 * ONLY builder — both producers (`caughtToDyn` and the error-rooted
 * `dynFrom`) go through it, which is what makes one error crossing twice
 * one JS value. Its members are ordinary own entries, so they ENUMERATE
 * where Node's are hidden: SEMANTICS.md S021. `toStr`'s OBJ arm renders
 * it as Error.prototype.toString rather than "[object Object]", and that
 * arm was filled BEFORE the first producer landed — the sequencing rule
 * below, which is what keeps a wrong answer from ever being reachable.
 *
 * FUNC boxes DO exist now, and the sequencing rule they arrived under is
 * worth keeping — it is the one every stage since has followed, the
 * error encoding included: every arm a new payload makes reachable is
 * filled BEFORE the first producer lands, because an unfilled arm is
 * only loud while nothing can reach it. The FUNC surface is `strictEq` (closure
 * identity), `keyGet` and `hasOwn` (`name`/`length` — present exactly
 * where Node has them, ANSWERING S020's approximations), `toStr` (the
 * native-code form, S019), `typeof`, `truthy` and `objWalk` (which
 * answers the empty key list, Node's own answer for a function) — plus
 * `callFn` and the emitter's per-signature thunks, which are the payload
 * itself doing its job. `keySet` deliberately KEEPS the throw its
 * primitive receivers get: a FUNC payload has no property table to write
 * into (the own-property table C hangs off the closure has no producer
 * here — see `$dynFn` below), so S016 registers the write. */
import { TypedCtor } from "./dyn-typed-ctor.js";
import { ObjModel } from "./objmodel.js";
import { TplFrozen } from "./tpl-frozen.js";
import { ErrOwnKeys } from "./err-own.js";
import { Shapes } from "./shapes.js";
import { ProtoIc } from "./proto-ic.js";
import type { Code } from "./code.js";
import { ModuleBuilder } from "./module.js";
import type { DynDeps } from "./dynb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { dynBasePart } from "./dynb/base.js";
import { dynObjPart } from "./dynb/obj.js";
import { dynBuiltinMethodsPart } from "./dynb/builtin-methods.js";
import { dynForOfMapsPart } from "./dynb/for-of-maps.js";
import { dynIterCursorPart } from "./dynb/iter-cursor.js";
import { dynTypedUrlPart } from "./dynb/typed-url.js";
import { dynRegexPart } from "./dynb/regex.js";
import { dynLinkedObjectsPart } from "./dynb/linked-objects.js";
import { dynFuncPart } from "./dynb/func.js";
import { dynReceiverConstsPart } from "./dynb/receiver-consts.js";
import { dynViewsPart } from "./dynb/views.js";
import { dynViewOpsPart } from "./dynb/view-ops.js";
import { dynFrontsPart } from "./dynb/fronts.js";
import { dynEqualityPart } from "./dynb/equality.js";
import { dynDeepEqualPart } from "./dynb/deep-equal.js";
import { dynArrayTextPart } from "./dynb/array-text.js";
import { dynToStringPart } from "./dynb/to-string.js";
import { dynToStringUserPart } from "./dynb/to-string-user.js";
import { dynToPrimitivePart } from "./dynb/to-primitive.js";
import { dynErrorStringsPart } from "./dynb/error-strings.js";
import { dynErrorGuardsPart } from "./dynb/error-guards.js";
import { dynKeysOrderPart } from "./dynb/keys-order.js";
import { dynKeyGetPart } from "./dynb/key-get.js";
import { dynKeyIndexPart } from "./dynb/key-index.js";
import { dynKindsPart } from "./dynb/kinds.js";
import { dynKeySetPart } from "./dynb/key-set.js";
import { dynHasKeyPart } from "./dynb/has-key.js";
import { dynErrorUserPart } from "./dynb/error-user.js";
import { dynObjWalkPart } from "./dynb/obj-walk.js";
import { dynAssignPart } from "./dynb/assign.js";
import { dynRestCopyPart } from "./dynb/rest-copy.js";
import { dynIterProtocolPart } from "./dynb/iter-protocol.js";
import { dynV8TextPart } from "./dynb/v8-text.js";
import { dynSpreadPart } from "./dynb/spread.js";
import { dynTypeCheckPart } from "./dynb/type-check.js";
import { dynErrorEncodingPart } from "./dynb/error-encoding.js";
import { dynFnPropsPart } from "./dynb/fn-props.js";
import { dynDispatchPart } from "./dynb/dispatch.js";
import { dynInvokeRawPart } from "./dynb/invoke-raw.js";
import { dynStrReplacePart } from "./dynb/str-replace.js";
import { dynAccessorsPart } from "./dynb/accessors.js";
import { dynViewExtrasPart } from "./dynb/view-extras.js";

export class DynBuilder {
  dynType: number | null = null;
  pathType: number | null = null;
  entryType: number | null = null;
  objType: number | null = null;
  objEntriesType: number | null = null;
  bytesPayloadType: number | null = null;
  fnType: number | null = null;
  thunkSigType: number | null = null;
  readonly consts = new Map<string, number>();
  readonly fns = new Map<string, number>();
  /** The ambient-`this` stack (thisPush/thisPop/thisGet below): a
   * nullable buffer global plus a separate length global, exactly
   * jsonb/circular.ts's `seen`/`seenLen` circular-check stack shape. */
  thisStackBufG: number | null = null;
  thisStackLenG: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: DynDeps,
  ) {}

  omInst: ObjModel | null = null;

  typedCtorInst: TypedCtor | null = null;

  tplInst: TplFrozen | null = null;

  errOwnInst: ErrOwnKeys | null = null;

  shapesInst: Shapes | null = null;

  protoIcInst: ProtoIc | null = null;

  readonly builtinMethodFns = new Map<string, number>();
  /** promiseMethodFn's interned boxes, by method name (keyGetRaw compares
   * a FUNC receiver against them). */
  readonly promiseMethodGlobals = new Map<string, number>();

  holeG: number | null = null;

  /* ── unit A2: island accessors, prototype links, template strings ─────
   *
   * Three island-literal surfaces the native island gets from its engine,
   * each built only in a module that can produce it (DynDeps.accessors /
   * protoLink / tpl, the emitter's static prescan), so every other module
   * is byte-identical.
   *
   * ACCESSOR CELL. A getter-defined member (`{ get k() {...} }` on the
   * island, jsOp defineGetter) is an ordinary OBJ entry whose VALUE is a
   * `$dyn` tagged DK.JSVAL carrying the getter's FUNC box in its ref slot.
   * DK.JSVAL is otherwise unconstructible on this tier and every dispatch
   * on it is `unreachable`, so a cell that reached a reader not taught
   * about it would trap rather than answer as a value. The readers that
   * ARE taught: keyGet (and through it every property read) and invoke's
   * member lookup CALL the getter with `this` = the receiver; objWalk's
   * values/entries modes call it too (Object.values/entries, JSON);
   * objWalk mode 3 hands the cell back raw for the inspect renderer, which
   * prints Node's `[Getter]`; hasOwn and `in` see the key, as in Node.
   * keySet and assign refuse to write over one by name (Node's answer
   * depends on the strictness of the code writing it); every other
   * member reader (`objGet` — option records, the error encoding, typed
   * conversions) and deep equality refuse by name through
   * `accessors.refuse`. A literal's own later key (objPut — an object
   * literal or spread defines, CreateDataProperty) simply replaces the
   * cell, exactly as Node's literal redefinition does.
   *
   * PROTOTYPE LINK. `Object.create(proto)` on the island builds a
   * `$dynObjLinked` — `$dynObj` plus an immutable `proto` field holding the
   * prototype's OBJ box (so delegation is LIVE: a key added to the
   * prototype later shows through). Reads (keyGet), method lookup
   * (invoke), `in` and keySet's accessor check walk the chain; hasOwn,
   * objWalk, JSON, inspect and assign are own-only, which is Node's own
   * answer for each. The proto code stays PLAIN: the chain always ends at
   * Object.prototype (a null-prototype or non-object prototype is refused
   * where the object is created).
   *
   * TEMPLATE STRINGS. An island tag call's strings array is a `$dynTpl` —
   * a `$dyn` subtype carrying an ARR box of the raw spellings beside the
   * ordinary ARR payload of the cooked ones; keyGet, hasOwn and `in`
   * answer its `raw` member. */

  objUrlType: number | null = null;

  typedType: number | null = null;

  readonly bytesCtorFns = new Map<string, number>();

  objRegexType: number | null = null;

  objLinkedType: number | null = null;
  tplType: number | null = null;

  /* ── GH #183/#185: untyped Map / WeakMap / WeakSet ───────────────────
   *
   * An untyped JavaScript `new Map()` / `new WeakMap()` / `new WeakSet()`
   * is the board #218 container object (an OBJ payload whose proto code
   * names the class; its own entries are the program's own properties)
   * carrying the typed table that holds its entries: `$dynObjBuiltin`, a
   * subtype of the module's OBJ payload (the linked one where the object
   * model is live) with one more field, the table (a map<dyn, dyn> for a
   * Map or WeakMap, a set<dyn> for a WeakSet). Its methods dispatch on it
   * (invoke), `size` reads it (keyGet), and the readers that show a Map's
   * entries — iteration, inspection, structuredClone — walk it. */

  objBuiltinType: number | null = null;

  /* ── unit H: VIEWS (SEMANTICS.md S115) ──────────────────────────────────
   *
   * A typed array, tuple or record entering an `any` slot is shared, not
   * copied: a LIVE VIEW over the static value. Its box is an ordinary ARR
   * (arrays, tuples) or OBJ (records) whose ref slot is a `$dynView`
   * payload instead of the kind's vector / entry table: the static value
   * itself as the identity TOKEN, the interned type-key SIG (jsUnview's
   * check), the type's LABEL for the messages, and the compiled accessor
   * closures the frontend built per static type (lowering/island-views/view-factory.ts) — for
   * an array or tuple [len, get, set, trunc], for a record [keys, get,
   * set] — every lane runs the same accessors.
   *
   * Present ONLY in a module that builds a view (DynDeps.views, the
   * emitter's prescan), so every other module is byte-identical. Where
   * live, the READERS see a view through `arrPayload`/`objPayload`, which
   * answer a fresh SNAPSHOT of the static value's current state (nested
   * composites as their own views) — reading a snapshot taken at the read
   * is reading the value. The WRITERS are taught explicitly, because a
   * write into a snapshot would be lost: keyed reads and writes, index
   * writes and `length` go straight to the accessors (keyGet/keySet);
   * the mutating Array methods run over a snapshot and
   * write it back; Object.assign writes member by member; strict
   * equality compares the TOKENS (two views of one static value are one
   * JS value). Every other reader that casts the ref slot to a vector or
   * entry table directly traps on a view — loud, never a wrong answer. */

  viewType: number | null = null;
  walkTokG: number | null = null;
  walkVecG: number | null = null;

  /** %w.dyn.viewCall<n>(fn, args...) → the accessor's answer (null with
   * an exception pending). */
  viewArgsG: (number | null)[] = [null, null, null];

  joinStackG: number | null = null;

  errExtraG: number | null = null;

  /** %w.dyn.keyGuard(key) → key: a program string key spelled with a
   * symbol's reserved prefix stops by name — it would alias a symbol key
   * (SEMANTICS.md S016's symbol-keys amendment). */
  /** Set by the emitter where reserved keys are live (a module uses
   * symbols, or the IR holds a reserved-prefix literal): the object store
   * checks every key it appends or looks up (storeKeyGuard). */
  storeGuardLive = false;

  /** GH #238: set by the emitter where the object model is live, before
   * any helper is built — the Error-family prototype objects exist (Error.
   * prototype read through the Error value, Object.getPrototypeOf of an
   * error), and every helper that could expose their members stops on
   * them (errProtoGuard). */
  errProtoLive = false;
  errProtoGl: (number | null)[] = [null, null, null, null];

  /** Set by the emitter where a typed closure can be an adapter around the
   * function the program wrote (a widened signature, GH #647): the
   * `(eqref) → eqref` that answers the function under the adapters. A
   * FUNC box keeps the adapter in FN_CLOS, the one its thunk calls, so
   * every identity question asks through pushFnIdent. */
  fnIdentOf: (() => number) | null = null;

  /** FN_CLOS on the stack → the JS function's identity. */
  pushFnIdent(c: Code): void {
    if (this.fnIdentOf !== null) c.call(this.fnIdentOf());
  }

  /** Units U3 + U4 (review): set by the emitter when the program takes
   * `globalThis` as a dynamic value (om.builtinValue), before any helper
   * is built. */
  globalBoxLive = false;
  /** Set with globalBoxLive (SEMANTICS.md S155): the define that
   * Object.defineProperty and defineProperties make, with defineOn's
   * signature, which gives the box's builtin `console` Node's data
   * property attributes (console-swap.ts). */
  consoleDefine: (() => number) | null = null;
  globalBoxGl: number | null = null;

  /* ── the ERROR encoding, and the identity that rides it ───────────────
   *
   * An error crossing into `unknown` becomes an OBJ carrying the reserved
   * `%error` key beside `name`, `message` and — when stamped — `code`.
   * Both producers (`caughtToDyn` and the error-rooted `dynFrom`) build it
   * HERE, through one cache, because JS identity says the same error is
   * one value however often it crosses: `scr_dyn_from_error`'s
   * `scr_errdyn_cache` answered that natively. Without it `x === y` over
   * two crossings of one error would answer false where BOTH Node and the
   * C lane answer true, which is the cross-lane disagreement S014's
   * rationale rules out.
   *
   * GH #146: the answer lives ON the error — errT's encoding slot
   * (deps.errBox, emitter.ts ERR_BOX), written by the first crossing — so
   * a crossing is constant time and the encoding lives as long as its
   * error. (It used to be C's algorithm, a linear scan of a process-long
   * list with an entry per error, which made a loop of fresh crossings
   * quadratic.) A user `extends Error` class carries the slot in errT's
   * prefix; its own fields start past it (classes.ts plan). The list
   * remains for the one pairing the slot cannot answer backwards: an
   * ALIEN `%error` object's rebuilt error (errCachePut), found from the
   * object by toError's scan. */

  errLinkType: number | null = null;

  errDynType: number | null = null;
  errDynHeadGlobal: number | null = null;

  /* ── P4: dyn.defineProps's OWN identity-keyed side table ──────────────
   *
   * C hangs an own-property table off `ScrClosure.props` (the closure,
   * never the box: boxing the same function twice yields distinct boxes
   * sharing one closure, and JS has ONE function object — a property
   * write must be visible through every box). On this tier there is no
   * single closure struct TYPE to widen — FN_CLOS is stored as `eq`
   * precisely because its wasm type is per-SIGNATURE (the box cannot
   * name it) — so a field cannot be added to "the closure struct"
   * because there are many. The answer is the SAME shape `$errDyn`
   * above already runs for the identical problem: a MODULE-GLOBAL side
   * table keyed by FN_CLOS identity, scanned with `ref.eq`, alive for
   * the process, deliberately not hung off the payload type.
   *
   * WHY FN_CLOS IS THE KEY, and why this needs no new invariant:
   * FN_CLOS-equality is DEFINITIONALLY the relation `%w.dyn.strictEq`
   * uses for `===` on functions — a table keyed on it cannot disagree
   * with `===`; if two `===`-equal functions ever carried different
   * FN_CLOS, `===` would break FIRST and this table would inherit the
   * bug rather than create one. Keying on the dyn BOX instead (easier
   * to reach at some call sites) IS THE BUG this design rules out by
   * construction: a box-keyed table would diverge from `===` identity
   * and — since OBJ/box values COPY across the `unknown` boundary
   * (S014) while a box-keyed table entry would not follow the copy —
   * silently vanish on exactly the crossing S014 already measures.
   *
   * TWO TABLES, not one flag-carrying table (H-4's ruling: `enumerable`
   * IS honoured). `enumerable` needs a per-entry bit; widening the
   * shared `$dynEntry` (every dyn OBJ in the program pays for one rare
   * shape) or a parallel bitset (two structures to keep in step) both
   * lose to the simplest option: an ENTIRELY SEPARATE table for each
   * flag state. `enumT`/`hidT` are ordinary dyn OBJ values — the exact
   * `objPut`/`objGet`/`objWalk` machinery every other OBJ already uses,
   * unchanged. get/hasOwn consult BOTH (enum first); keys/render/
   * for-in/objWalk consult enumT ONLY.
   *
   * LAZY, like C: `fnPropsFind` returning null is the fast path every
   * FUNC read takes today (a program that never calls defineProps
   * allocates nothing); `fnPropsEnsure` is the ONLY thing that ever
   * conses a new entry, and only on a genuine miss. */

  fnPropsType: number | null = null;
  fnPropsHeadGlobal: number | null = null;
  /** Bodies that need every built-in constructor box the module makes
   * (dynb/builtin-ctor-keys.ts), built by finishCtorFns; empty unless
   * DynDeps.builtinCtorBoxes. */
  readonly lateCtorFns: ((boxes: ReadonlyMap<string, number>) => void)[] = [];

  /* ── increment 21 stage B, gate 2: String.prototype.replace/replaceAll
   * (STRING patterns only — lowering/surfaces/island.ts's ISLAND_SURFACE table declares
   * no regex form) and Number.prototype.toFixed, over the SAME `invoke`
   * ladder above. Oracle-measured corners (scratchpad/oracle2/
   * replace.mjs): `replace` takes the FIRST match only; `replaceAll`
   * with a NON-empty pattern replaces every non-overlapping match left
   * to right; `replaceAll` with the EMPTY pattern inserts at every one
   * of length+1 positions (between every unit and at both ends) —
   * `"aaa".replaceAll("","b")` is `"bababab"`; plain (single) `replace`
   * with an empty pattern inserts ONCE, at position 0 only. The
   * replacement text is NOT inserted raw: `getSubstitutionHelper` runs
   * ECMA-262 GetSubstitution over it first (review round 1, SB5) —
   * `$$`/`$&`/`` $` ``/`$'` expand, everything else (including `$1`-`$9`,
   * never special here since a string pattern has no capture groups) is
   * literal. */

  strReplaceOnceFunc: number | null = null;
  strReplaceAllFunc: number | null = null;

  getSubstitutionFunc: number | null = null;
}

/* DynBuilder's methods and accessors that live in part files (dynb/, partial-class/install-part.ts). */
installPart(DynBuilder, dynBasePart);
installPart(DynBuilder, dynObjPart);
installPart(DynBuilder, dynBuiltinMethodsPart);
installPart(DynBuilder, dynForOfMapsPart);
installPart(DynBuilder, dynIterCursorPart);
installPart(DynBuilder, dynTypedUrlPart);
installPart(DynBuilder, dynRegexPart);
installPart(DynBuilder, dynLinkedObjectsPart);
installPart(DynBuilder, dynFuncPart);
installPart(DynBuilder, dynReceiverConstsPart);
installPart(DynBuilder, dynViewsPart);
installPart(DynBuilder, dynViewOpsPart);
installPart(DynBuilder, dynFrontsPart);
installPart(DynBuilder, dynEqualityPart);
installPart(DynBuilder, dynDeepEqualPart);
installPart(DynBuilder, dynArrayTextPart);
installPart(DynBuilder, dynToStringPart);
installPart(DynBuilder, dynToStringUserPart);
installPart(DynBuilder, dynToPrimitivePart);
installPart(DynBuilder, dynErrorStringsPart);
installPart(DynBuilder, dynErrorGuardsPart);
installPart(DynBuilder, dynKeysOrderPart);
installPart(DynBuilder, dynKeyGetPart);
installPart(DynBuilder, dynKeyIndexPart);
installPart(DynBuilder, dynKindsPart);
installPart(DynBuilder, dynKeySetPart);
installPart(DynBuilder, dynHasKeyPart);
installPart(DynBuilder, dynErrorUserPart);
installPart(DynBuilder, dynObjWalkPart);
installPart(DynBuilder, dynAssignPart);
installPart(DynBuilder, dynRestCopyPart);
installPart(DynBuilder, dynIterProtocolPart);
installPart(DynBuilder, dynV8TextPart);
installPart(DynBuilder, dynSpreadPart);
installPart(DynBuilder, dynTypeCheckPart);
installPart(DynBuilder, dynErrorEncodingPart);
installPart(DynBuilder, dynFnPropsPart);
installPart(DynBuilder, dynDispatchPart);
installPart(DynBuilder, dynInvokeRawPart);
installPart(DynBuilder, dynStrReplacePart);
installPart(DynBuilder, dynAccessorsPart);
installPart(DynBuilder, dynViewExtrasPart);
