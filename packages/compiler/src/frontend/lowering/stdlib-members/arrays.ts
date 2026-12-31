/* Array members (Step 2B): unshift, reverse and splice with inserted
 * items (lowerArrayMemberExtra), over the interned insert helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { undefCallSpreadGuard } from "../exprs/undef-guards.js";
import { F64, typeEquals, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import {
  num,
  ref,
  bin,
  isNaNOf,
  truncOf,
  arrLen,
  decl,
  assign,
  ifThen,
  ret,
  exprStmt,
  whileLoop,
  internHelper,
  guardedRecv,
} from "./shared.js";

/* ── arrays ──────────────────────────────────────────────────────────── */

/** The inserted items of unshift/splice: plain element arguments, or ONE
 * spread of a same-typed array (copied first — the spread is evaluated
 * into the argument list before the method runs, so `a.unshift(...a)`
 * inserts the old contents). Null for other shapes. */
function insertedItems(L: Lowerer, nodes: readonly ts.Expression[], arrT: IrType & { kind: "array" }, loc: SrcLoc): IrExpr | null {
  if (nodes.some((a) => ts.isSpreadElement(a))) {
    if (nodes.length !== 1) return null;
    const from = (nodes[0] as ts.SpreadElement).expression;
    const v = undefCallSpreadGuard(L, L.lowerExpr(from), from, loc);
    if (!typeEquals(v.type, arrT)) return null;
    return { kind: "arrIntrinsic", method: "slice", receiver: v, args: [], type: arrT, loc };
  }
  const elems: IrExpr[] = [];
  for (const a of nodes) {
    const v = L.lowerExprExpecting(a, arrT.elem);
    if (!typeEquals(v.type, arrT.elem)) return null;
    elems.push(v);
  }
  return { kind: "arrayLit", elems, type: arrT, loc };
}

/** `%arr.unshift.<n>(a, at, items)` (unshift and splice insert through it): items enter a at index `at` (0 <= at <=
 * len), the tail moving up — appended first so the array grows through
 * push, then shifted from the top down, then written in. Returns the new
 * length. */
