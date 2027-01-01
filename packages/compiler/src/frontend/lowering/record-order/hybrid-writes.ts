/* GH #227: the pass that wraps every keyed write and delete on a hybrid
 * (declared fields and an index signature) that keeps an order, and its
 * per-shape before/after helpers. */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  STRING,
  VOID,
  isArrayIndexKey,
  isUnitType,
  type IrExpr,
  type IrFunction,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import {
  NUMS,
  num,
  ref,
  isUndef,
  not,
  or,
  bin,
  ifThen,
  arrLen,
  push,
  at,
  setAt,
  assign,
  decl,
  ret,
  whileLoop,
  getF,
  ordOf,
  STRS,
  namedKeysOf,
  indexKeysOf,
  MARKER,
  digitLead,
  setOrd,
} from "./ir.js";
import { mayBeMissing } from "../exprs/present.js";
import { testable, undefTest, orderedShape, orderFields, lift } from "./shape.js";
import { materializeHelper, writeHelper } from "./writes.js";
import { testedNow } from "../exprs/carried-tests.js";

/* ── GH #227: added-key writes and deletes on a hybrid's order ───────────
 *
 * Every keyed write (`recordKeySet`) and delete (`recordKeyDelete`) on a
 * hybrid that keeps an order is wrapped, over the finished function list:
 * BEFORE, a key naming a declared field takes that field's order note (the
 * dot write's), and an ordered record notes whether the key was
 * already an added one; AFTER, a NEW non-index added key on an ordered
 * record appends its marker, and a deleted one drops its marker. Records on
 * the fast path pay one slot read. */

function kpreHelper(L: Lowerer, shape: IrRecordShape, overflowOnly: boolean, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  const fields = orderFields(shape);
  return lift(L, `ord.kpre:${shape.id}:${overflowOnly ? "o" : "k"}`,
    [{ id: "o.0", type: recT }, { id: "k.0", type: STRING }, { id: "u.0", type: BOOL }], [], F64, loc, () => {
      const o = ref("o.0", recT, loc);
      const k = ref("k.0", STRING, loc);
      const u = ref("u.0", BOOL, loc);
      const body: IrStmt[] = [];
      if (!overflowOnly) {
        fields.forEach((f, i) => {
          const ordered = not(isUndef(ordOf(o, shape.id, loc), loc), loc);
          const never: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
          // A required key is missing from an order after a `delete`, or where
          // a checked dynamic value lacked it (orderNoteWrite's rule).
          const required = f.optional !== true;
          const fUndef = !required && testable(f.type) ? undefTest(getF(o, shape.id, f, loc), loc) : never;
          const call: IrStmt = {
            kind: "exprStmt",
            expr: { kind: "call", callee: writeHelper(L, shape, loc), args: [o, num(i, loc), required ? never : u, fUndef, num(isArrayIndexKey(f.name) ? 1 : 0, loc)], type: VOID, loc },
            loc,
          };
          const cond = required ? ordered : or(or(ordered, fUndef, loc), u, loc);
          body.push(ifThen({ kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: f.name, type: STRING, loc }, type: BOOL, loc } as IrExpr,
            [ifThen(cond, [call], loc), ret(num(-2, loc), loc)], loc));
        });
      }
      body.push(
        ifThen(isUndef(ordOf(o, shape.id, loc), loc), [ret(num(-2, loc), loc)], loc),
        // -1: not an added key yet (one key snapshot; index keys included)
        ret({ kind: "arrIntrinsic", method: "indexOf", receiver: { kind: "recordOvfKeys", obj: o, shapeId: shape.id, all: true, type: STRS, loc } as IrExpr, args: [k], type: F64, loc }, loc),
      );
      return body;
    });
}

function kpostHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  return lift(L, `ord.kpost:${shape.id}`,
    [{ id: "o.0", type: recT }, { id: "k.0", type: STRING }, { id: "r.0", type: F64 }], [{ id: "a.0", type: NUMS }], VOID, loc, () => {
      const o = ref("o.0", recT, loc);
      const k = ref("k.0", STRING, loc);
      const r = ref("r.0", F64, loc);
      const a = ref("a.0", NUMS, loc);
      return [
        decl("a.0", ordOf(o, shape.id, loc), loc),
        // the fast path holds no index added key: a new one leaves it
        ifThen(isUndef(a, loc), [
          ifThen(bin(">=", { kind: "arrIntrinsic", method: "indexOf", receiver: indexKeysOf(o, shape.id, loc), args: [k], type: F64, loc }, num(0, loc), loc),
            [setOrd(o, shape.id, { kind: "call", callee: materializeHelper(L, shape, loc), args: [o], type: NUMS, loc }, loc)], loc),
          ret(null, loc),
        ], loc),
        ifThen(bin("!==", r, num(-1, loc), loc), [ret(null, loc)], loc),
        // a new added key: a marker unless it is an index key
        ifThen(digitLead(k, loc), [
          ifThen(bin(">=", { kind: "arrIntrinsic", method: "indexOf", receiver: indexKeysOf(o, shape.id, loc), args: [k], type: F64, loc }, num(0, loc), loc),
            [ret(null, loc)], loc),
        ], loc),
        push(a, num(MARKER, loc), loc),
      ];
    });
}

function dpreHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  return lift(L, `ord.dpre:${shape.id}`, [{ id: "o.0", type: recT }, { id: "k.0", type: STRING }], [], F64, loc, () => {
    const o = ref("o.0", recT, loc);
    const k = ref("k.0", STRING, loc);
    return [
      ifThen(isUndef(ordOf(o, shape.id, loc), loc), [ret(num(-2, loc), loc)], loc),
      ret({ kind: "arrIntrinsic", method: "indexOf", receiver: namedKeysOf(o, shape.id, loc), args: [k], type: F64, loc }, loc),
    ];
  });
}

function dpostHelper(L: Lowerer, shape: IrRecordShape, loc: SrcLoc): string {
  const recT: IrType = { kind: "record", shapeId: shape.id };
  const nf = orderFields(shape).length;
  return lift(L, `ord.dpost:${shape.id}`, [{ id: "o.0", type: recT }, { id: "r.0", type: F64 }],
    [{ id: "a.0", type: NUMS }, { id: "k.0", type: F64 }, { id: "m.0", type: F64 }], VOID, loc, () => {
      const o = ref("o.0", recT, loc);
      const r = ref("r.0", F64, loc);
      const a = ref("a.0", NUMS, loc);
      const k = ref("k.0", F64, loc);
      const m = ref("m.0", F64, loc);
      return [
        ifThen(bin("<", r, num(0, loc), loc), [ret(null, loc)], loc),
        decl("a.0", ordOf(o, shape.id, loc), loc),
        ifThen(isUndef(a, loc), [ret(null, loc)], loc),
        // find the r-th marker, then close the gap
        decl("k.0", num(nf, loc), loc),
        decl("m.0", num(-1, loc), loc),
        whileLoop(bin("<", k, arrLen(a, loc), loc), [
          ifThen(bin("<", at(a, k, loc), num(0, loc), loc), [assign("m.0", bin("+", m, num(1, loc), loc), loc)], loc),
          ifThen(bin("===", m, r, loc), [
            whileLoop(bin("<", k, bin("-", arrLen(a, loc), num(1, loc), loc), loc), [
              setAt(a, k, at(a, bin("+", k, num(1, loc), loc), loc), loc),
              assign("k.0", bin("+", k, num(1, loc), loc), loc),
            ], loc),
            { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "pop", receiver: a, args: [], type: F64, loc }, loc },
            ret(null, loc),
          ], loc),
          assign("k.0", bin("+", k, num(1, loc), loc), loc),
        ], loc),
      ];
    });
}

