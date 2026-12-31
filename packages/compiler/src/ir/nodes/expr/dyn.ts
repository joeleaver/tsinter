/* The checked-dynamic (dyn) values, sequence expressions and record key
 * order: the IrExpr members from "dynFrom" to "recordOrder". One family of
 * the IrExpr union (../expr.ts), which is the union of its families, each a
 * contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. */
import type { IrStmt } from "../stmts.js";
import type { IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";

export type IrExprDyn =
  /** Static value → dyn conversion (`type` is always dyn): the operand
   * (a JSON-safe type — f64/string/bool/record/array/union, validated)
   * converts to a fresh dyn tree, DEEP-COPYING composites (the jsMarshal
   * aliasing stance; a dyn value can never alias static storage). An
   * undefined-armed union's undefined arm becomes the undefined dyn
   * singleton. A FUNCTION operand (canBoxFuncIntoDyn — the mustCall shape:
   * a typed closure flowing into an untyped JS helper's implicit-any
   * param) BOXES instead of copying: the checked-dynamic tree's function kind carries the
   * retained closure, a compiled per-signature call thunk (per-argument
   * dynCheck into the declared param types, result dynFrom'd back — JS
   * arity: extras ignored, missing args are the undefined dyn value and
   * must satisfy the param's type or the thunk throws the catchable
   * TypeError), the interned signature key (dynCheck's exact-unwrap fast
   * path), and `fnName` — the best-effort static spelling for inspect
   * ([Function: name]) and Node-shaped call errors. The operand is
   * borrowed; the result is owned (+1). Never throws. `srcText` (only in a
   * module that calls structuredClone): a function value's source text,
   * which Node's DataCloneError quotes. `fnProto`: a function value whose
   * kind is known — 1 it owns `prototype`, 2 it does not (arrows, methods,
   * async functions) — or'd with GH #156's kind bits FN_PROTO_ASYNC /
   * FN_PROTO_GENERATOR (inspect's `[AsyncFunction: f]` header). `provenBuffer`: a bytes<u8>
   * value whose expression proves it a Buffer (frontend/lowering/buffer-proof.ts). `ownKeys`: only the value's own keys
   * are read off the copy (a source of Object.assign or of a spread), so a
   * record's optional key that is absent stays out of it, where it otherwise
   * holds undefined (SEMANTICS.md S091 (d)); a key stored as undefined is in
   * it either way. */
  | { kind: "dynFrom"; value: IrExpr; fnName?: string; srcText?: string; fnProto?: number; /** A function value: Node's `length` (parameters before the first default or rest), stamped from its definition; absent, the declared count. */ fnLength?: number; provenBuffer?: true; ownKeys?: true; /** A function value named by a key only the run knows (`{ [k]: () => 1 }`): that key, a string, read after the value (so a literal or a local that holds it); in place of `fnName`. */ fnNameKey?: IrExpr; type: IrType; loc: SrcLoc }
  /** Island value → dyn conversion (`type` is always dyn; the operand
   * is always jsval): the jsval→dyn crossing — an 'any'-typed engine
   * value flowing into an 'unknown'/'object'/JS-residue slot wraps BY
   * REFERENCE as the checked-dynamic tree's SCR_DYN_JSVAL kind (scr_dyn_from_jsval).
   * Engine scalars (number/string/boolean/null/undefined) normalize to
   * the native dyn kinds at wrap time, so wrapped nodes only ever hold
   * engine objects/arrays/functions; typeof/truthiness/String()/=== on
   * the wrapped node route to the engine, un-armed dyn walks fence
   * loudly, and scr_jsval_from_dyn unwraps the SAME engine value back
   * (identity round trip). The operand is borrowed; the result is owned
   * (+1). Never throws. */
  | { kind: "dynFromJsval"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** CALLING a dyn value — `fn(a, b)` where fn is checked-dynamic (an
   * implicit-any JS binding, a dyn record member, a dynKeyGet result).
   * Arguments are ALREADY dyn-typed (typed values box through dynFrom at
   * the call's coercion — function args included); `type` is always dyn.
   * A non-function callee kind throws the catchable Node-shaped TypeError
   * "`calleeName` is not a function" BEFORE evaluating no arguments —
   * actually args evaluate first, source order, then the callee kind is
   * tested (JS evaluates callee before args, but the callee EXPRESSION
   * already evaluated; only the callability test is deferred — Node's
   * message exactly). A function callee calls through the boxed thunk:
   * per-arg validation against the boxed signature (mismatches throw the
   * path-annotated TypeError), result converted back to dyn. Callee and
   * args are borrowed; the result is owned (+1). MAY THROW.
   *
   * `spreads` (the runtime-arity form — `f(...args)`, the rest-forwarding
   * idiom): entries name indices into `args` whose dyn values FLATTEN into
   * the argument vector at the call — JS's spread over the checked-dynamic tree's iterable
   * kinds (arrays element-by-element, strings by code point, bytes by
   * byte; every other kind throws V8's exact spread-call TypeError,
   * catchably — `what` is the spread expression's source spelling, which
   * the nullish text spells), evaluated and flattened left-to-right (JS's
   * ArgumentListEvaluation). The emitters build one fresh argument array
   * and apply through it.
   *
   * `recvThis` (GH #133, the element call `fns[i](2)`): the callee is a
   * keyed read (`keyedReadRecv`) and the call runs with `this` bound to
   * that read's receiver, which evaluates once (the validator checks the
   * shape). */
  | { kind: "dynCall"; callee: IrExpr; calleeName: string; args: IrExpr[]; spreads?: { arg: number; what: string }[]; recvThis?: true; type: IrType; loc: SrcLoc }
  /** Prototype-method DISPATCH on a dyn receiver — `recv.m(...)` where `m`
   * is a name a dyn-representable prototype declares (Array/String/
   * Function shared names: push, slice, join, forEach, map, apply, ...),
   * so a stored-member read would silently mis-answer real methods. The
   * runtime (scr_dyn_invoke) dispatches on the receiver's KIND:
   * implemented (kind, name) pairs run JS-exact semantics; a real-but-
   * unimplemented method throws a LOUD "not supported yet" Error; a name
   * the kind's prototype lacks throws Node's catchable "<calleeName> is
   * not a function"; OBJ receivers call the own member (own properties
   * shadow prototypes in JS too); undefined/null receivers throw Node's
   * "Cannot read properties of ...". Arguments are already dyn.
   * `calleeName` is the source spelling for the error texts. Receiver and
   * args are borrowed; the result is owned (+1). MAY THROW. */
  | { kind: "dynInvoke"; recv: IrExpr; method: string; calleeName: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** A dyn ARRAY built element-by-element (JS mixed-element literals —
   * `['pwd', []]` — and evolving `[]` declarations): each element is
   * already a dyn value; the result owns them. Never throws. `holes`
   * (GH #214 H3, undefSlots modules only): the ascending positions of the
   * result that are HOLES (the literal's elisions, `[1, , 3]`); `elems`
   * fill the other positions in order, so the length is their sum. */
  | { kind: "dynArrLit"; elems: IrExpr[]; holes?: readonly number[]; type: IrType; loc: SrcLoc }
  /** A dyn OBJECT built member-by-member. With no `fields` it is the empty
   * object (the JS stand-in for opaque container values — `new WeakMap()`
   * in harness code: the value exists for identity; every reached METHOD
   * use meets its own fence). With `fields` it is a JS object literal whose
   * keys are RUNTIME values (the computed-key idiom `{ [field]: criteria,
   * actual: 0 }` in test/common's _mustCallInner): each entry's key is a
   * string-typed expression (identifier/string keys lower to strLits;
   * computed keys evaluate their expression and pass through ToString —
   * JS's ToPropertyKey on the string side), each value is already dyn, and
   * entries evaluate key-then-value in SOURCE order (JS's object-literal
   * evaluation order; later duplicate keys win, insertion order preserved —
   * the checked-dynamic tree's own set semantics). Keys and values are borrowed (the member
   * retains the value in). Never throws itself. `builtin` names the class
   * of an opaque container stand-in (JavaScript's untyped `new Map()`,
   * `new WeakMap()`, `new WeakSet()`): the wasm backend tags the object
   * with it, so conversion, inspection, cloning, deep equality and
   * iteration answer as that class (board #218); the native backends
   * ignore it. */
  | { kind: "dynObjLit"; fields?: { key: IrExpr; value: IrExpr }[]; builtin?: "Map" | "WeakMap" | "WeakSet"; type: IrType; loc: SrcLoc }
  /** Runtime kind test on a dyn value — the narrowing tests tsc's
   * control flow understands on `unknown`: `typeof v === "string" |
   * "number" | "boolean" | "undefined"` and the unit comparisons `v ===
   * undefined` / `v === null` (`"nullish"` is the LOOSE `v == null` pair —
   * undefined or null in one test), and `v instanceof Uint8Array`
   * (`"bytes"` — the checked-dynamic tree's bytes kind; Node's Buffer IS a Uint8Array
   * subclass and both worlds answer true for it, SEMANTICS.md 45), plus
   * the two object-family tests: `"object"` is `typeof v === "object"`
   * exactly (true for the checked-dynamic tree's object, array, bytes, AND null kinds —
   * JS's oldest wart preserved), `"array"` is `Array.isArray(v)` (the
   * array kind alone), and `"truthy"` is ToBoolean over the whole dyn
   * (`if (v)` on unknown): undefined/null false, bool by value, number
   * falsy exactly for 0, -0, and NaN, string falsy exactly when empty,
   * object/array/bytes always true — JS-exact for every kind. A pure
   * kind-tag compare against the dyn node's kind (truthy also reads the
   * scalar payload); the operand is
   * borrowed, nothing allocates, never throws. Result is bool. Narrowed
   * READS afterwards bridge through `dynCheck` extraction
   * (trust-but-VERIFY: unlike unionNarrow, a read reached with a lying
   * kind throws instead of misreading the payload). `"error"` is
   * `v instanceof Error` on an unknown value: true exactly for the checked-dynamic tree's
   * error encoding — an object carrying the reserved "%error" key, the
   * shape caughtToDyn builds for Error payloads (SEMANTICS.md 67) — so a
   * caught Error passed through an unknown slot answers true like Node;
   * dynCheck against %Error extracts it. `"function"` is `typeof v ===
   * "function"` — true exactly for the checked-dynamic tree's function kind (boxed
   * closures); function values are truthy and answer FALSE to the
   * `"object"` test, JS-exact. */
  /** `inherited` ("error" only): the test is a source `instanceof`, so a
   * byte array whose replaced prototype chain holds an error passes. */
  /** `view`: ArrayBuffer.isView — the bytes kind or a dynamic typed array
   * of any element kind (`bytes` alone is the Uint8Array/Buffer test). */
  | { kind: "dynTest"; test: "string" | "number" | "boolean" | "undefined" | "null" | "nullish" | "bytes" | "view" | "object" | "array" | "truthy" | "error" | "function" | "regex"; negated?: true; inherited?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Keyed read on a dyn value — `pkg.name` / `pkg["k"]` / the
   * `pkg?.scripts` chain step on a JSON.parse result. `key` is
   * string-typed (a strLit for the dot form); `type` is always dyn. An
   * OBJ receiver answers the member (+1) or the undefined singleton (the
   * own-property answer — prototype members like `toString` answer
   * undefined, SEMANTICS.md S015); ARR answers `length` and canonical
   * in-range indices, STR answers `length` (UTF-16-exact), both
   * undefined otherwise; NUM/BOOL/BYTES answer undefined. An
   * undefined/null receiver THROWS the catchable Node-shaped TypeError
   * ("Cannot read properties of undefined (reading 'k')") — unless
   * `optional` is set (a `?.` step, or a later step of a chain whose
   * earlier `?.` guards it): then it answers the undefined singleton,
   * JS's short-circuit. Receiver and key are borrowed; the result is
   * owned (+1). */
  | { kind: "dynKeyGet"; key: IrExpr; optional?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** `"k" in pkg` on a dyn receiver (literal keys only): OBJ answers
   * own-member presence (a member holding the undefined value still
   * answers true — the checked-dynamic tree stores presence, unlike the record form's
   * SEMANTICS.md 55 stance), ARR answers true for "length" and canonical
   * in-range indices, everything else answers false (tsc admits `in`
   * only on object-typed operands, so unit receivers — where JS throws —
   * are checker-unreachable and answer false). An INHERITED name answers
   * false too, where Node walks the prototype chain and says true —
   * SEMANTICS.md S015, whose own-properties-only stance covers the
   * presence operator for the same reason it covers the keyed read.
   * Borrowed operand, no
   * allocation, never throws. Result is bool. */
  | { kind: "dynHasKey"; key: string; negated?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Strict equality between a dyn value and a SCALAR-typed value
   * (`v !== ""`, `v === 5` — one side `unknown`, the other f64/string/
   * bool): a guarded kind test plus payload compare — true exactly when
   * the checked-dynamic tree holds that scalar kind AND the payloads are strictly equal
   * (C == for numbers: NaN false, ±0 equal — JS-exact; bytewise for
   * strings). `left`/`right` keep SOURCE order (evaluation order is
   * JS's); at least one side is dyn-typed — BOTH-dyn compares run the
   * runtime's whole-dyn strict equality (scr_dyn_strict_eq: scalars by
   * value, units by kind, reference kinds by node identity — JS-exact
   * within the checked-dynamic tree's aliasing story). Both operands are borrowed,
   * nothing allocates, never throws. Result is bool. */
  | { kind: "dynScalarEq"; left: IrExpr; right: IrExpr; negated?: true; type: IrType; loc: SrcLoc }
  /** Statements inside an expression: `stmts` run in order, then `result`
   * is the expression's value — the lift behind assignment-as-expression
   * forms whose statement lowering needs temps and writes (destructuring
   * assignments in value position, keyed dyn writes yielding the RHS).
   * `type` IS result's type. Restricted on purpose: stmts must be
   * straight-line (varDecl/assign/exprStmt/field-and-record writes — no
   * control flow, no jumps; the validator enforces the subset), and any
   * varDecl-introduced local is a function local like every hidden temp.
   * `awaitsGiven`: `await f()` of a void call, the first statement, the hop
   * the result, for the void-results pass (exprStmt's `gives`).
   * `beforeLengths`: lowering only; the first statement holds the result in
   * a local while tuple lengths are read, and is the whole expression
   * where none stays live (frontend tuple-length-settle.ts). */
  | { kind: "seqExpr"; stmts: IrStmt[]; result: IrExpr; awaitsGiven?: true; beforeLengths?: true; type: IrType; loc: SrcLoc }
  /** RequireObjectCoercible with V8's destructuring TypeError: a nullish
   * value throws `head` + "undefined" or "null" + `tail` (the pattern's and
   * the source's compile-time text, frontend destructure-nullish.ts); any
   * other passes through unchanged. Value and type
   * are dyn (the dyn helper) or jsval (the island's prelude guard —
   * engine-thrown, catchable like every boundary throw). */
  | { kind: "dynDestrCheck"; value: IrExpr; head: string; tail: string; type: IrType; loc: SrcLoc }
  /** GetIterator + the first `count` steps, as array destructuring sees
   * it. Over a dyn value: arrays step by index, strings by code point,
   * Buffers by byte; everything else throws V8's exact "<desc> is not
   * iterable (cannot read property Symbol(Symbol.iterator))" TypeError.
   * Over an island (jsval) value the engine runs the REAL iterator
   * protocol (user iterables included, IteratorClose per spec) behind the
   * same V8 message for non-iterables. The result is a FRESH array (dyn
   * or engine, matching the operand) of exactly `count` elements
   * (undefined-padded past the end) — the empty pattern passes count 0
   * and uses only the validation. Value is borrowed; the result is owned
   * (+1). */
  | { kind: "dynIterN"; value: IrExpr; count: number; type: IrType; loc: SrcLoc }
  /** The OVERFLOW key list of an index-signature record, in JS OWN-KEY
   * order (canonical array indices ascending first, then insertion order —
   * the runtime's scr_map_keys_js_order): a fresh string[] snapshot, the
   * iteration surface behind Object.keys/values/entries over hybrid
   * shapes. `obj` must be a record whose shape carries an indexValue; the
   * receiver is borrowed, the array is owned (+1). Declared fields are NOT
   * listed (they never live in the overflow map — the lowering prepends
   * them from the shape). Never throws. With `part` (GH #227, WasmGC
   * lanes only): "index" lists only the canonical array-index keys (the
   * ascending prefix), "named" only the rest, in insertion order — the
   * keys an order vector's markers stand for. On a shape whose values
   * carry property attributes (Object.defineProperty onto an index-
   * signature record, WasmGC lanes), only the enumerable keys are listed
   * unless `all` is set (a presence test lists every own key). */
  | { kind: "recordOvfKeys"; obj: IrExpr; shapeId: string; part?: "index" | "named"; all?: true; type: IrType; loc: SrcLoc }
  /** GH #132: a record's own-key ORDER, as V8 keeps it — a number[] laid
   * out as one presence flag per field of recordOrderFields(shape) (1 =
   * own key) followed by the field numbers of its own keys in creation
   * order (GH #227: on a hybrid shape, a -1 MARKER stands for the next
   * non-index overflow key, in the overflow map's insertion order; index
   * keys take no marker, JS lists them first) — or the array slot's
   * undefined while the record is on the
   * FAST PATH, whose own keys are the declared order filtered by the
   * SEMANTICS.md S091 key rule (lowering/record-order/). With `hi`, the
   * fast path's high-water mark instead (f64: 0 unknown, else 2 + the
   * highest field number holding a non-index key, or 1 for none).
   * `undefSlots` modules only. Borrowed; never throws. */
  | { kind: "recordOrder"; obj: IrExpr; shapeId: string; hi?: true; type: IrType; loc: SrcLoc };
