/* Classes and record shapes: IrClassDef, the runtime's built-in error,
 * emitter and stream classes, IrRecordShape, and the shape-field helpers
 * (accessor slots, internal and reserved fields, Node class labels, array
 * index keys, record order). */
import type { IrType, SrcLoc } from "./types.js";

/** One property V8 reads off an instance to print it in a message, and the
 * text when the instance has it. */
export interface IrMessageStep {
  member: "toString" | "constructor";
  /** Which instances have it: all, on the class's or a base's prototype
   * ("always"), or those whose field is "defined" yet. */
  when: "always" | "defined";
  text: string;
  /** The text is a stand-in: Node's names the function the member holds, or
   * depends on a member no table has (frontend class-message-steps.ts). */
  standIn?: true;
  /** The text for a value that is no function, where only the value itself
   * tells (a dynamic `constructor`). */
  noFunction?: string;
}

export interface IrClassDef {
  name: string;
  /** The JS-observable `.name` of the class (the runtime class object's
   * name string, and what `C.name` folds to). Differs from `name` because
   * IR names are program-qualified (`%m1.C`, `%cx…` for class
   * expressions); jsName follows NamedEvaluation — the declared name, the
   * binding name for `const x = class {}`, or "" for truly anonymous
   * expressions. Absent on the runtime-provided defs (never valuable). */
  jsName?: string;
  /** The class declares a STATIC member named `name` or `length` (GH #135):
   * the constructor's own `name`/`length` are then not jsName and the
   * declared parameter count, so the wasm backend's dynamic
   * `x.constructor` answer fences instead of naming the class. */
  staticNameOrLength?: true;
  /** The name of the class's place, where `.name` does not answer it: a
   * class expression with a static `name` of its own (absent: jsName is
   * the name). V8's messages name an instance by it, whatever the static
   * says: messageClassName. */
  placeName?: string;
  /** How V8's messages print an instance, in the order V8 asks (frontend
   * class-message-steps.ts): the first step whose member the instance has
   * gives the text; with none, its class's name does (messageClassName). */
  messageSteps?: IrMessageStep[];
  /** What the class's own declaration gives its instances that the dynamic
   * error encoding drops (SEMANTICS.md S138; frontend errorDynLossy).
   * `data`: own properties other than Error's `message` and `name` (fields,
   * parameter properties, `this.x = …` anywhere, `code` included, a `toJSON`
   * method): such an instance stops when it crosses into a dynamic value.
   * `name`: an own `name` (a field or `this.name = …`): the encoding
   * answers it, but JSON, key listings and Object.assign of the encoding
   * stop (Node lists it). `proto`: the instance method and accessor names:
   * a dynamic read, call or `in` of one of them stops. */
  dynLossyMembers?: { data?: true; name?: true; proto?: string[] };
  /** GH #191: an instance's dynamic error encoding mirrors its own members
   * (frontend class-views.ts buildErrorViews; IrModule.errViews). */
  errView?: true;
  /** The class declares no constructor of its own (GH #135): its
   * constructor's `length` is 0 in Node, whatever the synthesized one
   * forwards to its base. */
  implicitCtor?: true;
  /** RUNTIME-PROVIDED class (the builtin Error hierarchy): the struct, RC
   * helpers, and vtable live in the runtime (ScrError / scr_error_*), so
   * backends emit no definitions for it — only the preorder-interval
   * stamping in main() (the intervals are program-dependent; see
   * RUNTIME_ERROR_CLASSES). User subclasses are ordinary emitted classes
   * whose layout prefix embeds ScrError's fields. */
  runtime?: true;
  /** Base class name (single inheritance, `extends`). A class is IN A
   * HIERARCHY when it has a base or is some class's base; hierarchy classes
   * carry a vtable word after `rc` (backends), standalone classes are laid
   * out exactly as before inheritance existed. */
  base?: string;
  /** ALL fields in layout order: the base chain's fields first — an
   * IDENTICAL prefix, so an upcast is a pointer reinterpret and base-field
   * offsets agree through any static type — then this class's own fields.
   * The validator enforces the prefix property. */
  fields: { name: string; type: IrType }[];
  /** Method names DECLARED on this class (not inherited), in declaration
   * order. Every entry EXCEPT the ones listed in `abstractMethods` has a
   * module function `%<name>.<method>`; the backend derives vtable layout
   * and devirtualization from these plus the base links (a method
   * overridden nowhere keeps direct static calls). Accessors appear as
   * `get:<prop>` / `set:<prop>` entries — names no user identifier can
   * spell — and behave as ordinary methods here. */
  methods?: string[];
  /** Declared `abstract class` — never instantiated (tsc rejects `new` on
   * it, including through class values), so its own vtable entries for
   * abstract slots may stay empty. */
  abstract?: true;
  /** The subset of `methods` declared `abstract` (bodies are type-world):
   * no module function exists for them. They still declare vtable slots —
   * the slot's ABI signature comes from any concrete override (the
   * frontend's override-exactness rule makes every implementation ABI-
   * identical), and tsc guarantees each instantiable class in the
   * declaring subtree implements them. */
  abstractMethods?: string[];
  /** GENERIC-CLASS INSTANTIATIONS only (`Box%0` for `Box<number>` — the
   * generic-fn mangle): the FAMILY class's IR name — the synthetic,
   * never-constructed ancestor registered under the generic class's own
   * name that every instantiation extends. JS has ONE `Box` at runtime, so
   * the instantiation's emitted CLASS OBJECT carries the family's preorder
   * interval (instanceof through a class value answers for the whole
   * family, exactly Node); everything else about the instantiation is an
   * ordinary class. The validator checks the family is an ancestor. */
  genericOf?: string;
  loc: SrcLoc;
}

