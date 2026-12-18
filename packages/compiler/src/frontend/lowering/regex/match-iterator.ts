/* GH #656: `s.matchAll(re)` shared with dynamic code is Node's one-shot
 * RegExp String Iterator.
 *
 * The typed world drains the matches eagerly into a string[][] (lazy and
 * eager agree: strings are immutable and the spec drains a clone of the
 * regex). Shared with dynamic code, that drain becomes the state of an
 * iterator object, a view (island-views) over the internal record
 * { %rows, %i }:
 *   - keys(): none (the iterator has no own property);
 *   - get("next"): one shared function, as Node's one prototype method
 *     (`it.next === it.next`), taking its iterator from `this`: the next
 *     match as `{ value, done: false }`, then `{ value: undefined, done:
 *     true }` for ever;
 *   - get(ITER_PROBE): the cursor every dynamic walk drives
 *     (class-view-iter.ts's contract): it advances the same record, so a
 *     second walk finds what the first left; the iterator has no
 *     return() or throw(), so closing it does nothing;
 *   - `constructor`, `__proto__` and the Object.prototype members whose
 *     answer would differ (String(it) is "[object RegExp String
 *     Iterator]" in Node) stop by name;
 *   - set(k): stops by name;
 *   - has(k): `next` only. A view with has() is a class instance's, so
 *     printing the iterator stops by name.
 * Each match is a row carrying its `index`, `input` and `groups`
 * (match-extras.ts). */
import type { Lowerer } from "../lowerer.js";
import { liftOut } from "../class-view-calls.js";
import { BOOL, DYN, F64, ITER_CURSOR, ITER_PROBE, JSVAL, STRING, VOID, arrayOf, typeKey, type IrExpr, type IrGlobal, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { bin, helperName, num, ref, strLit } from "./ir-helpers.js";

const ROWS = arrayOf(arrayOf(STRING));
const LABEL = "RegExp String Iterator";

const undef = (loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc });
const ret = (value: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });
const marshal = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsMarshal", value, type: JSVAL, loc });
const fence = (what: string, loc: SrcLoc): IrStmt => ({
  kind: "runtimeFence",
  code: "SC1090",
  message: `${what} is not supported yet [SC1090 at a matchAll() iterator shared with dynamic code]`,
  loc,
});

/** The iterator's state record type. */
function stateType(L: Lowerer): IrType & { kind: "record" } {
  return { kind: "record", shapeId: L.shapes.intern([{ name: "%i", type: F64, internal: true }, { name: "%rows", type: ROWS, internal: true }]) };
}

/** The iterator over the drained rows `rows` (a string[][] whose rows
 * carry their tables). */
export function matchIteratorOf(L: Lowerer, rows: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "call", callee: factory(L, loc), args: [rows], type: JSVAL, loc };
}

/** The module global holding the shared `next` function, and its made flag. */
function nextGlobals(L: Lowerer): { fn: IrGlobal; made: IrGlobal } {
  const get = (gid: string, type: IrType): IrGlobal => {
    const have = L.globalsList.find((g) => g.id === gid);
    if (have !== undefined) return have;
    const g: IrGlobal = { id: gid, name: gid.slice(3), type, mutable: true };
    L.globalsList.push(g);
    return g;
  };
  return { fn: get("%g.%regex.miter.next", JSVAL), made: get("%g.%regex.miter.next.made", BOOL) };
}

