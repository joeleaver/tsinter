/* GH #656: `s.matchAll(re)` shared with dynamic code is Node's one-shot
 * RegExp String Iterator.
 *
 * The typed world drains the matches eagerly into a string[][] (lazy and
 * eager agree: strings are immutable and the spec drains a clone of the
 * regex). In matchRows mode (match-crossing.ts) every such drain is
 * MARKED (markIterator): its extras table (array-extras/) is the
 * iterator object, a view (island-views) over the internal state record
 * { %i, %rows, %t } made once, so the drain and every dynamic view of it
 * share one state and one identity:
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
 *
 * Wherever a string[][] enters dynamic code in this mode (island-views
 * viewOf: a crossing, a field, an element, a union arm, by any path), a
 * marked one enters as its iterator (liftRows), any other as its array
 * view. That is decided at run time, so a matchAll() stored first,
 * wrapped in a record or a class, or returned from another module is the
 * iterator as surely as the call itself.
 *
 * Typed code walks a drain as an array (#741). Where it walks a value
 * that may be a marked drain (regex/match-walks.ts, typedWalkOf), the
 * walk takes the matches not yet taken and leaves the iterator done, as
 * Node's walk does; it stops by name only where an array walk cannot be
 * Node's: dynamic code walking on after a typed walk that may have
 * stopped part way (a for-of, a destructuring), where the position is
 * unknown. Each match is a row carrying its `index`, `input` and
 * `groups` (match-extras.ts). */
import type { Lowerer } from "../lowerer.js";
import { liftOut } from "../class-view-calls.js";
import { noteExtrasCore } from "../array-extras/live.js";
import { isUndefExpr } from "../exprs/undef-values.js";
import { viewFactory } from "../island-views/view-factory.js";
import { BOOL, DYN, F64, ITER_CURSOR, ITER_PROBE, JSVAL, STRING, VOID, arrayOf, typeKey, type IrExpr, type IrGlobal, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { bin, helperName, num, ref, strLit } from "./ir-helpers.js";

const ROWS = arrayOf(arrayOf(STRING));
const LABEL = "RegExp String Iterator";

/** Is `t` matchAll's drain type, string[][]? */
export const isRowsType = (t: IrType): boolean => t.kind === "array" && t.elem.kind === "array" && t.elem.elem.kind === "string";

const undef = (loc: SrcLoc): IrExpr => ({ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc });
const ret = (value: IrExpr | null, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });
const marshal = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "jsMarshal", value, type: JSVAL, loc });
const when = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
const fence = (what: string, loc: SrcLoc): IrStmt => ({
  kind: "runtimeFence",
  code: "SC1090",
  message: `${what} is not supported yet [SC1090 at a matchAll() iterator shared with dynamic code]`,
  loc,
});
/** What a program walking an iterator twice can do instead. */
const FIX = "walk it once, or spread it into an array first, [...s.matchAll(re)], and walk the array";

/** The iterator's state record type. */
function stateType(L: Lowerer): IrType & { kind: "record" } {
  return {
    kind: "record",
    shapeId: L.shapes.intern([
      { name: "%i", type: F64, internal: true },
      { name: "%rows", type: ROWS, internal: true },
      { name: "%t", type: BOOL, internal: true },
    ]),
  };
}

const field = (L: Lowerer, o: IrExpr, name: "%i" | "%rows" | "%t", loc: SrcLoc): IrExpr => {
  const t = stateType(L);
  return { kind: "recordGet", obj: o, shapeId: t.shapeId, field: name, type: name === "%i" ? F64 : name === "%t" ? BOOL : ROWS, loc };
};
const setField = (L: Lowerer, o: IrExpr, name: "%i" | "%t", value: IrExpr, loc: SrcLoc): IrStmt =>
  ({ kind: "recordSet", obj: o, shapeId: stateType(L).shapeId, field: name, value, loc });
const len = (a: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc });

/** The state of the drain `rows` if it is marked, else the slot's null:
 * its extras table, when that is the iterator's view. */
function stateOf(L: Lowerer, rows: IrExpr, loc: SrcLoc): IrExpr {
  const t = stateType(L);
  return { kind: "jsUnview", value: { kind: "arrExtras", value: rows, type: JSVAL, loc }, typeKey: typeKey(t), what: `a ${LABEL}`, orNull: true, type: t, loc };
}

/** `rows` (a matchAll drain) marked as the iterator. */
export function markIterator(L: Lowerer, rows: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "call", callee: markHelper(L, loc), args: [rows], type: ROWS, loc };
}

/** The string[][] `rows` entering dynamic code: its iterator when it is a
 * marked drain, else its array view. */
export function liftRows(L: Lowerer, rows: IrExpr, loc: SrcLoc): IrExpr {
  const fn = helperName(L, "mlift", (name) => {
    const t = stateType(L);
    const r = (): IrExpr => ref("rows.0", ROWS, loc);
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }],
      returnType: JSVAL,
      locals: [{ id: "rows.0", name: "rows", type: ROWS, mutable: false }, { id: "s.0", name: "s", type: t, mutable: false }],
      body: [
        { kind: "varDecl", localId: "s.0", init: stateOf(L, r(), loc), loc },
        when(isUndefExpr(ref("s.0", t, loc), true, loc), [ret({ kind: "arrExtras", value: r(), type: JSVAL, loc }, loc)], loc),
        ret({ kind: "call", callee: viewFactory(L, ROWS, loc), args: [r()], type: JSVAL, loc }, loc),
      ],
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [rows], type: JSVAL, loc };
}

/** `rows` (a value typed code walks as an iterable, which may be a marked
 * drain) handed to a typed walk: an unmarked one itself; a marked one's
 * matches not yet taken, all taken by the walk. `full`: the walk drains it
 * (a spread, Array.from); otherwise it may stop part way (a for-of, a
 * destructuring), and a dynamic walk after it stops by name. */
export function typedWalkOf(L: Lowerer, rows: IrExpr, full: boolean, loc: SrcLoc): IrExpr {
  const fn = helperName(L, `mtyped:${full ? "full" : "part"}`, (name) => {
    const t = stateType(L);
    const r = (): IrExpr => ref("rows.0", ROWS, loc);
    const s = (): IrExpr => ref("s.0", t, loc);
    const left: IrExpr = { kind: "arrIntrinsic", method: "slice", receiver: r(), args: [field(L, s(), "%i", loc)], type: ROWS, loc };
    const then: IrStmt[] = [{ kind: "varDecl", localId: "l.0", init: left, loc }];
    if (!full) then.push(when(bin(">", len(ref("l.0", ROWS, loc), loc), num(0, loc), loc), [setField(L, s(), "%t", { kind: "boolLit", value: true, type: BOOL, loc }, loc)], loc));
    then.push(setField(L, s(), "%i", len(r(), loc), loc), ret(ref("l.0", ROWS, loc), loc));
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }],
      returnType: ROWS,
      locals: [
        { id: "rows.0", name: "rows", type: ROWS, mutable: false },
        { id: "s.0", name: "s", type: t, mutable: false },
        { id: "l.0", name: "l", type: ROWS, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "s.0", init: stateOf(L, r(), loc), loc },
        when(isUndefExpr(s(), true, loc), then, loc),
        ret(r(), loc),
      ],
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [rows], type: ROWS, loc };
}

/** typedWalkOf for a walk over the drain `rows` itself (a for-of over a
 * stored drain, whose `m.index` reads the drain's companion indexes at
 * the row's own position): where the walk starts, 0 for an unmarked
 * drain; the walk takes every match from there and may stop part way. */
