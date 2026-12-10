/* Object statics (Step 2B): Object.hasOwn over an index-signature record
 * (recordHasOwnIndexHelper). */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  STRING,
  UNDEFINED_T,
  accessorSlotProp,
  arrayOf,
  isInternalField,
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { plainFieldPresent } from "../exprs/holes.js";
import { num, ref, bin, arrLen, decl, assign, ifThen, ret, whileLoop, internHelper } from "./shared.js";

/* ── Object statics ──────────────────────────────────────────────────── */

/** `%obj.hasOwn.<n>(r, k)`: Object.hasOwn over an INDEX-SIGNATURE
 * record — the `in` helper's own walk (the declared names: accessors and
 * non-optional fields answer true, optional ones their per-value tag test;
 * then the overflow map's live keys), ending in false: hasOwn asks for OWN
 * properties, so no prototype name can answer here. */
export function recordHasOwnIndexHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string {
  const shape = L.shapes.get(shapeId)!;
  const recT: IrType = { kind: "record", shapeId };
  const ksT = arrayOf(STRING);
  return internHelper(
    L,
    `obj.hasOwnIdx:${shapeId}`,
    "obj.hasOwn", // width-copies.ts KEYS_HELPER: a key test, read-only
    [{ id: "r.0", type: recT }, { id: "k.0", type: STRING }],
    [{ id: "ks.0", type: ksT }, { id: "i.0", type: F64 }],
    BOOL,
    loc,
    () => {
      const k = ref("k.0", STRING, loc);
      const r = ref("r.0", recT, loc);
      const ks = ref("ks.0", ksT, loc);
      const i = ref("i.0", F64, loc);
      const t: IrExpr = { kind: "boolLit", value: true, type: BOOL, loc };
      const body: IrStmt[] = [];
      for (const f of shape.fields) {
        // GH #131: skip only compiler-internal slots — a declared key the
        // program spelled "%x" is an own property and answers here.
        const accessor = accessorSlotProp(f.name) !== null;
        if (isInternalField(shape, f.name)) continue;
        const name = accessor ? f.name.slice(5) : f.name;
        const eq: IrExpr = { kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc };
        const utag = !accessor && f.type.kind === "union" ? L.armTag(f.type.unionId, UNDEFINED_T) : -1;
        const get: IrExpr = { kind: "recordGet", obj: r, shapeId, field: f.name, type: f.type, loc };
        const answer: IrExpr =
          utag >= 0 && f.type.kind === "union"
            ? L.markPresence({ kind: "unionIsTag", unionId: f.type.unionId, tag: utag, negated: true, value: get, type: BOOL, loc }, shapeId, f.name)
            : (accessor ? null : plainFieldPresent(L, get, loc)) ?? t;
        body.push(ifThen(eq, [ret(answer, loc)], loc));
      }
      body.push(
        decl("ks.0", { kind: "recordOvfKeys", obj: r, shapeId, all: true, type: ksT, loc }, loc),
        decl("i.0", num(0, loc), loc),
        whileLoop(bin("<", i, arrLen(ks, loc), loc), [
          ifThen({ kind: "strEq", negated: false, left: k, right: { kind: "arrayGet", arr: ks, index: i, type: STRING, loc }, type: BOOL, loc }, [ret(t, loc)], loc),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        ret({ kind: "boolLit", value: false, type: BOOL, loc }, loc),
      );
      return body;
    },
  );
}
