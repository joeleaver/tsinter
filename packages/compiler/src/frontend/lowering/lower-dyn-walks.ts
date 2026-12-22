/* The checked-dynamic array WALKS the frontend synthesizes for method
 * calls on a dyn receiver whose callback is typed (`%dyn.flatmap.<n>`,
 * `%dyn.filter.<n>`), and the receiver-mismatch throws they share with the
 * other dyn method receivers in containers/dyn-receivers.ts. Moved out of
 * lower-containers.ts with GH #214 H1's hole rule, so that file shrinks.
 *
 * Holes (docs/design/dynamic-array-holes.md §3.1): `flatMap` and `filter`
 * visit an index only when the array HAS it (ECMA-262's HasProperty step),
 * so a hole, and an index the callback has shrunk the array past, are
 * skipped, as Node skips them. */
import type { Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrFunction, IrStmt, IrType, STRING, SrcLoc, VOID, arrayOf, funcOf } from "../../ir/nodes.js";
import { typeKey } from "../../ir/nodes.js";

/** a + b (+ c...) over strConcat. */
export function concatAll(pieces: IrExpr[], loc: SrcLoc): IrExpr {
  return pieces.reduce((left, right) => ({ kind: "strConcat", left, right, type: STRING, loc }));
}

const TYPE_ERROR_T: IrType = { kind: "object", className: "%TypeError" };

/** `throw new TypeError(<msg>)` from IR pieces (the runtime error class —
 * catchable, instanceof TypeError). */
export function throwTypeError(msg: IrExpr, loc: SrcLoc): IrStmt {
  return {
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [msg], type: TYPE_ERROR_T, loc },
    loc,
  };
}

/** The nullish throws of a dyn method receiver, a failed property READ:
 * "Cannot read properties of undefined (reading 'replace')". `m` is the
 * helper's string param holding the method name. */
export function dynNullishThrows(dRef: IrExpr, mRef: IrExpr, loc: SrcLoc): IrStmt[] {
  const reading = (unit: "undefined" | "null"): IrStmt => ({
    kind: "if",
    cond: { kind: "dynTest", test: unit, value: dRef, type: BOOL, loc },
    then: [
      throwTypeError(
        concatAll(
          [
            { kind: "strLit", value: `Cannot read properties of ${unit} (reading '`, type: STRING, loc },
            mRef,
            { kind: "strLit", value: "')", type: STRING, loc },
          ],
          loc,
        ),
        loc,
      ),
    ],
    else_: null,
    loc,
  });
  return [reading("undefined"), reading("null")];
}

/** The mismatch throws of a dyn method receiver, Node's own order and
 * messages: undefined/null receivers fail the read (dynNullishThrows),
 * anything else of the wrong kind fails the CALL ("pkg.name.replace is not
 * a function"). `full` is the helper's string param holding the source
 * text of the whole access. */
export function dynRecvThrows(dRef: IrExpr, mRef: IrExpr, fullRef: IrExpr, loc: SrcLoc): IrStmt[] {
  return [
    ...dynNullishThrows(dRef, mRef, loc),
    throwTypeError(
      concatAll([fullRef, { kind: "strLit", value: " is not a function", type: STRING, loc }], loc),
      loc,
    ),
  ];
}

/** `if (Object.hasOwn(d, String(i))) { body }`: the walk's HasProperty
 * step over the dyn array `d` — false for a hole and for an index past the
 * array's current length. */
function whenPresent(d: IrExpr, i: IrExpr, loc: SrcLoc, body: IrStmt[]): IrStmt[] {
  const key: IrExpr = { kind: "toString", operand: i, type: STRING, loc };
  return [{ kind: "if", cond: { kind: "libCall", fn: "dyn.hasOwn", args: [d, key], type: BOOL, loc }, then: body, else_: null, loc }];
}

/** `flatInto(out, r);` — FlattenIntoArray's step for one dynamic flatMap
 * callback result `r` (depth 1), over the fresh dyn array `out`: Node asks
 * IsArray of each value (GH #613), so an array's elements are appended, its
 * holes skipped, and any other value (a string, a typed array, an
 * array-like object) is appended whole. */
