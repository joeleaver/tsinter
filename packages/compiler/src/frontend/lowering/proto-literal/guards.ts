/* The two run-time guards of a prototype literal (SEMANTICS.md S161), as
 * lifted helpers (the undefThrowGuard discipline): an expression cannot
 * hold the `if … throw` each needs.
 *
 *   - `%proto.<id>.<m>.checked(x, …args, message)`: x's prototype is P →
 *     P's method m with x as `this` (or another literal's m, where its
 *     records share x's layout and x has its prototype); otherwise Node's
 *     TypeError, carrying
 *     the call site's own "<x>.m is not a function". The arguments are
 *     already evaluated by then, as on Node (the callee is read, the
 *     arguments run, then the call finds no function).
 *     A call site whose receiver V8's spelling is not rendered gets
 *     `%proto.<id>.<m>.fenced.<n>`, which stops by name there instead.
 *   - `%proto.<id>.set(x)`: Object.setPrototypeOf(x, P). A non-extensible
 *     record keeps its prototype: setting the one it has is allowed, any
 *     other throws Node's "#<Object> is not extensible". */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { BOOL, STRING, VOID, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { FnSig } from "../calls/params.js";
import type { ProtoLiteral } from "../../types/proto-literal.js";

const S161 = "(SEMANTICS.md S161)";

const typeError = (message: IrExpr, loc: SrcLoc): IrStmt => ({
  kind: "throw",
  value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc },
  loc,
});

const ref = (id: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId: id, type, loc });

/** The checked wrapper of P's method `sig`, interned per method (and per
 * set of `alts`); its last parameter is the call site's message. `alts`
 * are the methods of the same name of the other prototype literals whose
 * records share the receiver's layout: a record with one of their
 * prototypes calls that literal's method, as Node's lookup does, or, where
 * that method's signature is not P's (sig null), stops by name at the
 * call site (`site`). With `unrendered` (a call site whose receiver V8's
 * spelling is not rendered: v8MemberSpelling), the miss stops by name
 * there instead, as S043's unrendered sources do, rather than name the
 * receiver wrongly. A helper that stops by name is the site's own. */
export function protoCheckedCallee(
  L: Lowerer,
  lit: ProtoLiteral,
  sig: FnSig,
  alts: readonly { lit: ProtoLiteral; sig: FnSig | null }[],
  recT: IrType,
  loc: SrcLoc,
  site: ts.Node,
  unrendered: boolean,
): string {
  const altIds = alts.map((a) => a.lit.id).join(",");
  const perSite = unrendered || alts.some((a) => a.sig === null);
  const line = ts.getLineAndCharacterOfPosition(site.getSourceFile(), site.getStart()).line + 1;
  const key = perSite ? `protofenced:${sig.name}:${loc.file}:${loc.start}` : `protochecked:${sig.name}:${altIds}`;
  const known = L.retagHelpers.get(key);
  if (known !== undefined) return known;
  const name = perSite ? `${sig.name}.fenced.${L.retagHelpers.size}` : `${sig.name}.checked${alts.length === 0 ? "" : `.${L.retagHelpers.size}`}`;
  L.retagHelpers.set(key, name);
  const params = [
    { localId: "x.0", name: "x", type: recT },
    ...sig.params.map((p, i) => ({ localId: `a.${i}`, name: `a${i}`, type: p.type })),
    ...(!unrendered ? [{ localId: "m.0", name: "message", type: STRING as IrType }] : []),
  ];
  const call = (callee: string): IrStmt => {
    const e: IrExpr = {
      kind: "call",
      callee,
      args: params.slice(0, sig.params.length + 1).map((p) => ref(p.localId, p.type, loc)),
      type: sig.returnType,
      loc,
    };
    return sig.returnType.kind === "void" ? { kind: "exprStmt", expr: e, gives: true, loc } : { kind: "return", value: e, loc };
  };
  const method = sig.name.slice(sig.name.lastIndexOf(".") + 1);
  const stop = (what: string): IrStmt => {
    const d = unsupportedDiag("SC1090", loc, what);
    L.runtimeFences.record("ladder", d);
    return { kind: "runtimeFence", code: "SC1090", message: `${d.message} [SC1090 at ${loc.file}:${line}]`, loc };
  };
  const miss = unrendered
    ? stop(`a call of the prototype-literal method '${lit.iface.name}.${method}' on a value whose prototype is not that literal, where V8's spelling of the receiver is not rendered ${S161}`)
    : typeError(ref("m.0", STRING, loc), loc);
  // A record with an alternative's prototype calls its method; any other
  // takes P's test: P's method, or the miss.
  const hit = (callee: string): IrStmt[] => (sig.returnType.kind === "void" ? [call(callee), { kind: "return", value: null, loc }] : [call(callee)]);
  const body: IrStmt[] = [
    ...alts.map((a): IrStmt => ({ kind: "if", cond: { kind: "recordProto", value: ref("x.0", recT, loc), proto: a.lit.id, type: BOOL, loc }, then: a.sig === null ? [stop(`a call of '${lit.iface.name}.${method}' on a record whose prototype is the literal of '${a.lit.iface.name}', whose '${method}' has another signature ${S161}`)] : hit(a.sig.name), else_: null, loc })),
    { kind: "if", cond: { kind: "recordProto", value: ref("x.0", recT, loc), proto: lit.id, type: BOOL, loc }, then: [], else_: [miss], loc },
    call(sig.name),
  ];
  L.liftedFns.push({
    name,
    params,
    returnType: sig.returnType,
    locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
    body,
    loc,
  });
  return name;
}

/** The setter of P's prototype id, interned per literal. */
export function protoSetCallee(L: Lowerer, lit: ProtoLiteral, recT: IrType, loc: SrcLoc): string {
  const name = `%proto.${lit.id}.set`;
  const key = `protoset:${name}`;
  if (L.retagHelpers.has(key)) return name;
  L.retagHelpers.set(key, name);
  const x = ref("x.0", recT, loc);
  const stuck: IrExpr = {
    kind: "logical",
    op: "&&",
    left: { kind: "typedLevel", value: x, nonzero: true, type: BOOL, loc },
    right: { kind: "unary", op: "!", operand: { kind: "recordProto", value: x, proto: lit.id, type: BOOL, loc }, type: BOOL, loc },
    type: BOOL,
    loc,
  };
  L.liftedFns.push({
    name,
    params: [{ localId: "x.0", name: "x", type: recT }],
    returnType: VOID,
    locals: [{ id: "x.0", name: "x", type: recT, mutable: false }],
    body: [
      { kind: "if", cond: stuck, then: [typeError({ kind: "strLit", value: "#<Object> is not extensible", type: STRING, loc }, loc)], else_: null, loc },
      { kind: "exprStmt", expr: { kind: "recordProto", value: x, proto: lit.id, set: true, type: VOID, loc }, loc },
    ],
    loc,
  });
  return name;
}
