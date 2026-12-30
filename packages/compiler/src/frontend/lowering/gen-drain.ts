/* `[...it]` over a GENERATOR-BACKED iterable: a generator, a class whose
 * `[Symbol.iterator]()` answers one, or an iterable record
 * (lower-iterables' genIterableOpenCall).
 *
 * Node's array spread runs the iteration protocol to exhaustion: GetIterator
 * once, then next() until a result is done, appending each value. It never
 * calls return() (the iterator finished on its own), and a throw from
 * next() propagates with nothing appended after it. The drain is an
 * interned lifted function doing exactly that over the generator —
 *
 *   function (g) { const out = []; while (true) { const r = g.next(); if (r.done) return out; out.push(r.value); } }
 *
 * — so a doneless iterator loops forever, as Node's spread of an infinite
 * iterator does. */
import type { Lowerer } from "./lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, arrayOf, typeEquals, typeKey } from "../../ir/nodes.js";
import { genResultRecord } from "../types/generators.js";
import { extractYieldValue } from "./lower-generators.js";

type GenType = IrType & { kind: "generator" };

const drainHelpers = new WeakMap<Lowerer, Map<string, string>>();

/** The drain of the already-open generator `gen` into a fresh array of
 * `outElem` (the destination literal's element: the generator's own
 * element type, or a union holding it as an arm). Null when the element
 * does not go into `outElem` or the generator has no per-element
 * extraction — the spread keeps its fence. */
export function genDrainCall(L: Lowerer, gen: IrExpr & { type: GenType }, outElem: IrType, loc: SrcLoc): IrExpr | null {
  const genT = gen.type;
  if (genT.yieldT.kind === "void") return null;
  if (genT.nextT.kind !== "undefinedT" && genT.nextT.kind !== "dyn") return null;
  if (!typeEquals(outElem, genT.yieldT) && (outElem.kind !== "union" || L.armTag(outElem.unionId, genT.yieldT) < 0)) return null;
  const recT = genResultRecord(genT.yieldT, genT.retT, L.shapes, L.unions);
  if (!recT) return null;
  const valueT = L.shapes.get(recT.shapeId)!.fields.find((f) => f.name === "value")!.type;
  const resRef: IrExpr = { kind: "varRef", localId: "res.0", type: recT, loc };
  const valueRead: IrExpr = { kind: "recordGet", obj: resRef, shapeId: recT.shapeId, field: "value", type: valueT, loc };
  const element = extractYieldValue(L, genT, valueT, valueRead, loc);
  if (!element) return null;
  const outT = arrayOf(outElem);
  let helpers = drainHelpers.get(L);
  if (!helpers) drainHelpers.set(L, (helpers = new Map()));
  const key = `${typeKey(genT)}:${typeKey(outElem)}`;
  let name = helpers.get(key);
  if (!name) {
    name = `%gen.drain.${helpers.size}`;
    helpers.set(key, name);
    // (Every caller has tested it.)
    const gRef: IrExpr = { kind: "varRef", localId: "g.0", type: genT, known: true, loc };
    const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: outT, loc };
    const loop: IrStmt[] = [
      { kind: "varDecl", localId: "res.0", init: { kind: "genResume", mode: "next", gen: gRef, arg: null, type: recT, loc }, loc },
      {
        kind: "if",
        cond: { kind: "recordGet", obj: resRef, shapeId: recT.shapeId, field: "done", type: BOOL, loc },
        then: [{ kind: "return", value: outRef, loc }],
        else_: null,
        loc,
      },
      {
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [L.coerceToExpected(element, outElem)], type: F64, loc },
        loc,
      },
    ];
    L.liftedFns.push({
      name,
      params: [{ localId: "g.0", name: "g", type: genT }],
      returnType: outT,
      locals: [
        { id: "g.0", name: "g", type: genT, mutable: false },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "res.0", name: "res", type: recT, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
        { kind: "while", cond: { kind: "boolLit", value: true, type: BOOL, loc }, body: loop, loc },
        // Doneless iterators never leave the loop; satisfies the
        // all-paths-return rule (the retag-helper convention).
        { kind: "throw", value: { kind: "strLit", value: "tsinter: internal error: generator drain fell through", type: STRING, loc }, throws: "nothing", loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [gen], type: outT, loc };
}