export function dynFlatIntoStmt(L: Lowerer, out: IrExpr, r: IrExpr, loc: SrcLoc): IrStmt {
  const key = "dynflatinto";
  let name = L.arrHofHelpers.get(key);
  if (name === undefined) {
    name = `%dyn.flatinto.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    L.liftedFns.push(buildDynFlatIntoFn(name, loc));
  }
  const value: IrExpr = r.type.kind === "jsval" ? { kind: "dynFromJsval", value: r, type: DYN, loc } : r;
  return { kind: "exprStmt", expr: { kind: "call", callee: name, args: [out, value], type: VOID, loc }, loc };
}

/** if (Array.isArray(r)) { n = r.length; for (j..n) if (j in r) out.push(r[j]); }
 * else out.push(r); */
function buildDynFlatIntoFn(name: string, loc: SrcLoc): IrFunction {
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const r = ref("r.0", DYN);
  const j = ref("j.0", F64);
  const push = (v: IrExpr): IrStmt => ({ kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.packPush", args: [ref("out.0", DYN), v], type: VOID, loc }, loc });
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: { kind: "dynTest", test: "array", value: r, type: BOOL, loc },
      then: [
        { kind: "varDecl", localId: "n.0", init: { kind: "libCall", fn: "dyn.arrLen", args: [r], type: F64, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "j.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: j, right: ref("n.0", F64), type: BOOL, loc },
          update: { kind: "assign", localId: "j.0", value: { kind: "bin", op: "+", left: j, right: num(1), type: F64, loc }, loc },
          body: whenPresent(r, j, loc, [
            push({ kind: "dynKeyGet", key: { kind: "toString", operand: j, type: STRING, loc }, value: r, type: DYN, loc }),
          ]),
          loc,
        },
      ],
      else_: [push(r)],
      loc,
    },
  ];
  return {
    name,
    params: [
      { localId: "out.0", name: "out", type: DYN },
      { localId: "r.0", name: "r", type: DYN },
    ],
    returnType: VOID,
    locals: [
      { id: "out.0", name: "out", type: DYN, mutable: false },
      { id: "r.0", name: "r", type: DYN, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "j.0", name: "j", type: F64, mutable: true },
    ],
    body,
    loc,
  };
}

/** Interned `%dyn.flatmap.<n>` — one per (element type, callback arity). */
export function dynFlatMapHelper(L: Lowerer, elemT: IrType, arity: number, loc: SrcLoc): string {
  const key = `dynflatmap:${typeKey(elemT)}:${arity}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%dyn.flatmap.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  L.liftedFns.push(buildDynFlatMapFn(name, elemT, arity, loc));
  return name;
}

/** out = []; n = d.length; for (i..n) { v = d[i]; r = f(v, i, d); for
 * (j..r.length) out.push(r[j]); } return out; — the receiver-kind gate up
 * front, the length read once, elements through the canonical-index keyed
 * read (buildDynFilterFn's discipline), a hole or an index the callback
 * has shrunk the array past skipped (`whenPresent`). */
function buildDynFlatMapFn(name: string, elemT: IrType, arity: number, loc: SrcLoc): IrFunction {
  const outT = arrayOf(elemT);
  const retT = arrayOf(elemT);
  const fnT = funcOf([DYN, F64, DYN].slice(0, arity), retT);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const d = ref("d.0", DYN);
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: { kind: "dynTest", test: "array", negated: true, value: d, type: BOOL, loc },
      then: dynRecvThrows(d, ref("m.0", STRING), ref("full.0", STRING), loc),
      else_: null,
      loc,
    },
    {
      kind: "varDecl",
      localId: "n.0",
      init: {
        kind: "dynCheck",
        value: { kind: "dynKeyGet", key: { kind: "strLit", value: "length", type: STRING, loc }, value: d, type: DYN, loc },
        type: F64,
        loc,
      },
      loc,
    },
    { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: ref("n.0", F64), type: BOOL, loc },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc }, loc },
      body: whenPresent(d, ref("i.0", F64), loc, [
        {
          kind: "varDecl",
          localId: "v.0",
          init: { kind: "dynKeyGet", key: { kind: "toString", operand: ref("i.0", F64), type: STRING, loc }, value: d, type: DYN, loc },
          loc,
        },
        {
          kind: "varDecl",
          localId: "r.0",
          init: {
            kind: "callValue",
            callee: ref("f.0", fnT),
            args: [ref("v.0", DYN), ref("i.0", F64), d].slice(0, arity),
            type: retT,
            loc,
          },
          loc,
        },
        {
          kind: "varDecl",
          localId: "rn.0",
          init: { kind: "arrIntrinsic", method: "length", receiver: ref("r.0", retT), args: [], type: F64, loc },
          loc,
        },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "j.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: ref("j.0", F64), right: ref("rn.0", F64), type: BOOL, loc },
          update: { kind: "assign", localId: "j.0", value: { kind: "bin", op: "+", left: ref("j.0", F64), right: num(1), type: F64, loc }, loc },
          body: [
            {
              kind: "exprStmt",
              expr: {
                kind: "arrIntrinsic",
                method: "push",
                receiver: ref("out.0", outT),
                args: [{ kind: "arrayGet", arr: ref("r.0", retT), index: ref("j.0", F64), type: elemT, loc }],
                type: F64,
                loc,
              },
              loc,
            },
          ],
          loc,
        },
      ]),
      loc,
    },
    { kind: "return", value: ref("out.0", outT), loc },
  ];
  return {
    name,
    params: [
      { localId: "d.0", name: "d", type: DYN },
      { localId: "f.0", name: "f", type: fnT },
      { localId: "m.0", name: "m", type: STRING },
      { localId: "full.0", name: "full", type: STRING },
    ],
    returnType: outT,
    locals: [
      { id: "d.0", name: "d", type: DYN, mutable: false },
      { id: "f.0", name: "f", type: fnT, mutable: false },
      { id: "m.0", name: "m", type: STRING, mutable: false },
      { id: "full.0", name: "full", type: STRING, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "v.0", name: "v", type: DYN, mutable: false },
      { id: "r.0", name: "r", type: retT, mutable: false },
      { id: "rn.0", name: "rn", type: F64, mutable: false },
      { id: "j.0", name: "j", type: F64, mutable: true },
      { id: "out.0", name: "out", type: outT, mutable: false },
    ],
    body,
    loc,
  };
}

