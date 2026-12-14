/* Strings unit S2 — concatenation nodes (V8's ConsString) on the wasm
 * tier.
 *
 * A string VALUE (strings unit S1: typed `(ref null eq)`) is now either a
 * flat `$chars` array or a `$rope` node `{len, l, r}`: `a + b`, `+=` and
 * template literals whose result is 13 code units or longer (V8's
 * ConsString::kMinLength) build a node instead of copying both operands,
 * so an accumulation loop is linear instead of quadratic. Everything that
 * reads code units still takes flat `$chars`: the one crossing, strings.ts
 * emitFlat/emitFlatCast, calls %w.str.flat here, which answers a flat
 * array as itself and flattens a rope. A module with no concatenation at
 * all (emitter.ts hasStrConcat) can hold no node: it keeps S1's plain
 * cast and is byte-identical to a build before this unit.
 *
 *   - Flattening caches IN PLACE, as V8 does (the ConsString becomes
 *     "first = flat, second = empty"): the node's `l` becomes the flat
 *     array and `r` null, so a second read is O(1) and the children are
 *     released to the collector.
 *   - The copy is ITERATIVE with an explicit stack: at each node it walks
 *     into the SHORTER child and pushes the longer one as the
 *     continuation, so the stack never holds more than log2(len) + 1
 *     entries — a 4M-node left-deep (`+=`) or right-deep (prepend) chain
 *     uses one or two. No recursion, so a deep rope cannot overflow the
 *     wasm (or, translated, the C) stack.
 *   - Length is O(1): stored in the node.
 *   - Short-tail merging: appending a short flat piece to a node whose
 *     right child is short and flat rebuilds that tail as one flat array
 *     (≤ 32 units) under a new node instead of stacking a node per piece —
 *     `s += "a"` then allocates one node per step, not a node per unit
 *     on the live heap. The mirror image (a short flat piece PREPENDED to
 *     a node whose left child is short and flat) merges the head the same
 *     way, so `s = x + s` loops stay as compact.
 *   - Flattening a node whose two children are both flat (the
 *     append-then-read step) is two copies with no stack.
 *
 * The node type sits in a two-entry recursive group with a private brand
 * struct, so iso-recursive canonicalisation can never make it the same
 * type as some program struct of the same shape (a `ref.test` against
 * such a struct must not answer yes for a rope).
 *
 * Strings unit S3 adds the third shape beside these two: the `$slice`
 * view {len, base, off} (V8's SlicedString — slices.ts builds and reads
 * them). In a module that can hold views (viewsLive) every shape test
 * here knows it: len answers its stored length, the crossings
 * materialise it (one exact copy, cached by re-pointing the view at it),
 * and the flatten walk copies a view leaf straight from its base. A rope
 * child may be a view; a view's base is always flat.
 *
 * The flatten walk lives in ropesb/flatten.ts, concatenation (flatCat,
 * cat) in ropesb/concat.ts, Ropes's parts; the limits, reference types
 * and field indices in ropesb/layout.ts.
 *
 * Nothing here is observable: strings stay immutable values with the same
 * contents, and identity is not observable for JS primitives. */
import { Code } from "./code.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import {
  EQ_REF,
  ANY_REF,
  LEN,
  SL_LEN,
  SL_BASE,
  SL_OFF,
} from "./ropesb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { ropesFlattenPart } from "./ropesb/flatten.js";
import { ropesConcatPart } from "./ropesb/concat.js";

