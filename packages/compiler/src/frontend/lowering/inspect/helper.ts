/* inspectHelper: the interned per-type `%util.insp.<n>` helper —
 * formatValue over a static type (empty composites, the depth budget,
 * and the runtime frame engine for everything else). */
import type { Lowerer } from "../lowerer.js";
import { tupleCheckStmt } from "../tuple-length.js";
import {
  BOOL,
  BYTES_U8,
  DYN,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  isUnitType,
  shapeHasAccessorSlots,
  typeKey,
} from "../../../ir/nodes.js";
import { plainFieldPresent, holeFenceStmt } from "../exprs/holes.js";
import { isUndefExpr } from "../exprs/undef-values.js";
import { orderFields, orderedShape } from "../record-order/shape.js";
import { noteUndecided } from "../record-order/undecided.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { isNumberFlag, inspectExpr, undefGuard, holdsDynamicSlot, typeReachesItself } from "./render-expr.js";
import { str, num, boolLit, concatAll, inspectKey } from "./shared.js";
import { extrasEntries, noExtras } from "../array-extras/inspect.js";
import { accessorInspectEntries } from "./accessor-record.js";

/* ── the interned per-type helper ────────────────────────────────────── */

/** `%util.insp.<n>(v, r, d): string` — formatValue over the static type:
 * empty composites answer their literals (before the depth check, Node's
 * order), the depth budget answers `[Array]`/`[Object]`/`[Map]`/
 * `[Set]`/`[ClassName]`, and non-empty composites drive the runtime
 * frame engine (begin / entry / end). Registered in the cache BEFORE the
 * body builds, so recursive shapes call themselves by name. */
