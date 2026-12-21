/* `new Map(entries)`: seeding a Map from an array of pairs or a dyn value. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  VOID,
  typeEquals,
} from "../../../ir/nodes.js";
import { optionalArmOf, undefinedAsAbsent } from "../exprs/undef-values.js";
import { asDynOperand } from "../exprs/unary.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { getElemExpr } from "./loop-builders.js";

/** `new Map(entries)` from a tuple-array VALUE — any `[K, V][]`-typed
   * expression (a variable, a .map() result, a sorted entries spread), not
   * just the pair-literal form classes/new-collections.ts handles inline.
   * Desugars to a
   * direct call of a synthetic function that constructs the empty map and
   * set()s each pair in array order — JS-exact: pairs are visited in
   * insertion order and a later duplicate key overwrites while keeping the
   * first occurrence's position (set()'s own contract). Null when the
   * argument isn't a matching tuple array (the caller keeps its fence). */
  export function lowerMapSeedArrayNew(L: Lowerer, argNode: ts.Expression,
    mapT: IrType & { kind: "map" },): IrExpr | null {
    if (ts.isSpreadElement(argNode)) return null;
    // GH #632: a `[K, V][] | undefined` seed's undefined arm is no seed.
    // (A plain seed's slot undefined is tested where the seed is passed.)
    const lowered = L.lowerExpr(argNode);
    const seed = optionalArmOf(L, lowered.type) !== null
      ? undefinedAsAbsent(L, lowered, (t) => ({ kind: "arrayLit", elems: [], type: t, loc: locOf(argNode) }))
      : lowered;
    if ((seed.type.kind === "jsval" || seed.type.kind === "dyn") && L.sharedDynamic &&
        (mapT.value.kind === "dyn" || mapT.value.kind === "f64" || mapT.value.kind === "string" || mapT.value.kind === "bool") &&
        (mapT.key.kind === "string" || mapT.key.kind === "f64")) {
      return lowerMapSeedDyn(L, asDynOperand(seed), mapT, locOf(argNode));
    }
    if (seed.type.kind !== "array" || seed.type.elem.kind !== "record") return null;
    const elem = seed.type.elem;
    const shape = L.shapes.get(elem.shapeId);
    if (!shape?.tuple || shape.fields.length !== 2) return null;
    const kT = shape.fields.find((f) => f.name === "0")!.type;
    const vT = shape.fields.find((f) => f.name === "1")!.type;
    // a value shared with dynamic code (jsval) enters a dyn-valued map as the same value
    if (!typeEquals(kT, mapT.key) || !(typeEquals(vT, mapT.value) || (vT.kind === "jsval" && mapT.value.kind === "dyn"))) return null;
    const loc = locOf(argNode);
    const key = `seed:${typeKey(mapT.key)}:${typeKey(mapT.value)}:${elem.shapeId}`;
    let helper = L.mapHofHelpers.get(key);
    if (!helper) {
      helper = `%map.seed.${L.mapHofHelpers.size}`;
      L.mapHofHelpers.set(key, helper);
      L.liftedFns.push(buildMapSeedFn(mapT, helper, seed.type, elem, kT, vT, loc));
    }
    // GH #104 (SEMANTICS.md S119): a seed slot holding undefined is no
    // seed — `new Map(u)` is empty.
    return { kind: "call", callee: helper, args: [undefinedAsAbsent(L, seed, { kind: "arrayLit", elems: [], type: seed.type, loc })], type: mapT, loc };
  }

