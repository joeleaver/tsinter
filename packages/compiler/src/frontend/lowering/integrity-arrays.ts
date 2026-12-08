/* SEMANTICS.md S156 (typed-freeze PR 2): the integrity checks of a typed
 * array's writes, as lifted IR functions (`%ti.<n>`, integrity-helpers.ts
 * `lift`), and the guards the integrity pass (integrity-writes.ts) puts in
 * front of each write to an array type something freezes.
 *
 * Every write path of a typed array is one of: an element store
 * (`arraySet`, including destructuring targets), a `length` store (the
 * `%arr.setLength.<n>` helper), an array-mutator intrinsic (`push`,
 * `pushSpread`, `pop`, `shift`, the removal `splice`, and `sort` inside the
 * `%arr.sort.<n>` helper) or a lowered mutator helper (`%arr.unshift`,
 * `%arr.splice`, `%arr.reverse`, `%arr.fill`, `%arr.copyWithin`). The guard
 * hoists the operands in evaluation order, then
 *
 *   isUndef(a)? || typedLevel(a) == 0 || %ti.check(a, ...)
 *
 * and runs the write unchanged. The bodies of the lowered helpers are not
 * guarded again: their one call site is.
 *
 * A check runs Node's algorithm up to its first refused step, on the
 * array as it is before the operation (each one checked against Node over
 * 40,000 random dense cases). Where Node writes before it refuses (a
 * sealed array's `shift` and `splice` move elements down before the delete
 * that throws; a `splice` that inserts at the end writes the items that
 * fit), the check makes those writes itself, raw, then throws. An element
 * store and a `length` store answer false in sloppy code (the write is
 * skipped) and throw in strict code; a mutator throws in both modes.
 *
 * Holes: this tier stores a hole as the element's undefined (S119 (b),
 * S122), and Node's steps on a non-extensible array differ for a hole (a
 * hole's store is an add, its delete succeeds). So once the program has
 * made a hole and the array holds an undefined, every check past the ones
 * a hole cannot change stops by name (a run-time SC1090). */
import { BOOL, F64, STRING, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { levelOf, lift } from "./integrity-helpers.js";
import { addMessage, deleteMessage, readOnlyMessage, str } from "./integrity-messages.js";

type ArrT = IrType & { kind: "array" };

/** A check, by the operation it checks. */
export type ArrayCheck =
  | "set" | "setLength" | "push" | "pop" | "shift" | "unshift" | "splice"
  | "sort" | "sortCmp" | "reverse" | "fill" | "copyWithin";

/** The lowered mutator helpers whose calls are checked (and whose bodies
 * are not), by name prefix, with the check each one gets. */
export const CHECKED_HELPERS: ReadonlyMap<string, ArrayCheck> = new Map([
  ["%arr.unshift.", "unshift"], ["%arr.splice.", "splice"], ["%arr.reverse.", "reverse"],
  ["%arr.fill.", "fill"], ["%arr.copyWithin.", "copyWithin"], ["%arr.setLength.", "setLength"],
]);

/** The checked helper `name` calls, or null. */
export function checkedHelper(name: string): ArrayCheck | null {
  const m = /^(%arr\.[A-Za-z]+\.)\d+$/.exec(name);
  return m === null ? null : CHECKED_HELPERS.get(m[1]!) ?? null;
}

/** The array-mutator intrinsics, and the check each one gets. */
export const MUTATOR_INTRINSICS: ReadonlyMap<string, ArrayCheck> = new Map([
  ["push", "push"], ["pushSpread", "push"], ["pop", "pop"], ["shift", "shift"], ["splice", "splice"], ["sort", "sort"],
]);

const RECV = "[object Array]";
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
type BinOp = "+" | "-" | "<" | "<=" | ">" | ">=" | "===" | "!==" | ">>>";
const bin = (op: BinOp, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op, left, right, type: op === "+" || op === "-" || op === ">>>" ? F64 : BOOL, loc });
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const or = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
const ifThen = (cond: IrExpr, then: IrStmt[], loc: SrcLoc, else_: IrStmt[] | null = null): IrStmt => ({ kind: "if", cond, then, else_, loc });
const decl = (localId: string, init: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "varDecl", localId, init, loc });
const assign = (localId: string, value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "assign", localId, value, loc });
const ret = (value: boolean, loc: SrcLoc): IrStmt => ({ kind: "return", value: { kind: "boolLit", value, type: BOOL, loc }, loc });
const len = (a: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc });
const keyOf = (i: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "toString", operand: i, type: STRING, loc });
const whileLoop = (cond: IrExpr, body: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "while", cond, body, loc });

