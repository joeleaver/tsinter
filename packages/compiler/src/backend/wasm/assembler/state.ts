/* The types of the Assembler's own state: per-function state, record
 * representations, the allSettled plan, a dyn walker under construction
 * and the Function-eval thunk's scratch. */
import type { OrderAsk } from "../../../frontend/lowering/record-order/held.js";
import type { IrExpr, IrLocal, IrRecordShape, IrType } from "../../../ir/nodes.js";
import type { MapInfo } from "../maps.js";
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import type { WExpr, WFunction } from "../smb/wir.js";
import type { Range } from "../i32.js";
import { FRAME_SHAPE_PREFIX } from "./consts/layout.js";
import type { TupleElems } from "./record/fields.js";
import type { TupleOpenLayout } from "./record/tuple-open.js";

/** A resolution value cast from an `any` into a typed slot (board #234):
 * the checked-dynamic `dynCheck` or the island's `jsExit`. */
export type TypedDynResolution = Extract<IrExpr, { kind: "dynCheck" | "jsExit" }>;

/** Is `e` a resolution value this tier must offer to adoption first: a
 * checked cast of a dyn value to a typed slot the walkers can build
 * (`dynCheck`), or the island's validated exit of an `any` (`jsExit`,
 * jsval ≡ dyn on this tier) — a `// @dynamic` module's `x: any`. */
export function isTypedDynResolution(e: WExpr | null): e is TypedDynResolution {
  if (e === null) return false;
  const t = e.type;
  if (e.kind === "jsExit") {
    if (e.value.type.kind !== "jsval") return false;
    return (
      t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "record" ||
      t.kind === "bytes" || t.kind === "union" || t.kind === "array"
    );
  }
  if (e.kind !== "dynCheck" || e.value.type.kind !== "dyn") return false;
  return (
    t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "record" ||
    t.kind === "array" || t.kind === "union" || t.kind === "func" || t.kind === "bytes" ||
    (t.kind === "object" && t.className === "%Error")
  );
}

/* ── per-function state ────────────────────────────────────────────────── */

