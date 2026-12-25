/* Tagged unions over WasmGC: ONE shared open base struct { tag: i32 }
 * every payload-carrying arm subtypes with { tag, payload } — the GC-native
 * translation of the C runtime's generic ScrUnion (rc + tag + one 8-byte
 * slot). The base is shared across ALL unions deliberately: a union VALUE
 * is (ref null $base) everywhere (locals, fields, array elements — one
 * vector type serves every union-element array), the tag reads off the
 * base, and only payload access casts down to the per-(union, arm)
 * subtype. C's three stored RC/trace function pointers vanish — the GC
 * traces payloads itself.
 *
 * IR names an arm by its index in the union's CANONICAL (typeKey-sorted)
 * arm list (IrUnionDef's contract). A box carries that index as its tag,
 * with ONE exception: undefined is UNDEF_UNION_TAG in EVERY union, whether
 * or not the union has an undefined arm (SEMANTICS.md S119). A missing
 * array element of a `(A | B)[]` is such a box, and it moves into an
 * `A | B | undefined` (Map.get's answer, a binding, an argument…) without a
 * conversion and reads there as that union's undefined. So never compare a
 * box's tag with an arm index, or build a unit box from one, when the arm
 * may be undefined: `boxTag` gives the tag, `undefGlobal` the instance.
 *
 * Unit arms (undefined/null) carry NO payload: every wrap yields THE
 * interned immortal instance for the tag (a constant-initialized global
 * of the bare base type — payload-less instances are fully determined by
 * their tag, so the intern is per TAG, not per union). Unions are
 * immutable once constructed; both struct fields are const.
 *
 * The dispatch helpers (ToBoolean / strict-and-SameValue equality /
 * ToString) intern per union, mirroring the C backend's sc_ut_/sc_ue_/
 * sc_us_ family: a switch over the tag with one arm-kind-appropriate
 * answer per case and a trap default (a corrupted tag is loud, never
 * silent). The EMITTER resolves each arm's representation before asking
 * for a helper — arms whose payload a helper never reads (ref arms under
 * ToBoolean: objects are always truthy) need no representation at all,
 * so `MyClass | undefined` still truth-tests in-tier while its wrap
 * refuses; refusals for arms a helper genuinely must read stay at the
 * emitter where the census lives. */
import { Code } from "./code.js";
import { UNDEF_UNION_TAG } from "./undef.js";
import { emitFlat } from "./stringsb/flat.js";
import { isUnitType, UNDEFINED_T, type IrType } from "../../ir/nodes.js";
import { F64, I32, type FieldType, ModuleBuilder, type ValType } from "./module.js";

/** One arm as a helper needs it: the KIND decides the dispatch answer,
 * `struct` is the payload subtype when (and only when) that helper reads
 * the payload. */
export interface UnionArmRep {
  kind: "undefined" | "null" | "f64" | "bool" | "string" | "bytes" | "bigint" | "ref";
  struct: number | null;
  /** eq, a function arm: the `(eqref) → eqref` that answers the function
   * under an adapter (universalUnwrapFn). */
  fnIdent?: number;
}

export interface UnionDeps {
  /** %w.strEq's index (string-arm equality). */
  strEq: () => number;
  /** %w.f64ToStr's index (f64-arm ToString). */
  f64ToStr: () => number;
  /** %w.bytes.toStr:utf8's index (bytes-arm ToString — the SAME
   * unconditional utf8 decode C's sc_us_N gives a bytes union arm,
   * Buffer or plain typed array alike; see toStr's own doc). */
  bytesToStrUtf8: () => number;
  /** The string valtype (helpers returning strings). */
  strRef: () => ValType;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** BigInt arms (bigint.ts): ToBoolean, `===` by value, decimal ToString. */
  bigTruthy: () => number;
  bigEq: () => number;
  bigToStr: () => number;
}

/** The tag a box holding arm `i` of `arms` carries: the arm's index, except
 * undefined, which is UNDEF_UNION_TAG in every union (this file's header). */
export function boxTag(arms: readonly IrType[], i: number): number {
  return arms[i]?.kind === "undefinedT" ? UNDEF_UNION_TAG : i;
}