/** Is `i` an array index (an integer in [0, 2^32 - 2])? */
const isIndex = (i: IrExpr, loc: SrcLoc): IrExpr =>
  and(bin("===", i, bin(">>>", i, num(0, loc), loc), loc), bin("!==", i, num(4294967295, loc), loc), loc);

/** The parameters each check takes past the array. */
function extraParams(check: ArrayCheck, arrT: ArrT, cmpT: IrType | null): { id: string; type: IrType }[] {
  const f = (id: string): { id: string; type: IrType } => ({ id, type: F64 });
  switch (check) {
    case "set": return [f("i.0")];
    case "setLength": return [f("m.0")];
    case "push": case "unshift": return [f("c.0")];
    case "splice": return [f("s.0"), f("d.0"), { id: "x.0", type: arrT }];
    case "sortCmp": return [{ id: "f.0", type: cmpT! }];
    case "fill": return [f("s.0"), f("e.0")];
    case "copyWithin": return [f("t.0"), f("s.0"), f("e.0")];
    default: return [];
  }
}

/** The `%ti` check of `check` on arrays of `arrT`: (a, ...) → bool, true
 * when the operation goes ahead (`sloppy`: an element or `length` store
 * in sloppy code, refused by answering false). Called only on an array
 * whose level is not 0. */