export class Ropes {
  /** The `$rope` struct: (len i32, l (mut eqref), r (mut eqref)). */
  ropeTypeField: number | null = null;
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly strType: number,
    /** The flat concat helper (%w.concat: two `$chars` → a fresh one). */
    readonly flatConcat: () => number,
    /** Fills the exception cell with RangeError "Invalid string length". */
    readonly tooLong: () => number,
    /** Strings unit S3: the module can hold SLICE views (slices.ts) —
     * every shape test here and in ropesb/ then knows the third shape.
     * Without it the helpers are byte-identical to S2's. */
    readonly viewsLive = false,
  ) {}

  sliceTypeField: number | null = null;

  /** Strings unit S3, V8's SlicedString: the `$slice` struct
   * (len i32, base (mut (ref $chars)), off (mut i32)) — the code units
   * base[off, off + len). Always over a FLAT base (a view of a view is
   * re-pointed at the root, a rope is flattened first: slices.ts), so a
   * reader never chains. `base`/`off` are mutable for one reason: the
   * first flat read MATERIALISES the view (materialise below) and
   * re-points it at its own exact copy, offset 0 — a second read is O(1)
   * and the parent is released to the collector. Declared on first use;
   * its own rec group with a private brand, as the rope's. */
  get sliceType(): number {
    if (!this.viewsLive) throw new Error("wasm emitter bug: a slice view in a module without views (Ropes.viewsLive)");
    this.sliceTypeField ??= this.mb.recGroup2("%w.slice", () => [
      {
        kind: "struct",
        fields: [
          { storage: I32, mutable: false },
          { storage: { kind: "ref", nullable: false, typeIndex: this.strType }, mutable: true },
          { storage: I32, mutable: true },
        ],
      },
      // The brand: never instantiated, it only makes the group unique.
      { kind: "struct", fields: [{ storage: "i16", mutable: false }, { storage: "i8", mutable: false }, { storage: "i16", mutable: false }] },
    ]);
    return this.sliceTypeField;
  }

  /** %w.str.materialise (ref $slice) → (ref $chars) — a view's flat
   * form: the base itself when the view covers all of it (a view already
   * materialised), else an exact copy, cached by re-pointing the view at
   * it (base := copy, off := 0), so the parent is no longer retained. */
  materialise(): number {
    return this.cached("materialise", () => {
      const T = this.sliceType;
      const sliceRef: ValType = { kind: "ref", nullable: false, typeIndex: T };
      const idx = this.mb.declareFunc(this.mb.funcType([sliceRef], [this.strRef(false)]), "%w.str.materialise");
      const V = 0;
      const B = 1; // (ref null $chars)
      const N = 2; // (ref null $chars)
      const c = new Code();
      c.localGet(V);
      c.structGet(T, SL_BASE);
      c.localSet(B);
      c.localGet(V);
      c.structGet(T, SL_OFF);
      c.i32Eqz();
      c.localGet(B);
      c.arrayLen();
      c.localGet(V);
      c.structGet(T, SL_LEN);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(B);
      c.refAsNonNull();
      c.return_();
      c.end();
      c.localGet(V);
      c.structGet(T, SL_LEN);
      c.arrayNewDefault(this.strType);
      c.localSet(N);
      c.localGet(N);
      c.i32Const(0);
      c.localGet(B);
      c.localGet(V);
      c.structGet(T, SL_OFF);
      c.localGet(V);
      c.structGet(T, SL_LEN);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(V);
      c.localGet(N);
      c.refAsNonNull();
      c.structSet(T, SL_BASE);
      c.localGet(V);
      c.i32Const(0);
      c.structSet(T, SL_OFF);
      c.localGet(N);
      c.refAsNonNull();
      this.mb.setBody(idx, [this.strRef(true), this.strRef(true)], c.bytes());
      return idx;
    });
  }

  /** A string NODE in local `x` (not flat) made flat: a slice view
   * materialised, else a rope flattened — the `ref.cast $rope` traps on
   * anything else (null included), as the cast it replaces did. Leaves a
   * `(ref $chars)`. */
  emitNodeFlat(c: Code, x: number): void {
    if (this.viewsLive) {
      c.localGet(x);
      c.refTest(this.sliceType);
      c.ifResult(this.strRef(false));
      c.localGet(x);
      c.refCast(this.sliceType);
      c.call(this.materialise());
      c.else_();
    }
    c.localGet(x);
    c.refCast(this.ropeType);
    c.call(this.flatten());
    if (this.viewsLive) c.end();
  }

  /** The `$rope` struct: (len i32, l (mut eqref), r (mut eqref)) —
   * declared on first use, so a module that never flattens or
   * concatenates a string value is byte-identical to one built before
   * this unit. */
  get ropeType(): number {
    this.ropeTypeField ??= this.mb.recGroup2("%w.rope", () => [
      {
        kind: "struct",
        fields: [
          { storage: I32, mutable: false },
          { storage: EQ_REF, mutable: true },
          { storage: EQ_REF, mutable: true },
        ],
      },
      // The brand: never instantiated, it only makes the group unique.
      { kind: "struct", fields: [{ storage: "i8", mutable: false }, { storage: "i16", mutable: false }, { storage: "i8", mutable: false }] },
    ]);
    return this.ropeTypeField;
  }

  strRef(nullable: boolean): ValType {
    return { kind: "ref", nullable, typeIndex: this.strType };
  }

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** %w.str.len (ref null eq) → i32 — a string value's length, O(1) for
   * both shapes. Null traps (as the array.len it replaces did). */
  len(): number {
    return this.cached("len", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF], [I32]), "%w.str.len");
      const c = new Code();
      c.localGet(0);
      c.refTest(this.strType);
      c.ifResult(I32);
      c.localGet(0);
      c.castChars(this.strType, false);
      c.arrayLen();
      c.else_();
      if (this.viewsLive) {
        c.localGet(0);
        c.refTest(this.ropeType);
        c.ifResult(I32);
      }
      c.localGet(0);
      c.refCast(this.ropeType);
      c.structGet(this.ropeType, LEN);
      if (this.viewsLive) {
        c.else_();
        c.localGet(0);
        c.refCast(this.sliceType);
        c.structGet(this.sliceType, SL_LEN);
        c.end();
      }
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.str.flat (anyref) → (ref null $chars) — emitFlat's crossing: a
   * flat array (or null) answers itself, a rope flattens (cached). */
  flat(): number {
    return this.cached("flat", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([ANY_REF], [this.strRef(true)]), "%w.str.flat");
      const c = new Code();
      c.localGet(0);
      c.refTestNull(this.strType);
      c.ifResult(this.strRef(true));
      c.localGet(0);
      c.castChars(this.strType, true);
      c.else_();
      this.emitNodeFlat(c, 0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** %w.str.flatCast (anyref) → (ref $chars) — emitFlatCast's crossing:
   * flat or flattened, trapping on null (and on anything that is not a
   * string) as the `ref.cast $chars` it replaces did. */
  flatCast(): number {
    return this.cached("flatCast", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([ANY_REF], [this.strRef(false)]), "%w.str.flatCast");
      const c = new Code();
      c.localGet(0);
      c.refTest(this.strType);
      c.ifResult(this.strRef(false));
      c.localGet(0);
      c.castChars(this.strType, false);
      c.else_();
      this.emitNodeFlat(c, 0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }
}

/* Ropes's methods that live in part files (ropesb/, partial-class/install-part.ts). */
installPart(Ropes, ropesFlattenPart);
installPart(Ropes, ropesConcatPart);
