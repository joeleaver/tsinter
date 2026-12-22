/* http2 header records: the canonical header-record shape, the adapter
 * that hands a 'stream'/'response' listener its headers, the flat
 * [name, value, ...] pairs of an OutgoingHttpHeaders argument, and the
 * statically-known key of a header-object property. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  arrayOf,
  BOOL,
  canBoxFuncIntoDyn,
  DYN,
  F64,
  funcOf,
  HTTP2STREAM_T,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  UNDEFINED_T,
  SrcLoc,
  typeKey,
  VOID,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { evaluatedArg, type ArgGuard } from "../exprs/literal-arg.js";
import { elseStop, keyIs, provenKey } from "../exprs/literal-key.js";
import { lowerClientHeadersOption } from "./http-client.js";

/** Statements that build a header record `out` (a pre-declared local of
 * the pure-index record `shapeId`) from a flat [name, value, ...] pairs
 * local: every value wraps at the slot's string arm, and — when
 * `statusLocal` is given — the ":status" key is overwritten with the f64
 * arm (the response record's numeric :status, the byte-exact assert
 * target). Mirrors headersSnapshotHelper's loop, sourced from a pairs
 * array instead of reqHeaderPairs. Null when the shape is not a
 * string-armed pure-index record. */
function h2HeaderRecordStmts(
  L: Lowerer, shapeId: string, pairsLocal: string, outLocal: string,
  statusLocal: string | null, loc: SrcLoc,
): IrStmt[] | null {
  const shape = L.shapes.get(shapeId);
  if (!shape || shape.tuple || shape.fields.length > 0 || !shape.indexValue) return null;
  const iv = shape.indexValue;
  if (iv.kind !== "union") return null;
  const strTag = L.armTag(iv.unionId, STRING);
  if (strTag < 0) return null;
  const recT: IrType = { kind: "record", shapeId };
  const pairsT = arrayOf(STRING);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const pairAt = (offset: number): IrExpr => ({
    kind: "arrayGet",
    arr: ref(pairsLocal, pairsT),
    index: offset === 0 ? ref("i.0", F64) : { kind: "bin", op: "+", left: ref("i.0", F64), right: num(offset), type: F64, loc },
    type: STRING,
    loc,
  });
  const stmts: IrStmt[] = [
    { kind: "varDecl", localId: outLocal, init: { kind: "recordLit", fields: [], type: recT, loc }, loc },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: {
        kind: "bin", op: "<", left: ref("i.0", F64),
        right: { kind: "arrIntrinsic", method: "length", receiver: ref(pairsLocal, pairsT), args: [], type: F64, loc },
        type: BOOL, loc,
      },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(2), type: F64, loc }, loc },
      body: [{
        kind: "recordKeySet", obj: ref(outLocal, recT), shapeId, key: pairAt(0),
        value: { kind: "unionWrap", unionId: iv.unionId, tag: strTag, value: pairAt(1), type: iv, loc }, loc,
      }],
      loc,
    },
  ];
  if (statusLocal !== null) {
    const f64Tag = L.armTag(iv.unionId, F64);
    if (f64Tag < 0) return null;
    stmts.push({
      kind: "recordKeySet", obj: ref(outLocal, recT), shapeId,
      key: { kind: "strLit", value: ":status", type: STRING, loc },
      value: { kind: "unionWrap", unionId: iv.unionId, tag: f64Tag, value: ref(statusLocal, F64), type: iv, loc }, loc,
    });
  }
  return stmts;
}

/** The record shapeId of a callback parameter that must be the canonical
 * header record (a pure-index string-armed record). Null when the param
 * is absent or not such a record. */
function headerParamShapeId(cbT: IrType, idx: number): string | null {
  if (cbT.kind !== "func") return null;
  const p = cbT.params[idx];
  if (!p || p.kind !== "record") return null;
  return p.shapeId;
}

/** Adapts a user 'stream'/'response' listener to the runtime thunk ABI,
 * building the header record from the pairs the runtime hands over. The
 * runtime ABI's leading param is the STREAM handle (kind === handleKind,
 * or absent for 'response'); a trailing f64 status feeds the record's
 * :status when `withStatus`. Returns the adapter closure (VOID-returning,
 * runtime ABI) to pass into the libCall. */