/** The runtime-provided error classes, keyed by IR class name. The names
 * are '%'-prefixed ('%' cannot appear in a TS identifier, so a user's own
 * `class Error` can never collide). `lib` is the standard-library name the
 * frontend recognizes; `kind` is the runtime's SCR_ERR_* index (backends
 * stamp scr_error_vts[kind] and pick constructor kinds by it). Every
 * emitted module carries all four class defs (flagged `runtime`) so the
 * program's preorder numbering always covers them — the runtime's own
 * throws (JSON/dynCheck/regex) mint instances of these classes whether or
 * not user code mentions Error. */
export const RUNTIME_ERROR_CLASSES: ReadonlyMap<string, { lib: string; kind: number; base: string | null }> =
  new Map([
    ["%Error", { lib: "Error", kind: 0, base: null }],
    ["%TypeError", { lib: "TypeError", kind: 1, base: "%Error" }],
    ["%RangeError", { lib: "RangeError", kind: 2, base: "%Error" }],
    ["%SyntaxError", { lib: "SyntaxError", kind: 3, base: "%Error" }],
    // DOMException — the web-standard error shape (a Node global since
    // v17). Its extra state (the legacy numeric code, the options form's
    // cause) lives in runtime-side slots BEYOND the ScrError prefix the IR
    // fields describe, reached only through the error.dom* libCalls — so
    // user `extends DOMException` is fenced (the subclass layout would
    // overlap the hidden slots), where the other four extend freely.
    ["%DOMException", { lib: "DOMException", kind: 4, base: "%Error" }],
  ]);

/** The runtime-provided node:events EventEmitter class (the deleted C
 * runtime's counterpart: ScrEmitter). Unlike the error
 * classes its def rides a module only when the program touches the
 * surface. The '%' name keeps it clear of user
 * identifiers, exactly like the error classes. Backends emit no struct/
 * RC/vtable for it; user subclasses embed the ScrEmitter prefix (the
 * registry pointer and the display-name slot, stamped by the emitted
 * allocation) and main() stamps the runtime vtable's preorder interval.
 * The emitter hierarchy is UNCONDITIONALLY cycle-capable: the registry
 * owns listener closures, whatever the subclass fields say. */