/** How a value held under one arm of a union is one of another arm
 * (UnionBuilder.share). Both work on the payload in local `val`; `i32` is a
 * scratch local. */
export interface ArmShare {
  tag: number;
  struct: number;
  payload: ValType;
  /** Leaves whether the payload, which is not null, is a value of the other
   * arm; null where it always is. */
  fits: ((c: Code, val: number, i32: number) => void) | null;
  /** Leaves the payload as the other arm's. */
  as: (c: Code, val: number) => void;
}

const TAG = 0; // struct field indices
const PAYLOAD = 1;

const isUndefArm = (arm: { kind: string }): boolean => arm.kind === "undefined" || arm.kind === "undefinedT";

export class UnionBuilder {
  private baseType: number | null = null;
  private readonly unitGlobals = new Map<number, number>();
  private readonly fns = new Map<string, number>();

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly deps: UnionDeps,
  ) {}

  /** The shared open base — { tag: i32 } — every arm subtype extends. */
  base(): number {
    this.baseType ??= this.mb.openStructType("union:base", [{ storage: I32, mutable: false }]);
    return this.baseType;
  }

  baseRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.base() };
  }

  /** The undefined of every union: one immortal instance. */
  undefGlobal(): number {
    return this.unitInstance(UNDEF_UNION_TAG);
  }

  /** The immortal instance for `arms`' unit arm number `i`: with
   * `undefGlobal`, the only way to make a unit box, so no box of undefined
   * can carry an arm's number. */
  unitGlobal(arms: readonly IrType[], i: number): number {
    const kind = arms[i]?.kind;
    if (kind !== "undefinedT" && kind !== "nullT") throw new Error(`unitGlobal: arm ${i} is ${kind ?? "missing"}, not a unit`);
    return this.unitInstance(boxTag(arms, i));
  }

  /** The immortal payload-less instance for a unit box's tag: an immutable
   * global, constant-initialized (i32.const tag; struct.new base). */
  private unitInstance(tag: number): number {
    const existing = this.unitGlobals.get(tag);
    if (existing !== undefined) return existing;
    const base = this.base();
    const index = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: base }, false, (w) => {
      w.u8(0x41); // i32.const tag
      w.sleb(tag);
      w.u8(0xfb); // struct.new base
      w.uleb(0x00);
      w.uleb(base);
    });
    this.unitGlobals.set(tag, index);
    return index;
  }

  /** The payload-carrying subtype for one (union, arm): { tag, payload },
   * keyed by meaning — two unions' arms never intern the SAME type-section
   * ENTRY even when their layouts agree (ModuleBuilder's own `typeIndex`
   * cache — not this builder's, `armStruct` only calls into it — is keyed
   * by the literal `union:<unionId>:<tag>` string via `subStructType`, so
   * two different keys always get two different declarations). That is
   * NOT the same claim as "a cast can only succeed on the arm it names":
   * it cannot be, because WasmGC struct types canonicalize STRUCTURALLY
   * at the engine level (isorecursive equivalence, GC MVP) — but ONLY
   * PER RECURSION GROUP: two entries with identical shape are ONE runtime
   * type when EACH is its own singleton group (module.ts's own rule: a
   * plain entry with no explicit `rec` is its own singleton), which is
   * what every `armStruct` call produces TODAY — it is never invoked
   * while a `beginRecGroup`/`endRecGroup` span is open (the only span in
   * this codebase, `resolveRecGroup`'s record/class SCC resolution,
   * calls `mapTypeSoft` for field types, never `unionWrap`/`armStruct` —
   * confirmed by reading that span's body). Two structs that were each
   * declared as a singleton with identical field layout and supertype ARE
   * the same runtime type regardless of which entry declared them, so a
   * `ref.cast` against one CAN succeed on a value built under the other
   * whenever their payload types agree (confirmed: emitter.ts's map
   * `get` case relies on exactly this to reuse a stored union value
   * across two distinct `unionId`s — see its doc for the measurement).
   * An arm struct interned INSIDE an open span would compare as a member
   * of its whole multi-entry group instead, and the reuse would very
   * likely break — this equivalence is conditional on staying a
   * singleton, not a blanket "any two structurally-identical structs
   * unify" rule. Never rely on a cast FAILING to distinguish two arms
   * this way; only the TAG value (read off the shared base, never
   * cast-dependent) does that safely. */
  armStruct(unionId: string, tag: number, payload: ValType): number {
    const fields: FieldType[] = [
      { storage: I32, mutable: false },
      { storage: payload, mutable: false },
    ];
    return this.mb.subStructType(`union:${unionId}:${tag}`, fields, this.base());
  }

  private cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** `%w.u.box:<key>:<tag>`: (payload) -> box. A plain slot holding its own
   * undefined boxes as the unions' undefined, never as an arm holding it
   * (S119); `isUndef` tests the payload on the stack, null where the arm's
   * slot has no undefined of its own. */
  boxFn(key: string, tag: number, struct: number, payload: ValType, isUndef: ((c: Code) => void) | null, refine: number | null): number {
    return this.cached(`box:${key}:${tag}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([payload], [this.baseRef()]), `%w.u.box:${key}:${tag}`);
      const c = new Code();
      if (isUndef !== null) {
        c.localGet(0);
        isUndef(c);
        c.ifVoid();
        c.globalGet(this.undefGlobal());
        c.return_();
        c.end();
      }
      c.i32Const(tag);
      c.localGet(0);
      c.structNew(struct);
      if (refine !== null) c.call(refine);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }

  /** `%w.u.share:<id>:<tag>`: (box) -> box. A box under one of `from`, the
   * arms that can hold one object with arm `tag` (ir/tuple-pairs.ts
   * sharedArms), boxed under `tag` where its value is one of that arm's; the
   * same object, and any other box unchanged. */
  share(unionId: string, tag: number, struct: number, from: readonly ArmShare[]): number {
    return this.cached(`share:${unionId}:${tag}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.baseRef()], [this.baseRef()]), `%w.u.share:${unionId}:${tag}`);
      const c = new Code();
      const I = 1;
      from.forEach((arm, k) => {
        const val = I + 1 + k;
        c.localGet(0);
        c.structGet(this.base(), TAG);
        c.i32Const(arm.tag);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.refCast(arm.struct);
        c.structGet(arm.struct, PAYLOAD);
        c.localTee(val);
        c.refIsNull();
        c.i32Eqz();
        if (arm.fits !== null) {
          c.ifResult(I32);
          arm.fits(c, val, I);
          c.else_();
          c.i32Const(0);
          c.end();
        }
        c.ifVoid();
        c.i32Const(tag);
        arm.as(c, val);
        c.structNew(struct);
        c.return_();
        c.end();
        c.end();
      });
      c.localGet(0);
      this.mb.setBody(idx, [I32, ...from.map((arm) => arm.payload)], c.bytes());
      return idx;
    });
  }

  /** Emits the per-arm dispatch skeleton shared by every helper: tag into
   * a local, one `if (tag == i) { ...; return }` per arm, and the
   * corrupted-tag trap after the last (C's scr_trap default). Generic
   * over what per-arm DATA the caller carries (`UnionArmRep` for
   * truthy/eq/toStr, a raw `IrType` for `retag` — this method never
   * inspects `rep` itself, only threads it through to `arm`, so widening
   * it past `UnionArmRep` is a pure type-level change, no behavior
   * differs for the three existing callers). */
  private dispatch<T extends { kind: string }>(c: Code, tagLocal: number, arms: readonly T[], arm: (rep: T, i: number) => void, onUndef: () => void): void {
    c.localGet(0);
    c.structGet(this.base(), TAG);
    c.localSet(tagLocal);
    arms.forEach((rep, i) => {
      if (isUndefArm(rep)) return; // onUndef's, below
      c.localGet(tagLocal);
      c.i32Const(i);
      c.i32Eq();
      c.ifVoid();
      arm(rep, i);
      c.return_();
      c.end();
    });
    // undefined, which a union holds with or without an arm for it (S119).
    c.localGet(tagLocal);
    c.i32Const(UNDEF_UNION_TAG);
    c.i32Eq();
    c.ifVoid();
    onUndef();
    c.return_();
    c.end();
    c.unreachable();
  }

  /** Pushes param `p`'s payload for arm `rep` (cast + read). A string
   * arm holds a string VALUE; every helper here reads its code units, so
   * it arrives flattened (strings.ts emitFlat). */
  private payload(c: Code, rep: UnionArmRep, p: number): void {
    if (rep.struct === null) throw new Error("payload read on an arm resolved without a struct");
    c.localGet(p);
    c.refCast(rep.struct);
    c.structGet(rep.struct, PAYLOAD);
    if (rep.kind === "string") emitFlat(c, (this.deps.strRef() as { typeIndex: number }).typeIndex);
  }

  /** %w.u.truthy:<id> — JS ToBoolean of the ARM value: unit arms false,
   * f64 false iff 0/-0/NaN, "" false, bool itself, every object arm true. */
  truthy(unionId: string, arms: UnionArmRep[]): number {
    return this.cached(`truthy:${unionId}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.baseRef()], [I32]), `%w.u.truthy:${unionId}`);
      const c = new Code();
      const TAGL = 1;
      const X = 2;
      this.dispatch(c, TAGL, arms, (rep) => {
        switch (rep.kind) {
          case "undefined":
          case "null":
            c.i32Const(0);
            return;
          case "f64":
            // (x != 0) & (x == x) — false for 0, -0, NaN.
            this.payload(c, rep, 0);
            c.localSet(X);
            c.localGet(X);
            c.f64Const(0);
            c.f64Ne();
            c.localGet(X);
            c.localGet(X);
            c.f64Eq();
            c.i32And();
            return;
          case "bool":
            this.payload(c, rep, 0);
            return;
          case "string":
            this.payload(c, rep, 0);
            c.arrayLen();
            c.i32Const(0);
            c.i32Ne();
            return;
          case "bigint":
            this.payload(c, rep, 0);
            c.call(this.deps.bigTruthy());
            return;
          case "ref":
            c.i32Const(1);
            return;
        }
      }, () => c.i32Const(0));
      this.mb.setBody(idx, [I32, F64], c.bytes());
      return idx;
    });
  }

  /** %w.u.eq:<id> (and the eqsv SameValue variant) — JS-exact strict
   * equality of the ARM values: differing tags never equal, except the pairs
   * of `shared` (arms that can hold one object, ir/tuple-pairs.ts), which
   * compare by POINTER identity. Unit arms of one tag are equal, f64 by `==`
   * (SameValue: NaN equals NaN, +0 differs from -0), strings by content,
   * bools by value, ref arms by POINTER identity (a function arm: of the
   * function under its adapters). `negated` stays at the call site. */
  eq(unionId: string, arms: UnionArmRep[], sameValue: boolean, shared: readonly (readonly [number, number])[]): number {
    return this.cached(`${sameValue ? "eqsv" : "eq"}:${unionId}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.baseRef(), this.baseRef()], [I32]),
        `%w.u.${sameValue ? "eqsv" : "eq"}:${unionId}`,
      );
      const c = new Code();
      const TAGL = 2;
      const X = 3;
      const Y = 4;
      // Tags first: differing tags are never equal (null !== undefined
      // included) unless two arms can hold one object, and every later case
      // may assume both operands sit on the SAME arm.
      c.localGet(0);
      c.structGet(this.base(), TAG);
      c.localTee(TAGL);
      c.localGet(1);
      c.structGet(this.base(), TAG);
      c.i32Ne();
      c.ifVoid();
      for (const [l, r] of shared.flatMap(([i, j]) => [[i, j], [j, i]] as const)) {
        c.localGet(TAGL);
        c.i32Const(l);
        c.i32Eq();
        c.localGet(1);
        c.structGet(this.base(), TAG);
        c.i32Const(r);
        c.i32Eq();
        c.i32And();
        c.ifVoid();
        this.payload(c, arms[l]!, 0);
        this.payload(c, arms[r]!, 1);
        c.refEq();
        c.return_();
        c.end();
      }
      c.i32Const(0);
      c.return_();
      c.end();
      // Both undefined: equal.
      c.localGet(TAGL);
      c.i32Const(UNDEF_UNION_TAG);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      arms.forEach((rep, i) => {
        if (isUndefArm(rep)) return;
        c.localGet(TAGL);
        c.i32Const(i);
        c.i32Eq();
        c.ifVoid();
        switch (rep.kind) {
          case "undefined":
          case "null":
            c.i32Const(1);
            break;
          case "f64":
            if (sameValue) {
              // (both NaN) | (identical bits) — NaN payload bits differ,
              // so the NaN clause comes first; bits alone split +0/-0.
              this.payload(c, rep, 0);
              c.localSet(X);
              this.payload(c, rep, 1);
              c.localSet(Y);
              c.localGet(X);
              c.localGet(X);
              c.f64Ne();
              c.localGet(Y);
              c.localGet(Y);
              c.f64Ne();
              c.i32And();
              c.localGet(X);
              c.i64ReinterpretF64();
              c.localGet(Y);
              c.i64ReinterpretF64();
              c.i64Eq();
              c.i32Or();
            } else {
              this.payload(c, rep, 0);
              this.payload(c, rep, 1);
              c.f64Eq();
            }
            break;
          case "bool":
            this.payload(c, rep, 0);
            this.payload(c, rep, 1);
            c.i32Eq();
            break;
          case "string":
            this.payload(c, rep, 0);
            this.payload(c, rep, 1);
            c.call(this.deps.strEq());
            break;
          case "bigint":
            // by value (SameValue and === agree on bigints)
            this.payload(c, rep, 0);
            this.payload(c, rep, 1);
            c.call(this.deps.bigEq());
            break;
          case "ref":
            this.payload(c, rep, 0);
            if (rep.fnIdent !== undefined) c.call(rep.fnIdent);
            this.payload(c, rep, 1);
            if (rep.fnIdent !== undefined) c.call(rep.fnIdent);
            c.refEq();
            break;
        }
        c.return_();
        c.end();
      });
      c.unreachable();
      this.mb.setBody(idx, [I32, F64, F64], c.bytes());
      return idx;
    });
  }

  /** %w.u.toStr:<id> — the ARM value's ToString. The frontend fences
   * union-operand string conversion to unit/string/f64/bool/bytes<u8>
   * arms, so plain `ref` never arrives here. A bytes arm always takes the
   * unconditional utf8 decode (`scr_bytes_to_str`'s own stance, ported
   * unchanged): this layer has never carried a Buffer-vs-plain-typed-
   * array distinction on ANY backend, u8-elem bytes reaching a union
   * ToString decode the same way whether their runtime origin was a
   * Buffer or a bare Uint8Array. */
  toStr(unionId: string, arms: UnionArmRep[]): number {
    return this.cached(`toStr:${unionId}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.baseRef()], [this.deps.strRef()]),
        `%w.u.toStr:${unionId}`,
      );
      const c = new Code();
      const TAGL = 1;
      this.dispatch(c, TAGL, arms, (rep) => {
        switch (rep.kind) {
          case "undefined":
            this.deps.lit(c, "undefined");
            return;
          case "null":
            this.deps.lit(c, "null");
            return;
          case "string":
            this.payload(c, rep, 0);
            return;
          case "f64":
            this.payload(c, rep, 0);
            c.call(this.deps.f64ToStr());
            return;
          case "bool":
            this.payload(c, rep, 0);
            c.ifResult(this.deps.strRef());
            this.deps.lit(c, "true");
            c.else_();
            this.deps.lit(c, "false");
            c.end();
            return;
          case "bytes":
            this.payload(c, rep, 0);
            c.call(this.deps.bytesToStrUtf8());
            return;
          case "bigint":
            this.payload(c, rep, 0);
            c.call(this.deps.bigToStr());
            return;
          case "ref":
            throw new Error("ToString over a ref union arm (frontend fence breached)");
        }
      }, () => this.deps.lit(c, "undefined"));
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.u.toStrJoin:<id> — the array `.join()` per-arm ToString over a
   * union element (INC-27 U2, arrIntrinsic:join:ref-elem): SAME dispatch
   * as toStr's f64/bool/string arms, but the unit arms answer "" instead
   * of "null"/"undefined" — JS's Array.prototype.join convention (a
   * hole/null/undefined element joins as empty), which is NOT toStr's
   * direct-ToString convention. The front end's own join element fence
   * for this site never lets a bytes or object arm reach here, so those
   * two kinds throw defensively rather than being given a (dead) arm. */
  toStrForJoin(unionId: string, arms: UnionArmRep[]): number {
    return this.cached(`toStrJoin:${unionId}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.baseRef()], [this.deps.strRef()]),
        `%w.u.toStrJoin:${unionId}`,
      );
      const c = new Code();
      const TAGL = 1;
      this.dispatch(c, TAGL, arms, (rep) => {
        switch (rep.kind) {
          case "undefined":
          case "null":
            this.deps.lit(c, "");
            return;
          case "string":
            this.payload(c, rep, 0);
            return;
          case "f64":
            this.payload(c, rep, 0);
            c.call(this.deps.f64ToStr());
            return;
          case "bool":
            this.payload(c, rep, 0);
            c.ifResult(this.deps.strRef());
            this.deps.lit(c, "true");
            c.else_();
            this.deps.lit(c, "false");
            c.end();
            return;
          case "bigint":
            this.payload(c, rep, 0);
            c.call(this.deps.bigToStr());
            return;
          case "bytes":
          case "ref":
            throw new Error("join over a bytes/ref union arm (front end's own join element fence breached)");
        }
      }, () => this.deps.lit(c, ""));
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }

  /** %w.u.retag:<fromKey>-><toKey> — re-wrap a value of the FROM union
   * into the TO union: same runtime family (every union shares this ONE
   * base struct), so this is purely a re-TAG, never a value conversion —
   * the payload itself passes through unchanged, only its wrapper's tag
   * (and hence which arm-struct subtype it is) changes. `fromArms` is
   * the FROM union's REAL arm list, in the SAME canonical order it was
   * interned with (a compiled module's `unionDef(id).arms` already is —
   * nothing here re-sorts); `toTag` is the caller's own lookup (typically
   * `typeEquals` against the TO union's arms) from an arm's IrType to its
   * position in the TO union — this method never assumes anything about
   * that mapping beyond "it exists," so a caller whose TO union does not
   * actually cover every FROM arm gets a thrown bug, not a silent
   * mistag. Increment 19's own caller (generators.ts's
   * %gen.suspend/%gen.complete, retagging a yieldT/retT-declared union
   * operand into $gen.out's V) is the first, but nothing here is
   * generator-specific. */
  retag(
    fromKey: string,
    fromArms: readonly IrType[],
    toKey: string,
    toTag: (armType: IrType) => number,
    mapTypeSoft: (t: IrType) => ValType,
    refine: (tTag: number) => number | null,
  ): number {
    if (fromArms.some(isUndefArm) && toTag(UNDEFINED_T) < 0) {
      throw new Error(`retag:${fromKey}->${toKey}: no TO arm for FROM's undefined`);
    }
    return this.cached(`retag:${fromKey}->${toKey}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.baseRef()], [this.baseRef()]),
        `%w.u.retag:${fromKey}->${toKey}`,
      );
      const c = new Code();
      const TAGL = 1;
      this.dispatch(c, TAGL, fromArms, (armType, i) => {
        const tTag = toTag(armType);
        if (tTag < 0) {
          throw new Error(`retag:${fromKey}->${toKey}: no TO arm for FROM arm ${i} (${armType.kind})`);
        }
        if (isUnitType(armType)) {
          // No payload to move — the immortal instance for the TARGET
          // tag IS the whole value, exactly like unionWrap's own unit
          // path (statemachine's %gen.* seam ops never invent a second
          // way to spell "wrap a unit arm").
          c.globalGet(this.unitInstance(tTag));
          return;
        }
        const payload = mapTypeSoft(armType);
        const fromStruct = this.armStruct(fromKey, i, payload);
        const toStruct = this.armStruct(toKey, tTag, payload);
        c.i32Const(tTag);
        c.localGet(0);
        c.refCast(fromStruct);
        c.structGet(fromStruct, PAYLOAD);
        c.structNew(toStruct);
        const refined = refine(tTag);
        if (refined !== null) c.call(refined);
      }, () => c.globalGet(this.undefGlobal()));
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  }
}
