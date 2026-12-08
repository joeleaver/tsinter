/* The element classifier of a STATIC array's sort (sort.ts's `elem_class`
 * extern): which elements are values, which are their kind's `undefined`
 * and which are holes. TimSort sorts the values, then writes the
 * undefineds, then the holes (ECMA-262 SortIndexedProperties and
 * CompareArrayElements; V8's PrepareElementsForSort).
 *
 * Typed slots cannot tell a hole from their kind's `undefined` on this
 * tier (SEMANTICS.md S119), so their classifier answers 0 or 1 and a hole
 * sorts where undefined does. A vector over dyn slots (`any[]`, VecInfo
 * key "vec(dyn)") CAN: a null slot is a hole (GH #214), so it answers 2
 * there, as the dynamic array's own classifier (dyn-arr-sort.ts sortClass)
 * does, and `any[]` and dynamic sorts agree. Moved out of emitter.ts with
 * that change (GH #214 H1). */
import type { Code } from "./code.js";
import type { VecInfo } from "./arrays.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import { I32 } from "./module.js";
import { UNDEF_BOOL, UNDEF_F64_BITS, UNDEF_UNION_TAG } from "./undef.js";

/** What the classifier of one vector element type needs. */
export interface SortClassifyShape {
  readonly info: VecInfo;
  /** The element is a union (its vector's elements are union structs). */
  readonly union: boolean;
  /** The union's own undefined arm's tag, or -1. */
  readonly unionUndefTag: number;
  /** The `$dyn` struct type when the element is a dyn slot, else null. */
  readonly dynT: number | null;
}

/** The body of `%w.sort.classify:<elem>(x) → i32`: 0 an element, 1 its
 * kind's undefined, 2 a hole (dyn slots only). Param 0 is the element. */
export function emitSortClassify(c: Code, s: SortClassifyShape): void {
  const { info } = s;
  c.localGet(0);
  if (info.elemKind === "f64") {
    c.i64ReinterpretF64();
    c.i64Const(UNDEF_F64_BITS);
    c.i64Eq();
  } else if (info.elemKind === "bool") {
    c.i32Const(UNDEF_BOOL);
    c.i32Eq();
  } else if (s.union) {
    if (info.elemVal.kind !== "ref") throw new Error("union vector element is not a ref");
    const t = info.elemVal.typeIndex;
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.localGet(0);
    c.structGet(t, 0);
    c.i32Const(UNDEF_UNION_TAG);
    c.i32Eq();
    c.localGet(0);
    c.structGet(t, 0);
    c.i32Const(s.unionUndefTag);
    c.i32Eq();
    c.i32Or();
    c.end();
  } else if (s.dynT !== null) {
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(2);
    c.else_();
    c.localGet(0);
    c.structGet(s.dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.end();
  } else {
    c.refIsNull();
  }
}