export function typedWalkStart(L: Lowerer, rows: IrExpr, loc: SrcLoc): IrExpr {
  const fn = helperName(L, "mtyped:start", (name) => {
    const t = stateType(L);
    const r = (): IrExpr => ref("rows.0", ROWS, loc);
    const s = (): IrExpr => ref("s.0", t, loc);
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }],
      returnType: F64,
      locals: [
        { id: "rows.0", name: "rows", type: ROWS, mutable: false },
        { id: "s.0", name: "s", type: t, mutable: false },
        { id: "a.0", name: "a", type: F64, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "s.0", init: stateOf(L, r(), loc), loc },
        when(isUndefExpr(s(), true, loc), [
          { kind: "varDecl", localId: "a.0", init: field(L, s(), "%i", loc), loc },
          when(bin("<", ref("a.0", F64, loc), len(r(), loc), loc), [setField(L, s(), "%t", { kind: "boolLit", value: true, type: BOOL, loc }, loc)], loc),
          setField(L, s(), "%i", len(r(), loc), loc),
          ret(ref("a.0", F64, loc), loc),
        ], loc),
        ret(num(0, loc), loc),
      ],
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [rows], type: F64, loc };
}

/** After a typed walk that ran on to its end or left by `break` (the
 * statement after the loop): a marked drain `rows`' iterator stands at
 * `pos`, where the walk left it, and dynamic code may walk on from there. */
export function typedWalkEnd(L: Lowerer, rows: IrExpr, pos: IrExpr, loc: SrcLoc): IrStmt {
  const fn = helperName(L, "mtyped:end", (name) => {
    const t = stateType(L);
    const s = (): IrExpr => ref("s.0", t, loc);
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }, { localId: "p.0", name: "p", type: F64 }],
      returnType: VOID,
      locals: [
        { id: "rows.0", name: "rows", type: ROWS, mutable: false },
        { id: "p.0", name: "p", type: F64, mutable: false },
        { id: "s.0", name: "s", type: t, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "s.0", init: stateOf(L, ref("rows.0", ROWS, loc), loc), loc },
        when(isUndefExpr(s(), true, loc), [
          setField(L, s(), "%i", ref("p.0", F64, loc), loc),
          setField(L, s(), "%t", { kind: "boolLit", value: false, type: BOOL, loc }, loc),
        ], loc),
        ret(null, loc),
      ],
      loc,
    };
  });
  return { kind: "exprStmt", expr: { kind: "call", callee: fn, args: [rows, pos], type: VOID, loc }, loc };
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

/** `%regex.miter.N(rows)`: makes the state and its view, keeps the view
 * as the drain's extras table, and answers the drain. */