export const RUNTIME_EMITTER_CLASS = "%EventEmitter";

/** The runtime-provided node:stream classes (the deleted C
 * runtime's counterpart: ScrStream). They root at the
 * emitter class (base chains below), so the emitter method surface and
 * upcasts apply unchanged; every instance shares ONE runtime layout (the
 * ScrEmitter prefix plus a lazily-allocated stream-state pointer), so a
 * Duplex upcast to Readable is the usual pointer reinterpret. `sides`
 * names which halves the class carries — the lowering admits readable
 * members on "r"-siders, writable members on "w"-siders. User `extends`
 * compiles (phase 2): subclass structs embed the full ScrStream prefix
 * (registry, display name, state pointer — one slot past the emitter
 * prefix), construction runs the emitted allocation then a stream .init
 * libCall at super(options), and overridden underscore methods bind as
 * synthesized wrapper closures dispatching through the vtable; main()
 * stamps each runtime vtable's preorder interval like the emitter's. */
export const RUNTIME_STREAM_CLASSES: ReadonlyMap<
  string,
  { lib: string; base: string; sides: "r" | "w" | "rw" }
> = new Map([
  ["%Readable", { lib: "Readable", base: RUNTIME_EMITTER_CLASS, sides: "r" }],
  ["%Writable", { lib: "Writable", base: RUNTIME_EMITTER_CLASS, sides: "w" }],
  ["%Duplex", { lib: "Duplex", base: "%Readable", sides: "rw" }],
  ["%Transform", { lib: "Transform", base: "%Duplex", sides: "rw" }],
  ["%PassThrough", { lib: "PassThrough", base: "%Transform", sides: "rw" }],
]);