export function arrayCheckHelper(L: Lowerer, arrT: ArrT, check: ArrayCheck, sloppy: boolean, cmpT: IrType | null, loc: SrcLoc): string {
  const quiet = sloppy && (check === "set" || check === "setLength");
  const key = `ti.a:${typeKey(arrT)}:${check}:${quiet ? "s" : "x"}${cmpT !== null ? `:${typeKey(cmpT)}` : ""}`;
  const params = [{ id: "a.0", type: arrT as IrType }, ...extraParams(check, arrT, cmpT)];
  const locals = ["lv.0", "n.0", "k.0", "j.0", "w.0", "z.0"].map((id) => ({ id, type: F64 }));
  return lift(L, key, params, locals, BOOL, loc, () => {
    const a = ref("a.0", arrT, loc);
    const v = (id: string): IrExpr => ref(id, F64, loc);
    const lv = v("lv.0");
    const n = v("n.0");
    const refuse = (message: IrExpr): IrStmt => quiet
      ? ret(false, loc)
      : { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc };
    const add = (k: IrExpr): IrStmt => refuse(addMessage(keyOf(k, loc), loc));
    const ro = (k: IrExpr): IrStmt => refuse(readOnlyMessage(keyOf(k, loc), str(RECV, loc), loc));
    const roLength = refuse(readOnlyMessage(str("length", loc), str(RECV, loc), loc));
    const del = (k: IrExpr): IrStmt => refuse(deleteMessage(keyOf(k, loc), str(RECV, loc), loc));
    const frozen = bin(">=", lv, num(3, loc), loc);
    const sealed = bin(">=", lv, num(2, loc), loc);
    const holes: IrStmt = ifThen({ kind: "arrHasUndef", arr: a, holes: true, type: BOOL, loc }, [{
      kind: "runtimeFence",
      code: "SC1090",
      message: `${checkName(check)} on a non-extensible, sealed or frozen array that may hold holes is not supported yet (a write past an array's end leaves undefined where Node keeps a hole, and Node's answer here tells them apart — SEMANTICS.md S119, S156)`,
      loc,
    }], loc);
    const minus1 = (e: IrExpr): IrExpr => bin("-", e, num(1, loc), loc);
    /** `local = ToIntegerOrInfinity(x)` resolved against the length
     * (negative from the end, clamped to [0, n]). */
    const relative = (local: string, x: IrExpr): IrStmt[] => [
      decl(local, { kind: "libCall", fn: "math.trunc", args: [x], type: F64, loc }, loc),
      ifThen({ kind: "libCall", fn: "num.isNaN", args: [v(local)], type: BOOL, loc }, [assign(local, num(0, loc), loc)], loc),
      ifThen(bin("<", v(local), num(0, loc), loc), [
        assign(local, bin("+", n, v(local), loc), loc),
        ifThen(bin("<", v(local), num(0, loc), loc), [assign(local, num(0, loc), loc)], loc),
      ], loc, [ifThen(bin(">", v(local), n, loc), [assign(local, n, loc)], loc)]),
    ];
    const get = (arr: IrExpr, i: IrExpr): IrExpr => ({ kind: "arrayGet", arr, index: i, type: arrT.elem, loc });
    /** Raw stores `a[k + to] = a[k + from]` for k from `k0` while `k < end`. */
    const moveDown = (k0: IrExpr, end: IrExpr, to: IrExpr, from: IrExpr): IrStmt[] => [
      assign("k.0", k0, loc),
      whileLoop(bin("<", v("k.0"), end, loc), [
        { kind: "arraySet", arr: a, index: bin("+", v("k.0"), to, loc), value: get(a, bin("+", v("k.0"), from, loc)), loc },
        assign("k.0", bin("+", v("k.0"), num(1, loc), loc), loc),
      ], loc),
    ];
    const head: IrStmt[] = [decl("lv.0", levelOf(a, loc), loc), decl("n.0", len(a, loc), loc), decl("k.0", num(0, loc), loc)];
    const yes = ret(true, loc);
    const body = ((): IrStmt[] => {
      switch (check) {
        case "set": {
          const i = v("i.0");
          // Not an index: today's path (it traps).
          return [ifThen(isIndex(i, loc), [ifThen(bin(">=", i, n, loc), [add(i)], loc), holes, ifThen(frozen, [ro(i)], loc)], loc), yes];
        }
        case "setLength": {
          const m = v("m.0");
          // An invalid length: the store's own RangeError.
          return [
            ifThen(bin("!==", m, bin(">>>", m, num(0, loc), loc), loc), [yes], loc),
            ifThen(frozen, [roLength], loc),
            ifThen(and(sealed, bin("<", m, n, loc), loc), [holes, del(minus1(n))], loc),
            yes,
          ];
        }
        case "push":
          return [ifThen(bin(">", v("c.0"), num(0, loc), loc), [add(n)], loc), ifThen(frozen, [roLength], loc), yes];
        case "pop":
          return [
            ifThen(bin("===", n, num(0, loc), loc), [ifThen(frozen, [roLength], loc), yes], loc),
            holes,
            ifThen(sealed, [del(minus1(n))], loc),
            yes,
          ];
        case "shift":
          return [
            ifThen(bin("===", n, num(0, loc), loc), [ifThen(frozen, [roLength], loc), yes], loc),
            holes,
            ifThen(bin("<", lv, num(2, loc), loc), [yes], loc),
            ifThen(frozen, [ifThen(bin(">=", n, num(2, loc), loc), [ro(num(0, loc))], loc, [del(num(0, loc))])], loc),
            // Sealed: the elements move down, then the last one's delete
            // throws.
            ...moveDown(num(0, loc), minus1(n), num(0, loc), num(1, loc)),
            del(minus1(n)),
          ];
        case "unshift": {
          const c = v("c.0");
          return [
            ifThen(bin(">", c, num(0, loc), loc), [
              holes,
              ifThen(bin(">", n, num(0, loc), loc), [add(minus1(bin("+", n, c, loc)))], loc, [add(num(0, loc))]),
            ], loc),
            ifThen(frozen, [roLength], loc),
            yes,
          ];
        }
        case "splice": {
          const x = ref("x.0", arrT, loc);
          const st = v("w.0");
          const dc = v("z.0");
          const c = v("j.0");
          const kept = bin("-", n, dc, loc);
          const i = bin("+", st, v("k.0"), loc);
          return [
            holes,
            ...relative("w.0", v("s.0")),
            decl("z.0", { kind: "libCall", fn: "math.trunc", args: [v("d.0")], type: F64, loc }, loc),
            ifThen(or({ kind: "libCall", fn: "num.isNaN", args: [dc], type: BOOL, loc }, bin("<", dc, num(0, loc), loc), loc), [assign("z.0", num(0, loc), loc)], loc),
            ifThen(bin(">", dc, bin("-", n, st, loc), loc), [assign("z.0", bin("-", n, st, loc), loc)], loc),
            decl("j.0", len(x, loc), loc),
            // More items than removed: the tail moves up first, an add.
            // With no tail, the items are stored in order until one is an
            // add (or, frozen, the first is read-only).
            ifThen(bin(">", c, dc, loc), [
              ifThen(bin("<", st, kept, loc), [add(minus1(bin("+", kept, c, loc)))], loc),
              assign("k.0", num(0, loc), loc),
              whileLoop(bin("<", v("k.0"), c, loc), [
                ifThen(bin(">=", i, n, loc), [add(i)], loc),
                ifThen(frozen, [ro(i)], loc),
                { kind: "arraySet", arr: a, index: i, value: get(x, v("k.0")), loc },
                assign("k.0", bin("+", v("k.0"), num(1, loc), loc), loc),
              ], loc),
              yes,
            ], loc),
            // Fewer: the tail moves down, then the deletes from the end.
            ifThen(bin("<", c, dc, loc), [
              ifThen(bin("<", lv, num(2, loc), loc), [yes], loc),
              ifThen(frozen, [ifThen(bin("<", st, kept, loc), [ro(bin("+", st, c, loc))], loc, [del(minus1(n))])], loc),
              ...moveDown(st, kept, c, dc),
              del(minus1(n)),
            ], loc),
            // As many: the items' stores, then the length's.
            ifThen(frozen, [ifThen(bin("===", c, num(0, loc), loc), [roLength], loc, [ro(st)])], loc),
            yes,
          ];
        }
        case "sort":
        case "sortCmp": {
          // Frozen, V8 sorts a copy (the comparator's calls) before the
          // first store throws.
          const sortCopy: IrStmt[] = check === "sortCmp"
            ? [{ kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "toSorted", receiver: a, args: [ref("f.0", cmpT!, loc)], type: arrT, loc }, loc }]
            : [];
          return [ifThen(bin("<", n, num(2, loc), loc), [yes], loc), holes, ifThen(frozen, [...sortCopy, ro(num(0, loc))], loc), yes];
        }
        case "reverse":
          return [ifThen(bin("<", n, num(2, loc), loc), [yes], loc), holes, ifThen(frozen, [ro(num(0, loc))], loc), yes];
        case "fill":
          return [
            ...relative("w.0", v("s.0")),
            ...relative("z.0", v("e.0")),
            ifThen(bin("<", v("w.0"), v("z.0"), loc), [holes, ifThen(frozen, [ro(v("w.0"))], loc)], loc),
            yes,
          ];
        case "copyWithin": {
          const to = v("w.0");
          const fr = v("z.0");
          const count = v("j.0");
          return [
            ...relative("w.0", v("t.0")),
            ...relative("z.0", v("s.0")),
            ...relative("j.0", v("e.0")),
            assign("j.0", bin("-", count, fr, loc), loc),
            ifThen(bin("<", bin("-", n, to, loc), count, loc), [assign("j.0", bin("-", n, to, loc), loc)], loc),
            ifThen(bin(">", count, num(0, loc), loc), [
              holes,
              // Copying backward (the ranges overlap, the target past the
              // source) stores the last element first.
              ifThen(frozen, [ifThen(and(bin("<", fr, to, loc), bin("<", to, bin("+", fr, count, loc), loc), loc), [ro(minus1(bin("+", to, count, loc)))], loc, [ro(to)])], loc),
            ], loc),
            yes,
          ];
        }
      }
    })();
    return [...head, ...body];
  });
}