/** The pass: wrap every keyed write and delete on an ordered hybrid. */
export function hybridWritePass(L: Lowerer, functions: IrFunction[]): void {
  for (const fn of functions) {
    if (fn.name.startsWith("%ord.")) continue; // the helpers' own bodies
    let n = 0;
    const hidden = (base: string, type: IrType): string => {
      const id = `%hk${base}.${n++}`;
      fn.locals.push({ id, name: id, type, mutable: true });
      return id;
    };
    // (A variable a later operand may write is held already: steadyKeyWrite, exprs/element-write.ts.)
    const once = (e: IrExpr, out: IrStmt[], base: string): IrExpr => {
      if (e.kind === "varRef" || e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit") return testedNow(e, out);
      const id = hidden(base, e.type);
      out.push({ kind: "varDecl", localId: id, init: e, loc: e.loc } as IrStmt);
      return ref(id, e.type, e.loc);
    };
    const rewrite = (st: Record<string, unknown>): IrStmt[] | null => {
      const kind = st["kind"];
      if (kind !== "recordKeySet" && kind !== "recordKeyDelete") return null;
      const shapeId = st["shapeId"] as string;
      const shape = orderedShape(L, shapeId);
      if (shape === null || shape.indexValue === undefined) return null;
      const loc = st["loc"] as SrcLoc;
      const out: IrStmt[] = [];
      const obj = st["obj"] as IrExpr;
      // A missing record has no order to read: the write itself throws, last.
      const mayMiss = st["written"] === true && mayBeMissing(L, obj);
      const o = once(obj, out, "o");
      const k = once(st["key"] as IrExpr, out, "k");
      const r = hidden("r", F64);
      if (kind === "recordKeyDelete") {
        out.push({ kind: "varDecl", localId: r, init: { kind: "call", callee: dpreHelper(L, shape, loc), args: [o, k], type: F64, loc }, loc } as IrStmt);
        out.push({ ...(st as unknown as IrStmt), obj: o, key: k } as IrStmt);
        out.push({ kind: "exprStmt", expr: { kind: "call", callee: dpostHelper(L, shape, loc), args: [o, ref(r, F64, loc)], type: VOID, loc }, loc });
        return out;
      }
      const v = once(st["value"] as IrExpr, out, "v");
      const vUndef: IrExpr = isUnitType(v.type)
        ? { kind: "boolLit", value: v.type.kind === "undefinedT", type: BOOL, loc }
        : testable(v.type) ? undefTest(v, loc) : { kind: "boolLit", value: false, type: BOOL, loc };
      const overflowOnly = st["overflowOnly"] === true;
      // Cheap on the fast path: no order and no optional declared field the
      // key could name means nothing to note before the write; after it,
      // only an index key can leave the fast path (statically known for a
      // literal key, a leading digit otherwise).
      const mayNameOptional = !overflowOnly && orderFields(shape).some((f) => f.optional === true);
      const kpre: IrExpr = { kind: "call", callee: kpreHelper(L, shape, overflowOnly, loc), args: [o, k, vUndef], type: F64, loc };
      const nothing = [...(mayMiss ? [isUndef(o, loc)] : []), ...(mayNameOptional ? [] : [isUndef(ordOf(o, shapeId, loc), loc)])];
      const init = nothing.length === 0 ? kpre
        : { kind: "ternary", cond: nothing.reduce((a, b) => or(a, b, loc)), then: num(-2, loc), else_: kpre, type: F64, loc } as IrExpr;
      out.push({ kind: "varDecl", localId: r, init, loc } as IrStmt);
      out.push({ ...(st as unknown as IrStmt), obj: o, key: k, value: v } as IrStmt);
      const rr = ref(r, F64, loc);
      const maybeIndex: IrExpr = k.kind === "strLit"
        ? { kind: "boolLit", value: isArrayIndexKey(k.value), type: BOOL, loc }
        : digitLead(k, loc);
      const post: IrStmt = { kind: "exprStmt", expr: { kind: "call", callee: kpostHelper(L, shape, loc), args: [o, k, rr], type: VOID, loc }, loc };
      out.push(ifThen(or(bin("===", rr, num(-1, loc), loc), maybeIndex, loc), [post], loc));
      return out;
    };
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const el = node[i] as Record<string, unknown> | null;
          if (el !== null && typeof el === "object" && !Array.isArray(el)) {
            const rep = rewrite(el);
            if (rep !== null) {
              node.splice(i, 1, ...rep);
              // the operands may hold writes of their own
              for (const x of rep) for (const key of Object.keys(x)) if (key !== "type" && key !== "loc") visit((x as unknown as Record<string, unknown>)[key]);
              i += rep.length - 1;
              continue;
            }
          }
          visit(el);
        }
        return;
      }
      const r = node as Record<string, unknown>;
      for (const key of Object.keys(r)) if (key !== "type" && key !== "loc") visit(r[key]);
    };
    visit(fn.body);
  }
}
