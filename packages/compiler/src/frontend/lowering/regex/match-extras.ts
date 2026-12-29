/* GH #656: match rows that carry their named members.
 *
 * A match row is an honest string[] ([whole, ...captures]); in typed code
 * its `index`, `input` and `groups` live in hidden companions
 * (exec-companion.ts) that only typed reads of the binding see. Once a
 * pass finds a match shared with dynamic code (match-crossing.ts,
 * LowererMode.matchRows), every producer of a match row (exec, a
 * non-global match, matchAll's drain) also gives the row the array-extras
 * table (array-extras/table.ts) Node's match array has:
 *
 *   { index: <start of the match>, input: <the subject>, groups }
 *
 * `groups` is undefined when the pattern has no named group, else a
 * null-prototype object of each name (in pattern order) to its capture,
 * the participating one of duplicate names. A global match's every-match
 * array is a plain array in Node too, so it takes no table.
 *
 * Each producer becomes a call of one lifted helper per kind, its
 * operands passed in the order JavaScript evaluates them. */
import type { Lowerer } from "../lowerer.js";
import { hasOwn } from "../array-extras/table.js";
import { noteExtrasCore } from "../array-extras/live.js";
import { isUndefExpr } from "../exprs/undef-values.js";
import { BOOL, DYN, F64, JSVAL, REGEX, STRING, VOID, arrayOf, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { NUMS, bin, helperName, num, ref, strLit } from "./ir-helpers.js";
import { markIterator } from "./match-iterator.js";
import { noteMatchProducer } from "./match-crossing.js";

const ROW = arrayOf(STRING);
const ROWS = arrayOf(ROW);
type RegexNode = IrExpr & { kind: "regexIntrinsic" };

const len = (a: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc });
const at = (a: IrExpr, i: IrExpr, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "arrayGet", arr: a, index: i, type, loc });
const marshal = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsMarshal", value, type: JSVAL, loc });
const local = (id: string, type: IrType) => ({ id, name: id.split(".")[0]!, type, mutable: true });
const param = (id: string, type: IrType) => ({ localId: id, name: id.split(".")[0]!, type });
const ret = (value: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });

/** `%regex.mrow.N(row, index, input, names)`: gives `row` its table.
 * `names` is the regex's groupNames (empty without a named group). */
function rowTableHelper(L: Lowerer, loc: SrcLoc): string {
  return helperName(L, "mrow", (name) => {
    const row = (): IrExpr => ref("row.0", ROW, loc);
    const names = (): IrExpr => ref("names.0", ROW, loc);
    const g = (): IrExpr => ref("g.0", JSVAL, loc);
    const k = (): IrExpr => ref("k.0", F64, loc);
    const nm = (): IrExpr => ref("nm.0", STRING, loc);
    const v = (): IrExpr => ref("v.0", STRING, loc);
    const nullProto: IrExpr = L.coerceToExpected({ kind: "libCall", fn: "dyn.objCreateNullProto", args: [], type: DYN, loc }, JSVAL);
    // A later duplicate of a name takes its slot only when it took part
    // (at most one of them does).
    const setGroup: IrStmt = {
      kind: "if",
      cond: { kind: "logical", op: "||", left: { kind: "unary", op: "!", operand: isUndefExpr(v(), false, loc), type: BOOL, loc }, right: { kind: "unary", op: "!", operand: hasOwn(g(), nm(), loc), type: BOOL, loc }, type: BOOL, loc },
      then: [{ kind: "exprStmt", expr: { kind: "jsOp", op: "setIdx", args: [g(), marshal(nm(), loc), marshal(v(), loc)], type: VOID, loc } as IrExpr, loc }],
      else_: null,
      loc,
    };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "g.0", init: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, loc },
      {
        kind: "if",
        cond: bin(">", len(names(), loc), num(0, loc), loc),
        then: [
          { kind: "assign", localId: "g.0", value: nullProto, loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: "k.0", init: num(0, loc), loc },
            cond: bin("<", k(), len(names(), loc), loc),
            update: { kind: "assign", localId: "k.0", value: bin("+", k(), num(1, loc), loc), loc },
            body: [
              { kind: "varDecl", localId: "nm.0", init: at(names(), k(), STRING, loc), loc },
              {
                kind: "if",
                cond: { kind: "strEq", negated: true, left: nm(), right: strLit("", loc), type: BOOL, loc },
                then: [{ kind: "varDecl", localId: "v.0", init: at(row(), bin("+", k(), num(1, loc), loc), STRING, loc), loc }, setGroup],
                else_: null,
                loc,
              },
            ],
            loc,
          } as IrStmt,
        ],
        else_: null,
        loc,
      },
      {
        kind: "exprStmt",
        expr: {
          kind: "arrExtras",
          value: row(),
          table: {
            kind: "jsOp",
            op: "objLit",
            args: [
              marshal(strLit("index", loc), loc), marshal(ref("index.0", F64, loc), loc),
              marshal(strLit("input", loc), loc), marshal(ref("input.0", STRING, loc), loc),
              marshal(strLit("groups", loc), loc), g(),
            ],
            type: JSVAL,
            loc,
          },
          type: VOID,
          loc,
        } as IrExpr,
        loc,
      },
      ret(null, loc),
    ];
    return {
      name,
      params: [param("row.0", ROW), param("index.0", F64), param("input.0", STRING), param("names.0", ROW)],
      returnType: VOID,
      locals: [local("row.0", ROW), local("index.0", F64), local("input.0", STRING), local("names.0", ROW), local("g.0", JSVAL), local("k.0", F64), local("nm.0", STRING), local("v.0", STRING)],
      body,
      loc,
    };
  });
}