export interface FnState {
  fn: WFunction;
  code: Code;
  /** Perf unit P1: the unboxed f64 locals held in i32 slots (i32.ts),
   * with their proven ranges. */
  i32Locals: Map<string, Range>;
  /** IR local id → wasm local index (params first, then the rest in
   * locals[] order — wasm's required layout). */
  localIndex: Map<string, number>;
  /** IR local id → its IrLocal entry, for the boxed/tdz use-site gates. */
  localById: Map<string, IrLocal>;
  /** Non-param locals' wasm types, extended by scratch allocation. */
  localsOut: ValType[];
  /** Strings unit S1: an unboxed string param/local's FLAT SHADOW — a
   * `(ref null $chars)` slot caching the flat form of the value the
   * binding holds. Every write goes through bindingSet, which keeps it
   * in step. A hot loop over a string binding flattens once, not per
   * access (measured: a per-read cast cost a charCodeAt lexer ~18%). */
  flatShadow: Map<string, number>;
  /** The shadowed bindings with a code-unit read (flatReadIds): their
   * shadow is FILLED at every write (params also on entry) and read with
   * no test. The others are LAZY: a write clears the shadow and a flat
   * read tests it — so `const r = a + b; return r` never flattens. */
  eagerFlat: Set<string>;
  /** Strings unit S3: a WINDOW SHADOW for an unboxed string local/param
   * whose code-unit reads are all window readers (slices.ts — charCodeAt,
   * slice, indexOf, a regex subject...; windowReadIds) — three slots
   * holding the value's window (base, off, len), filled in O(1) at every
   * write (bindingSet) and on entry, so those reads pay no shape test and
   * a view is never copied. */
  winShadow: Map<string, { b: number; off: number; len: number }>;
  /** Scratch locals, pooled per type so heavy functions don't grow a
   * local per use site. */
  scratchFree: Map<string, number[]>;
  /** Structured-control nesting: every OPEN block/loop/if inside the body
   * is one label, so a br's relative immediate is (depth - 1 - targetPos).
   * All structured instructions must go through the open/close helpers or
   * this count (and every enclosed br) silently skews. */
  depth: number;
  /** Enclosing break/continue targets, innermost last. Positions are the
   * `depth` at which the target's label was opened. `continuePos` is null
   * for the targets `continue` skips (switch, labeled blocks). */
  control: { kind: "loop" | "switch" | "block"; labels: string[]; breakPos: number; continuePos: number | null }[];
  /** Active optional chains: chain id → the local holding the narrowed
   * receiver, read by chainRecv inside the chain's body. */
  chainBinds: Map<string, number>;
  /** Enclosing exception handlers, innermost last: the block position an
   * unwind branches to (a catch block, or a finally's exception entry).
   * Empty ⇒ the unwind returns a dummy out of the function. */
  tryStack: number[];
  /** Enclosing finally regions' PENDING-RETURN entries, innermost last: a
   * `return` inside try/catch parks its value in pretLocal and branches
   * to the innermost entry instead of returning (emit-stmts.ts's
   * finallyStack, ported). `used` gates the third finally copy — an
   * entry nothing branched to emits `unreachable` in its place. */
  finallyStack: { pos: number; used: boolean }[];
  /** The parked return value's local (lazily allocated; null until a
   * return actually crosses a finally, and never for void returns). */
  pretLocal: number | null;
  /** THE CURRENT FUNCTION's own TOP-LEVEL statement index (design-regex-
   * v6-errata-1.txt item 3 — THE CONSTANT-FOLDER's varRef ordering
   * condition). Set ONLY around the single top-level `walkBody(fn.body)`
   * call (not the generic walkBody helper itself, which nested block/
   * loop/if bodies also call — updating it there would corrupt the
   * count with nested-statement positions). -1 before the top-level walk
   * starts; foldRegexArg's own ordering check reads this to compare the
   * regex.new SITE's own enclosing top-level statement against a
   * candidate global's single-assign statement index, BOTH inside the
   * SAME "%init." module-init function — never meaningful, and never
   * read, outside one. */
  topStmtIndex: number;
  /** Inside a statement emitted under one closed test (record/
   * tuple-regions.ts): the locals known to hold a closed tuple → the slot
   * to read it from, empty in the copy that knows nothing. Null outside. */
  closedTuples: Map<string, number> | null;
}

/** A resolved record shape's wasm representation: `struct`, the slots of
 * its declared fields, plus `overflow` — the shape's embedded
 * string-keyed overflow map (maps.ts's "ONE compact-dict backs all three
 * surfaces" thesis: the overflow store IS a `Map<string, indexValue>`,
 * non-null exactly when the IR shape carries `indexValue` — a
 * PURE/declared-only shape has `overflow: null` and its struct has no
 * trailing field). The overflow field, when present, is field index
 * `fields.size` (right after every declared field) — never hardcoded at
 * call sites, always read off this record.
 *
 * A TUPLE's element slots are not part of it: they live only in
 * `TupleElems` (record/fields.ts), the one accessor for a tuple's fields.
 * Narrow on `tuple` to reach a plain record's `fieldIndex`. */
export type RecordInfo = PlainRecordInfo | TupleRecordInfo;

interface RecordInfoCommon {
  /** The struct type. A tuple keeps it for its ref type, casts and its
   * header slots (idh, level, extras); its ELEMENT slots go through
   * `elems` only, never `structGet(struct, n)`. */
  struct: number;
  /** Object keys (docs/design/object-keys.md): the identity-hash slot,
   * the struct's last field, in a module with identity-keyed containers
   * (Assembler.recordIdhSlot); null otherwise. */
  idh: number | null;
  /** SEMANTICS.md S156: the integrity level slot, the struct's last field,
   * on a live shape (Assembler.recordLevelSlot); null otherwise. */
  level: number | null;
}

