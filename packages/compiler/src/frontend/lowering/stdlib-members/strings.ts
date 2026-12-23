/* String members (Step 2B): startsWith/endsWith with a position, split
 * with a limit, lastIndexOf with a fromIndex, substr, concat
 * (lowerStringMemberExtra), codePointAt (codePointAtOn) and
 * String.fromCodePoint (lowerStringFromCodePoint). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  F64,
  STRING,
  UNDEFINED_T,
  VOID,
  arrayOf,
  typeEquals,
  typeKey,
  isUnitType,
  type IrExpr,
  type IrStmt,
  type IrType,
} from "../../../ir/nodes.js";
import { bindOnce, droppableStatic } from "../exprs/operands.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { withArguments } from "../thenables/void-argument.js";
import {
  num,
  ref,
  bin,
  or,
  and,
  isNaNOf,
  truncOf,
  floorOf,
  ternary,
  strLen,
  arrLen,
  decl,
  assign,
  ifThen,
  ret,
  exprStmt,
  whileLoop,
  internHelper,
  optionalNumber,
  stringArg,
  guardedRecv,
} from "./shared.js";

/* ── strings ─────────────────────────────────────────────────────────── */

/** The string members above on a stdlib string receiver; null otherwise. */
export function lowerStringMemberExtra(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (L.chainBlocked(access, call)) return null;
  const name = access.name.text;
  const args = call.arguments;
  const n = args.length;
  const wanted =
    ((name === "startsWith" || name === "endsWith" || name === "lastIndexOf" || name === "split") && n === 2) ||
    (name === "substr" && n <= 2) ||
    name === "concat" ||
    (name === "codePointAt" && n === 1);
  if (!wanted) return null;
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "string") return null;
  if (!L.isStdlibMember(access)) return null;
  if (args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  // Probe the argument kinds first: a declined form must not leave half a
  // lowering behind (lowering is IR construction, so a probe is free).
  const recv = guardedRecv(L, access);
  if (recv.type.kind !== "string") return null;

  if (name === "startsWith" || name === "endsWith") {
    // String.prototype.startsWith(search, position): the search runs at
    // clamp(ToIntegerOrInfinity(position), 0, len) — exactly the start
    // substring() takes (NaN 0, negatives 0, past the end len), so the
    // suffix's own startsWith is the answer. endsWith(search, endPosition)
    // likewise over the prefix substring(0, end), an absent end being len.
    const search = stringArg(L, args[0]!);
    if (!search) return null;
    const pos = optionalNumber(L, args[1]!, num(name === "startsWith" ? 0 : Infinity, loc));
    if (!pos) return null;
    return withArguments(L, [{ value: recv }, { value: search }, pos], loc, ([recv, search, pos]) => bindOnce(L, recv!, loc, (r) =>
      bindOnce(L, search!, loc, (s) =>
        bindOnce(L, pos!, loc, (p) => {
          const part: IrExpr = {
            kind: "strIntrinsic",
            method: "substring",
            receiver: r,
            args: name === "startsWith" ? [p] : [num(0, loc), p],
            type: STRING,
            loc,
          };
          return { kind: "strIntrinsic", method: name, receiver: part, args: [s], type: BOOL, loc };
        }),
      ),
    ));
  }

  if (name === "split") {
    // split(separator, limit) over a STRING separator: lim = ToUint32(limit)
    // (2^32 - 1 when undefined); the result is the first lim pieces of the
    // unlimited split, which is the spec's loop stopping at lim (and [] for
    // lim 0). The limit evaluates before the split runs.
    // A separator holding undefined is ABSENT (Node: [S], or [] when lim
    // is 0) — tested on the raw value, before anything ToStrings it.
    if (ts.isSpreadElement(args[0]!)) return null;
    const sep = L.lowerExpr(args[0]!);
    if (sep.type.kind !== "string") return null;
    const lim = optionalNumber(L, args[1]!, num(4294967295, loc));
    if (!lim) return null;
    const resT = arrayOf(STRING);
    return withArguments(L, [{ value: recv }, { value: sep }, lim], loc, ([recv, sep, lim]) => bindOnce(L, recv!, loc, (r) =>
      bindOnce(L, sep!, loc, (s) =>
        bindOnce(L, bin(">>>", lim!, num(0, loc), loc), loc, (l) => {
          const limited: IrExpr = {
            kind: "arrIntrinsic",
            method: "slice",
            receiver: { kind: "strIntrinsic", method: "split", receiver: r, args: [s], type: resT, loc },
            args: [num(0, loc), l],
            type: resT,
            loc,
          };
          if (!mayHoldSlotUndef(s)) return limited;
          const whole: IrExpr = { kind: "ternary", cond: bin("===", l, num(0, loc), loc), then: { kind: "arrayLit", elems: [], type: resT, loc }, else_: { kind: "arrayLit", elems: [r], type: resT, loc }, type: resT, loc };
          return { kind: "ternary", cond: { kind: "isUndef", operand: s, type: BOOL, loc }, then: whole, else_: limited, type: resT, loc };
        }),
      ),
    ));
  }

  if (name === "lastIndexOf") {
    // lastIndexOf(search, position): numPos = ToNumber(position), NaN is
    // +Infinity; start = clamp(ToIntegerOrInfinity(numPos), 0, len); the
    // answer is the last match at an index <= start — the plain
    // lastIndexOf over the prefix that ends start + searchLen in.
    const search = stringArg(L, args[0]!);
    if (!search) return null;
    const posRaw = L.lowerExpr(args[1]!);
    let pos: IrExpr;
    if (posRaw.type.kind === "f64") pos = posRaw;
    else if (isUnitType(posRaw.type) && posRaw.type.kind === "undefinedT") {
      pos = droppableStatic(posRaw) ? num(NaN, loc) : { kind: "seqExpr", stmts: [exprStmt(posRaw, loc)], result: num(NaN, loc), type: F64, loc };
    } else return null;
    return bindOnce(L, recv, loc, (r) =>
      bindOnce(L, search, loc, (s) =>
        bindOnce(L, pos, loc, (p) =>
          bindOnce(L, ternary(isNaNOf(p, loc), num(Infinity, loc), truncOf(p, loc), F64, loc), loc, (t) => {
            const start = ternary(bin("<", t, num(0, loc), loc), num(0, loc), t, F64, loc);
            const prefix: IrExpr = {
              kind: "strIntrinsic",
              method: "substring",
              receiver: r,
              args: [num(0, loc), bin("+", start, strLen(s, loc), loc)],
              type: STRING,
              loc,
            };
            return { kind: "libCall", fn: "string.lastIndexOf", args: [prefix, s], type: F64, loc };
          }),
        ),
      ),
    );
  }

  if (name === "substr") {
    // Annex B substr(start, length): the start resolves exactly as slice's
    // (negatives from the end, clamped), then the length clamps to what
    // is left (NaN and negatives are 0, an absent length is the rest) —
    // substring(0, length) over the slice is that clamp.
    const start = n >= 1 ? optionalNumber(L, args[0]!, num(0, loc)) : { value: num(0, loc) };
    if (!start) return null;
    const len = n >= 2 ? optionalNumber(L, args[1]!, num(Infinity, loc)) : { value: num(Infinity, loc) };
    if (!len) return null;
    return withArguments(L, [{ value: recv }, start, len], loc, ([recv, start, len]) => bindOnce(L, recv!, loc, (r) =>
      bindOnce(L, start!, loc, (a) =>
        bindOnce(L, len!, loc, (b) => ({
          kind: "strIntrinsic",
          method: "substring",
          receiver: { kind: "strIntrinsic", method: "slice", receiver: r, args: [a], type: STRING, loc },
          args: [num(0, loc), b],
          type: STRING,
          loc,
        })),
      ),
    ));
  }

  if (name === "concat") {
    // concat(...strings): ToString of each argument, appended in order.
    let out: IrExpr = recv;
    for (const a of args) {
      const s = stringArg(L, a);
      if (!s) return null;
      out = { kind: "strConcat", left: out, right: s, type: STRING, loc };
    }
    return out;
  }

  if (name === "codePointAt") return codePointAtOn(L, call, recv, L.irTypeOf(call));
  return null;
}

