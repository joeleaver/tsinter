/* The interned VIEW factory of a typed array, tuple or record: the
 * compiled accessors (len/get/set/truncate, keys/get/set) a backend's
 * view container calls. */
import { isUndefExpr } from "../exprs/undef-values.js";
import { orderedRecordWrite } from "../exprs/element-write.js";
import { plainFieldPresent } from "../exprs/holes.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { noteViewed } from "../record-order/live.js";
import { orderedShape } from "../record-order/shape.js";
import type { Lowerer } from "../lowerer.js";
import { tupleArity } from "../tuple-length.js";
import {
  BOOL,
  F64,
  JSVAL,
  STRING,
  VOID,
  arrayOf,
  shapeHasReservedFields,
  typeKey,
  type IrExpr,
  type IrFunction,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { fmtS, num, str, ref, undef, throwStmt, fenceStmt, cat } from "./shared.js";
import { protoInheritedKeysBody, protoMethodReadFences } from "../proto-literal/views.js";
import { convertIn, liftOut, liftField } from "./slots.js";

/** The interned VIEW factory for static type `t` (an array, a tuple or a
 * record): `%view.<n>(x: t): jsval`. */
export function viewFactory(L: Lowerer, t: IrType, loc: SrcLoc, frozen = false): string {
  const key = `${frozen ? "viewfrozen" : "view"}:${typeKey(t)}`;
  const hit = L.jsinHelpers.get(key);
  if (hit) return hit;
  const name = `%view.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  if (t.kind === "record" && !shape) throw new Error(`lowerer bug: view of unknown shape ${t.shapeId}`);
  if (shape !== undefined) noteViewed(L, shape);
  const x = (): IrExpr => ref("x.0", t, loc);
  const cap = { localId: "x.0", name: "x", type: t };
  const capLocal = { id: "x.0", name: "x", type: t, mutable: false, boxed: true as const };
  const what = `a '${fmtS(L, t)}'`;
  const impls: { suffix: string; params: { id: string; type: IrType }[]; ret: IrType; locals?: { id: string; type: IrType }[]; body: IrStmt[] }[] = [];
  const arrayLike = t.kind === "array" || shape?.tuple === true;
  if (t.kind === "array") {
    const elem = t.elem;
    const len = (): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: x(), args: [], type: F64, loc });
    const i = ref("i.0", F64, loc);
    const n = ref("n.0", F64, loc);
    const v = ref("v.0", JSVAL, loc);
    const conv = convertIn(L, v, elem, `${what} element`, loc, () => ({ kind: "arrayGet", arr: x(), index: i, type: elem, loc }));
    impls.push({ suffix: "len", params: [], ret: F64, body: [{ kind: "return", value: len(), loc }] });
    impls.push({
      suffix: "get",
      params: [{ id: "i.0", type: F64 }],
      ret: JSVAL,
      body: [
        {
          kind: "if",
          cond: { kind: "bin", op: "<", left: i, right: len(), type: BOOL, loc },
          then: [{ kind: "return", value: liftOut(L, { kind: "arrayGet", arr: x(), index: i, type: elem, loc }, loc), loc }],
          else_: null,
          loc,
        },
        { kind: "return", value: undef(loc), loc },
      ],
    });
    impls.push({
      suffix: "set",
      params: [{ id: "i.0", type: F64 }, { id: "v.0", type: JSVAL }],
      ret: VOID,
      locals: [{ id: "c.0", type: elem }],
      body: [
        {
          kind: "if",
          cond: { kind: "bin", op: ">", left: i, right: len(), type: BOOL, loc },
          then: [fenceStmt(`Writing past the end of ${what} shared from typed code would leave holes, which typed storage cannot hold (SEMANTICS.md S115)`, loc)],
          else_: null,
          loc,
        },
        ...conv.stmts,
        { kind: "varDecl", localId: "c.0", init: conv.value, loc },
        {
          kind: "if",
          cond: { kind: "bin", op: "===", left: i, right: len(), type: BOOL, loc },
          then: [{ kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: x(), args: [ref("c.0", elem, loc)], type: F64, loc }, loc }],
          else_: [{ kind: "arraySet", arr: x(), index: i, value: ref("c.0", elem, loc), loc }],
          loc,
        },
      ],
    });
    impls.push({
      suffix: "trunc",
      params: [{ id: "n.0", type: F64 }],
      ret: VOID,
      body: [
        {
          kind: "if",
          cond: { kind: "bin", op: ">", left: n, right: len(), type: BOOL, loc },
          then: [fenceStmt(`Growing the length of ${what} shared from typed code would leave holes, which typed storage cannot hold (SEMANTICS.md S115)`, loc)],
          else_: null,
          loc,
        },
        {
          kind: "while",
          cond: { kind: "bin", op: ">", left: len(), right: n, type: BOOL, loc },
          body: [{ kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "pop", receiver: x(), args: [], type: elem, loc }, loc }],
          loc,
        },
      ],
    });
  } else if (shape?.tuple) {
    const i = ref("i.0", F64, loc);
    const v = ref("v.0", JSVAL, loc);
    impls.push({ suffix: "len", params: [], ret: F64, body: [{ kind: "return", value: tupleArity(L, x(), loc), loc }] });
    const getBody: IrStmt[] = shape.fields.map((f) => ({
      kind: "if",
      cond: { kind: "bin", op: "===", left: i, right: num(Number(f.name), loc), type: BOOL, loc },
      then: [{ kind: "return", value: liftOut(L, { kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: f.type, loc }, loc), loc }],
      else_: null,
      loc,
    }));
    getBody.push({ kind: "exprStmt", expr: { kind: "tupleCheck", tuple: x(), type: x().type, loc }, loc }, { kind: "return", value: undef(loc), loc });
    impls.push({ suffix: "get", params: [{ id: "i.0", type: F64 }], ret: JSVAL, body: getBody });
    const setBody: IrStmt[] = [];
    const locals: { id: string; type: IrType }[] = [];
    shape.fields.forEach((f, k) => {
      const conv = convertIn(L, v, f.type, `${what} position ${f.name}`, loc, () => ({ kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: f.type, loc }));
      locals.push({ id: `c.${k}`, type: f.type });
      setBody.push({
        kind: "if",
        cond: { kind: "bin", op: "===", left: i, right: num(Number(f.name), loc), type: BOOL, loc },
        then: [
          ...conv.stmts,
          { kind: "varDecl", localId: `c.${k}`, init: conv.value, loc },
          { kind: "recordSet", obj: x(), shapeId: shape.id, field: f.name, value: ref(`c.${k}`, f.type, loc), loc },
          { kind: "return", value: null, loc },
        ],
        else_: null,
        loc,
      });
    });
    setBody.push(fenceStmt(`${what} shared from typed code is a tuple: its length is fixed (SEMANTICS.md S115)`, loc));
    impls.push({ suffix: "set", params: [{ id: "i.0", type: F64 }, { id: "v.0", type: JSVAL }], ret: VOID, locals, body: setBody });
    impls.push({
      suffix: "trunc",
      params: [{ id: "n.0", type: F64 }],
      ret: VOID,
      body: [{
        kind: "if",
        cond: { kind: "bin", op: "!==", left: ref("n.0", F64, loc), right: tupleArity(L, x(), loc), type: BOOL, loc },
        then: [fenceStmt(`${what} shared from typed code is a tuple: its length is fixed (SEMANTICS.md S115)`, loc)],
        else_: null,
        loc,
      }],
    });
  } else if (shape) {
    const fields = (shape.declaredOrder ?? shape.fields.map((f) => f.name))
      .map((n) => shape.fields.find((f) => f.name === n)!)
      .filter((f) => f !== undefined);
    // GH #131: a declared "%x" is a plain own key; only RESERVED slots
    // (accessor closures, compiler-internal fields) are refused upstream.
    if (shapeHasReservedFields(shape)) {
      throw new Error("lowerer bug: views of accessor-carrying records are refused before the factory");
    }
    const k = ref("k.0", STRING, loc);
    const v = ref("v.0", JSVAL, loc);
    const outT = JSVAL;
    // keys(): the own keys in declaration order (an optional field holding
    // undefined is not an own key — S091), then the overflow's.
    const keysBody: IrStmt[] = [{ kind: "varDecl", localId: "o.0", init: { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc }, loc }];
    const fastKeys: IrStmt[] = [];
    const pushKey = (name: string): IrStmt => ({
      kind: "exprStmt",
      expr: { kind: "jsOp", op: "callMethod", name: "push", args: [ref("o.0", outT, loc), { kind: "jsMarshal", value: str(name, loc), type: JSVAL, loc }], type: JSVAL, loc },
      loc,
    });
    for (const f of fields) {
      const push: IrStmt = {
        kind: "exprStmt",
        expr: { kind: "jsOp", op: "callMethod", name: "push", args: [ref("o.0", outT, loc), { kind: "jsMarshal", value: str(f.name, loc), type: JSVAL, loc }], type: JSVAL, loc },
        loc,
      };
      const ft = f.type;
      const undefTag = ft.kind === "union" ? (L.unions.get(ft.unionId)?.arms ?? []).findIndex((a) => a.kind === "undefinedT") : -1;
      if (f.optional && ft.kind === "union" && undefTag >= 0) {
        fastKeys.push({
          kind: "if",
          cond: {
            kind: "unionIsTag", unionId: ft.unionId, tag: undefTag, negated: true,
            value: { kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: ft, loc }, type: BOOL, loc,
          },
          then: [push],
          else_: null,
          loc,
        });
      } else {
        // S119 (i): a missing key is no own key of the view either.
        const present = plainFieldPresent({ kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: ft, loc }, loc);
        fastKeys.push(present === null ? push : { kind: "if", cond: present, then: [push], else_: null, loc });
      }
    }
    // GH #132: off the fast path the record's own order decides.
    const ordLocals: { id: string; type: IrType }[] = [];
    const ksT = arrayOf(STRING);
    // GH #227: a hybrid's added keys join the walk in Node's order.
    const pushJsKey = (key: IrExpr): IrStmt => ({
      kind: "exprStmt",
      expr: { kind: "jsOp", op: "callMethod", name: "push", args: [ref("o.0", outT, loc), { kind: "jsMarshal", value: key, type: JSVAL, loc }], type: JSVAL, loc },
      loc,
    });
    const mergedOvf = shape.indexValue !== undefined && orderedShape(L, shape.id) !== null;
    keysBody.push(...orderedFieldStmts(L, x(), shape.id, fastKeys, (f) => [pushKey(f.name)], (name, type) => {
      const id = `${name.slice(1)}.0`;
      ordLocals.push({ id, type });
      return id;
    }, loc, mergedOvf ? (key) => [pushJsKey(key)] : undefined));
    if (shape.indexValue && !mergedOvf) {
      keysBody.push(
        { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: x(), shapeId: shape.id, type: ksT, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "j.0", init: num(0, loc), loc },
          cond: {
            kind: "bin", op: "<", left: ref("j.0", F64, loc),
            right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT, loc), args: [], type: F64, loc },
            type: BOOL, loc,
          },
          update: { kind: "assign", localId: "j.0", value: { kind: "bin", op: "+", left: ref("j.0", F64, loc), right: num(1, loc), type: F64, loc }, loc },
          body: [{
            kind: "exprStmt",
            expr: {
              kind: "jsOp", op: "callMethod", name: "push",
              args: [ref("o.0", outT, loc), { kind: "jsMarshal", value: { kind: "arrayGet", arr: ref("ks.0", ksT, loc), index: ref("j.0", F64, loc), type: STRING, loc }, type: JSVAL, loc }],
              type: JSVAL, loc,
            },
            loc,
          }],
          loc,
        },
      );
    }
    keysBody.push({ kind: "return", value: ref("o.0", outT, loc), loc });
    impls.push({
      suffix: "keys",
      params: [],
      ret: JSVAL,
      locals: [{ id: "o.0", type: JSVAL }, ...ordLocals, ...(shape.indexValue ? [{ id: "ks.0", type: ksT }, { id: "j.0", type: F64 }] : [])],
      body: keysBody,
    });
    // An overflow key test: the loop over the overflow keys (no declared
    // name reaches it).
    const ovfHas = (): IrStmt[] => [
      { kind: "varDecl", localId: "ks.0", init: { kind: "recordOvfKeys", obj: x(), shapeId: shape.id, type: ksT, loc }, loc },
      { kind: "varDecl", localId: "h.0", init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "j.0", init: num(0, loc), loc },
        cond: {
          kind: "bin", op: "<", left: ref("j.0", F64, loc),
          right: { kind: "arrIntrinsic", method: "length", receiver: ref("ks.0", ksT, loc), args: [], type: F64, loc },
          type: BOOL, loc,
        },
        update: { kind: "assign", localId: "j.0", value: { kind: "bin", op: "+", left: ref("j.0", F64, loc), right: num(1, loc), type: F64, loc }, loc },
        body: [{
          kind: "if",
          cond: { kind: "strEq", negated: false, left: { kind: "arrayGet", arr: ref("ks.0", ksT, loc), index: ref("j.0", F64, loc), type: STRING, loc }, right: k, type: BOOL, loc },
          then: [{ kind: "assign", localId: "h.0", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc }],
          else_: null,
          loc,
        }],
        loc,
      },
    ];
    const ovfLocals = shape.indexValue ? [{ id: "ks.0", type: ksT }, { id: "h.0", type: BOOL }, { id: "j.0", type: F64 }] : [];
    const getBody: IrStmt[] = fields.map((f) => ({
      kind: "if",
      cond: { kind: "strEq", negated: false, left: k, right: str(f.name, loc), type: BOOL, loc },
      then: [{ kind: "return", value: liftField(L, { kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: f.type, loc }, f.name, loc), loc }],
      else_: null,
      loc,
    }));
    if (shape.indexValue) {
      getBody.push(...ovfHas(), {
        kind: "if",
        cond: ref("h.0", BOOL, loc),
        then: [{ kind: "return", value: liftOut(L, { kind: "recordKeyGet", obj: x(), shapeId: shape.id, key: k, overflowOnly: true, type: shape.indexValue, loc }, loc), loc }],
        else_: null,
        loc,
      });
    }
    // SEMANTICS.md S161: a method of the record's prototype literal is not
    // the view's to answer (its own keys are); reading it stops by name.
    getBody.push(...protoMethodReadFences(L, shape.id, k, x(), loc));
    getBody.push({ kind: "return", value: undef(loc), loc });
    impls.push({ suffix: "get", params: [{ id: "k.0", type: STRING }], ret: JSVAL, locals: ovfLocals, body: getBody });
    // SEMANTICS.md S161: the inherited keys `in` and for-in see (VIEW_F5).
    const inh = protoInheritedKeysBody(L, shape.id, x(), loc);
    if (inh !== null) impls.push({ suffix: "inh", params: [], ret: JSVAL, locals: [{ id: "o.0", type: JSVAL }], body: inh });
    const setBody: IrStmt[] = [];
    const setLocals: { id: string; type: IrType }[] = [];
    fields.forEach((f, j) => {
      const conv = convertIn(L, v, f.type, `the '${f.name}' field of ${what}`, loc, () => ({ kind: "recordGet", obj: x(), shapeId: shape.id, field: f.name, type: f.type, loc }));
      setLocals.push({ id: `c.${j}`, type: f.type });
      setBody.push({
        kind: "if",
        cond: { kind: "strEq", negated: false, left: k, right: str(f.name, loc), type: BOOL, loc },
        then: [
          ...conv.stmts,
          { kind: "varDecl", localId: `c.${j}`, init: conv.value, loc },
          // GH #132: a dynamic write keeps the record's own order Node's.
          orderedRecordWrite(L, { kind: "recordSet", obj: x(), shapeId: shape.id, field: f.name, value: ref(`c.${j}`, f.type, loc), loc }, false),
          { kind: "return", value: null, loc },
        ],
        else_: null,
        loc,
      });
    });
    if (shape.indexValue) {
      const ivT = shape.indexValue;
      const conv = convertIn(L, v, ivT, `an entry of ${what}`, loc, () => ({ kind: "recordKeyGet", obj: x(), shapeId: shape.id, key: k, overflowOnly: true, type: ivT, loc }));
      setLocals.push({ id: "c.ov", type: shape.indexValue });
      setBody.push(
        ...conv.stmts,
        { kind: "varDecl", localId: "c.ov", init: conv.value, loc },
        { kind: "recordKeySet", obj: x(), shapeId: shape.id, key: k, value: ref("c.ov", shape.indexValue, loc), overflowOnly: true, loc },
      );
    } else {
      setBody.push(fenceStmt(`Cannot add a property to ${what} shared from typed code: it has a fixed shape (SEMANTICS.md S115)`, loc));
    }
    impls.push({ suffix: "set", params: [{ id: "k.0", type: STRING }, { id: "v.0", type: JSVAL }], ret: VOID, locals: setLocals, body: setBody });
  }
  // A FROZEN array (a template literal's strings array — Object.freeze'd
  // in JS): every write throws V8's strict-mode texts.
  if (frozen && t.kind === "array") {
    const i = ref("i.0", F64, loc);
    const len = (): IrExpr => ({ kind: "arrIntrinsic", method: "length", receiver: x(), args: [], type: F64, loc });
    const idx: IrExpr = { kind: "toString", operand: i, type: STRING, loc };
    for (const impl of impls) {
      if (impl.suffix === "set") {
        impl.locals = [];
        impl.body = [
          // Storing the value a slot already holds is the write-back of an
          // Array method that did not change it (the wasm lane's
          // snapshot): nothing to refuse.
          {
            kind: "if",
            cond: {
              kind: "logical", op: "&&",
              left: { kind: "bin", op: "<", left: i, right: len(), type: BOOL, loc },
              right: {
                kind: "jsOp", op: "eq", type: BOOL, loc,
                args: [ref("v.0", JSVAL, loc), liftOut(L, { kind: "arrayGet", arr: x(), index: i, type: t.elem, loc }, loc)],
              },
              type: BOOL, loc,
            },
            then: [{ kind: "return", value: null, loc }],
            else_: null,
            loc,
          },
          {
            kind: "if",
            cond: { kind: "bin", op: "<", left: i, right: len(), type: BOOL, loc },
            then: [throwStmt(1, cat(str("Cannot assign to read only property '", loc), idx, str("' of object '[object Array]'", loc)), loc)],
            else_: null,
            loc,
          },
          throwStmt(1, cat(str("Cannot add property ", loc), { kind: "toString", operand: i, type: STRING, loc }, str(", object is not extensible", loc)), loc),
        ];
      }
      if (impl.suffix === "trunc") {
        impl.body = [throwStmt(1, str("Cannot assign to read only property 'length' of object '[object Array]'", loc), loc)];
      }
    }
  }
  // The impl closures over the boxed capture, then the factory (the
  // inherited keys ride their own slot, not the positional accessors).
  const fns: IrExpr[] = [];
  let inherited: IrExpr | undefined;
  for (const impl of impls) {
    const fnName = `${name}.${impl.suffix}`;
    const params = impl.params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type }));
    const fn: IrFunction = {
      name: fnName,
      params,
      returnType: impl.ret,
      captures: [cap],
      locals: [
        capLocal,
        ...impl.params.map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
        ...(impl.locals ?? []).map((l) => ({ id: l.id, name: l.id.split(".")[0]!, type: l.type, mutable: true })),
      ],
      body: impl.body,
      loc,
    };
    L.liftedFns.push(fn);
    const fnT: IrType = { kind: "func", params: impl.params.map((p) => p.type), ret: impl.ret };
    const box: IrExpr = { kind: "jsMarshal", value: { kind: "closure", fnName, captures: ["x.0"], type: fnT, loc }, type: JSVAL, loc };
    if (impl.suffix === "inh") inherited = box;
    else fns.push(box);
  }
  L.liftedFns.push({
    name,
    params: [{ localId: "x.0", name: "x", type: t }],
    returnType: JSVAL,
    locals: [capLocal],
    body: [
      // Unit U (S119): a typed slot holding `undefined` crosses as the
      // dynamic undefined — there is no value to view (an absent element
      // reaching Array.isArray, inspect, a spread or a checked exit).
      {
        kind: "if" as const,
        cond: isUndefExpr(x(), false, loc),
        then: [{ kind: "return" as const, value: { kind: "jsOp" as const, op: "undefLit" as const, args: [], type: JSVAL, loc }, loc }],
        else_: null,
        loc,
      },
      {
        kind: "return",
        value: { kind: "jsView", value: x(), typeKey: typeKey(t), record: !arrayLike, label: what, fns, ...(inherited ? { inherited } : {}), type: JSVAL, loc },
        loc,
      },
    ],
    loc,
  });
  return name;
}
