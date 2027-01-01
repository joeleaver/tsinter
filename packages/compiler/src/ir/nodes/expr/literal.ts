/* Literals, undefined and hole tests, and local reads: the IrExpr members
 * from "numLit" to "varRef". One family of the IrExpr union (../expr.ts),
 * which is the union of its families, each a contiguous run of the members in
 * their original order. Internal: the ir barrel does not re-export this
 * module, so the family's name is not part of the public `ir` namespace. */
import type { IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";

export type IrExprLiteral =
  /** `spelling` (ask 4's representability input) is the author's SOURCE
   * spelling of a decimal integer literal, present exactly when that
   * spelling does not round-trip f64 (`9007199254740993` reads back as
   * 9007199254740992) — the library integer-boundary check refuses on the
   * spelling, never on the already-rounded value. Round-tripping literals
   * and non-integer spellings carry nothing, so the IR is byte-identical
   * for every program that held its numbers. */
  | {
      kind: "numLit";
      value: number;
      spelling?: string;
      /** A constant made from a tuple's `t.length` (the arity): the tuple
       * binding it was read from. Nothing evaluates it; it keeps the read
       * visible to the analyses that ask who still observes a value (S125:
       * a copy written through a cast alias is observable while the
       * original's length is read). Set only once it is settled that the
       * tuple's shape never opens (frontend tuple-length-settle.ts): until
       * then the length is a `tupleLength`, never a literal. */
      tupleOf?: IrExpr;
      type: IrType;
      loc: SrcLoc;
    }
  | { kind: "strLit"; value: string; type: IrType; loc: SrcLoc }
  | { kind: "boolLit"; value: boolean; type: IrType; loc: SrcLoc }
  /** An `undefined` or `null` literal; `type` is the matching unit kind.
   * Valid ONLY as the immediate value of a `unionWrap` (the frontend's slot
   * coercion wraps it with the unit arm's tag) — unit types have no
   * standalone runtime value, so a bare unitLit anywhere else is a
   * validator error and an emitter bug. */
  | { kind: "unitLit"; unit: "undefined" | "null"; type: IrType; loc: SrcLoc }
  /** Unit U (Joe's 2026-10-28 ruling): the `undefined` a PLAIN slot of
   * `type` holds — f64, bool, string, every ref kind, or a union (whose
   * undefined is one box, with or without an undefined arm). Exists only in modules lowered with `undefSlots` (the
   * WasmGC lanes; the validator rejects it elsewhere): undefined flowing
   * into a plain slot the checker approved (`c: string | undefined =
   * undefined` narrowed to string, a lying `undefined!`) carries it,
   * where the native lanes throw the stranded-unit TypeError. `noKey`: it
   * stands in a literal for a key the copied record's type does not have, so
   * the new record lacks it (SEMANTICS.md S119 (i)). */
  | { kind: "slotUndef"; noKey?: true; type: IrType; loc: SrcLoc }
  /** Unit U: true iff `operand` (a non-unit, non-dynamic value) holds its
   * slot kind's undefined (`slotUndef`) — `x === undefined`, `x == null`,
   * `typeof x`, `x ?? d` on a value TypeScript types as a plain `T` that
   * JS can still leave undefined (an array read past the end, a missing
   * record key). `undefSlots` modules only. Evaluates the operand once. */
  | { kind: "isUndef"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** Unit U: does array `arr` hold an element of its kind's undefined?
   * With `holes`, only once the program has made a HOLE somewhere (a
   * write past an array's end) — this tier stores a hole as the element's
   * undefined, so such an element may be one. The guard behind the loud
   * fences of the operations where Node tells a hole from undefined
   * (printing, the hole-skipping callbacks, indexOf) and of sort's
   * undefined-last rule. `undefSlots` modules only; bool. */
  | { kind: "arrHasUndef"; arr: IrExpr; holes?: true; type: IrType; loc: SrcLoc }
  /** `known` (here, and on a field, record field or element read): a test
   * just before found a value here (undefElse; a loop's test, missing/once.ts),
   * so the missing-value check (backend/shared/missing/) adds none. */
  | { kind: "varRef"; localId: string; known?: true; type: IrType; loc: SrcLoc };
