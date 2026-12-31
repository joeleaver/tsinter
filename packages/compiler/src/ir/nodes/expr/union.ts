/* Tagged unions and caught values: the IrExpr members from "unionWrap" to
 * "unionEq". One family of the IrExpr union (../expr.ts), which is the union
 * of its families, each a contiguous run of the members in their original
 * order. Internal: the ir barrel does not re-export this module, so the
 * family's name is not part of the public `ir` namespace. */
import type { CheckedNarrowing } from "../../checked-narrowing.js";
import type { IrType, SrcLoc } from "../types.js";
import type { NarrowingAssertMark, IrExpr } from "../expr.js";

export type IrExprUnion =
  /** Union construction: wrap an arm value into a fresh tagged box (the
   * frontend inserts these wherever a `B` flows into an `A | B` slot).
   * `tag` is the arm's index in the union's canonical arm list; `value` has
   * exactly that arm's type; `type` is the union. Allocates, returns owned
   * (+1); ownership of a refcounted payload MOVES into the union. Unions are
   * immutable once constructed. `given`: the undefined arm over a void
   * call, whose real result the void-results pass puts here instead when
   * it can be a promise or a thenable (exprStmt's `gives`). */
  | { kind: "unionWrap"; unionId: string; tag: number; value: IrExpr; given?: true; type: IrType; loc: SrcLoc }
  /** Runtime test on a catch binding (`value` is a caught-typed varRef,
   * borrowed). The primitive tests ("string"/"number"/"boolean") compare
   * the snapshot's kind tag — exactly what `typeof e === "..."` observes;
   * "instanceof" requires `className` (a hierarchy class) and tests an OBJ
   * payload's vtable preorder against its interval (false for every other
   * payload kind). `negated` flips the result (the `!==` spelling). */
  | {
      kind: "caughtTest";
      value: IrExpr;
      test: "string" | "number" | "boolean" | "instanceof";
      className?: string;
      negated?: boolean;
      type: IrType;
      loc: SrcLoc;
    }
  /** Checker-trusted extraction of a catch binding's payload as `type` —
   * the caught analog of unionNarrow: the frontend emits this only where
   * tsc's control-flow narrowing has already proven the matching test
   * (`e instanceof C` / `typeof e === "string"`), so the read is
   * kind-UNCHECKED at runtime. `type` is f64, bool, string, or a
   * hierarchy-class object; refcounted results come out retained (+1). */
  | { kind: "caughtNarrow"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** CHECKED extraction of a catch binding's payload as a hierarchy-class
   * instance — the caught analog of dynCheck, emitted for `e as C` casts
   * on catch bindings (the `(err as Error).message` idiom): an OBJ payload
   * inside C's preorder interval extracts (+1); every other payload THROWS
   * a catchable TypeError naming the class. Node's `as` is erasure — the
   * checked cast is the documented trust-but-verify stance for dynamic
   * values, extended to exception payloads. `type` is C's object type;
   * may-throw seeds like dynCheck. */
  | { kind: "caughtCheck"; value: IrExpr; className: string; type: IrType; loc: SrcLoc }
  /** A catch binding flowing into an `unknown` slot (`options.onError?.(e)`
   * — the caught snapshot converting to a dyn value, the typed→unknown
   * deep-copy stance extended to exception payloads, SEMANTICS.md 67).
   * Runtime dispatch on the snapshot's kind: string/number/boolean payloads
   * become the exact dyn scalars; an Error-family OBJ payload becomes the
   * dyn's error encoding — an object with the reserved "%error" marker key
   * plus "name"/"message" (and "code" when stamped), so `instanceof Error`
   * (dynTest "error"), the %Error dynCheck extraction, and String() answer
   * like Node; every other payload (records, arrays, closures, unions,
   * non-Error hierarchy objects — type-erased at runtime) becomes an EMPTY
   * dyn object: truthy, typeof "object", fields unreadable — the
   * "[object Object]" approximation, documented. `value` is a caught-typed
   * varRef (borrowed); `type` is dyn; the result is a fresh tree (+1),
   * never aliasing the payload. Never throws. */
  | { kind: "caughtToDyn"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Union payload extraction, tag-UNCHECKED: `value` is union-typed,
   * `type` is arms[tag], and the backend reads the payload assuming the tag
   * — SOUNDNESS RESTS ON tsc's control-flow narrowing (the frontend emits
   * this only where the checker has already narrowed the expression to that
   * arm; see docs/ir.md). Refcounted payloads come out retained (+1). */
  | { kind: "unionNarrow"; unionId: string; tag: number; value: IrExpr; type: IrType;
      /** As on `varRef`: the payload surely is there (GH #1199). */
      known?: true;
      /** The value may hold a null its checker type leaves out, put there by a
       * `xs[i] ?? null` (GH #1132, exprs/null-stores.ts): no fold drops the
       * read, and a use that takes the whole union reads that. */
      nullStored?: true;
      /** Only GH #171 builds this node (class-unions.ts usesClassUnions). */
      classUnion?: true;
      /** Narrowing assert mode (as on `downcast`): the emitter compares the
       * tag exactly and another member stops with SC9003 or SC9004; the
       * slot's undefined passes as S119 has it. */
      narrowingAssert?: NarrowingAssertMark;
      /** The checked residual (as on `downcast`): the emitter compares the
       * tag exactly, the slot's undefined passes (S119), and another member
       * stops naming the reference and the member assumed. */
      checked?: CheckedNarrowing; loc: SrcLoc }
  /** Discriminant read `r.kind` on a union receiver: every arm is a
   * record/class possessing field `field` with the SAME primitive IR type
   * (f64|string|bool — `type`). Backends switch on the runtime tag and read
   * the field from the concretely-typed payload; string results come out
   * retained (+1). Composes with existing `strEq`/`bin`/`switch` nodes for
   * the narrowing tests themselves. */
  | { kind: "unionDisc"; unionId: string; field: string; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Keyed read `r.f` / `r[k]` on a union receiver whose arms answer
   * DIFFERENT (but joinable) types — the unionDisc generalization for
   * index-signature shapes (`env.PORTLESS_PORT` on `ProcessEnv |
   * Record<string, string>`). `key` is a string-typed expression (a strLit
   * for dot access), evaluated ONCE before the tag switch. `type` is the
   * JOIN of the per-arm answers (each arm's declared answer is `type`
   * itself or one of its arms). Per arm, the backend answers: a record arm
   * with the key as a DECLARED field (literal keys only) reads the slot
   * and wraps into `type` when needed; a record arm with an index
   * signature goes through the per-(shape, type) keyed-read helper (the
   * recordKeyGet machinery — missing keys yield the undefined arm of
   * `type`, or trap when `type` has none, the same policy as the
   * single-record read); a UNIT arm (undefined/null, which the checker
   * narrowed away and the value came to hold since: a missing element, a
   * closure's assignment) throws Node's "Cannot read properties of
   * undefined/null" after the key has evaluated. The undefined of a
   * short-circuited optional chain is never read through this node: the
   * chain's tail lowers inside its optChain. A smuggled miss traps in the
   * helper. The receiver and key are borrowed; refcounted results are owned
   * (+1). */
  | { kind: "unionKeyGet"; unionId: string; key: IrExpr; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Union tag test: true iff `value`'s runtime tag equals `tag` (negated:
   * differs). The narrowing test for UNIT arms — the frontend lowers
   * `v === undefined` / `v !== null` on a union-typed v here (tsc's
   * control-flow narrowing then types the branches, and reads inside them
   * bridge via unionNarrow as usual). Composes like unionDisc: the result
   * is a plain bool for if/while/ternary/! to consume. The union operand is
   * an ordinary borrowed temp; no ownership changes. */
  | {
      kind: "unionIsTag";
      unionId: string;
      tag: number;
      negated: boolean;
      value: IrExpr;
      type: IrType;
      /** Only GH #171 builds this node (class-unions.ts usesClassUnions). */
      classUnion?: true;
      loc: SrcLoc;
    }
  /** `===`/`!==` between two values of the SAME union: JS-exact strict
   * equality of the ARM values via a per-union interned helper — different
   * tags are never equal (distinct types, and null !== undefined), unit
   * arms of equal tag are equal, f64 arms compare with C `==` (NaN !== NaN,
   * +0 === -0), string arms compare bytes, bool arms compare values, and
   * ref arms (arrays, records, objects, functions, maps, sets, ...) compare
   * POINTER IDENTITY — exactly JS object equality. A union-vs-plain-arm
   * comparison (`u === "text"`) arrives here after the frontend wraps the
   * plain side (payload identity is preserved by the wrap, so ref-arm
   * semantics stay JS-exact). Operands are borrowed; result is a plain
   * bool. `negated` is the `!==` spelling. `sameValue` upgrades the f64
   * arm's compare from `===` to SameValue (NaN equals NaN, +0 differs
   * from -0) — the Object.is lowering; every other arm's compare is
   * shared between the two semantics. `across`: the operands came from two
   * different unions (lowering/exprs/union-equality.ts), and the width-copy
   * pass takes every arm as compared by identity. */
  | {
      kind: "unionEq";
      unionId: string;
      negated: boolean;
      sameValue: boolean;
      across?: true;
      left: IrExpr;
      right: IrExpr;
      type: IrType;
      loc: SrcLoc;
    };