function markHelper(L: Lowerer, loc: SrcLoc): string {
  noteExtrasCore(L, ROWS);
  const t = stateType(L);
  const x = (): IrExpr => ref("x.0", t, loc);
  const bump = (o: IrExpr): IrStmt => setField(L, o, "%i", bin("+", field(L, o, "%i", loc), num(1, loc), loc), loc);
  const more = (o: IrExpr): IrExpr => bin("<", field(L, o, "%i", loc), len(field(L, o, "%rows", loc), loc), loc);
  const rowAt = (o: IrExpr, i: IrExpr): IrExpr => ({ kind: "arrayGet", arr: field(L, o, "%rows", loc), index: i, type: arrayOf(STRING), loc });
  // Dynamic code stepping on after a typed walk that may have stopped part
  // way: where it stopped is unknown.
  const afterTyped = (o: IrExpr): IrStmt =>
    when(field(L, o, "%t", loc), [fence(`walking in dynamic code a ${LABEL} that typed code already walked, perhaps part way (${FIX})`, loc)], loc);
  const bool = (b: boolean): IrExpr => marshal({ kind: "boolLit", value: b, type: BOOL, loc }, loc);
  const cap = { localId: "x.0", name: "x", type: t as IrType };
  const capLocal = { id: "x.0", name: "x", type: t as IrType, mutable: false as const, boxed: true as const };
  const k = (): IrExpr => ref("k.0", STRING, loc);
  const keyIs = (n: string): IrExpr => ({ kind: "strEq", negated: false, left: k(), right: strLit(n, loc), type: BOOL, loc });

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
        afterTyped(self()),
        when(more(self()), [bump(self()), ret(result(liftOut(L, rowAt(self(), bin("-", field(L, self(), "%i", loc), num(1, loc), loc)), loc), false), loc)], loc),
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
    const onOp = (n: number, then: IrStmt[]): IrStmt => when(bin("===", op(), num(n, loc), loc), then, loc);
    L.liftedFns.push({
      name: curName,
      params: [{ localId: "op.0", name: "op", type: F64 }, { localId: "v.0", name: "v", type: JSVAL }],
      returnType: JSVAL,
      captures: [cap],
      locals: [capLocal, { id: "op.0", name: "op", type: F64, mutable: false }, { id: "v.0", name: "v", type: JSVAL, mutable: false }],
      body: [
        onOp(ITER_CURSOR.advance, [afterTyped(x()), when(more(x()), [bump(x()), ret(bool(true), loc)], loc), ret(bool(false), loc)]),
        onOp(ITER_CURSOR.value, [ret(liftOut(L, rowAt(x(), bin("-", field(L, x(), "%i", loc), num(1, loc), loc)), loc), loc)]),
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
        ], loc),
        ret(ref(g.fn.id, JSVAL, loc), loc),
      ], loc),
      when(keyIs(ITER_PROBE), [ret(cursor, loc)], loc),
    ];
    for (const proto of ["constructor", "__proto__", "toString", "toLocaleString", "valueOf"]) {
      getBody.push(when(keyIs(proto), [fence(`reading the inherited member '${proto}' of a ${LABEL} shared with dynamic code (spread it into an array first, [...s.matchAll(re)], to use its matches)`, loc), ret(undef(loc), loc)], loc));
    }
    getBody.push(ret(undef(loc), loc));

    const impls: { suffix: string; params: { id: string; type: IrType }[]; ret: IrType; body: IrStmt[] }[] = [
      { suffix: "keys", params: [], ret: JSVAL, body: [ret({ kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc)] },
      { suffix: "get", params: [{ id: "k.0", type: STRING }], ret: JSVAL, body: getBody },
      {
        suffix: "set",
        params: [{ id: "k.0", type: STRING }, { id: "v.0", type: JSVAL }],
        ret: VOID,
        body: [fence(`adding a property to a ${LABEL} shared with dynamic code (spread it into an array first, [...s.matchAll(re)], or keep the property elsewhere)`, loc), ret(null, loc)],
      },
      { suffix: "has", params: [{ id: "k.0", type: STRING }], ret: JSVAL, body: [when(keyIs("next"), [ret(bool(true), loc)], loc), ret(bool(false), loc)] },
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
    const rows = (): IrExpr => ref("rows.0", ROWS, loc);
    const view: IrExpr = { kind: "jsView", value: x(), typeKey: typeKey(t), record: true, label: LABEL, fns, type: JSVAL, loc };
    return {
      name,
      params: [{ localId: "rows.0", name: "rows", type: ROWS }],
      returnType: ROWS,
      locals: [{ id: "rows.0", name: "rows", type: ROWS, mutable: false }, capLocal],
      body: [
        {
          kind: "varDecl",
          localId: "x.0",
          init: {
            kind: "recordLit",
            fields: [{ name: "%i", value: num(0, loc) }, { name: "%rows", value: rows() }, { name: "%t", value: { kind: "boolLit", value: false, type: BOOL, loc } }],
            type: t,
            loc,
          },
          loc,
        },
        { kind: "exprStmt", expr: { kind: "arrExtras", value: rows(), table: view, type: VOID, loc } as IrExpr, loc },
        ret(rows(), loc),
      ],
      loc,
    };
  });
}
