/* Errors, globals, Object methods, console and structured clone: the IrLibFn
 * members from "error.new" to "dyn.cloneMissing". One family of the IrLibFn
 * union (../lib-fn.ts), which is the union of its families, each a contiguous
 * run of the members in their original order. Internal: the ir barrel does
 * not re-export this module, so the family's name is not part of the public
 * `ir` namespace. Member prefixes, in order of first appearance: error, dyn,
 * global, class, sym, om, console. */

export type IrLibFnErrorObject =
  /** The runtime-provided Error hierarchy's entry points.
   * error.new: one borrowed string arg (the message), result an owned (+1)
   * builtin error instance — the result TYPE names which builtin class
   * (backends derive the runtime kind from it). error.ctor: the
   * super(message) call of an `extends Error` constructor — borrowed
   * receiver (already allocated by the derived class's new) + borrowed
   * message, void; the receiver's type names the builtin class whose name
   * field to stamp. error.toString: borrowed `%Error`-typed receiver, +1
   * string in Node's "name: message" shape. None of the three throws. */
  | "error.new"
  /** error.new with the %code slot stamped from a second string arg ("" =
   * none). Never throws. */
  | "error.newCoded"
  /** The compiler-resolved Node-parity throw for always-throwing lowered
   * arms (ERR_INVALID_THIS receivers, ERR_MISSING_ARGS arity ladders,
   * the symbol-to-string TypeError): args are [error-kind f64 (the
   * SCR_ERR_* index: 0 Error, 1 TypeError, 2 RangeError), code (empty =
   * no code slot), message]. ALWAYS THROWS catchably; the result type is
   * the replaced expression's own (never materialized — the
   * global.undefRead pattern). May-throw seed. */
  | "error.nodeThrow"
  /** JS ToString over a dyn value WITH the object protocol (a user
   * toString/valueOf member is CALLED and its throw propagates;
   * exhaustion throws "Cannot convert object to primitive value"; units
   * render "null"/"undefined") — the WHATWG USVString conversions
   * (URLSearchParams names/values). Borrowed dyn; +1 string. May-throw. */
  | "dyn.toStringCoerce"
  /** A read of a `declare`d const NOTHING defines (the bundler-define
   * pattern — __VERSION__): always throws the catchable ReferenceError
   * Node raises at the access ("<name> is not defined"). args[0] is the
   * name; the result type is the read's declared type (a typed dummy the
   * unwind abandons — the value never exists). */
  | "global.undefRead"
  /** The module-scope temporal dead zone (board #265): args[0] is the
   * binding's BOOL init flag (a `%g.…%tdz` global the declaration
   * statement sets true), args[1] the binding's name as a compile-time
   * strLit. A false flag throws Node's catchable ReferenceError "Cannot
   * access '<name>' before initialization"; a true flag does nothing.
   * VOID. Emitted only where the frontend's module-TDZ analysis
   * (module-tdz.ts) cannot prove the binding initialized. May-throw
   * seed. */
  | "global.tdzCheck"
  /** `X.name` through a class VALUE: args[0] is a borrowed
   * classval; the result is the class object's stored .name string,
   * retained (+1 — the string is an interned immortal, so the retain is a
   * no-op, kept for ownership uniformity). Never throws. A direct
   * `C.name` on the class name itself folds to a strLit instead. */
  | "class.name"
  | "error.ctor"
  | "error.toString"
  /** `new DOMException(message?, nameOrOptions?)`: both args
   * are borrowed dyn values (the lowering passes the dyn undefined for an
   * absent argument, so WebIDL's optionality lives in one place). The
   * runtime ToStrings the message ("" for absent/undefined), resolves the
   * name — absent/undefined → "Error", a non-null object → ToString of its
   * `name` member plus the `cause` own-property record, anything else →
   * ToString — and stamps the legacy code from the WebIDL name table (0
   * off-table). Result is an owned (+1) %DOMException. Never throws (dyn
   * ToString is total). */
  | "error.newDom"
  /** DOMException's own read surface (%DOMException receivers
   * only — borrowed). domCode: the legacy numeric code. domHasCause: the
   * options form's own-property record (`'cause' in e`). domCause: the
   * cause value, +1 (the dyn undefined when absent — matching Node's
   * undefined read). None throws. */
  | "error.domCode"
  | "error.domHasCause"
  | "error.domCause"
  /** structuredClone of a %DOMException receiver: WebIDL
   * serialization — name/message copy, the legacy code re-derives, cause
   * does not serialize. args are the borrowed receiver and the borrowed
   * options dyn value (the dyn undefined when absent — the shared
   * validation throws Node's exact option errors; any non-empty transfer
   * list throws DataCloneError, nothing static is transferable). Result
   * +1 %DOMException. */
  | "error.domClone"
  /** `d instanceof TypeError` (and the other BUILTIN error classes) on a
   * checked-dynamic value: the from_error cache holds the
   * dyn↔error identity edge, so the test resolves the runtime error and
   * asks its vtable's stamped preorder interval — exact for every error
   * that crossed the boundary. A dyn object that never came from an
   * error (a hand-built {%error} literal) answers false: subclass
   * identity is unknowable there (the root keeps dynTest's marker
   * answer). args are the borrowed dyn and the SCR_ERR_* kind literal.
   * Never throws. */
  | "dyn.errInstanceof"
  /** `x instanceof C` for a program's own Error subclass C on a dyn value
   * (WasmGC lanes): a value that came from an error (its encoding's link)
   * is one when its class sits inside C's preorder interval. args are the
   * dyn and C's IR class name as a string literal. Never throws. */
  | "dyn.errInstanceofClass"
  /** A symbol's property key (WasmGC lanes): its reserved string (dyn.ts /
   * symbols.ts keyStr) — `o[sym]` reads and writes it through the string
   * key machinery. */
  | "sym.keyStr"
  /** A program's runtime string property key on a dynamic receiver: a key
   * spelled with a symbol's reserved prefix stops by name (dyn.ts
   * keyGuard); any other key passes through. */
  | "dyn.keyGuard"
  /** A property key's text in Node's messages: a symbol's reserved string
   * becomes `Symbol(desc)`, any other key passes through (dynb/kinds.ts
   * keyText). Never throws. */
  | "dyn.keyText"
  /** Object.getOwnPropertySymbols over a dynamic value: its symbol-keyed
   * own properties' symbols, in insertion order (dyn.ts ownSymbols). */
  | "dyn.ownSymbols"
  /** `Error.captureStackTrace(e)` over a typed error (WasmGC lanes): a
   * `stack` a dynamic write gave its encoding reads as undefined again.
   * Never throws. */
  | "error.stackReset"
  /** Object.keys/values/entries over a CHECKED-DYNAMIC receiver:
   * the runtime walks the dyn node's own members in JS
   * own-key order (array-index keys ascending first, then insertion
   * order) and answers a dyn array (entries: an array of [key, value]
   * pairs; values RETAIN the member nodes — reference semantics, like
   * JS). Strings/arrays/bytes answer their index keys; other scalars an
   * empty array; null/undefined throw Node's catchable TypeError
   * ("Cannot convert undefined or null to object"). */
  | "dyn.objKeys"
  /** The own enumerable [key, value] pairs of a checked-dynamic object, as
   * dyn.objEntries lists them, then its symbol-keyed ones (the key is the
   * symbol's reserved key, symbols.ts keyStr) in insertion order: an
   * array's extras table printed as Node's formatList does
   * (array-extras/inspect.ts). */
  | "dyn.objEntriesSym"
  | "dyn.hasOwn"
  | "dyn.deepEqual"
  | "dyn.assign"
  /** The object REST copy over a dynamic source (`const { a, ...rest } =
   * src`): (target, src, keys) copies src's own enumerable members onto
   * the fresh plain target except the ones in `keys` (a dyn array of
   * property keys, each a string or a symbol: the pattern's other
   * elements), never reading an excluded one (dynb/rest-copy.ts). */
  | "dyn.assignExcept"
  /** ToPropertyKey over a dynamic value: a symbol, or a string. A pattern's
   * computed key converts once (its toString runs once), then serves its
   * read and dyn.assignExcept's `keys`. May throw what toString throws. */
  | "dyn.propKey"
  /** Variadic Object.assign over CHECKED-DYNAMIC targets (`Object.assign(
   * {}, ...arr.map(f), tail)` — the option-table merge): the lowering
   * builds one fresh dyn pack of sources (packPush retains a plain source
   * in; packPushSpread flattens a spread source through the spread-call
   * walk — V8's exact TypeError texts, the string arg spelling the spread
   * expression for the nullish form), so every source evaluates and
   * flattens BEFORE any copying (JS's ArgumentListEvaluation), then
   * assignAll copies each pack element's own enumerable keys onto the
   * target left to right and answers the TARGET (+1) — identity, like JS.
   * assignAll throws Node's ToObject TypeError on a nullish target. */
  | "dyn.packPush"
  | "dyn.packPushSpread"
  /** The iterated-path spread twin: V8 spells the optimized apply-path
   * texts (packPushSpread's — the expression named for nullish sources)
   * only for the SINGLE LAST argument's spread; any other spread position
   * drives the real iterator protocol, whose failure describes the VALUE
   * ("object null is not iterable (cannot read property
   * Symbol(Symbol.iterator))"). The frontend picks by position. */
  | "dyn.packPushSpreadIter"
  | "dyn.assignAll"
  /** `Object.create(null)`: a fresh NULL-PROTOTYPE dyn
   * dictionary. The checked-dynamic tree's OBJ dispatch is already own-member-only —
   * Node's null-proto answer — so the flag's whole job is the observations
   * that SEE the prototype: inspect's "[Object: null prototype]" prefix
   * and deepStrictEqual's prototype gate. Never throws. Static builds
   * only; --dynamic routes Object.create through the engine instead. */
  | "dyn.objCreateNullProto"
  /** Units U3 + U4 (backend/wasm/objmodel.ts): the ES5 object model on
   * dynamic values. WasmGC lanes only. */
  | "om.defineProperty"
  | "om.defineProperties"
  | "om.getOwnPropertyDescriptor"
  | "om.getOwnPropertyDescriptors"
  | "om.getOwnPropertyNames"
  | "om.getPrototypeOf"
  | "om.setPrototypeOf"
  | "om.create"
  | "om.integrity"
  | "om.isIntegrity"
  | "om.delete"
  | "om.deleteDyn"
  | "om.forInKeys"
  | "om.objectProto"
  | "om.codegenFn"
  | "om.instanceOf"
  | "om.bind"
  | "om.sloppy"
  | "om.builtinValue"
  /** SEMANTICS.md S155: a console the program put on globalThis
   * (backend/wasm/console-swap.ts's header: swapped, receiver, call,
   * builtin, stop, voidResult). WasmGC lanes only. */
  | "console.swapped"
  | "console.receiver"
  | "console.call"
  | "console.builtin"
  | "console.stop"
  | "console.voidResult"
  | "om.dynClass"
  | "dyn.objValues"
  | "dyn.objEntries"
  /** structuredClone over the checked-dynamic tree: the JSON-safe subset plus
   * bytes (a fresh copy — a Buffer clones as a plain Uint8Array, like
   * Node), deep. Functions and handle kinds throw the spec's catchable
   * DataCloneError; CYCLES throw the scriptc fence (the checked-dynamic tree cannot
   * represent them — Node clones cycles; documented divergence). The
   * options dyn value validates with Node's exact errors (dictionary
   * conversion, the transfer-sequence member; any non-empty transfer
   * list throws DataCloneError). dyn.cloneMissing is the zero-argument
   * call: always throws Node's TypeError [ERR_MISSING_ARGS] with Node's
   * own (verbatim, doubly-wrapped) message. */
  | "dyn.structuredClone"
  | "dyn.cloneMissing";
