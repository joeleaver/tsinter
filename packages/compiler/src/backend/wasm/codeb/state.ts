/* The module-level settings one emission installs and Code's
 * instructions read: our memory's index (and the engine's), the flat
 * string type refCast refuses, the zero-tail struct types, and library
 * mode's trap hook and canonNaN function. */

/** The memory index of the module's OWN linear memory: 0, except in a
 * module that carries the island engine (ModuleBuilder.
 * reserveEngineMemory), where the engine owns memory 0 and ours is 1. A
 * memarg naming memory 0 keeps the single-memory encoding, so a module
 * without the engine is byte-identical to one built before multi-memory
 * existed here. Set by ModuleBuilder only. */
export let ourMem = 0;

export function setOurMemoryIndex(n: number): void {
  ourMem = n;
}

/** The memory index memory instructions are being built for right now —
 * ModuleBuilder.setBody checks it against its own, so a body built while
 * a DIFFERENT builder's setting was live fails loudly instead of naming
 * the wrong memory. */
export function currentOurMemoryIndex(): number {
  return ourMem;
}

/** The flat string array type (`$chars`) of the module being emitted —
 * set by the Assembler for the length of one emission (like `ourMem`),
 * null otherwise. refCast/refCastNull refuse it: a string value may be a
 * concatenation node (strings unit S2), so the only crossing to `$chars`
 * is strings.ts emitFlat/emitFlatCast (castChars, inside it). */
export let charsType: number | null = null;

export function setCharsType(t: number | null): void {
  charsType = t;
}

export function guardChars(typeIndex: number): void {
  if (charsType !== null && typeIndex === charsType) {
    throw new Error("wasm emitter bug: a raw ref.cast to the flat string type — route it through strings.ts emitFlat/emitFlatCast (a string value may be a concatenation node)");
  }
}

/** The struct types whose LAST fields are i32 slots that start 0, and how
 * many: the identity-hash slot (`idh`; docs/design/object-keys.md) of
 * vectors, records and errT, and the S156 integrity level of a live record
 * or $bytes — and, flagged (addNullTailType), a last `(ref null eq)`
 * slot that starts null. Every `struct.new` of one pushes the zeros here,
 * so no allocation site spells them. Set per emission, like `charsType`. */
export let zeroTail: Map<number, number> = new Map();

export function resetZeroTailTypes(): void {
  zeroTail = new Map();
}

/** Installs `s`, answering the map it replaces (a nested module build —
 * regex-engine-module.ts — runs with its own, empty). */
export function swapZeroTailTypes(s: Map<number, number>): Map<number, number> {
  const old = zeroTail;
  zeroTail = s;
  return old;
}

/** The zeroTail flag of a type whose very last field, past its zero i32
 * slots, is a nullable `eq` ref that starts null: an array-extending
 * interface's extras table (assembler/extras/extras.ts). */
export const NULL_TAIL = 1 << 16;

/** The zeroTail flag of a type one function makes every struct of
 * (codeb/bytes-struct.ts): Code.structNew and structNewDefault refuse it. */
export const OWN_ALLOCATOR = 1 << 17;

/** Type `t` ends in `count` zero-started i32 slots. */
export function addZeroTailType(t: number, count = 1): void {
  zeroTail.set(t, (zeroTail.get(t) ?? 0) & ~(NULL_TAIL - 1) | count);
}

/** Type `t` ends in one null-started `(ref null eq)` slot, after its zero
 * i32 slots (if any). */
export function addNullTailType(t: number): void {
  zeroTail.set(t, (zeroTail.get(t) ?? 0) | NULL_TAIL);
}

/** Every struct of type `t` is made by its own allocator, through
 * Code.structNewOwn. A subtype declared later is too (module.ts
 * pushSubStruct). */
export function addOwnAllocatorType(t: number): void {
  zeroTail.set(t, (zeroTail.get(t) ?? 0) | OWN_ALLOCATOR);
}

export function isOwnAllocatorType(t: number): boolean {
  return ((zeroTail.get(t) ?? 0) & OWN_ALLOCATOR) !== 0;
}

/** The engine's memory (memory 0 of an engine-carrying module). */
export const ENGINE_MEMORY = 0;

/** Library mode (docs/design/wasm-library-mode.md §2.5): every trap the
 * module emits first calls the failure reporter (`%lib.trap`, which hands
 * the failure's text to the profile's report import and marks the instance
 * stopped). Null outside library mode — the bytes are then unchanged. */
export let trapHook: number | null = null;

export function setTrapHook(funcIndex: number | null): void {
  trapHook = funcIndex;
}

/** Library mode (SEMANTICS.md S146): `%lib.canonNaN(f64) → f64`, called
 * where a float's bits become observable (a typed-array or DataView store,
 * the boundary), so every NaN has the one payload 0x7ff8000000000000 on
 * every engine. Null outside library mode — nothing is emitted. */
export let canonNaNFunc: number | null = null;

export function setCanonNaNFunc(funcIndex: number | null): void {
  canonNaNFunc = funcIndex;
}
