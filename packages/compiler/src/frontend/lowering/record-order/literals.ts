/* GH #132's order notes on object literals: a literal's spelled key
 * order, and the order a literal with spreads takes from its
 * contributors. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, isArrayIndexKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import {
  NUMS,
  type Field,
  num,
  ref,
  isUndef,
  not,
  or,
  bin,
  ifThen,
  arrLen,
  at,
  assign,
  decl,
  ret,
  whileLoop,
  getF,
  ordOf,
  MARKER,
  setOrd,
  emptyOrder,
} from "./ir.js";
import { dispatch } from "./key-walk.js";
import { testable, undefTest, orderedShape, orderFields, fastPresent, lift } from "./shape.js";
import { storesKeys } from "./makers.js";
import { noteUndecided } from "./undecided.js";
import { addKey, materializeHelper } from "./writes.js";

/** The order an object literal's own keys take when the literal spells
 * `names` in that order: integer keys ascending first, then as spelled. */
function spelledOrder(fields: Field[], names: string[]): number[] {
  const idx = names.map((n) => fields.findIndex((f) => f.name === n)).filter((i) => i >= 0);
  const seen = new Set<number>();
  const uniq = idx.filter((i) => (seen.has(i) ? false : (seen.add(i), true)));
  const ints = uniq.filter((i) => isArrayIndexKey(fields[i]!.name)).sort((a, b) => a - b);
  return [...ints, ...uniq.filter((i) => !isArrayIndexKey(fields[i]!.name))];
}

/** An object literal of an ordered shape spelling `names` (no spreads):
 * Node gives every spelled key its place in spelling order, an undefined
 * value included. The record takes the literal's order when the spelling
 * is not the fast path's (statically: a spelling out of declared order, or
 * an optional dynamic field left out), or when a spelled optional field in
 * `maybeUndef` holds undefined at run time. Answers `lit` itself, through
 * an interned `%ord.<n>(t) -> t`, or `lit` unchanged when nothing can need
 * it. */
export function orderNoteLiteral(L: Lowerer, lit: IrExpr, shapeId: string, names: string[], maybeUndef: string[], loc: SrcLoc): IrExpr {
  for (const name of maybeUndef) noteUndecided(L, shapeId, name, loc);
  storesKeys(lit, shapeId);
  const shape = orderedShape(L, shapeId);
  if (shape === null) return lit;
  const fields = orderFields(shape);
  const order = spelledOrder(fields, names);
  const fastOrder = fields.map((_, i) => i).filter((i) => order.includes(i));
  const leftOutDyn = fields.some((f, i) => f.optional === true && (f.type.kind === "dyn" || f.type.kind === "jsval") && !order.includes(i));
  // GH #227: on a hybrid, a spelled added key (non-index) is a marker at its
  // first spelling; the fast path holds only while every declared key is
  // spelled before every added one.
  const seq: number[] = [...order];
  if (shape.indexValue !== undefined) {
    const firstAdded = names.findIndex((n) => !fields.some((f) => f.name === n) && !isArrayIndexKey(n));
    const seen = new Set<string>();
    const markers: { at: number }[] = [];
    names.forEach((n, k) => {
      if (fields.some((f) => f.name === n) || isArrayIndexKey(n) || seen.has(n)) return;
      seen.add(n);
      markers.push({ at: k });
    });
    if (firstAdded >= 0) {
      // rebuild the sequence in spelling order: declared field numbers (as
      // spelledOrder ranks them: index fields first) and markers
      const ints = order.filter((i) => isArrayIndexKey(fields[i]!.name));
      const rest: number[] = [];
      const placed = new Set<number>();
      const mset = new Set(markers.map((m) => m.at));
      names.forEach((n, k) => {
        const i = fields.findIndex((f) => f.name === n);
        if (i >= 0 && !isArrayIndexKey(n) && !placed.has(i)) {
          placed.add(i);
          rest.push(i);
        } else if (mset.has(k)) rest.push(MARKER);
      });
      seq.length = 0;
      seq.push(...ints, ...rest);
    }
  }
  const hybridReorders = seq.some((v, k) => v === MARKER && seq.slice(k + 1).some((x) => x !== MARKER)) ||
    (shape.indexValue !== undefined && names.some((n) => isArrayIndexKey(n) && !fields.some((f) => f.name === n)));
  const always = leftOutDyn || hybridReorders || order.some((v, k) => v !== fastOrder[k]);
  const tested = always ? [] : maybeUndef.map((nm) => fields.find((f) => f.name === nm)).filter((f): f is Field => f !== undefined && f.optional === true);
  if (!always && tested.length === 0) return lit;
  const recT: IrType = { kind: "record", shapeId };
  const vec: IrExpr = {
    kind: "arrayLit",
    elems: [...fields.map((_, i) => num(order.includes(i) ? 1 : 0, loc)), ...seq.map((i) => num(i, loc))],
    type: NUMS,
    loc,
  };
  const helper = lift(L, `ord.lit:${shapeId}:${seq.join(",")}:${always ? "*" : tested.map((f) => f.name).join(",")}`, [{ id: "t.0", type: recT }], [], recT, loc, () => {
    const t = ref("t.0", recT, loc);
    if (always) return [setOrd(t, shapeId, vec, loc), ret(t, loc)];
    const cond = tested.map((f) => undefTest(getF(t, shapeId, f, loc), loc)).reduce((x, y) => or(x, y, loc));
    return [ifThen(cond, [setOrd(t, shapeId, vec, loc)], loc), ret(t, loc)];
  });
  return { kind: "call", callee: helper, args: [lit], type: recT, loc };
}