/** How a check names its operation in the holes stop. */
function checkName(check: ArrayCheck): string {
  switch (check) {
    case "set": return "an element write";
    case "setLength": return "a 'length' write";
    case "sortCmp": return "Array.prototype.sort";
    default: return `Array.prototype.${check}`;
  }
}

/** The `%ti` presence helper of arrays of `arrT`: (a) → 0 | 2, what
 * isSealed/isFrozen need beyond the level (an element is a data
 * property). A non-extensible array of holes only has none, so once the
 * program has made a hole an array holding undefined stops by name. */
export function arrayPresenceHelper(L: Lowerer, arrT: ArrT, loc: SrcLoc): string {
  return lift(L, `ti.ap:${typeKey(arrT)}`, [{ id: "a.0", type: arrT }], [], F64, loc, () => {
    const a = ref("a.0", arrT, loc);
    return [
      ifThen(bin("===", len(a, loc), num(0, loc), loc), [{ kind: "return", value: num(0, loc), loc }], loc),
      ifThen({ kind: "arrHasUndef", arr: a, holes: true, type: BOOL, loc }, [{
        kind: "runtimeFence",
        code: "SC1090",
        message: "Object.isFrozen/isSealed of a non-extensible array that may hold holes is not supported yet (a write past an array's end leaves undefined where Node keeps a hole, and Node's answer tells them apart — SEMANTICS.md S119, S156)",
        loc,
      }], loc),
      { kind: "return", value: num(2, loc), loc },
    ];
  });
}