/** `new Map(rows.map((r) => [r.id, r]))` where the pairs are the dynamic
   * value (paperclip's drizzle rows, shared with dynamic code): Node's walk
   * over the array — each entry's "0" and "1" members, a later duplicate
   * key overwriting in place — into a dyn-valued map. A seed that is not
   * an array at run time, or an entry that is not an object, stops by
   * name (Node walks any iterable / throws its TypeError); a key that is
   * not the map's key type is the checked boundary's fence (S122). */
  function lowerMapSeedDyn(L: Lowerer, seed: IrExpr, mapT: IrType & { kind: "map" }, loc: SrcLoc): IrExpr {
    const name = `%map.seedDyn.${typeKey(mapT.key)}.${typeKey(mapT.value)}`;
    if (!L.liftedFns.some((f) => f.name === name)) {
      const r = (id: string, t: IrType): IrExpr => ({ kind: "varRef", localId: id, type: t, loc });
      const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
      const s = (v: string): IrExpr => ({ kind: "strLit", value: v, type: STRING, loc });
      const fence = (what: string): IrStmt => ({ kind: "runtimeFence", code: "SC1090", message: `new Map over ${what} is not supported yet [SC1090 at a dynamic Map seed]`, loc });
      const e = r("e.0", DYN);
      L.liftedFns.push({
        name,
        params: [{ localId: "a.0", name: "a", type: DYN }],
        returnType: mapT,
        locals: [
          { id: "a.0", name: "a", type: DYN, mutable: false },
          { id: "m.0", name: "m", type: mapT, mutable: false },
          { id: "i.0", name: "i", type: F64, mutable: true },
          { id: "e.0", name: "e", type: DYN, mutable: false },
        ],
        body: [
          { kind: "if", cond: { kind: "unary", op: "!", operand: { kind: "dynTest", test: "array", value: r("a.0", DYN), type: BOOL, loc }, type: BOOL, loc }, then: [fence("a dynamic value that is not an array (Node walks any iterable)")], else_: null, loc },
          { kind: "varDecl", localId: "m.0", init: { kind: "mapNew", type: mapT, loc }, loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
            cond: { kind: "bin", op: "<", left: r("i.0", F64), right: { kind: "libCall", fn: "dyn.arrLen", args: [r("a.0", DYN)], type: F64, loc }, type: BOOL, loc },
            update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: r("i.0", F64), right: num(1), type: F64, loc }, loc },
            body: [
              { kind: "varDecl", localId: "e.0", init: { kind: "libCall", fn: "dyn.arrAt", args: [r("a.0", DYN), r("i.0", F64)], type: DYN, loc }, loc },
              {
                kind: "if",
                cond: {
                  kind: "unary",
                  op: "!",
                  operand: { kind: "logical", op: "||", left: { kind: "dynTest", test: "array", value: e, type: BOOL, loc }, right: { kind: "dynTest", test: "object", value: e, type: BOOL, loc }, type: BOOL, loc },
                  type: BOOL,
                  loc,
                },
                then: [fence("an entry that is not an object (Node throws its TypeError)")],
                else_: null,
                loc,
              },
              {
                kind: "exprStmt",
                expr: {
                  kind: "mapIntrinsic",
                  method: "set",
                  receiver: r("m.0", mapT),
                  args: [
                    { kind: "dynCheck", value: { kind: "dynKeyGet", value: e, key: s("0"), type: DYN, loc }, type: mapT.key, loc },
                    mapT.value.kind === "dyn"
                      ? { kind: "dynKeyGet", value: e, key: s("1"), type: DYN, loc }
                      : { kind: "dynCheck", value: { kind: "dynKeyGet", value: e, key: s("1"), type: DYN, loc }, type: mapT.value, loc },
                  ],
                  type: VOID,
                  loc,
                },
                loc,
              },
            ],
            loc,
          },
          { kind: "return", value: r("m.0", mapT), loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [seed], type: mapT, loc };
  }

/** The seeding loop, from existing IR nodes:
   *
   *   m = new Map();
   *   for (i = 0; i < a.length; i++) { e = a[i]; m.set(e[0], e[1]); }
   *   return m;
   *
   * No user code runs mid-loop (keys/values are plain reads), so the length
   * read's freshness is unobservable — it re-reads anyway, matching the
   * array iterator `new Map(arr)` drains in JS. */
  function buildMapSeedFn(mapT: IrType & { kind: "map" }, name: string,
    arrT: IrType & { kind: "array" },
    tupleT: IrType & { kind: "record" },
    kT: IrType,
    vT: IrType,
    loc: SrcLoc,): IrFunction {
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const e = ref("e.0", tupleT);
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "m.0", init: { kind: "mapNew", type: mapT, loc }, loc },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: {
          kind: "bin",
          op: "<",
          left: ref("i.0", F64),
          right: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: F64, loc },
          type: BOOL,
          loc,
        },
        update: {
          kind: "assign",
          localId: "i.0",
          value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [
          { kind: "varDecl", localId: "e.0", init: getElemExpr(arrT, tupleT, loc), loc },
          {
            kind: "exprStmt",
            expr: {
              kind: "mapIntrinsic",
              method: "set",
              receiver: ref("m.0", mapT),
              args: [
                { kind: "recordGet", obj: e, shapeId: tupleT.shapeId, field: "0", type: kT, loc },
                vT.kind === "jsval" && mapT.value.kind === "dyn"
                  ? { kind: "dynFromJsval", value: { kind: "recordGet", obj: e, shapeId: tupleT.shapeId, field: "1", type: vT, loc }, type: DYN, loc }
                  : { kind: "recordGet", obj: e, shapeId: tupleT.shapeId, field: "1", type: vT, loc },
              ],
              type: VOID,
              loc,
            },
            loc,
          },
        ],
        loc,
      },
      { kind: "return", value: ref("m.0", mapT), loc },
    ];
    return {
      name,
      params: [{ localId: "a.0", name: "a", type: arrT }],
      returnType: mapT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "m.0", name: "m", type: mapT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "e.0", name: "e", type: tupleT, mutable: false },
      ],
      body,
      loc,
    };
  }