export interface PlainRecordInfo extends RecordInfoCommon {
  tuple: false;
  fieldIndex: Map<string, number>;
  overflow: MapInfo | null;
  /** GH #132: the own-key ORDER slot (IR recordOrder / recordOrderSet) —
   * a nullable string[] past the fields (and the overflow), present on
   * the shapes recordOrderSlot names; null otherwise. */
  order: OrderSlot | null;
}

/** A tuple never has an overflow map or an order slot (IrRecordShape's
 * `tuple` and recordOrderSlot). */
export interface TupleRecordInfo extends RecordInfoCommon {
  tuple: true;
  /** The layout of a tuple that meets its array type (record/tuple-open.ts);
   * null for every other tuple. `struct` is then what its slots hold, and
   * the header slots are the vector's own. */
  open: TupleOpenLayout | null;
  elems: TupleElems;
  overflow: null;
  order: null;
}

/** GH #132: the shapes whose records carry an own-key order slot — a
 * plain declared record with an optional field (only an optional field can
 * gain its key late or hold an explicit undefined). Its index: past the
 * fields and the overflow. */
export function recordOrderSlot(shape: IrRecordShape): OrderSlot | null {
  const at = orderSlotIndex(shape);
  return at === null ? null : new OrderSlot(at);
}

/** Why the record whose order slot some code asks is there: a slot typed as
 * a record can hold undefined (null), and asking that traps (SEMANTICS.md
 * S091 (b), S119). An IR node: the lowering proves it of each one's record
 * (record-order/held.ts), for the nodes it lists. Emitter code: it tested the
 * reference for null before, or has just made the record. */
export type RecordThere = OrderAsk | "null tested before" | "just made";

/** The place of a record's order slots. Its number is given only to code
 * that says why the record is there. */
export class OrderSlot {
  readonly #at: number;
  constructor(at: number) {
    this.#at = at;
  }
  /** The slot of the order vector, or with `hi` of the high-water mark. */
  of(_there: RecordThere, hi = false): number {
    return this.#at + (hi ? 1 : 0);
  }
}

function orderSlotIndex(shape: IrRecordShape): number | null {
  if (shape.tuple === true || shape.id.startsWith(FRAME_SHAPE_PREFIX)) return null;
  // GH #227: a hybrid with declared fields — any of its keys can be created
  // out of declared-then-added order (a literal, a capture, a late field).
  // Its slots come past the fields and the overflow.
  if (shape.indexValue !== undefined) return shape.fields.some((f) => f.internal !== true) ? shape.fields.length + 1 : null;
  // GH #235: a literal-key mapped shape (`Record<"a" | "b", V>`) — a
  // literal may spell its keys in any order.
  if (shape.literalKeys !== true && !shape.fields.some((f) => f.optional === true && f.internal !== true)) return null;
  return shape.fields.length; // the order vector; the high-water mark at +1
}

/** The emitter's per-thunk scratch: `w` is the synthetic thunk's own
 * walker (locals allocated via `wlocal` as the pattern walk discovers
 * it needs them), `extraLocals`/`tempLocals` are the dyn-typed locals
 * already holding each `__dN`/`__N` value, indexed by N. */
export interface FnEvalCtx {
  w: WalkerCtx;
  extraLocals: number[];
  tempLocals: number[];
}

/** Promise.allSettled's per-call plan: the result union's two record arms
 * (null for a result the program never reads). */
export interface SettledPlan {
  key: string;
  recs: {
    fTag: number; rTag: number; fArm: number; rArm: number; valueT: IrType;
    fStruct: number; fStatus: number; fValue: number;
    rStruct: number; rStatus: number; rReason: number;
  } | null;
}

/** One dyn walker body under construction — see `newWalker`. */
export interface WalkerCtx {
  c: Code;
  locals: ValType[];
  /** The function's parameter count: local slots start here. */
  base: number;
}