/** The canonical header record type — a pure-index record over the
 * header slot `f64 | string | string[] | undefined` (types.ts's
 * HEADER-FAMILY canonicalization, rebuilt here for dyn-callback headers
 * with no static param type to read the shape from). */
function canonicalHeaderRecord(L: Lowerer): { type: IrType; shapeId: string } {
  const arms = [F64, STRING, arrayOf(STRING), UNDEFINED_T];
  arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  const slot: IrType = { kind: "union", unionId: L.unions.intern(arms) };
  const shapeId = L.shapes.intern([], false, slot, []);
  return { type: { kind: "record", shapeId }, shapeId };
}

export function h2HeadersCallbackAdapter(
  L: Lowerer, node: ts.Expression, what: string,
  handleKind: "http2Stream" | null, withStatus: boolean, loc: SrcLoc,
): IrExpr {
  let cb = L.lowerExpr(node);
  const maxParams = (handleKind ? 1 : 0) + 1 /* headers */ + 1 /* flags */;
  // A checked-dynamic listener (test/common's mustCall wrapper — a dyn
  // value or an arguments-reading rest function of dyn params): wrap it
  // in a dynCheck to the CANONICAL event signature, then build the header
  // record and invoke through that typed boundary (handles box by
  // reference, the record boxes to a dyn object — the net server-callbacks
  // precedent). The synthesized record IS the shape the adapter builds.
  const handleT = handleKind === "http2Stream" ? HTTP2STREAM_T : null;
  const isDynCb = cb.type.kind === "dyn" ||
    (cb.type.kind === "func" && (cb.type.rest === true || cb.type.params.every((p) => p.kind === "dyn")) &&
      canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id)));
  if (isDynCb) {
    const rec = canonicalHeaderRecord(L);
    const tuple: IrType[] = [];
    if (handleT) tuple.push(handleT);
    tuple.push(rec.type);
    tuple.push(F64);
    const toT = funcOf(tuple, VOID);
    const boxed: IrExpr = cb.type.kind === "dyn" ? cb : { kind: "dynFrom", value: cb, type: DYN, loc };
    cb = { kind: "dynCheck", value: boxed, type: toT, loc };
  }
  if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > maxParams) {
    L.unsupported("SC1090", node, `${what} with more than ${maxParams} parameters or returning a value`);
  }
  const fromT = cb.type;
  const headersIdx = handleT ? 1 : 0;
  const shapeId = fromT.params.length > headersIdx ? headerParamShapeId(fromT, headersIdx) : null;
  if (fromT.params.length > headersIdx && shapeId === null) {
    L.unsupported("SC1090", node, `${what} whose headers parameter is not a header record (type it IncomingHttpHeaders)`);
  }
  // Runtime ABI params, in order.
  const abiParams: { localId: string; name: string; type: IrType }[] = [];
  if (handleT) abiParams.push({ localId: "h.0", name: "h", type: handleT });
  abiParams.push({ localId: "ps.0", name: "ps", type: arrayOf(STRING) });
  if (withStatus) abiParams.push({ localId: "st.0", name: "st", type: F64 });
  abiParams.push({ localId: "fl.0", name: "fl", type: F64 });
  const toT = funcOf(abiParams.map((p) => p.type), VOID);
  const key = `h2.hdrcb:${handleKind}:${withStatus}:${typeKey(fromT)}:${shapeId ?? ""}`;
  const existing = L.arrHofHelpers.get(key);
  const name = existing ?? `%h2.hdrcb.${L.arrHofHelpers.size}`;
  if (!existing) {
    L.arrHofHelpers.set(key, name);
    const impl = `${name}.impl`;
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const locals: import("../../../ir/nodes.js").IrLocal[] = [
      { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
      ...abiParams.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
    ];
    const body: IrStmt[] = [];
    let recordRef: IrExpr | null = null;
    if (shapeId !== null) {
      locals.push({ id: "out.0", name: "out", type: { kind: "record", shapeId }, mutable: false });
      locals.push({ id: "i.0", name: "i", type: F64, mutable: true });
      const stmts = h2HeaderRecordStmts(L, shapeId, "ps.0", "out.0", withStatus ? "st.0" : null, loc);
      if (stmts === null) L.unsupported("SC1090", node, `${what} whose headers parameter is not a supported header record`);
      body.push(...stmts!);
      recordRef = ref("out.0", { kind: "record", shapeId });
    }
    // Assemble the user-call arguments in the user's declared order.
    const callArgs: IrExpr[] = [];
    const push = (e: IrExpr) => { if (callArgs.length < fromT.params.length) callArgs.push(e); };
    if (handleT) push(ref("h.0", handleT));
    if (recordRef) push(recordRef); else if (fromT.params.length > headersIdx) push(ref("ps.0", arrayOf(STRING)));
    push(ref("fl.0", F64));
    body.push({
      kind: "exprStmt",
      expr: { kind: "callValue", callee: ref("f.0", fromT), args: callArgs.slice(0, fromT.params.length), type: fromT.ret, loc },
      loc,
    });
    L.liftedFns.push({ name: impl, params: abiParams, returnType: VOID, captures: [{ localId: "f.0", name: "f", type: fromT }], locals, body, loc });
    L.liftedFns.push({
      name, params: [{ localId: "f.0", name: "f", type: fromT }], returnType: toT,
      locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
      body: [{ kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc }], loc,
    });
  }
  return { kind: "call", callee: name, args: [cb], type: toT, loc };
}