/** What the integrity pass gives the array guards. */
export interface ArrayGuardCx {
  L: Lowerer;
  /** Is `t` an array type something freezes? */
  frozenArray: (t: IrType) => t is ArrT;
  /** `es` bound in evaluation order (a hidden local each, unless reading
   * it again is free and nothing after it can change it). */
  hideAll: (es: IrExpr[], out: IrStmt[]) => IrExpr[];
  sloppyAt: (loc: SrcLoc) => boolean;
  /** Nodes already guarded (the pass leaves them alone). */
  guarded: WeakSet<object>;
  mayHoldUndef: (e: IrExpr) => boolean;
}

/** The guard's condition: the operation goes ahead. */
function goAhead(a: IrExpr, maybeUndef: boolean, call: IrExpr, loc: SrcLoc): IrExpr {
  const level: IrExpr = { kind: "unary", op: "!", operand: { kind: "typedLevel", value: a, nonzero: true, type: BOOL, loc }, type: BOOL, loc };
  const base = or(level, call, loc);
  return maybeUndef ? or({ kind: "isUndef", operand: a, type: BOOL, loc }, base, loc) : base;
}

/** An element store to a frozen array type, guarded; null otherwise. */
export function guardArraySet(cx: ArrayGuardCx, s: IrStmt & { kind: "arraySet" }): IrStmt[] | null {
  const t = s.arr.type;
  if (!cx.frozenArray(t) || cx.guarded.has(s)) return null;
  const out: IrStmt[] = [];
  const maybeUndef = cx.mayHoldUndef(s.arr);
  const [a, i, value] = cx.hideAll([s.arr, s.index, s.value], out) as [IrExpr, IrExpr, IrExpr];
  const write: IrStmt = { ...s, arr: a, index: i, value };
  cx.guarded.add(write);
  const call: IrExpr = { kind: "call", callee: arrayCheckHelper(cx.L, t, "set", cx.sloppyAt(s.loc), null, s.loc), args: [a, i], type: BOOL, loc: s.loc };
  out.push(ifThen(goAhead(a, maybeUndef, call, s.loc), [write], s.loc));
  return out;
}

/** A `length` store (`%arr.setLength.<n>(a, m)` as a statement) to a
 * frozen array type, guarded; null otherwise. */