function factory(L: Lowerer, loc: SrcLoc): string {
  const t = stateType(L);
  const sid = t.shapeId;
  const x = (): IrExpr => ref("x.0", t, loc);
  const rowsOf = (o: IrExpr): IrExpr => ({ kind: "recordGet", obj: o, shapeId: sid, field: "%rows", type: ROWS, loc });
  const iOf = (o: IrExpr): IrExpr => ({ kind: "recordGet", obj: o, shapeId: sid, field: "%i", type: F64, loc });
  const bump = (o: IrExpr): IrStmt => ({ kind: "recordSet", obj: o, shapeId: sid, field: "%i", value: bin("+", iOf(o), num(1, loc), loc), loc });
  const more = (o: IrExpr): IrExpr => bin("<", iOf(o), { kind: "arrIntrinsic", method: "length", receiver: rowsOf(o), args: [], type: F64, loc }, loc);
  const rowAt = (o: IrExpr, i: IrExpr): IrExpr => ({ kind: "arrayGet", arr: rowsOf(o), index: i, type: arrayOf(STRING), loc });
  const bool = (b: boolean): IrExpr => marshal({ kind: "boolLit", value: b, type: BOOL, loc }, loc);
  const cap = { localId: "x.0", name: "x", type: t as IrType };
  const capLocal = { id: "x.0", name: "x", type: t as IrType, mutable: false as const, boxed: true as const };
  const k = (): IrExpr => ref("k.0", STRING, loc);
  const keyIs = (n: string): IrExpr => ({ kind: "strEq", negated: false, left: k(), right: strLit(n, loc), type: BOOL, loc });
  const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });

  return helperName(L, "miter", (name) => {
    // next(): the shared method, its iterator the call's `this`.
    const nextName = `${name}.next`;
    const th: IrExpr = marshal({ kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc }, loc);
    const self = (): IrExpr => ref("s.0", t, loc);
    const result = (value: IrExpr, done: boolean): IrExpr => ({
      kind: "jsOp",
      op: "objLit",
      args: [marshal(strLit("value", loc), loc), value, marshal(strLit("done", loc), loc), bool(done)],
      type: JSVAL,
      loc,
    });
    L.liftedFns.push({
      name: nextName,
      params: [],
      returnType: JSVAL,
      locals: [{ id: "s.0", name: "s", type: t, mutable: true }],
      body: [
        { kind: "varDecl", localId: "s.0", init: { kind: "jsUnview", value: th, typeKey: typeKey(t), what: `the 'this' of a ${LABEL}'s next() (it is called on no such iterator)`, type: t, loc }, loc },
        when(more(self()), [bump(self()), ret(result(liftOut(L, rowAt(self(), bin("-", iOf(self()), num(1, loc), loc)), loc), false), loc)]),
        ret(result(undef(loc), true), loc),
      ],
      loc,
    });
    const g = nextGlobals(L);
    const nextFn: IrExpr = { kind: "jsMarshal", value: { kind: "closure", fnName: nextName, captures: [], type: { kind: "func", params: [], ret: JSVAL }, loc }, fnName: "next", type: JSVAL, loc } as IrExpr;

    // The cursor of a dynamic walk (ITER_CURSOR): advance, then the value
    // the advance reached; nothing to close.
    const curName = `${name}.cur`;
    const op = (): IrExpr => ref("op.0", F64, loc);
    const onOp = (n: number, then: IrStmt[]): IrStmt => when(bin("===", op(), num(n, loc), loc), then);
    L.liftedFns.push({
      name: curName,
      params: [{ localId: "op.0", name: "op", type: F64 }, { localId: "v.0", name: "v", type: JSVAL }],
      returnType: JSVAL,
      captures: [cap],
      locals: [capLocal, { id: "op.0", name: "op", type: F64, mutable: false }, { id: "v.0", name: "v", type: JSVAL, mutable: false }],
      body: [
        onOp(ITER_CURSOR.advance, [when(more(x()), [bump(x()), ret(bool(true), loc)]), ret(bool(false), loc)]),
        onOp(ITER_CURSOR.value, [ret(liftOut(L, rowAt(x(), bin("-", iOf(x()), num(1, loc), loc)), loc), loc)]),
        ret(undef(loc), loc),
      ],
      loc,
    });
    const cursor: IrExpr = marshal({ kind: "closure", fnName: curName, captures: ["x.0"], type: { kind: "func", params: [F64, JSVAL], ret: JSVAL }, loc }, loc);

    const getBody: IrStmt[] = [
      when(keyIs("next"), [
        when({ kind: "unary", op: "!", operand: ref(g.made.id, BOOL, loc), type: BOOL, loc }, [
          { kind: "assign", localId: g.fn.id, value: nextFn, loc },
          { kind: "assign", localId: g.made.id, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
        ]),
        ret(ref(g.fn.id, JSVAL, loc), loc),
      ]),
      when(keyIs(ITER_PROBE), [ret(cursor, loc)]),
    ];
    for (const proto of ["constructor", "__proto__", "toString", "toLocaleString", "valueOf"]) {
      getBody.push(when(keyIs(proto), [fence(`reading the inherited member '${proto}' of a ${LABEL} shared with dynamic code`, loc), ret(undef(loc), loc)]));
    }
    getBody.push(ret(undef(loc), loc));

    const impls: { suffix: string; params: { id: string; type: IrType }[]; ret: IrType; body: IrStmt[] }[] = [
      { suffix: "keys", params: [], ret: JSVAL, body: [ret({ kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc)] },
      { suffix: "get", params: [{ id: "k.0", type: STRING }], ret: JSVAL, body: getBody },
      {
        suffix: "set",
        params: [{ id: "k.0", type: STRING }, { id: "v.0", type: JSVAL }],
        ret: VOID,
        body: [fence(`adding a property to a ${LABEL} shared with dynamic code`, loc), ret(null, loc)],
      },
      { suffix: "has", params: [{ id: "k.0", type: STRING }], ret: JSVAL, body: [when(keyIs("next"), [ret(bool(true), loc)]), ret(bool(false), loc)] },
    ];
    const fns: IrExpr[] = impls.map((impl) => {
      const fnName = `${name}.${impl.suffix}`;
      L.liftedFns.push({
        name: fnName,
        params: impl.params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type })),
        returnType: impl.ret,
        captures: [cap],
        locals: [capLocal, ...impl.params.map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true }))],
        body: impl.body,
        loc,
      });
      return marshal({ kind: "closure", fnName, captures: ["x.0"], type: { kind: "func", params: impl.params.map((p) => p.type), ret: impl.ret }, loc }, loc);
    });
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }],
      returnType: JSVAL,
      locals: [{ id: "rows.0", name: "rows", type: ROWS, mutable: false }, capLocal],
      body: [
        {
          kind: "varDecl",
          localId: "x.0",
          init: { kind: "recordLit", fields: [{ name: "%i", value: num(0, loc) }, { name: "%rows", value: ref("rows.0", ROWS, loc) }], type: t, loc },
          loc,
        },
        ret({ kind: "jsView", value: x(), typeKey: typeKey(t), record: true, label: LABEL, fns, type: JSVAL, loc }, loc),
      ],
      loc,
    };
  });
}