/** A record literal without the spreads' key snapshots (copies.ts
 * spreadSnapshotEntry: pure reads), for one that stores no order. */
export function withoutSnapshots<T extends IrExpr>(e: T): T {
  return e.kind === "recordLit" ? { ...e, fields: e.fields.filter((f) => !f.name.startsWith("%ordsnap.")) } : e;
}

/** The record literal inside an order note (`%ord.<n>(lit, …)`, of a
 * literal this file or a spread noted), free of the spreads' key snapshots,
 * when its own fields say its whole order: a spelling, or a spread literal
 * whose `spreadKeys` are known, of a shape with no optional field (where an
 * undefined value may or may not be a key). A caller that builds the fresh
 * object itself, in that order, needs no stored one. Else null. */
export function notedFreshLiteral(L: Lowerer, e: IrExpr): (IrExpr & { kind: "recordLit" }) | null {
  if (e.kind !== "call" || !/^%ord\.\d+$/.test(e.callee) || e.type.kind !== "record") return null;
  const lit = e.args[0];
  if (lit?.kind !== "recordLit" || lit.type.kind !== "record" || lit.type.shapeId !== e.type.shapeId || lit.spreadKeys === null) return null;
  if (L.shapes.get(e.type.shapeId)?.fields.some((f) => f.optional === true) !== false) return null;
  return withoutSnapshots(lit);
}

/** Per pass, the helper answering the key order a spread's note stores
 * (`%ord.<n>` → `%ord.<m>(...sources, ...tests) -> number[]`), made when
 * asked for. */
const vectorsByPass = new WeakMap<Lowerer, Map<string, () => string>>();

function orderVectors(L: Lowerer): Map<string, () => string> {
  let m = vectorsByPass.get(L);
  if (m === undefined) vectorsByPass.set(L, (m = new Map()));
  return m;
}

/** The spread literal inside its order note, and the order vector that note
 * would store: for a caller that builds the fresh object itself and whose
 * keys only the run knows (a source whose records keep their own order, an
 * optional field, a conditional spread). The vector reads the snapshots and
 * tests the literal's fields take, so it evaluates after them. Null for
 * anything else. */
export function runTimeFreshLiteral(L: Lowerer, e: IrExpr): { lit: IrExpr & { kind: "recordLit" }; order: IrExpr } | null {
  if (e.kind !== "call" || e.type.kind !== "record") return null;
  const vector = orderVectors(L).get(e.callee);
  const lit = e.args[0];
  if (vector === undefined || lit?.kind !== "recordLit") return null;
  return { lit, order: { kind: "call", callee: vector(), args: e.args.slice(1), type: NUMS, loc: e.loc } };
}

/** An object literal with spreads (`{ ...o, k: v }`) of an ordered shape:
 * Node's result has the contributors' keys in contribution order — each
 * spread source's own keys in ITS order, each property's name — a key
 * keeping its first position, an undefined value included. The result
 * always takes that order (a spread copies anyway). Spread sources are
 * records (`shapeId`, a pure read); a source key the result shape lacks
 * drops, the spread's width rule, and so does one `without` names. A name
 * with `when` (a conditional spread's) enters only where that boolean, a
 * pure read, holds. */
export type SpreadPart = { name: string; when?: IrExpr } | { spread: IrExpr; shapeId: string; snap?: true; without?: readonly string[] };