export function guardSetLength(cx: ArrayGuardCx, s: IrStmt & { kind: "exprStmt" }): IrStmt[] | null {
  const e = s.expr;
  if (e.kind !== "call" || checkedHelper(e.callee) !== "setLength" || cx.guarded.has(e)) return null;
  const t = e.args[0]!.type;
  if (!cx.frozenArray(t)) return null;
  const out: IrStmt[] = [];
  const maybeUndef = cx.mayHoldUndef(e.args[0]!);
  const [a, m] = cx.hideAll(e.args, out) as [IrExpr, IrExpr];
  const store: IrExpr = { ...e, args: [a, m] };
  cx.guarded.add(store);
  const call: IrExpr = { kind: "call", callee: arrayCheckHelper(cx.L, t, "setLength", cx.sloppyAt(s.loc), null, s.loc), args: [a, m], type: BOOL, loc: s.loc };
  out.push(ifThen(goAhead(a, maybeUndef, call, s.loc), [{ ...s, expr: store }], s.loc));
  return out;
}

/** A mutator (an intrinsic or a checked helper's call) on a frozen array
 * type, guarded: its operands bound, the check, then the mutator itself.
 * Null when `e` is none, or is guarded already. A `length` store reached
 * here is not a statement of its own, which no lowering makes: it throws
 * (a lowerer bug, not a program's). */
export function guardArrayMutator(cx: ArrayGuardCx, e: IrExpr): IrExpr | null {
  if (cx.guarded.has(e)) return null;
  let check: ArrayCheck | null = null;
  let operands: IrExpr[];
  if (e.kind === "arrIntrinsic") {
    check = MUTATOR_INTRINSICS.get(e.method) ?? null;
    operands = [e.receiver, ...e.args];
  } else if (e.kind === "call") {
    check = checkedHelper(e.callee);
    operands = e.args;
  } else {
    return null;
  }
  if (check === null || operands.length === 0) return null;
  const t = operands[0]!.type;
  if (!cx.frozenArray(t)) return null;
  if (check === "setLength") throw new Error("lowerer bug: a 'length' store outside a statement of its own");
  const loc = e.loc;
  const out: IrStmt[] = [];
  const maybeUndef = cx.mayHoldUndef(operands[0]!);
  const [a, ...xs] = cx.hideAll(operands, out) as [IrExpr, ...IrExpr[]];
  const op: IrExpr = e.kind === "arrIntrinsic" ? { ...e, receiver: a, args: xs } : { ...e, args: [a, ...xs] } as IrExpr;
  cx.guarded.add(op);
  let args: IrExpr[];
  let cmpT: IrType | null = null;
  const method = e.kind === "arrIntrinsic" ? e.method : null;
  switch (check) {
    case "push":
      args = [method === "pushSpread" ? len(xs[0]!, loc) : num(xs.length, loc)];
      break;
    case "unshift":
      // (a, at, items): unshift's `at` is 0.
      args = [len(xs[1]!, loc)];
      break;
    case "splice":
      args = method === "splice"
        ? [xs[0]!, xs[1] ?? num(Infinity, loc), { kind: "arrayLit", elems: [], type: t, loc }]
        : [xs[0]!, xs[1]!, xs[2]!];
      break;
    case "sort":
      if (xs.length > 0) {
        check = "sortCmp";
        cmpT = xs[0]!.type;
        args = [xs[0]!];
      } else {
        args = [];
      }
      break;
    case "fill":
      // (a, value, start, end)
      args = [xs[1]!, xs[2]!];
      break;
    case "copyWithin":
      args = [xs[0]!, xs[1]!, xs[2]!];
      break;
    default:
      args = [];
  }
  const call: IrExpr = { kind: "call", callee: arrayCheckHelper(cx.L, t, check, false, cmpT, loc), args: [a, ...args], type: BOOL, loc };
  out.push({ kind: "exprStmt", expr: goAhead(a, maybeUndef, call, loc), loc });
  return { kind: "seqExpr", stmts: out, result: op, type: e.type, loc };
}

/** Is `fn` a lowered mutator helper whose body the pass leaves alone (its
 * call site is checked)? */
export const uncheckedBody = (fn: string): boolean => checkedHelper(fn) !== null;