/** Builds the flat [name, value, ...] pairs array from an OutgoingHttp
 * Headers argument (an object literal with literal/pseudo keys, or a
 * header Record). Reuses lowerClientHeadersOption's shape. */
export function lowerH2HeadersArg(L: Lowerer, node: ts.Expression): IrExpr {
  return lowerClientHeadersOption(L, node);
}

/** The STATICALLY-KNOWN key text of a header-object property: literal
 * identifier/string keys, plus COMPUTED keys that are a bare identifier
 * of string-literal type — `[PORTLESS_HEADER]: "1"` over a module const
 * (the portless proxy shape) is as static as spelling the name out, and
 * an identifier read has no side effects to drop. Null for genuinely
 * dynamic keys (the caller fences). */
export function staticHeaderKeyOf(L: Lowerer, prop: ts.PropertyAssignment): string | null {
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) return prop.name.text;
  if (ts.isComputedPropertyName(prop.name) && ts.isIdentifier(prop.name.expression)) {
    const t = L.typeOf(prop.name.expression);
    if (t.isStringLiteralType()) return t.value;
  }
  return null;
}

/** The guard of a header whose computed key's type names `name`, which
 * the key may not hold (SEMANTICS.md S162 item 8), or null where the
 * text proves it: the key goes on the wire as `name`, spelled as is. The
 * key is evaluated before its value (atHeaderKey); the check belongs
 * after the whole literal, where Node first reads the names. */
export function headerKeyGuard(L: Lowerer, prop: ts.PropertyAssignment, name: string): ArgGuard | null {
  if (!ts.isComputedPropertyName(prop.name) || provenKey(L, prop.name.expression, name)) return null;
  const loc = locOf(prop.name);
  const { bind, value } = evaluatedArg(L, prop.name.expression);
  return { bind, value, check: [{ kind: "exprStmt", expr: elseStop(L, keyIs(value, name, loc), `a header name whose value is not '${name}'`, loc), loc }] };
}

/** The header's lowered value, with its guarded key evaluated first. */
export const atHeaderKey = (guard: ArgGuard | null, value: IrExpr): IrExpr =>
  guard === null || guard.bind.length === 0 ? value : { kind: "seqExpr", stmts: guard.bind, result: value, type: value.type, loc: value.loc };

/** The headers array `arr`, then the checks of its guarded keys. */
export function checkedHeaders(L: Lowerer, arr: IrExpr, checks: readonly IrStmt[], loc: SrcLoc): IrExpr {
  if (checks.length === 0) return arr;
  const t = L.declareHiddenLocal("%hdrs", arr.type);
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: t.id, init: arr, loc }, ...checks],
    result: { kind: "varRef", localId: t.id, type: arr.type, loc },
    type: arr.type,
    loc,
  };
}
