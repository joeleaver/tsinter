/* Array lengths and bulk writes: `new Array(n)` (lowerNewArrayLength),
 * `arr.length = n` (lowerArrayLengthWrite), Array.prototype.fill
 * (lowerArrayFill) and Array.prototype.copyWithin (lowerArrayCopyWithin). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  F64,
  VOID,
  typeEquals,
  typeKey,
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { mayBeMissing, present } from "../exprs/present.js";
import { checkAfterArgs } from "../exprs/undef-guards.js";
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
  optionalNumber,
  guardedRecv,
} from "./shared.js";

/* ── new Array(length), fill ─────────────────────────────────────────── */

/** The largest `new Array(n)` this tier builds (2^24 holes). */
const NEW_ARRAY_HOLES_MAX = 16777216;

/** `new Array(n)` on the WasmGC lanes, `n` the lowered (f64) length: n
 * must be a valid array length (`n === n >>> 0`, else V8's `RangeError:
 * Invalid array length`); the n slots are HOLES, which these lanes hold as
 * the element's undefined — the representation a gap past an array's end
 * already has, so every observer that tells a hole from undefined stops by
 * name (SEMANTICS.md S119). Null unless n is a number. */
export function lowerNewArrayLength(L: Lowerer, n: IrExpr, arrT: IrType & { kind: "array" }, loc: SrcLoc): IrExpr | null {
  if (n.type.kind !== "f64") return null;
  const helper = internHelper(
    L,
    `arr.ofLength:${typeKey(arrT)}`,
    "arr.ofLength",
    [{ id: "n.0", type: F64 }],
    [{ id: "a.0", type: arrT }, { id: "i.0", type: F64 }],
    arrT,
    loc,
    () => {
      const nn = ref("n.0", F64, loc);
      const i = ref("i.0", F64, loc);
      return [
        ifThen(bin("!==", nn, bin(">>>", nn, num(0, loc), loc), loc), [
          exprStmt(nodeThrowExpr(2, "", "Invalid array length", VOID, loc), loc),
        ], loc),
        // Every hole is allocated here, where V8 keeps a large array sparse:
        // past NEW_ARRAY_HOLES_MAX the program stops by name, never a bare
        // out-of-memory trap.
        ifThen(bin(">", nn, num(NEW_ARRAY_HOLES_MAX, loc), loc), [
          {
            kind: "runtimeFence",
            code: "SC1090",
            message: `new Array(n) with n above ${NEW_ARRAY_HOLES_MAX} (this tier allocates every hole, where Node keeps the array sparse — SEMANTICS.md S119) [SC1090 at a new Array]`,
            loc,
          } as IrStmt,
        ], loc),
        // n > 0 makes holes: raise the module's holes flag (an empty
        // literal carrying it), so the hole observers check this array
        ifThen(bin(">", nn, num(0, loc), loc), [exprStmt({ kind: "arrayLit", elems: [], holes: true, type: arrT, loc }, loc)], loc),
        decl("a.0", { kind: "arrayLit", elems: [], type: arrT, loc }, loc),
        decl("i.0", num(0, loc), loc),
        whileLoop(bin("<", i, nn, loc), [
          exprStmt({ kind: "arrIntrinsic", method: "push", receiver: ref("a.0", arrT, loc), args: [{ kind: "slotUndef", type: arrT.elem, loc } as IrExpr], type: F64, loc }, loc),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        ret(ref("a.0", arrT, loc), loc),
      ];
    },
  );
  return { kind: "call", callee: helper, args: [n], type: arrT, loc };
}

/** `a.length = n` on a typed array value (Vue's `pendingCleanupDeps.length
 * = 0`): Node's ArraySetLength -- the receiver, then n; n must be a valid
 * array length (`n === n >>> 0`, else V8's `RangeError: Invalid array
 * length`); a shorter length drops the elements past it, a longer one
 * appends HOLES, held as the element's undefined exactly as `new
 * Array(n)` holds them (SEMANTICS.md S119; the holes flag rises, so every
 * observer that tells a hole from undefined stops by name). Null unless
 * the receiver maps to an array and n is a number. */
export function lowerArrayLengthWrite(L: Lowerer, left: ts.PropertyAccessExpression, right: ts.Expression, loc: SrcLoc): IrStmt | null {
  if (left.questionDotToken || left.name.text !== "length") return null;
  const arrT = L.mapTypeOf(L.typeOf(left.expression));
  if (arrT?.kind !== "array") return null;
  const recv = L.lowerExpr(left.expression);
  if (recv.type.kind !== "array") return null;
  const n = L.lowerExpr(right);
  if (n.type.kind !== "f64") return null;
  const t = recv.type;
  const helper = internHelper(
    L,
    `arr.setLength:${typeKey(t)}:1`,
    "arr.setLength",
    [{ id: "a.0", type: t }, { id: "n.0", type: F64 }],
    [],
    VOID,
    loc,
    () => {
      const a = ref("a.0", t, loc);
      const nn = ref("n.0", F64, loc);
      return [
        ifThen(bin("!==", nn, bin(">>>", nn, num(0, loc), loc), loc), [
          exprStmt(nodeThrowExpr(2, "", "Invalid array length", VOID, loc), loc),
        ], loc),
        ifThen(bin("<", nn, arrLen(a, loc), loc), [
          exprStmt({ kind: "arrIntrinsic", method: "splice", receiver: a, args: [nn], type: t, loc }, loc),
        ], loc),
        ifThen(bin(">", nn, arrLen(a, loc), loc), [
          ifThen(bin(">", bin("-", nn, arrLen(a, loc), loc), num(NEW_ARRAY_HOLES_MAX, loc), loc), [
            {
              kind: "runtimeFence",
              code: "SC1090",
              message: `growing an array's length by more than ${NEW_ARRAY_HOLES_MAX} (this tier allocates every hole, where Node keeps the array sparse -- SEMANTICS.md S119) [SC1090 at an array length write]`,
              loc,
            } as IrStmt,
          ], loc),
          exprStmt({ kind: "arrayLit", elems: [], holes: true, type: t, loc }, loc),
          whileLoop(bin("<", arrLen(a, loc), nn, loc), [
            exprStmt({ kind: "arrIntrinsic", method: "push", receiver: a, args: [{ kind: "slotUndef", type: t.elem, loc } as IrExpr], type: F64, loc }, loc),
          ], loc),
        ], loc),
      ];
    },
  );
  const write = (a: IrExpr, len: IrExpr): IrExpr => ({ kind: "call", callee: helper, args: [a, len], type: VOID, loc });
  if (!mayBeMissing(L, recv)) return { kind: "exprStmt", expr: write(recv, n), loc };
  // GH #1199 (SEMANTICS.md S119): a missing array throws once n has run.
  const expr = checkAfterArgs(L, recv, [n], loc,
    (a) => present(L, a, { text: "Cannot set properties of undefined (setting 'length')" }),
    (a, [len]) => write(a, len!));
  return { kind: "exprStmt", expr, loc };
}

/** Array.prototype.fill(value, start, end): relative start and end (the
 * same resolution as slice: ToIntegerOrInfinity, negatives from the end,
 * clamped; end defaults to the length), every index between written;
 * answers the receiver. */
export function lowerArrayFill(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (L.chainBlocked(access, call)) return null;
  if (access.name.text !== "fill") return null;
  const args = call.arguments;
  if (args.length < 1 || args.length > 3 || args.some((a) => ts.isSpreadElement(a))) return null;
  const arrT = L.mapTypeOf(L.typeOf(access.expression));
  if (arrT?.kind !== "array") return null;
  if (!L.isStdlibMember(access)) return null;
  const loc = locOf(call);
  const recv = guardedRecv(L, access);
  if (!typeEquals(recv.type, arrT)) return null;
  const value = L.lowerExprExpecting(args[0]!, arrT.elem);
  if (!typeEquals(value.type, arrT.elem)) return null;
  const start = args.length >= 2 ? optionalNumber(L, args[1]!, num(0, loc)) : num(0, loc);
  if (!start) return null;
  const end = args.length >= 3 ? optionalNumber(L, args[2]!, num(Infinity, loc)) : num(Infinity, loc);
  if (!end) return null;
  const helper = internHelper(
    L,
    `arr.fill:${typeKey(arrT)}`,
    "arr.fill",
    [{ id: "a.0", type: arrT }, { id: "v.0", type: arrT.elem }, { id: "s.0", type: F64 }, { id: "e.0", type: F64 }],
    [{ id: "n.0", type: F64 }, { id: "k.0", type: F64 }, { id: "f.0", type: F64 }],
    arrT,
    loc,
    () => {
      const a = ref("a.0", arrT, loc);
      const nn = ref("n.0", F64, loc);
      const k = ref("k.0", F64, loc);
      const f = ref("f.0", F64, loc);
      const relative = (local: string, from: IrExpr): IrStmt[] => {
        const v = ref(local, F64, loc);
        return [
          decl(local, truncOf(from, loc), loc),
          ifThen(isNaNOf(v, loc), [assign(local, num(0, loc), loc)], loc),
          ifThen(
            bin("<", v, num(0, loc), loc),
            [assign(local, bin("+", nn, v, loc), loc), ifThen(bin("<", v, num(0, loc), loc), [assign(local, num(0, loc), loc)], loc)],
            loc,
            [ifThen(bin(">", v, nn, loc), [assign(local, nn, loc)], loc)],
          ),
        ];
      };
      return [
        decl("n.0", arrLen(a, loc), loc),
        ...relative("k.0", ref("s.0", F64, loc)),
        ...relative("f.0", ref("e.0", F64, loc)),
        whileLoop(bin("<", k, f, loc), [
          { kind: "arraySet", arr: a, index: k, value: ref("v.0", arrT.elem, loc), loc },
          assign("k.0", bin("+", k, num(1, loc), loc), loc),
        ], loc),
        ret(a, loc),
      ];
    },
  );
  return { kind: "call", callee: helper, args: [recv, value, start, end], type: arrT, loc };
}

/** GH #121: Array.prototype.copyWithin(target, start, end) — the three
 * positions resolve like fill's (ToIntegerOrInfinity, negatives from the
 * end, clamped; end defaults to the length); count = min(end - start,
 * length - target) elements move, backwards when the ranges overlap with
 * the source first, so the move reads the original elements. A stored hole
 * moves as the stored value (the S119 hole observers still see it).
 * Answers the receiver. */
export function lowerArrayCopyWithin(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (L.chainBlocked(access, call)) return null;
  if (access.name.text !== "copyWithin") return null;
  const args = call.arguments;
  if (args.length < 1 || args.length > 3 || args.some((a) => ts.isSpreadElement(a))) return null;
  const arrT = L.mapTypeOf(L.typeOf(access.expression));
  if (arrT?.kind !== "array") return null;
  if (!L.isStdlibMember(access)) return null;
  const loc = locOf(call);
  const recv = guardedRecv(L, access);
  if (!typeEquals(recv.type, arrT)) return null;
  const target = optionalNumber(L, args[0]!, num(0, loc));
  if (!target) return null;
  const start = args.length >= 2 ? optionalNumber(L, args[1]!, num(0, loc)) : num(0, loc);
  if (!start) return null;
  const end = args.length >= 3 ? optionalNumber(L, args[2]!, num(Infinity, loc)) : num(Infinity, loc);
  if (!end) return null;
  const helper = internHelper(
    L,
    `arr.copyWithin:${typeKey(arrT)}`,
    "arr.copyWithin", // width-copies.ts ARG_MUTATOR
    [{ id: "a.0", type: arrT }, { id: "t.0", type: F64 }, { id: "s.0", type: F64 }, { id: "e.0", type: F64 }],
    [{ id: "n.0", type: F64 }, { id: "to.0", type: F64 }, { id: "fr.0", type: F64 }, { id: "fi.0", type: F64 }, { id: "c.0", type: F64 }, { id: "d.0", type: F64 }],
    arrT,
    loc,
    () => {
      const a = ref("a.0", arrT, loc);
      const nn = ref("n.0", F64, loc);
      const to = ref("to.0", F64, loc);
      const fr = ref("fr.0", F64, loc);
      const fi = ref("fi.0", F64, loc);
      const c = ref("c.0", F64, loc);
      const d = ref("d.0", F64, loc);
      const relative = (local: string, from: IrExpr): IrStmt[] => {
        const v = ref(local, F64, loc);
        return [
          decl(local, truncOf(from, loc), loc),
          ifThen(isNaNOf(v, loc), [assign(local, num(0, loc), loc)], loc),
          ifThen(
            bin("<", v, num(0, loc), loc),
            [assign(local, bin("+", nn, v, loc), loc), ifThen(bin("<", v, num(0, loc), loc), [assign(local, num(0, loc), loc)], loc)],
            loc,
            [ifThen(bin(">", v, nn, loc), [assign(local, nn, loc)], loc)],
          ),
        ];
      };
      return [
        decl("n.0", arrLen(a, loc), loc),
        ...relative("to.0", ref("t.0", F64, loc)),
        ...relative("fr.0", ref("s.0", F64, loc)),
        ...relative("fi.0", ref("e.0", F64, loc)),
        // count = min(final - from, len - to)
        decl("c.0", bin("-", fi, fr, loc), loc),
        ifThen(bin(">", c, bin("-", nn, to, loc), loc), [assign("c.0", bin("-", nn, to, loc), loc)], loc),
        decl("d.0", num(1, loc), loc),
        ifThen(bin("<", fr, to, loc), [
          ifThen(bin("<", to, bin("+", fr, c, loc), loc), [
            assign("d.0", num(-1, loc), loc),
            assign("fr.0", bin("-", bin("+", fr, c, loc), num(1, loc), loc), loc),
            assign("to.0", bin("-", bin("+", to, c, loc), num(1, loc), loc), loc),
          ], loc),
        ], loc),
        whileLoop(bin(">", c, num(0, loc), loc), [
          { kind: "arraySet", arr: a, index: to, value: { kind: "arrayGet", arr: a, index: fr, type: arrT.elem, loc }, loc },
          assign("fr.0", bin("+", fr, d, loc), loc),
          assign("to.0", bin("+", to, d, loc), loc),
          assign("c.0", bin("-", c, num(1, loc), loc), loc),
        ], loc),
        ret(a, loc),
      ];
    },
  );
  return { kind: "call", callee: helper, args: [recv, target, start, end], type: arrT, loc };
}
