/* The island hooks, json.parse and the dyn value helpers: the IrLibFn members
 * from "island.eval" to "dyn.toString". One family of the IrLibFn union
 * (../lib-fn.ts), which is the union of its families, each a contiguous run
 * of the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. Member prefixes, in order of first appearance: island, json,
 * dyn. */

export type IrLibFnIslandDyn =
  | "island.eval"
  /** Load an embedded npm package's runtime entry in the island (cached by
   * the engine's module registry) and take one export: args are the entry
   * KEY (an embedded module's key, from IrModule.embedded) and the export
   * name — "default" for default imports, "*" for the namespace object.
   * --dynamic only, like island.eval; result is an owned jsval. May throw
   * (a package's top-level code can), bridged catchably. */
  | "island.import"
  /** Dynamic `import(spec)`: load a module through the island's module
   * system — an embedded module's key or a builtin shim's "node:x" key —
   * and answer an ENGINE promise of its namespace object (always a
   * promise, never a throw: load and evaluation failures REJECT it,
   * Node's shape). The frontend wraps the result in jsBridgePromise, so
   * awaiting parks the fiber and a rejection crosses catchably. --dynamic
   * only; result is an owned jsval holding the engine promise. */
  | "island.importDyn"
  /** Board #260: a catch binding read as an island value (a promise
   * `.catch` handler's `any` reason): the engine value itself where the
   * reason came from the engine, primitives by value; any other statically
   * thrown object throws a catchable named Error. --dynamic only; arg is
   * the CAUGHT snapshot (borrowed); result an owned jsval. May throw. */
  | "island.caughtToJsval"
  /** A checked cast the boundary can never satisfy, DEFERRED to runtime:
   * `islandValue as Promise<T>` — the value is an ENGINE promise and T
   * has no validated exit (Node-typed async APIs put class-shaped
   * interfaces there), so instead of refusing the build the cast throws a
   * catchable TypeError AT THE CAST naming the target type (args: the
   * island value — evaluated, borrowed — and the type name). The result
   * type is the cast's mapped target (a typed dummy; the exception is
   * pending). Documented divergence: JS `as` never checks — like the dyn
   * boundary, a conversion that cannot happen throws instead of lying.
   * --dynamic only. */
  | "island.castFail"
  | "json.parse"
  /** Keyed WRITE on a dyn value — `h.onDone = cb` / `h["k"] = v` on a
   * checked-dynamic object (args: receiver, key string, value — all
   * borrowed; the runtime copies the key and retains the value in). An
   * OBJ receiver sets the member (later writes win, insertion order
   * preserved — JS exactly); undefined/null throws Node's catchable
   * "Cannot set properties of undefined (setting 'k')"; every other kind
   * throws Node's STRICT-mode "Cannot create property 'k' on <kind>" —
   * primitives quoting their rendering, V8's "on number '5'"
   * (sloppy mode would silently ignore — suite tests are 'use strict';
   * SEMANTICS.md notes the sloppy divergence: loud, never silent). Void
   * result; in the may-throw seed set. */
  | "dyn.keySet"
  /** Destructuring pack over a dyn source — `const [a, b] = d`, a
   * destructured dyn callback param (args: the source and the STATIC
   * TypeError spelling, "" when the source has none — both borrowed;
   * result: a fresh dyn array, +1). Iterable kinds collect like spread
   * (arrays element-by-element, strings by code point, bytes by byte);
   * every other kind throws V8's destructuring TypeError — the spelling
   * verbatim when non-empty, else the runtime kind wording ("number 5 is
   * not iterable (cannot read property Symbol(Symbol.iterator))"). In the
   * may-throw seed set. */
  | "dyn.iterPack"
  /** GH #119: the for-of-over-dyn source — a dyn ARRAY itself (the loop
   * reads it live by index), an untyped Map itself, an iterable class
   * instance's cursor (GH #655: arrLen and arrAt step it), any other kind
   * dyn.iterPack's drain. Same
   * arguments, refusals and may-throw status as dyn.iterPack. */
  | "dyn.iterLive"
  /** dyn.iterLive over a for-of head whose not-iterable TypeError V8
   * names in a form the lowering does not spell (SEMANTICS.md S017): the
   * same walk of an iterable source, and where the source is not iterable
   * a named stop whose whole text (code and place included) is the second
   * argument, never a TypeError Node would not throw. */
  | "dyn.iterLiveStop"
  /** The source of a `yield*` over a dynamic value: dyn.iterLive's answer
   * for an array, a string, an untyped Map or an instance of an iterable
   * class, and its TypeError for a nullish value, number, boolean or
   * function. Any other object stops by name: it may have an iterator the
   * dynamic value does not show. Same arguments and may-throw status as
   * dyn.iterLive. */
  | "dyn.delegateSrc"
  /** The source of an array pattern stepped position by position: the
   * cursor over an iterable class instance's iterator, any other value
   * dyn.iterPack's drain. Same arguments, refusals and may-throw status. */
  | "dyn.iterOpen"
  /** GH #655: one of the closing operations (ITER_CURSOR: close,
   * delegateReturn, delegateThrow, send) on a walk's pack, with its
   * argument; void, and nothing at all unless the pack is a class
   * instance's cursor. Runs the iterator's return(): may throw. */
  | "dyn.iterClose"
  /** The for-of-over-dyn pack accessors — the emitted index loop drives
   * them over a dyn.iterPack result (ARR by construction). arrLen: the
   * ARR length as f64 (0 for non-ARR kinds; arg borrowed). arrAt: the
   * element at index (+1; the undefined singleton past the end). Over a
   * class instance's cursor arrLen runs next(), so it may throw; arrAt
   * never does. */
  | "dyn.arrLen"
  | "dyn.arrAt"
  /** GH #183/#185: a live untyped-Map walk's deleted-slot test (bool) and its
   * end (void; releases the table to compact). wasm lanes only. */
  | "dyn.iterHole"
  | "dyn.iterDone"
  /** `key in v` with a RUNTIME (string) key on a checked-dynamic
   * receiver (args: value dyn, key string; result bool): OBJ answers
   * own-member presence, ARR answers 'length'/a valid index — exactly
   * the compile-time dynHasKey fold, per value. Never throws. */
  | "dyn.hasKey"
  /** The key of `k in v` as it stands on the left, dynamic: an object or
   * an array unchanged, because dyn.inKey converts it once `v` has run and
   * is known to be an object; a function or a symbol converted to a string
   * here (dynb/base.ts earlyKey). May throw what the conversion throws. */
  | "dyn.earlyKey"
  /** The string key of `k in v`, both dynamic (args: v, dyn.earlyKey's
   * value, both evaluated). An object or an array on a primitive `v` isn't
   * converted: the result is the text V8 names it by in the TypeError that
   * dyn.hasKey then throws. */
  | "dyn.inKey"
  /** A dynamic value reaching a builtin's string parameter (WasmGC lanes,
   * GH #86 review): a string passes; anything else throws Node's
   * ERR_INVALID_ARG_TYPE for that parameter. Args: the value, the parameter
   * name, Node's "must be ..." text, and 1 when the parameter also takes
   * a Buffer/TypedArray/URL (2: a file descriptor too) — those, which this
   * lowering has no form for, are a named fence, not an error Node does
   * not throw. */
  | "dyn.argStr"
  /** Object.defineProperties over dyn values (args: target, descriptors —
   * both borrowed dyn; result: the target, +1 — JS's return value).
   * Value descriptors become plain own properties on OBJ and FUNC targets
   * (writable/enumerable/configurable accepted and IGNORED — dyn
   * properties are plain data properties, SEMANTICS.md); get/set
   * descriptors and non-object targets/descriptors throw catchably
   * (Node's TypeError texts; accessors the loud unsupported Error). In
   * the may-throw seed set. */
  | "dyn.defineProps"
  /** Bare `typeof v` on a dyn value AS A STRING (arg: the dyn value,
   * borrowed; result: an owned string) — the dyn kind's JS answer:
   * undefined→"undefined", null/object/array/bytes→"object" (JS's oldest
   * wart preserved), boolean/number/string by kind, function→"function".
   * Never throws. */
  | "dyn.typeof"
  /** toString() on a checked-dynamic receiver: runtime kind dispatch
   * (bytes decode per the literal encoding — utf8 default; strings,
   * numbers, booleans, arrays, objects answer JS-exactly; undefined and
   * null throw the catchable TypeError). */
  | "dyn.toString";