export function inspectHelper(L: Lowerer, t: IrType, loc: SrcLoc): string {
  const key = `insp:${typeKey(t)}`;
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const name = `%util.insp.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const v = (): IrExpr => ref("v.0", t);
  const r = (): IrExpr => ref("r.0", F64);
  const d = (): IrExpr => ref("d.0", F64);
  const rPlus1 = (): IrExpr => ({ kind: "bin", op: "+", left: r(), right: num(1, loc), type: F64, loc });
  const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const exprStmt = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc });
  // CYCLE-CAPABLE composites (typeReachesItself) run Node's circular
  // machinery: circCheck first (a value already on the traversal stack
  // renders [Circular *N] — before the empty/depth answers, Node's
  // order), seen-push after begin, and refWrap around end's result (the
  // <ref *N> prefix on values the walk found circular). Acyclic types
  // keep the zero-cost path.
  const onCycle =
    (t.kind === "record" || t.kind === "array" || t.kind === "map" || t.kind === "object") &&
    (typeReachesItself(L, t) || holdsDynamicSlot(L, t));
  const begin = (): IrStmt[] => [
    exprStmt({ kind: "libCall", fn: "insp.begin", args: [rPlus1()], type: { kind: "void" }, loc }),
    ...(onCycle
      ? [exprStmt({ kind: "libCall", fn: "insp.seenPush", args: [v()], type: { kind: "void" }, loc })]
      : []),
  ];
  const entry = (s: IrExpr, isNum: IrExpr): IrStmt =>
    exprStmt({ kind: "libCall", fn: "insp.entry", args: [s, isNum], type: { kind: "void" }, loc });
  const end = (base: IrExpr, b0: IrExpr, b1: IrExpr, arrayExtras: boolean, trailingMore: IrExpr): IrExpr => {
    const reduced: IrExpr = {
      kind: "libCall",
      fn: "insp.end",
      args: [base, b0, b1, rPlus1(), boolLit(arrayExtras, loc), trailingMore],
      type: STRING,
      loc,
    };
    if (!onCycle) return reduced;
    return { kind: "libCall", fn: "insp.refWrap", args: [v(), reduced], type: STRING, loc };
  };
  /** if (r > d) return "<placeholder>"; */
  const depthGate = (placeholder: string): IrStmt => ({
    kind: "if",
    cond: { kind: "bin", op: ">", left: r(), right: d(), type: BOOL, loc },
    then: [ret(str(placeholder, loc))],
    else_: null,
    loc,
  });
  const child = (elemT: IrType, value: IrExpr): IrExpr => inspectExpr(L, elemT, value, rPlus1(), d(), loc);
  // An array or tuple whose values may carry named members prints them
  // after its elements (array-extras/inspect.ts).
  const andNoExtras = (empty: IrExpr): IrExpr => {
    const none = noExtras(L, t, v(), loc);
    return none === null ? empty : { kind: "logical", op: "&&", left: empty, right: none, type: BOOL, loc };
  };
  // Node's grid leaves the last entry out once the output (elements,
  // "more items" and named members) outgrows maxArrayLength (100).
  let extrasCount: (() => IrExpr) | null = null;
  const extras = (): IrStmt[] => {
    const x = extrasEntries(L, t, v, entry, (value) => child(DYN, value), loc);
    if (x === null) return [];
    locals.push(...x.locals);
    extrasCount = x.count;
    return x.stmts;
  };
  const outgrew = (more: IrExpr, shown: IrExpr): IrExpr => {
    const count = extrasCount as (() => IrExpr) | null;
    if (count === null) return more;
    const total: IrExpr = { kind: "bin", op: "+", left: shown, right: count(), type: F64, loc };
    return { kind: "logical", op: "||", left: more, right: { kind: "bin", op: ">", left: total, right: num(100, loc), type: BOOL, loc }, type: BOOL, loc };
  };

  const locals: { id: string; name: string; type: IrType; mutable: boolean }[] = [
    { id: "v.0", name: "v", type: t, mutable: false },
    { id: "r.0", name: "r", type: F64, mutable: false },
    { id: "d.0", name: "d", type: F64, mutable: false },
  ];
  let body: IrStmt[];

  switch (t.kind) {
    case "arraybuffer": {
      // Node's formatArrayBuffer: `ArrayBuffer { [Uint8Contents]: <hex
      // pairs>, [byteLength]: n }` — at most maxArrayLength (100) bytes,
      // then " ... N more byte(s)"; the frame engine lays it out.
      const sv = (): IrExpr => ref("s.0", STRING);
      const hv = (): IrExpr => ref("h.0", STRING);
      const nv = (): IrExpr => ref("n.0", F64);
      const iv = (): IrExpr => ref("i.0", F64);
      const cat = (l: IrExpr, rr: IrExpr): IrExpr => ({ kind: "strConcat", left: l, right: rr, type: STRING, loc });
      const bin = (op: "+" | "-" | ">" | "<" | "===", l: IrExpr, rr: IrExpr, type: IrType): IrExpr => ({ kind: "bin", op, left: l, right: rr, type, loc });
      locals.push(
        { id: "h.0", name: "h", type: STRING, mutable: false },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "s.0", name: "s", type: STRING, mutable: true },
        { id: "i.0", name: "i", type: F64, mutable: true },
      );
      const asView: IrExpr = { kind: "libCall", fn: "ab.asView", args: [v()], type: BYTES_U8, loc };
      const more = bin("-", nv(), num(100, loc), F64);
      body = [
        depthGate("[ArrayBuffer]"),
        { kind: "varDecl", localId: "n.0", init: { kind: "libCall", fn: "ab.byteLength", args: [v()], type: F64, loc }, loc },
        { kind: "varDecl", localId: "h.0", init: { kind: "bytesIntrinsic", method: "toString", receiver: asView, args: [str("hex", loc), num(0, loc), num(100, loc)], type: STRING, loc }, loc },
        { kind: "varDecl", localId: "s.0", init: str("", loc), loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
          cond: bin("<", iv(), { kind: "strIntrinsic", method: "length", receiver: hv(), args: [], type: F64, loc }, BOOL),
          update: { kind: "assign", localId: "i.0", value: bin("+", iv(), num(2, loc), F64), loc },
          body: [{
            kind: "assign",
            localId: "s.0",
            value: cat(
              cat(sv(), { kind: "ternary", cond: bin("===", iv(), num(0, loc), BOOL), then: str("", loc), else_: str(" ", loc), type: STRING, loc }),
              { kind: "strIntrinsic", method: "slice", receiver: hv(), args: [iv(), bin("+", iv(), num(2, loc), F64)], type: STRING, loc },
            ),
            loc,
          }],
          loc,
        },
        {
          kind: "if",
          cond: bin(">", nv(), num(100, loc), BOOL),
          then: [{
            kind: "assign",
            localId: "s.0",
            value: cat(
              cat(cat(sv(), str(" ... ", loc)), { kind: "toString", operand: more, type: STRING, loc }),
              { kind: "ternary", cond: bin(">", more, num(1, loc), BOOL), then: str(" more bytes", loc), else_: str(" more byte", loc), type: STRING, loc },
            ),
            loc,
          }],
          else_: null,
          loc,
        },
        ...begin(),
        entry(cat(cat(str("[Uint8Contents]: <", loc), sv()), str(">", loc)), boolLit(false, loc)),
        entry(cat(str("[byteLength]: ", loc), { kind: "libCall", fn: "insp.f64", args: [nv()], type: STRING, loc }), boolLit(false, loc)),
        ret(end(str("", loc), str("ArrayBuffer {", loc), str("}", loc), false, boolLit(false, loc))),
      ];
      break;
    }
    case "array": {
      const len = (): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: v(), args: [], type: F64, loc });
      const at = (i: IrExpr): IrExpr => ({ kind: "arrayGet", arr: v(), index: i, type: t.elem, loc });
      locals.push(
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "s.0", name: "s", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      );
      const n = (): IrExpr => ref("n.0", F64);
      const shown = (): IrExpr => ref("s.0", F64);
      const i = (): IrExpr => ref("i.0", F64);
      const hasMore = (): IrExpr => ({ kind: "bin", op: ">", left: n(), right: num(100, loc), type: BOOL, loc });
      body = [
        { kind: "varDecl", localId: "n.0", init: len(), loc },
        {
          kind: "if",
          cond: andNoExtras({ kind: "bin", op: "===", left: n(), right: num(0, loc), type: BOOL, loc }),
          then: [ret(str("[]", loc))],
          else_: null,
          loc,
        },
        depthGate("[Array]"),
        { kind: "varDecl", localId: "s.0", init: { kind: "ternary", cond: hasMore(), then: num(100, loc), else_: n(), type: F64, loc }, loc },
        ...begin(),
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
          cond: { kind: "bin", op: "<", left: i(), right: shown(), type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i(), right: num(1, loc), type: F64, loc }, loc },
          body: [entry(child(t.elem, at(i())), isNumberFlag(L, t.elem, () => at(i()), loc))],
          loc,
        },
        {
          kind: "if",
          cond: hasMore(),
          then: [
            entry(
              {
                kind: "libCall",
                fn: "insp.moreItems",
                args: [{ kind: "bin", op: "-", left: n(), right: num(100, loc), type: F64, loc }],
                type: STRING,
                loc,
              },
              isNumberFlag(L, t.elem, () => at(num(100, loc)), loc),
            ),
          ],
          else_: null,
          loc,
        },
        ...extras(),
        ret(end(str("", loc), str("[", loc), str("]", loc), true, outgrew(hasMore(), shown()))),
      ];
      break;
    }
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (!shape) throw new Error(`inspect of unknown shape ${t.shapeId}`);
      const get = (field: string, type: IrType): IrExpr => ({ kind: "recordGet", obj: v(), shapeId: t.shapeId, field, type, loc });
      if (shape.tuple) {
        // Tuples ARE arrays to Node: bracket form, array-extras grouping.
        if (shape.fields.length === 0) {
          body = [ret(str("[]", loc))];
          break;
        }
        body = [tupleCheckStmt(v(), loc), depthGate("[Array]"), ...begin()];
        for (const f of shape.fields) {
          body.push(entry(child(f.type, get(f.name, f.type)), isNumberFlag(L, f.type, () => get(f.name, f.type), loc)));
        }
        body.push(...extras());
        body.push(ret(end(str("", loc), str("[", loc), str("]", loc), true, outgrew(boolLit(false, loc), num(shape.fields.length, loc)))));
        break;
      }
      if (shape.indexValue && shape.fields.length === 0) {
        // The PURE index-signature shape (Record<string, V>): a runtime
        // key walk in insertion order (recordOvfKeys — SEMANTICS.md 36's
        // key-order stance), each key rendered through insp.key's
        // bare-or-quoted ladder, each value read back through the keyed
        // get. No 100-entry cap: Node truncates arrays and iterables,
        // never plain objects.
        const iv = shape.indexValue;
        const ksT: IrType = { kind: "array", elem: STRING };
        locals.push(
          { id: "ks.0", name: "ks", type: ksT, mutable: false },
          { id: "n.0", name: "n", type: F64, mutable: false },
          { id: "i.0", name: "i", type: F64, mutable: true },
          { id: "k.0", name: "k", type: STRING, mutable: false },
        );
        const ks = (): IrExpr => ref("ks.0", ksT);
        const n = (): IrExpr => ref("n.0", F64);
        const i = (): IrExpr => ref("i.0", F64);
        const k = (): IrExpr => ref("k.0", STRING);
        const keyedRead = (): IrExpr =>
          ({ kind: "recordKeyGet", obj: v(), shapeId: t.shapeId, key: k(), overflowOnly: true, type: iv, loc });
        body = [
          { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: v(), shapeId: t.shapeId, type: ksT, loc }, loc },
          { kind: "varDecl", localId: "n.0", init: { kind: "arrIntrinsic", method: "length", receiver: ks(), args: [], type: F64, loc }, loc },
          {
            kind: "if",
            cond: { kind: "bin", op: "===", left: n(), right: num(0, loc), type: BOOL, loc },
            then: [ret(str("{}", loc))],
            else_: null,
            loc,
          },
          depthGate("[Object]"),
          ...begin(),
          {
            kind: "for",
            init: { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
            cond: { kind: "bin", op: "<", left: i(), right: n(), type: BOOL, loc },
            update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i(), right: num(1, loc), type: F64, loc }, loc },
            body: [
              { kind: "varDecl", localId: "k.0", init: { kind: "arrayGet", arr: ks(), index: i(), type: STRING, loc }, loc },
              entry(
                concatAll(
                  [
                    { kind: "libCall", fn: "insp.key", args: [k()], type: STRING, loc },
                    str(": ", loc),
                    child(iv, keyedRead()),
                  ],
                  loc,
                ),
                boolLit(false, loc),
              ),
            ],
            loc,
          },
          ret(end(str("", loc), str("{", loc), str("}", loc), false, boolLit(false, loc))),
        ];
        break;
      }
      if (shape.fields.length === 0) {
        body = [ret(str("{}", loc))];
        break;
      }
      if (shapeHasAccessorSlots(shape)) {
        // Accessor labels in member order (accessor-record.ts).
        body = [depthGate("[Object]"), ...begin(), ...accessorInspectEntries(shape, { get, entry, child, loc })];
        body.push(ret(end(str("", loc), str("{", loc), str("}", loc), false, boolLit(false, loc))));
        break;
      }
      // Object.keys' declared order (SEMANTICS.md 36's stance).
      const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
      const byName = new Map(shape.fields.map((f) => [f.name, f.type] as const));
      const byField = new Map(shape.fields.map((f) => [f.name, f] as const));
      // Boards #178/#230: a units-only OPTIONAL field (a widened literal's
      // phantom `b?: undefined`) holding undefined renders nothing
      // (L.markPresence decides once the shape's flags are final); every
      // other field renders whatever it holds (SEMANTICS.md S091).
      // GH #132 / S091 (d): a shape that keeps its own key order tracks every
      // explicit undefined (record-order/), so its fast path prints by the
      // key rule — an optional field holding undefined has no key there.
      noteUndecided(L, t.shapeId, null, loc);
      const keyRule = orderedShape(L, t.shapeId) !== null;
      const presence = (fname: string, ft: IrType): IrExpr | null => {
        if (keyRule && (byField.get(fname)?.optional === true)) {
          if (ft.kind === "dyn") return { kind: "unary", op: "!", operand: { kind: "dynTest", test: "undefined", value: get(fname, ft), type: BOOL, loc }, type: BOOL, loc };
          if (ft.kind === "jsval") return { kind: "unary", op: "!", operand: { kind: "dynTest", test: "undefined", value: { kind: "dynFromJsval", value: get(fname, ft), type: DYN, loc }, type: BOOL, loc }, type: BOOL, loc };
          if (!isUnitType(ft)) return isUndefExpr(get(fname, ft), true, loc);
        }
        const utag = ft.kind === "union" ? L.armTag(ft.unionId, UNDEFINED_T) : -1;
        if (utag < 0 || ft.kind !== "union") return null;
        if (!(L.unions.get(ft.unionId)?.arms ?? []).every((a) => isUnitType(a))) return null;
        return L.markPresence(
          { kind: "unionIsTag", unionId: ft.unionId, tag: utag, negated: true, value: get(fname, ft), type: BOOL, loc },
          t.shapeId,
          fname,
        );
      };
      body = [];
      const shown = order.filter((fname) => byName.has(fname));
      const presentOf = (fname: string, ft: IrType): IrExpr | null => presence(fname, ft) ?? plainFieldPresent(get(fname, ft), loc);
      if (shown.length > 0 && shown.every((fname) => presentOf(fname, byName.get(fname)!) !== null)) {
        // Every key may be absent: Node's empty form `{}` (before the
        // depth cutoff, like any empty object).
        let anyPresent: IrExpr = presentOf(shown[0]!, byName.get(shown[0]!)!)!;
        for (const fname of shown.slice(1)) {
          anyPresent = { kind: "logical", op: "||", left: anyPresent, right: presentOf(fname, byName.get(fname)!)!, type: BOOL, loc };
        }
        body.push({ kind: "if", cond: { kind: "unary", op: "!", operand: anyPresent, type: BOOL, loc }, then: [ret(str("{}", loc))], else_: null, loc });
      }
      const putOf = (fname: string, ft: IrType): IrStmt => entry(
        concatAll([str(`${inspectKey(fname)}: `, loc), child(ft, get(fname, ft))], loc),
        boolLit(false, loc),
      );
      const fastPuts: IrStmt[] = [];
      for (const fname of shown) {
        const ft = byName.get(fname)!;
        const put = putOf(fname, ft);
        const has = presentOf(fname, ft);
        fastPuts.push(has === null ? put : { kind: "if", cond: has, then: [put], else_: null, loc });
      }
      // GH #132: off the fast path the record's own order decides.
      const ordered = orderedFieldStmts(L, v(), t.shapeId, fastPuts, (f) => [putOf(f.name, f.type)], (name, type) => {
        const id = `${name.slice(1)}.0`;
        if (!locals.some((l) => l.id === id)) locals.push({ id, name: name.slice(1), type, mutable: true });
        return id;
      }, loc);
      if (ordered !== fastPuts) {
        const ordRead: IrExpr = { kind: "recordOrder", obj: v(), shapeId: t.shapeId, type: arrayOf(F64), loc };
        // The fast path's every-key-absent test asks the S091 rule, which
        // an ordered record does not follow.
        const first = body[0];
        if (first !== undefined && first.kind === "if") {
          body[0] = { ...first, cond: { kind: "logical", op: "&&", left: { kind: "isUndef", operand: ordRead, type: BOOL, loc }, right: first.cond, type: BOOL, loc } };
        }
        // An ordered record with no key is Node's `{}` too.
        body.unshift({
          kind: "if",
          cond: {
            kind: "logical", op: "&&",
            left: { kind: "unary", op: "!", operand: { kind: "isUndef", operand: { kind: "recordOrder", obj: v(), shapeId: t.shapeId, type: arrayOf(F64), loc }, type: BOOL, loc }, type: BOOL, loc },
            right: { kind: "bin", op: "===", left: { kind: "arrIntrinsic", method: "length", receiver: { kind: "recordOrder", obj: v(), shapeId: t.shapeId, type: arrayOf(F64), loc }, args: [], type: F64, loc }, right: { kind: "numLit", value: orderFields(L.shapes.get(t.shapeId)!).length, type: F64, loc }, type: BOOL, loc },
            type: BOOL,
            loc,
          },
          then: [ret(str("{}", loc))],
          else_: null,
          loc,
        });
      }
      if (shape.indexValue) {
        // A hybrid (GH #227): every own key in Node's order — the index added
        // keys, then the declared fields and the named added keys as created
        // (record-order/key-walk.ts's merged walk), each added key through insp.key
        // and the keyed get.
        const iv = shape.indexValue;
        const ksT: IrType = { kind: "array", elem: STRING };
        for (const l of [
          { id: "ks.0", name: "ks", type: ksT, mutable: false },
          { id: "n.0", name: "n", type: F64, mutable: false },
        ]) if (!locals.some((x) => x.id === l.id)) locals.push(l);
        const ks = (): IrExpr => ref("ks.0", ksT);
        const n = (): IrExpr => ref("n.0", F64);
        const i = (): IrExpr => ref("i.0", F64);
        const k = (): IrExpr => ref("k.0", STRING);
        // `{}` only when no declared field is present AND no added key: every
        // empty-record answer (the fast path's, an ordered record's) gains
        // the test
        for (let bi = 0; bi < body.length; bi++) {
          const st = body[bi]!;
          if (st.kind !== "if" || st.then.length !== 1) continue;
          const t0 = st.then[0]!;
          if (t0.kind !== "return" || t0.value === null || t0.value.kind !== "strLit" || t0.value.value !== "{}") continue;
          body[bi] = { ...st, cond: { kind: "logical", op: "&&", left: st.cond, right: { kind: "bin", op: "===", left: n(), right: num(0, loc), type: BOOL, loc }, type: BOOL, loc } };
        }
        body.unshift(
          { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: v(), shapeId: t.shapeId, type: ksT, loc }, loc },
          { kind: "varDecl", localId: "n.0", init: { kind: "arrIntrinsic", method: "length", receiver: ks(), args: [], type: F64, loc }, loc },
        );
        void i;
        void k;
        const merged = orderedFieldStmts(L, v(), t.shapeId, fastPuts, (f) => [putOf(f.name, f.type)], (name, type) => {
          const id = `${name.slice(1)}.0`;
          if (!locals.some((l) => l.id === id)) locals.push({ id, name: name.slice(1), type, mutable: true });
          return id;
        }, loc, (key) => [entry(
          concatAll([{ kind: "libCall", fn: "insp.key", args: [key], type: STRING, loc }, str(": ", loc),
            child(iv, { kind: "recordKeyGet", obj: v(), shapeId: t.shapeId, key, overflowOnly: true, type: iv, loc })], loc),
          boolLit(false, loc),
        )]);
        body.push(depthGate("[Object]"), ...begin(), ...merged);
      } else {
        body.push(depthGate("[Object]"), ...begin(), ...ordered);
      }
      body.push(ret(end(str("", loc), str("{", loc), str("}", loc), false, boolLit(false, loc))));
      break;
    }
    case "map":
    case "set": {
      const isMap = t.kind === "map";
      // A WeakMap / WeakSet never lists its entries (Node's own answer,
      // whatever it holds — docs/design/object-keys.md).
      if (t.weak === true) {
        const wname = isMap ? "WeakMap" : "WeakSet";
        body = [depthGate(`[${wname}]`), ret(str(`${wname} { <items unknown> }`, loc))];
        break;
      }
      // (the printer has tested the value)
      const known = (): IrExpr => ({ kind: "varRef", localId: "v.0", known: true, type: t, loc });
      const mi =(method: string, args: IrExpr[], type: IrType): IrExpr =>
        isMap
          ? ({ kind: "mapIntrinsic", method: method as "size", receiver: known(), args, type, loc } as IrExpr)
          : ({ kind: "setIntrinsic", method: method as "size", receiver: known(), args, type, loc } as IrExpr);
      locals.push(
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "c.0", name: "c", type: F64, mutable: true },
      );
      const n = (): IrExpr => ref("n.0", F64);
      const i = (): IrExpr => ref("i.0", F64);
      const c = (): IrExpr => ref("c.0", F64);
      const label = isMap ? "Map" : "Set";
      const keyT = isMap ? (t as IrType & { kind: "map" }).key : (t as IrType & { kind: "set" }).elem;
      const hasMore = (): IrExpr => ({ kind: "bin", op: ">", left: n(), right: num(100, loc), type: BOOL, loc });
      const entryValue = (): IrExpr => {
        const k = child(keyT, mi("iterKey", [i()], keyT));
        if (!isMap) return k;
        const valueT = (t as IrType & { kind: "map" }).value;
        return concatAll([k, str(" => ", loc), child(valueT, mi("iterValue", [i()], valueT))], loc);
      };
      body = [
        { kind: "varDecl", localId: "n.0", init: mi("size", [], F64), loc },
        {
          kind: "if",
          cond: { kind: "bin", op: "===", left: n(), right: num(0, loc), type: BOOL, loc },
          then: [ret(str(`${label}(0) {}`, loc))],
          else_: null,
          loc,
        },
        depthGate(`[${label}]`),
        ...begin(),
        { kind: "varDecl", localId: "c.0", init: num(0, loc), loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0, loc), loc },
          cond: { kind: "bin", op: "<", left: i(), right: mi("iterCount", [], F64), type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i(), right: num(1, loc), type: F64, loc }, loc },
          body: [
            {
              kind: "if",
              cond: { kind: "unary", op: "!", operand: mi("iterLive", [i()], BOOL), type: BOOL, loc },
              then: [{ kind: "continue", loc }],
              else_: null,
              loc,
            },
            {
              kind: "if",
              cond: { kind: "bin", op: "===", left: c(), right: num(100, loc), type: BOOL, loc },
              then: [{ kind: "break", loc }],
              else_: null,
              loc,
            },
            entry(entryValue(), boolLit(false, loc)),
            { kind: "assign", localId: "c.0", value: { kind: "bin", op: "+", left: c(), right: num(1, loc), type: F64, loc }, loc },
          ],
          loc,
        },
        {
          kind: "if",
          cond: hasMore(),
          then: [
            entry(
              {
                kind: "libCall",
                fn: "insp.moreItems",
                args: [{ kind: "bin", op: "-", left: n(), right: num(100, loc), type: F64, loc }],
                type: STRING,
                loc,
              },
              boolLit(false, loc),
            ),
          ],
          else_: null,
          loc,
        },
        ret(
          end(
            str("", loc),
            concatAll([str(`${label}(`, loc), { kind: "toString", operand: n(), type: STRING, loc }, str(") {", loc)], loc),
            str("}", loc),
            false,
            hasMore(),
          ),
        ),
      ];
      break;
    }
    case "union": {
      const def = L.unions.get(t.unionId);
      if (!def) throw new Error(`inspect of unknown union ${t.unionId}`);
      body = [];
      def.arms.forEach((arm, tag) => {
        // The union wrapper is not a nesting level: arms render at the
        // SAME recursion depth (formatValue dispatches on the value).
        const narrowed: IrExpr = { kind: "unionNarrow", unionId: t.unionId, tag, value: v(), type: arm, loc };
        body.push({
          kind: "if",
          cond: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: v(), type: BOOL, loc },
          then: [ret(inspectExpr(L, arm, narrowed, r(), d(), loc))],
          else_: null,
          loc,
        });
      });
      body.push(ret(str("", loc))); // unreachable: some arm always matches
      break;
    }
    case "object": {
      const info = L.classes.get(t.className);
      if (!info) throw new Error(`inspect of unknown class ${t.className}`);
      L.generics.takenWhole.add(info);
      // Node prints the class's OWN name — the declaration's, never the
      // IR name's module qualifier (`m0.Timer` is the frontend's spelling
      // for a class declared in a non-entry module).
      const display = info.decl?.name?.text ?? info.def.name.replace(/^%/, "");
      // #private fields never render: they are not properties in any
      // observable way — Node's inspect omits them entirely (verified),
      // so a class whose only fields are private prints as `C {}`.
      const visible = info.def.fields.filter((f) => !f.name.startsWith("#"));
      if (visible.length === 0) {
        body = [ret(str(`${display} {}`, loc))];
        break;
      }
      const get = (field: string, type: IrType): IrExpr => ({ kind: "fieldGet", obj: v(), className: t.className, field, type, loc });
      body = [depthGate(`[${display}]`), ...begin()];
      // def.fields carries layout order: the base chain first, then own —
      // exactly the own-property insertion order of a constructor that
      // assigns in declaration order (SEMANTICS.md 36's stance). SYMBOL-
      // keyed fields render LAST ([[OwnPropertyKeys]] lists all string
      // keys before all symbol keys — Node's inspect order) and their
      // layout name IS Node's key spelling (`Symbol(limit)`), printed
      // verbatim, never quoted.
      const symNames = new Set(info.symbolFields?.values() ?? []);
      const ordered = [
        ...visible.filter((f) => !symNames.has(f.name)),
        ...visible.filter((f) => symNames.has(f.name)),
      ];
      for (const f of ordered) {
        const key = symNames.has(f.name) ? f.name : inspectKey(f.name);
        body.push(
          entry(concatAll([str(`${key}: `, loc), child(f.type, get(f.name, f.type))], loc), boolLit(false, loc)),
        );
      }
      body.push(ret(end(str("", loc), str(`${display} {`, loc), str("}", loc), false, boolLit(false, loc))));
      break;
    }
    default:
      throw new Error(`inspect helper over unexpected type ${typeKey(t)}`);
  }

  if (onCycle) {
    // The circular check, FIRST (before the empty-literal and depth
    // answers): a value already on the traversal stack renders
    // [Circular *N] and descends no further — Node's formatValue order
    // (a circular target beyond the depth budget still says Circular).
    locals.push({ id: "cc.0", name: "cc", type: F64, mutable: false });
    const cc = (): IrExpr => ref("cc.0", F64);
    body.unshift(
      {
        kind: "varDecl",
        localId: "cc.0",
        init: { kind: "libCall", fn: "insp.circCheck", args: [v()], type: F64, loc },
        loc,
      },
      {
        kind: "if",
        cond: { kind: "bin", op: ">", left: cc(), right: num(0, loc), type: BOOL, loc },
        then: [ret({ kind: "libCall", fn: "insp.circular", args: [cc()], type: STRING, loc })],
        else_: null,
        loc,
      },
    );
  }

  L.liftedFns.push({
    name,
    params: [
      { localId: "v.0", name: "v", type: t },
      { localId: "r.0", name: "r", type: F64 },
      { localId: "d.0", name: "d", type: F64 },
    ],
    returnType: STRING,
    locals,
    body: [...undefGuard(t, loc), ...(t.kind === "array" ? [holeFenceStmt(v(), "printing (util.inspect)", loc)] : []), ...body],
    loc,
  });
  return name;
}