export interface IrRecordShape {
  /** Frontend-assigned shape id (`r0`, `r1`, ...). */
  id: string;
  /** Sorted by field name (canonical order). Types are never void.
   * `optional` (board #178): some type interned to this shape declares
   * the field with `?` — NOT identity (structurally identical shapes still
   * share one id; the flag ORs across them). Key PRESENCE follows it: a
   * required field is always an own key, an optional one is an own key
   * exactly while it does not hold undefined (SEMANTICS.md S091).
   * `internal` (GH #131): a COMPILER-INTERNAL data slot (Dirent's
   * `%dtype`, a hybrid's `%call`, StringDecoder's `%enc`/`%pending`) —
   * never a key the program spelled. Unlike `optional` it IS identity
   * (ShapeRegistry.keyOf): a user type spelling `"%call"` never shares a
   * shape with the internal slot, so every key surface may read the flag
   * instead of guessing from the '%' prefix. Only the internal shapes'
   * mapType sites set it; shapes derived field by field carry it over.
   * `added` (GH #307, SEMANTICS.md S125): an optional key the shape's types
   * do not declare, which a value of the shape may hold because an object
   * rest of a subclass instance copied it (frontend lowering/rest-keys.ts).
   * Never identity (the shape is still its declared fields'), last in
   * declaredOrder; diagnostics do not spell it, and a checked conversion
   * fills it only with a value that fits. */
  fields: { name: string; type: IrType; optional?: true; internal?: true; added?: true }[];
  /** A TUPLE shape (`[string, number]`): fields are exactly "0".."n-1" —
   * one per position, arity = fields.length. Same struct/RC/trace emission
   * as any record; the flag changes the SURFACE (literal-index access,
   * constant length, JSON as an array with exact-arity validation) and is
   * part of the shape's interned identity, keeping tuples distinct from
   * numeric-keyed object records (which serialize as objects). */
  tuple?: true;
  /** A tuple whose elements all have one type E, of a program where it also
   * serves as an E[] (`tupleOpen`): it is laid out as that array (backend
   * record/tuple-open.ts), so both names are one object. "either": its
   * slots can also hold a plain array. Not identity; set once, on the
   * finished module (frontend lowering/tuple-open-pass.ts). */
  opens?: "tuple" | "either";
  /** A STRING INDEX SIGNATURE's value type (`{ input?: string;
   * [key: string]: unknown }`, `Record<string, string>`): the shape is a
   * HYBRID — declared fields keep their static struct slots (field access
   * stays a struct read), and undeclared keys live in an OVERFLOW map the
   * struct embeds (string-keyed, insertion-ordered, values uniformly this
   * type). Part of the interned identity: `{a: string}` with and without
   * an index signature are distinct shapes. `unknown` values are `dyn`
   * (the ONE position besides locals/params where dyn rides a container —
   * internal to the shape, reads surface it as an ordinary dyn value);
   * otherwise the supported value kinds mirror map values. Never combined
   * with `tuple`. dynCheck against such a shape CAPTURES undeclared keys
   * into the overflow (width tolerance becomes width capture — see
   * dynCheck), and JSON serialization appends overflow entries after the
   * declared fields in insertion order. */
  indexValue?: IrType;
  /** Field names in FIRST-SEEN declaration order (the checker's property
   * order of the first ts.Type interned to this shape) — metadata, NOT
   * part of the interned identity: a later structurally-equal type with a
   * different member order shares the shape and the first one's order.
   * JSON.stringify, Object.keys/values/entries, record→dyn conversion,
   * and util.inspect all emit this order; JS's per-object insertion order
   * matches it whenever objects are constructed in declaration order
   * (SEMANTICS.md 36 documents the divergence when they are not).
   * Absent on tuples (positional by construction). Names the shape's
   * fields carry that declaredOrder OMITS are internal '%'-fields (Dirent's
   * %dtype) — hidden from every key-order surface, JSON included. */
  declaredOrder?: string[];
  /** The method names of the prototype literals whose records have this
   * shape (SEMANTICS.md S161, frontend proto-literal/methods.ts) —
   * metadata, NOT identity: a dynamic value checked into the shape that
   * has one of them (own or inherited) stops by name, since the typed
   * copy would lose it. */
  protoMethods?: string[];
  /** A shape with accessor slots: every member's PROPERTY name (accessors
   * by their property, not their `%get:`/`%set:` slot) in declaration
   * order — metadata like declaredOrder, which leaves accessors out. */
  memberOrder?: string[];
  /** GH #235: the shape was first interned from a mapped type over literal
   * keys (`Record<"a" | "b", V>`), whose checker order is the key union's,
   * not any value's. Its records keep their own key order on the WasmGC
   * lanes (lowering/record-order/shape.ts orderedShape; the wasm emitter's
   * recordOrderSlot), so a literal answers its spelling. GH #633: also a
   * shape some spread literal builds in another order than declaredOrder
   * (lowering/record-order/live.ts). GH #1066: also a shape with a field an
   * earlier pass learned late to be optional (types/known-optional.ts), so
   * that a checked conversion stores the keys it finds. Metadata like
   * declaredOrder: set at first intern only, never later. */
  literalKeys?: true;
  /** The shape of a record family (frontend/types/record-families.ts): each
   * of its records that holds undefined in an optional field has a note of its
   * keys if it has that key, so without a note the key is not there. */
  family?: true;
  /** In a program with record families: the keys that a record of one may have
   * and this shape has no slot for, or only an `added` one. A dynamic object
   * checked into the shape that has such a key and would lose it stops by name
   * (SEMANTICS.md S179). Metadata; set once, on the finished module. */
  lostKeys?: string[];
}