const groupNamesOf = (re: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "regexIntrinsic", method: "groupNames", receiver: re, args: [], type: ROW, loc });

/** The producer `e` (a regexIntrinsic exec/execInto/match/matchInto/
 * matchAll/matchAllInto) whose rows carry their tables, or `e` itself
 * outside matchRows mode. A matchAll drain is also marked as the
 * iterator (match-iterator.ts) unless `mark` is false: the drain of a
 * for-of over the call itself, which nothing else can reach. */
export function withMatchExtras(L: Lowerer, e: IrExpr, mark = true): IrExpr {
  if (e.kind === "regexIntrinsic") noteMatchProducer(L);
  if (!L.matchRows || !L.sharedDynamic || e.kind !== "regexIntrinsic") return e;
  const loc = e.loc;
  noteExtrasCore(L, ROW);
  const fresh = (): IrExpr => ({ kind: "arrayLit", elems: [], type: NUMS, loc });
  const table = rowTableHelper(L, loc);
  switch (e.method) {
    case "exec":
    case "execInto":
    case "match":
    case "matchInto":
      return oneRow(L, e, e.method === "execInto" || e.method === "matchInto" ? e.args[1]! : fresh(), table);
    case "matchAll":
    case "matchAllInto": {
      const idx = e.method === "matchAllInto" ? e.args[1]! : fresh();
      const fn = helperName(L, "mall", (name) => {
        const rows = (): IrExpr => ref("rows.0", ROWS, loc);
        const i = (): IrExpr => ref("i.0", F64, loc);
        const s = ref("s.0", STRING, loc);
        const body: IrStmt[] = [
          { kind: "varDecl", localId: "rows.0", init: { kind: "regexIntrinsic", method: "matchAllInto", receiver: s, args: [ref("re.0", REGEX, loc), ref("idx.0", NUMS, loc)], type: ROWS, loc }, loc },
          { kind: "varDecl", localId: "names.0", init: groupNamesOf(ref("re.0", REGEX, loc), loc), loc },
          {
            kind: "for",
            init: { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
            cond: bin("<", i(), len(rows(), loc), loc),
            update: { kind: "assign", localId: "i.0", value: bin("+", i(), num(1, loc), loc), loc },
            body: [{
              kind: "exprStmt",
              expr: { kind: "call", callee: table, args: [at(rows(), i(), ROW, loc), at(ref("idx.0", NUMS, loc), i(), F64, loc), s, ref("names.0", ROW, loc)], type: VOID, loc },
              loc,
            }],
            loc,
          } as IrStmt,
          ret(rows(), loc),
        ];
        return {
          name,
          params: [param("s.0", STRING), param("re.0", REGEX), param("idx.0", NUMS)],
          returnType: ROWS,
          locals: [local("s.0", STRING), local("re.0", REGEX), local("idx.0", NUMS), local("rows.0", ROWS), local("names.0", ROW), local("i.0", F64)],
          body,
          loc,
        };
      });
      const drain: IrExpr = { kind: "call", callee: fn, args: [e.receiver, e.args[0]!, idx], type: ROWS, loc };
      return mark ? markIterator(L, drain, loc) : drain;
    }
    default:
      return e;
  }
}

/** exec / match: the `string[] | null` result, its row given its table
 * when the positions show a single match (a global match leaves them
 * empty: its every-match array is a plain one). */
function oneRow(L: Lowerer, e: RegexNode, pos: IrExpr, table: string): IrExpr {
  const loc = e.loc;
  const isExec = e.method === "exec" || e.method === "execInto";
  const t = e.type;
  if (t.kind !== "union") return e;
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  const arrTag = arms.findIndex((a) => a.kind === "array");
  if (arrTag < 0) return e;
  const fn = helperName(L, `m${isExec ? "exec" : "match"}:${t.unionId}`, (name) => {
    // exec's receiver was tested ahead of the subject; match's pattern may
    // be missing (the operations take Node's answer for it).
    const re: IrExpr = isExec ? { kind: "varRef", localId: "re.0", known: true, type: REGEX, loc } : ref("re.0", REGEX, loc);
    const s = ref("s.0", STRING, loc);
    const p = ref("pos.0", NUMS, loc);
    const r = (): IrExpr => ref("r.0", t, loc);
    const produce: IrExpr = isExec
      ? { kind: "regexIntrinsic", method: "execInto", receiver: re, args: [s, p], type: t, loc }
      : { kind: "regexIntrinsic", method: "matchInto", receiver: s, args: [re, p], type: t, loc };
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "r.0", init: produce, loc },
      {
        kind: "if",
        cond: { kind: "logical", op: "&&", left: { kind: "unionIsTag", unionId: t.unionId, tag: arrTag, negated: false, value: r(), type: BOOL, loc }, right: bin(">", len(p, loc), num(0, loc), loc), type: BOOL, loc },
        then: [{
          kind: "exprStmt",
          expr: { kind: "call", callee: table, args: [{ kind: "unionNarrow", unionId: t.unionId, tag: arrTag, value: r(), type: ROW, loc }, at(p, num(0, loc), F64, loc), s, groupNamesOf(re, loc)], type: VOID, loc },
          loc,
        }],
        else_: null,
        loc,
      },
      ret(r(), loc),
    ];
    // Parameters in JavaScript's order: exec's receiver is the regex,
    // match's the subject.
    const params = isExec ? [param("re.0", REGEX), param("s.0", STRING)] : [param("s.0", STRING), param("re.0", REGEX)];
    return {
      name,
      params: [...params, param("pos.0", NUMS)],
      returnType: t,
      locals: [local("re.0", REGEX), local("s.0", STRING), local("pos.0", NUMS), local("r.0", t)],
      body,
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [e.receiver, e.args[0]!, pos], type: t, loc };
}