function insertAtHelper(L: Lowerer, arrT: IrType & { kind: "array" }, loc: SrcLoc): string {
  return internHelper(
    L,
    `arr.insertAt:${typeKey(arrT)}`,
    "arr.unshift", // named for width-copies.ts ARG_MUTATOR: it writes its array argument
    [{ id: "a.0", type: arrT }, { id: "p.0", type: F64 }, { id: "x.0", type: arrT }],
    [{ id: "k.0", type: F64 }, { id: "m.0", type: F64 }, { id: "i.0", type: F64 }],
    F64,
    loc,
    () => {
      const a = ref("a.0", arrT, loc);
      const x = ref("x.0", arrT, loc);
      const p = ref("p.0", F64, loc);
      const k = ref("k.0", F64, loc);
      const i = ref("i.0", F64, loc);
      const get = (arr: IrExpr, idx: IrExpr): IrExpr => ({ kind: "arrayGet", arr, index: idx, type: arrT.elem, loc });
      const set = (idx: IrExpr, value: IrExpr): IrStmt => ({ kind: "arraySet", arr: a, index: idx, value, loc });
      return [
        decl("k.0", arrLen(x, loc), loc),
        decl("m.0", arrLen(a, loc), loc),
        decl("i.0", num(0, loc), loc),
        // grow by k (the items themselves are the placeholders)
        whileLoop(bin("<", i, k, loc), [
          exprStmt({ kind: "arrIntrinsic", method: "push", receiver: a, args: [get(x, i)], type: F64, loc }, loc),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        // move [p, m) up by k, top first
        assign("i.0", bin("-", ref("m.0", F64, loc), num(1, loc), loc), loc),
        whileLoop(bin(">=", i, p, loc), [
          set(bin("+", i, k, loc), get(a, i)),
          assign("i.0", bin("-", i, num(1, loc), loc), loc),
        ], loc),
        // write the items in
        assign("i.0", num(0, loc), loc),
        whileLoop(bin("<", i, k, loc), [
          set(bin("+", p, i, loc), get(x, i)),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        ret(arrLen(a, loc), loc),
      ];
    },
  );
}

/** Array mutators with no intrinsic: unshift(...items), reverse(), and
 * splice(start, deleteCount, ...items). Null for other members/receivers. */
export function lowerArrayMemberExtra(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (L.chainBlocked(access, call)) return null;
  const name = access.name.text;
  if (name !== "unshift" && name !== "reverse" && name !== "splice") return null;
  if (name === "splice" && call.arguments.length < 3) return null;
  if (name === "reverse" && call.arguments.length !== 0) return null;
  const arrT = L.mapTypeOf(L.typeOf(access.expression));
  if (arrT?.kind !== "array") return null;
  if (!L.isStdlibMember(access)) return null;
  const loc = locOf(call);
  const recv = guardedRecv(L, access);
  if (!typeEquals(recv.type, arrT)) return null;

  if (name === "reverse") {
    // In place, the two ends swapping toward the middle; answers the
    // receiver itself.
    const helper = internHelper(
      L,
      `arr.reverse:${typeKey(arrT)}`,
      "arr.reverse",
      [{ id: "a.0", type: arrT }],
      [{ id: "i.0", type: F64 }, { id: "j.0", type: F64 }, { id: "t.0", type: arrT.elem }],
      arrT,
      loc,
      () => {
        const a = ref("a.0", arrT, loc);
        const i = ref("i.0", F64, loc);
        const j = ref("j.0", F64, loc);
        const get = (idx: IrExpr): IrExpr => ({ kind: "arrayGet", arr: a, index: idx, type: arrT.elem, loc });
        const set = (idx: IrExpr, value: IrExpr): IrStmt => ({ kind: "arraySet", arr: a, index: idx, value, loc });
        return [
          decl("i.0", num(0, loc), loc),
          decl("j.0", bin("-", arrLen(a, loc), num(1, loc), loc), loc),
          decl("t.0", null, loc),
          whileLoop(bin("<", i, j, loc), [
            assign("t.0", get(i), loc),
            set(i, get(j)),
            set(j, ref("t.0", arrT.elem, loc)),
            assign("i.0", bin("+", i, num(1, loc), loc), loc),
            assign("j.0", bin("-", j, num(1, loc), loc), loc),
          ], loc),
          ret(a, loc),
        ];
      },
    );
    return { kind: "call", callee: helper, args: [recv], type: arrT, loc };
  }

  if (name === "unshift") {
    // unshift(...items): items enter at index 0 in argument order; the
    // new length is the answer (every argument evaluates first).
    const items = insertedItems(L, call.arguments, arrT, loc);
    if (!items) return null;
    const helper = insertAtHelper(L, arrT, loc);
    return { kind: "call", callee: helper, args: [recv, num(0, loc), items], type: F64, loc };
  }

  // splice(start, deleteCount, ...items): actualStart is start resolved
  // against the ORIGINAL length (negatives from the end, clamped); the
  // removal intrinsic then takes exactly the spec's deleteCount clamp at
  // that non-negative start, and the items enter at actualStart. Answers
  // the removed elements.
  const start = L.lowerExpr(call.arguments[0]!);
  const dc = L.lowerExpr(call.arguments[1]!);
  if (start.type.kind !== "f64" || dc.type.kind !== "f64") return null;
  const items = insertedItems(L, call.arguments.slice(2), arrT, loc);
  if (!items) return null;
  const insert = insertAtHelper(L, arrT, loc);
  const helper = internHelper(
    L,
    `arr.spliceInsert:${typeKey(arrT)}`,
    "arr.splice", // width-copies.ts ARG_MUTATOR
    [{ id: "a.0", type: arrT }, { id: "s.0", type: F64 }, { id: "d.0", type: F64 }, { id: "x.0", type: arrT }],
    [{ id: "n.0", type: F64 }, { id: "t.0", type: F64 }, { id: "r.0", type: arrT }],
    arrT,
    loc,
    () => {
      const a = ref("a.0", arrT, loc);
      const s = ref("s.0", F64, loc);
      const t = ref("t.0", F64, loc);
      const nn = ref("n.0", F64, loc);
      return [
        decl("n.0", arrLen(a, loc), loc),
        // ToIntegerOrInfinity(start)
        decl("t.0", truncOf(s, loc), loc),
        ifThen(isNaNOf(t, loc), [assign("t.0", num(0, loc), loc)], loc),
        ifThen(
          bin("<", t, num(0, loc), loc),
          [assign("t.0", bin("+", nn, t, loc), loc), ifThen(bin("<", t, num(0, loc), loc), [assign("t.0", num(0, loc), loc)], loc)],
          loc,
          [ifThen(bin(">", t, nn, loc), [assign("t.0", nn, loc)], loc)],
        ),
        decl("r.0", { kind: "arrIntrinsic", method: "splice", receiver: a, args: [t, ref("d.0", F64, loc)], type: arrT, loc }, loc),
        exprStmt({ kind: "call", callee: insert, args: [a, t, ref("x.0", arrT, loc)], type: F64, loc }, loc),
        ret(ref("r.0", arrT, loc), loc),
      ];
    },
  );
  return { kind: "call", callee: helper, args: [recv, start, dc, items], type: arrT, loc };
}