/** Object-literal ACCESSOR properties (`{ get x() {...}, set x(v) {...} }`)
 * live on the shape as reserved '%'-fields holding closures: `%get:x` a
 * `() => T` invoked once per property READ (side effects and all — JS's
 * evaluation), `%set:x` a `(v: T) => void` invoked per WRITE. The property
 * name itself has NO data slot. Like every '%'-field the slots stay out of
 * declaredOrder — and because the slot types are funcs, accessor-carrying
 * shapes are never JSON-safe or dyn-convertible; the enumeration surfaces
 * Node would answer differently (Object.keys includes accessor names,
 * values/entries and spread invoke the getters) fence by name at their
 * lowerings. */
export function accessorSlotProp(fieldName: string): { kind: "get" | "set"; prop: string } | null {
  if (fieldName.startsWith("%get:")) return { kind: "get", prop: fieldName.slice(5) };
  if (fieldName.startsWith("%set:")) return { kind: "set", prop: fieldName.slice(5) };
  return null;
}

/** True when `fieldName` is a COMPILER-INTERNAL data slot of `shape`
 * (the field's `internal` flag — see IrRecordShape.fields) rather than a
 * key the program spelled. Not the '%' prefix: a program may declare
 * `"%x"` (sinon's `"%ArrayPrototype%"`), an ordinary own property every
 * key surface must see (GH #131). Accessor slots (`%get:` / `%set:`, see
 * accessorSlotProp) are not data slots and answer false here; callers
 * handle them by name. */
export function isInternalField(shape: IrRecordShape, fieldName: string): boolean {
  return shape.fields.some((f) => f.name === fieldName && f.internal === true);
}

/** Is a value of this shape a function that also has properties (the
 * reserved `%call` slot, types/generic-forms.ts)? */
export function isCallableShape(shape: IrRecordShape): boolean {
  return isInternalField(shape, "%call");
}

/** The hidden slot naming each built-in class whose instances map to a
 * record (types.ts), and the class name a fence prints for it. */
const NODE_CLASS_SLOTS: ReadonlyMap<string, string> = new Map([
  ["%enc", "StringDecoder/TextEncoder/TextDecoder"],
  ["%dtf", "Intl.DateTimeFormat"],
  ["%weakref", "WeakRef"],
  ["%finreg", "FinalizationRegistry"],
]);

/** The class name when `shape` is the record a built-in CLASS instance
 * maps to (its hidden internal slot: `%enc` for StringDecoder, TextEncoder
 * and TextDecoder, `%dtf` for Intl.DateTimeFormat, `%weakref` for WeakRef,
 * `%finreg` for FinalizationRegistry), null for program data. */
export function nodeClassLabel(shape: IrRecordShape): string | null {
  for (const f of shape.fields) {
    if (f.internal !== true) continue;
    const label = NODE_CLASS_SLOTS.get(f.name);
    if (label !== undefined) return label;
  }
  return null;
}

/** True when `shape` is the record of a built-in whose state Node keeps
 * entirely in internal slots (Intl.DateTimeFormat, WeakRef,
 * FinalizationRegistry): no own property of any kind, so Node's deep
 * comparison sees two instances of the class as equal. (Node's text codecs
 * keep their state in own symbol-keyed properties, which it compares.) */
export function isOpaqueBuiltinShape(shape: IrRecordShape): boolean {
  return shape.fields.some((f) => f.internal === true && (f.name === "%dtf" || f.name === "%weakref" || f.name === "%finreg"));
}

/** True when `shape` is a built-in class instance's record
 * (nodeClassLabel), not program data. Node's generic surfaces see the
 * instance, not the record: its state lives in internal slots, so it has
 * no own keys, and JSON text, inspection and String() print the class's
 * own form ("{}", "TextDecoder { ... }", "WeakRef {}", "[object
 * TextEncoder]"). Those consumers, and every key walk (Object.keys and
 * friends, for-in, hasOwn, `in`, Object.assign, structuredClone), refuse
 * such shapes by name rather than show the hidden slot. */
export function isNodeClassShape(shape: IrRecordShape): boolean {
  return nodeClassLabel(shape) !== null;
}