/** `s.codePointAt(pos)` over the string `recv` (call's one argument), typed
 * `resultT`: `number | undefined`, or — on the WasmGC lanes — a plain
 * number whose miss is the slot's undefined (S119); null otherwise. */
export function codePointAtOn(L: Lowerer, call: ts.CallExpression, recv: IrExpr, resultT: IrType): IrExpr | null {
  const loc = locOf(call);
  const args = call.arguments;
  // codePointAt(pos): ToIntegerOrInfinity(pos); undefined outside
  // [0, len); a lead surrogate followed by a trail answers the pair's
  // code point, anything else the code unit itself.
  const pos = optionalNumber(L, args[0]!, num(0, loc));
  if (!pos) return null;
  // Without strictNullChecks (a JavaScript source) the checker types the
  // result `number`: on the WasmGC lanes an f64 slot holds the miss as
  // the slot's undefined (S119), which reads back as Node's undefined.
  const slotForm = resultT.kind === "f64";
  if (resultT.kind !== "union" && !slotForm) return null;
  const undefTag = resultT.kind === "union" ? L.armTag(resultT.unionId, UNDEFINED_T) : -1;
  const numTag = resultT.kind === "union" ? L.armTag(resultT.unionId, F64) : -1;
  if (!slotForm && (undefTag < 0 || numTag < 0)) return null;
  const helper = internHelper(
    L,
    `str.codePointAt:${typeKey(resultT)}`,
    "str.codePointAt",
    [{ id: "s.0", type: STRING }, { id: "i.0", type: F64 }],
    [{ id: "n.0", type: F64 }, { id: "t.0", type: F64 }, { id: "c.0", type: F64 }, { id: "d.0", type: F64 }],
    resultT,
    loc,
    () => {
      const s = ref("s.0", STRING, loc);
      const t = ref("t.0", F64, loc);
      const nn = ref("n.0", F64, loc);
      const c = ref("c.0", F64, loc);
      const d = ref("d.0", F64, loc);
      const wrapNum = (v: IrExpr): IrExpr => (resultT.kind === "union" ? { kind: "unionWrap", unionId: resultT.unionId, tag: numTag, value: v, type: resultT, loc } : v);
      const miss: IrExpr = resultT.kind === "union"
        ? {
            kind: "unionWrap",
            unionId: resultT.unionId,
            tag: undefTag,
            value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
            type: resultT,
            loc,
          }
        : ({ kind: "slotUndef", type: F64, loc } as IrExpr);
      const at = (i: IrExpr): IrExpr => ({ kind: "strIntrinsic", method: "charCodeAt", receiver: s, args: [i], type: F64, loc });
      return [
        decl("n.0", strLen(s, loc), loc),
        decl("t.0", truncOf(ref("i.0", F64, loc), loc), loc),
        ifThen(isNaNOf(t, loc), [assign("t.0", num(0, loc), loc)], loc),
        ifThen(or(bin("<", t, num(0, loc), loc), bin(">=", t, nn, loc), loc), [ret(miss, loc)], loc),
        decl("c.0", at(t), loc),
        decl("d.0", num(0, loc), loc),
        ifThen(
          and(and(bin(">=", c, num(0xd800, loc), loc), bin("<=", c, num(0xdbff, loc), loc), loc), bin("<", bin("+", t, num(1, loc), loc), nn, loc), loc),
          [
            assign("d.0", at(bin("+", t, num(1, loc), loc)), loc),
            ifThen(
              and(bin(">=", d, num(0xdc00, loc), loc), bin("<=", d, num(0xdfff, loc), loc), loc),
              [ret(wrapNum(bin("+", bin("+", bin("*", bin("-", c, num(0xd800, loc), loc), num(0x400, loc), loc), bin("-", d, num(0xdc00, loc), loc), loc), num(0x10000, loc), loc)), loc)],
              loc,
            ),
          ],
          loc,
        ),
        ret(wrapNum(c), loc),
      ];
    },
  );
  return withArguments(L, [{ value: recv }, pos], loc, (args) => ({ kind: "call", callee: helper, args, type: resultT, loc }));
}