export function orderNoteSpread(L: Lowerer, lit: IrExpr, shapeId: string, parts: SpreadPart[], loc: SrcLoc, fastSkip = false, risky: string[] = []): IrExpr {
  const shape = orderedShape(L, shapeId);
  if (shape === null) return lit;
  const fields = orderFields(shape);
  const n = fields.length;
  const recT: IrType = { kind: "record", shapeId };
  const spreads = parts.filter((x): x is Exclude<SpreadPart, { name: string }> => "spread" in x);
  const params = [{ id: "t.0", type: recT }, ...spreads.map((x, k) => ({ id: `s${k}.0`, type: x.snap === true ? NUMS : { kind: "record", shapeId: x.shapeId } as IrType }))];
  const whens = parts.flatMap((x) => ("name" in x && x.when !== undefined ? [x.when] : []));
  params.push(...whens.map((_, k) => ({ id: `w${k}.0`, type: BOOL })));
  const key = `ord.spr:${shapeId}:${parts.map((x) => ("name" in x ? `${x.when !== undefined ? "?" : ""}${JSON.stringify(x.name)}` : `...${x.snap === true ? "#" : ""}${x.shapeId}${x.without?.length ? `-${JSON.stringify(x.without)}` : ""}`)).join(",")}${fastSkip ? `:skip:${risky.join(",")}` : ""}`;
  const locals = [{ id: "a.0", type: NUMS }, { id: "ks.0", type: NUMS }, { id: "k.0", type: F64 }, { id: "v.0", type: F64 }, { id: "c.0", type: F64 }, { id: "j.0", type: F64 }];
  const t = ref("t.0", recT, loc);
  // A copy that may keep its fast path: the test that answers it as it is.
  const skip = (): IrStmt[] => {
    // every source on the fast path: the copy's fast path already
    // answers its keys in Node's order
    // (a copy's sources are records, never snapshots)
    const anyOrdered = spreads
      .map((x, k) => (orderedShape(L, x.shapeId) === null ? null : not(isUndef(ordOf(ref(`s${k}.0`, params[k + 1]!.type, loc), x.shapeId, loc), loc), loc)))
      .filter((e): e is IrExpr => e !== null);
    // a source field holding undefined that the copy makes optional:
    // only an order keeps its key
    for (const name of risky) {
      const srcShape = L.shapes.get(spreads[0]!.shapeId)!;
      const sf = srcShape.fields.find((f) => f.name === name);
      if (sf !== undefined && testable(sf.type)) anyOrdered.push(undefTest(getF(ref("s0.0", params[1]!.type, loc), spreads[0]!.shapeId, sf, loc), loc));
    }
    return [anyOrdered.length === 0 ? ret(t, loc) : ifThen(not(anyOrdered.reduce((x, y) => or(x, y, loc)), loc), [ret(t, loc)], loc)];
  };
  // The body that leaves the keys, in Node's order, in the vector `a`.
  const collect = (): IrStmt[] => {
    const a = ref("a.0", NUMS, loc);
    const ks = ref("ks.0", NUMS, loc);
    const k = ref("k.0", F64, loc);
    const v = ref("v.0", F64, loc);
    const add = (i: number): IrStmt[] => addKey(n, a, num(i, loc), num(isArrayIndexKey(fields[i]!.name) ? 1 : 0, loc), "c.0", "j.0", loc);
    const body: IrStmt[] = [decl("a.0", emptyOrder(n, loc), loc)];
    let sj = 0;
    let wj = 0;
    for (const part of parts) {
      if ("name" in part) {
        const i = fields.findIndex((f) => f.name === part.name);
        const cond = part.when === undefined ? null : ref(`w${wj++}.0`, BOOL, loc);
        if (i >= 0) body.push(...(cond === null ? add(i) : [ifThen(cond, add(i), loc)]));
        continue;
      }
      const srcShape = L.shapes.get(part.shapeId)!;
      const srcFields = orderFields(srcShape);
      const target = (sf: Field): number => (part.without?.includes(sf.name) === true ? -1 : fields.findIndex((f) => f.name === sf.name));
      const src = ref(`s${sj}.0`, params[sj + 1]!.type, loc);
      const srcOrdered = part.snap === true || orderedShape(L, part.shapeId) !== null;
      // the source's keys: the snapshot taken at the spread, its order, or
      // the fast path's materialized
      if (srcOrdered) {
        body.push(
          ...(part.snap === true
            ? [assign("ks.0", src, loc)]
            : [
                assign("ks.0", ordOf(src, part.shapeId, loc), loc),
                ifThen(isUndef(ks, loc), [assign("ks.0", { kind: "call", callee: materializeHelper(L, srcShape, loc), args: [src], type: NUMS, loc }, loc)], loc),
              ]),
          assign("k.0", num(srcFields.length, loc), loc),
          whileLoop(bin("<", k, arrLen(ks, loc), loc), [
            assign("v.0", at(ks, k, loc), loc),
            assign("k.0", bin("+", k, num(1, loc), loc), loc),
            ifThen(bin(">=", v, num(0, loc), loc), dispatch(v, srcFields.length, (si) => {
              const ti = target(srcFields[si]!);
              return ti >= 0 ? add(ti) : [];
            }, loc), loc),
          ], loc),
        );
      } else {
        // a source that keeps no order: its declared fields, S091 rule
        srcFields.forEach((sf) => {
          const ti = target(sf);
          if (ti < 0) return;
          const has = fastPresent(L, sf, src, part.shapeId, loc);
          body.push(...(has === null ? add(ti) : [ifThen(has, add(ti), loc)]));
        });
      }
      sj++;
    }
    return body;
  };
  const a = ref("a.0", NUMS, loc);
  const helper = lift(L, key, params, locals, recT, loc, () => [...(fastSkip ? skip() : []), ...collect(), setOrd(t, shapeId, a, loc), ret(t, loc)]);
  // The same keys as a vector of their own, for a literal that becomes a
  // dynamic object and not a record (runTimeFreshLiteral).
  if (!fastSkip) orderVectors(L).set(helper, () => lift(L, `${key}:vector`, params.slice(1), locals, NUMS, loc, () => [...collect(), ret(a, loc)]));
  return { kind: "call", callee: helper, args: [lit, ...spreads.map((x) => x.spread), ...whens], type: recT, loc };
}