/** Interned `%dyn.filter.<n>` — one per (element type, callback arity). */
export function dynFilterHelper(L: Lowerer, elemT: IrType, arity: number, loc: SrcLoc): string {
  const key = `dynfilter:${typeKey(elemT)}:${arity}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%dyn.filter.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  L.liftedFns.push(buildDynFilterFn(name, elemT, arity, loc));
  return name;
}

/** out = []; n = d.length; for (i..n) { v = d[i]; if (f(v, i, d)) out.push(
 * check<T>(v)); } return out; — with the receiver-kind gate up front. The
 * length reads ONCE (the checked-dynamic tree is immutable under the static surface), the
 * element reads through the canonical-index keyed read, the callback gets
 * whatever prefix of (element, index, receiver) it declares — the element
 * and receiver as dyn values, exactly what `unknown` code sees. A hole,
 * or an index the callback has shrunk the array past, is skipped
 * (`whenPresent`). */
function buildDynFilterFn(name: string, elemT: IrType, arity: number, loc: SrcLoc): IrFunction {
  const outT = arrayOf(elemT);
  const fnT = funcOf([DYN, F64, DYN].slice(0, arity), BOOL);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const d = ref("d.0", DYN);
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: { kind: "dynTest", test: "array", negated: true, value: d, type: BOOL, loc },
      then: dynRecvThrows(d, ref("m.0", STRING), ref("full.0", STRING), loc),
      else_: null,
      loc,
    },
    {
      kind: "varDecl",
      localId: "n.0",
      init: {
        kind: "dynCheck",
        value: { kind: "dynKeyGet", key: { kind: "strLit", value: "length", type: STRING, loc }, value: d, type: DYN, loc },
        type: F64,
        loc,
      },
      loc,
    },
    { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: ref("n.0", F64), type: BOOL, loc },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc }, loc },
      body: whenPresent(d, ref("i.0", F64), loc, [
        {
          kind: "varDecl",
          localId: "v.0",
          init: { kind: "dynKeyGet", key: { kind: "toString", operand: ref("i.0", F64), type: STRING, loc }, value: d, type: DYN, loc },
          loc,
        },
        {
          kind: "if",
          cond: {
            kind: "callValue",
            callee: ref("f.0", fnT),
            args: [ref("v.0", DYN), ref("i.0", F64), d].slice(0, arity),
            type: BOOL,
            loc,
          },
          then: [
            {
              kind: "exprStmt",
              expr: {
                kind: "arrIntrinsic",
                method: "push",
                receiver: ref("out.0", outT),
                args: [{ kind: "dynCheck", value: ref("v.0", DYN), type: elemT, loc }],
                type: F64,
                loc,
              },
              loc,
            },
          ],
          else_: null,
          loc,
        },
      ]),
      loc,
    },
    { kind: "return", value: ref("out.0", outT), loc },
  ];
  return {
    name,
    params: [
      { localId: "d.0", name: "d", type: DYN },
      { localId: "f.0", name: "f", type: fnT },
      { localId: "m.0", name: "m", type: STRING },
      { localId: "full.0", name: "full", type: STRING },
    ],
    returnType: outT,
    locals: [
      { id: "d.0", name: "d", type: DYN, mutable: false },
      { id: "f.0", name: "f", type: fnT, mutable: false },
      { id: "m.0", name: "m", type: STRING, mutable: false },
      { id: "full.0", name: "full", type: STRING, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "v.0", name: "v", type: DYN, mutable: false },
      { id: "out.0", name: "out", type: outT, mutable: false },
    ],
    body,
    loc,
  };
}