/** `String.fromCodePoint(...codePoints)` on THE String global: each code
 * point must be an integral number in [0, 0x10FFFF] — anything else throws
 * V8's `RangeError: Invalid code point <ToString(value)>` at that argument;
 * the rest become one code unit or a surrogate pair. Null for other
 * receivers. */
export function lowerStringFromCodePoint(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (call.questionDotToken || access.questionDotToken) return null;
  if (L.stdlibGlobalMember(access, "String") !== "fromCodePoint") return null;
  const loc = locOf(call);
  const arrT = arrayOf(F64);
  let packed: IrExpr;
  const spread = call.arguments.find(ts.isSpreadElement);
  if (spread) {
    if (call.arguments.length !== 1) return null;
    const v = L.lowerExpr(spread.expression);
    if (!typeEquals(v.type, arrT)) return null;
    packed = { kind: "arrIntrinsic", method: "slice", receiver: v, args: [], type: arrT, loc };
  } else {
    const elems: IrExpr[] = [];
    for (const a of call.arguments) {
      const v = L.lowerExpr(a);
      if (v.type.kind !== "f64") return null;
      elems.push(v);
    }
    packed = { kind: "arrayLit", elems, type: arrT, loc };
  }
  const helper = internHelper(
    L,
    "str.fromCodePoint",
    "str.fromCodePoint",
    [{ id: "a.0", type: arrT }],
    [{ id: "o.0", type: arrT }, { id: "n.0", type: F64 }, { id: "i.0", type: F64 }, { id: "c.0", type: F64 }],
    STRING,
    loc,
    () => {
      const a = ref("a.0", arrT, loc);
      const o = ref("o.0", arrT, loc);
      const i = ref("i.0", F64, loc);
      const c = ref("c.0", F64, loc);
      const push = (v: IrExpr): IrStmt => exprStmt({ kind: "arrIntrinsic", method: "push", receiver: o, args: [v], type: F64, loc }, loc);
      const invalid = or(or(bin("!==", truncOf(c, loc), c, loc), bin("<", c, num(0, loc), loc), loc), bin(">", c, num(0x10ffff, loc), loc), loc);
      const message: IrExpr = { kind: "strConcat", left: { kind: "strLit", value: "Invalid code point ", type: STRING, loc }, right: { kind: "toString", operand: bin("+", c, num(0, loc), loc), type: STRING, loc }, type: STRING, loc }; // ToNumber first: a slot's undefined reads NaN
      const off = bin("-", c, num(0x10000, loc), loc);
      return [
        decl("o.0", { kind: "arrayLit", elems: [], type: arrT, loc }, loc),
        decl("n.0", arrLen(a, loc), loc),
        decl("i.0", num(0, loc), loc),
        decl("c.0", num(0, loc), loc),
        whileLoop(bin("<", i, ref("n.0", F64, loc), loc), [
          assign("c.0", { kind: "arrayGet", arr: a, index: i, type: F64, loc }, loc),
          ifThen(invalid, [
            exprStmt({
              kind: "libCall",
              fn: "error.nodeThrow",
              args: [num(2, loc), { kind: "strLit", value: "", type: STRING, loc }, message],
              type: VOID,
              loc,
            }, loc),
          ], loc),
          ifThen(
            bin("<", c, num(0x10000, loc), loc),
            [push(c)],
            loc,
            [push(bin("+", floorOf(bin("/", off, num(0x400, loc), loc), loc), num(0xd800, loc), loc)), push(bin("+", bin("%", off, num(0x400, loc), loc), num(0xdc00, loc), loc))],
          ),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        ret({ kind: "libCall", fn: "string.fromCharCode", args: [o], type: STRING, loc }, loc),
      ];
    },
  );
  return { kind: "call", callee: helper, args: [packed], type: STRING, loc };
}