/** `field` with only its identity flags kept ({name, type, optional?,
 * internal?}) — what a shape DERIVED from another (a narrowing, a
 * rest, Partial) interns per field, so an internal slot stays internal. */
export function shapeFieldCopy(
  f: { name: string; type: IrType; optional?: true; internal?: true },
  type: IrType = f.type,
  optional: boolean = f.optional === true,
): { name: string; type: IrType; optional?: true; internal?: true } {
  return { name: f.name, type, ...(optional ? { optional: true as const } : {}), ...(f.internal === true ? { internal: true as const } : {}) };
}

/** True when `fieldName` is a RESERVED slot of `shape` — an accessor
 * closure slot or a compiler-internal data slot (isInternalField) — and
 * so not a plain own data property. A declared `"%x"` is not reserved. */
export function isReservedField(shape: IrRecordShape, fieldName: string): boolean {
  return accessorSlotProp(fieldName) !== null || isInternalField(shape, fieldName);
}

/** True when the shape carries at least one reserved slot (see
 * isReservedField) — the predicate behind the fences that must not treat
 * a slot as program-visible storage. */
export function shapeHasReservedFields(shape: IrRecordShape): boolean {
  return shape.fields.some((f) => isReservedField(shape, f.name));
}

/** An integer-index key ("0", "17"): JS orders those ascending ahead of
 * every other own key, whenever each was created. */
export function isArrayIndexKey(name: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(name) && Number(name) < 4294967295;
}

/** GH #132: a record shape's own-key fields as the ORDER slot numbers
 * them (IR recordOrder): integer-index keys ascending, then the rest in
 * declared order — Node's own-key order for keys created in declared
 * order. Index i of this list is field number i in an order vector. */
export function recordOrderFields(shape: IrRecordShape): IrRecordShape["fields"] {
  const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
  const visible = order
    .filter((n) => !isReservedField(shape, n))
    .map((n) => shape.fields.find((f) => f.name === n))
    .filter((f): f is IrRecordShape["fields"][number] => f !== undefined);
  const ints = visible.filter((f) => isArrayIndexKey(f.name)).sort((a, b) => Number(a.name) - Number(b.name));
  return [...ints, ...visible.filter((f) => !isArrayIndexKey(f.name))];
}

/** True when the shape carries at least one accessor slot (see
 * accessorSlotProp) — the predicate behind every enumeration-surface
 * fence. */
export function shapeHasAccessorSlots(shape: IrRecordShape): boolean {
  return shape.fields.some((f) => accessorSlotProp(f.name) !== null);
}

/** The reserved internal slot holding an iterable RECORD's
 * `[Symbol.iterator]()` method (frontend/types/iterator-slot.ts): a
 * zero-parameter closure answering the generator the protocol drives. */
export const ITERATOR_SLOT = "%sym:iterator";

/** The iterator slot's closure type when `shape` is an iterable record,
 * else null. */
export function iteratorSlotOf(shape: IrRecordShape): (IrType & { kind: "func" }) | null {
  const f = shape.fields.find((x) => x.name === ITERATOR_SLOT && x.internal === true);
  return f !== undefined && f.type.kind === "func" ? (f.type as IrType & { kind: "func" }) : null;
}

/** True when the shape carries a `[Symbol.iterator]` method: an own
 * SYMBOL-keyed property in Node, which the surfaces that list or copy
 * symbol keys (inspection, deep equality, structured clone, width views)
 * would see — they fence by name. */
export function shapeHasIteratorSlot(shape: IrRecordShape): boolean {
  return iteratorSlotOf(shape) !== null;
}

/** The class's name in V8's messages about an instance (`#<C>`), "" when
 * it has none. */
export const messageClassName = (def: IrClassDef): string => def.placeName ?? def.jsName ?? "";

/** V8's text for an instance of a class with this name. */
export const messageText = (name: string): string => (name === "" ? "[object Object]" : `#<${name}>`);
