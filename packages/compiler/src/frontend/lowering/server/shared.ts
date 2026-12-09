/* The server-surface lowering (node:net, node:http, node:https,
 * node:http2, node:tls — the spoke-module pattern, like lower-island.ts):
 * the helpers its modules share. Listener/callback arguments (pinned
 * closure shapes, discarded return values, dyn callbacks), statement-
 * position checks for void-result calls, and handle-kind receivers.
 * Everything the lib declares beyond the lowered shapes fences
 * member-qualified — never a generic rejection, never silence. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  canBoxFuncIntoDyn,
  DYN,
  DYN_HANDLE_KINDS,
  funcOf,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  SrcLoc,
  typeKey,
  VOID,
} from "../../../ir/nodes.js";

export const NARROW_DATA_HINT =
  'write/end take one string or one Uint8Array/Buffer value (narrow unions first)';

/** VOID-result server/socket calls are usable as statements and as concise
 * arrow bodies (`socket.on("error", () => socket.destroy())` — the shape
 * portless is made of); anything that would CONSUME the result (Node
 * returns `this`/a boolean where this surface returns void) is fenced. */
export function requireStatementPosition(L: Lowerer, call: ts.CallExpression, what: string): void {
  if (ts.isExpressionStatement(call.parent) || ts.isArrowFunction(call.parent)) return;
  L.unsupported(
    "SC1090",
    call,
    `using the result of ${what} (the result is void here — call it as its own statement)`,
  );
}

/** The %Error param shape the error-listener slots carry. */
export const ERROR_T: IrType = { kind: "object", className: "%Error" };

/** Node ignores listener/handler return values. A value-returning
 * callback rides an interned cast-and-discard adapter (the stream lane's
 * bare-expression-body discard, generalized to closure VALUES): same
 * parameters, void return, the underlying result discarded unread. */
export function voidizedCallback(L: Lowerer, cb: IrExpr, loc: SrcLoc): IrExpr {
  if (cb.type.kind !== "func" || cb.type.ret.kind === "void") return cb;
  const fromT = cb.type;
  const toT = funcOf([...fromT.params], VOID);
  const key = `server.voidcb:${typeKey(fromT)}`;
  const existing = L.arrHofHelpers.get(key);
  const name = existing ?? `%server.voidcb.${L.arrHofHelpers.size}`;
  if (!existing) {
    L.arrHofHelpers.set(key, name);
    const impl = `${name}.impl`;
    const params = fromT.params.map((p, i) => ({ localId: `p${i}.0`, name: `p${i}`, type: p }));
    L.liftedFns.push({
      name: impl,
      params,
      returnType: VOID,
      captures: [{ localId: "f.0", name: "f", type: fromT }],
      locals: [
        { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
        ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      ],
      body: [
        {
          kind: "exprStmt",
          expr: {
            kind: "callValue",
            callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
            args: params.map((p): IrExpr => ({ kind: "varRef", localId: p.localId, type: p.type, loc })),
            type: fromT.ret,
            loc,
          },
          loc,
        },
      ],
      loc,
    });
    L.liftedFns.push({
      name,
      params: [{ localId: "f.0", name: "f", type: fromT }],
      returnType: toT,
      locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
      body: [{ kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [cb], type: toT, loc };
}

/** A registration/side-effect libCall re-shaped to answer its RECEIVER —
 * Node's `return this` chaining (server.listen(...), res.writeHead(...)):
 * an interned helper runs the void call and returns its first argument.
 * `prefix` calls (the writeHead statusMessage form's resWriteHeadReason)
 * run first, sharing the same parameter refs. */
export function receiverReturningCall(
  L: Lowerer,
  fn: IrLibFn,
  callArgs: IrExpr[],
  recvT: IrType,
  loc: SrcLoc,
  opts?: {
    prefix?: { fn: IrLibFn; argIndices: number[] };
    /** The main libCall's parameter indices (default: all, in order) —
     * the writeHead statusMessage form's msg slot feeds only the prefix. */
    mainArgIndices?: number[];
  },
): IrExpr {
  const key = `server.recvret:${fn}:${opts?.prefix?.fn ?? ""}:${(opts?.mainArgIndices ?? []).join(".")}:${callArgs.map((a) => typeKey(a.type)).join(",")}`;
  const existing = L.arrHofHelpers.get(key);
  const name = existing ?? `%server.recvret.${L.arrHofHelpers.size}`;
  if (!existing) {
    L.arrHofHelpers.set(key, name);
    const params = callArgs.map((a, i) => ({ localId: `p${i}.0`, name: `p${i}`, type: a.type }));
    const ref = (i: number): IrExpr => ({ kind: "varRef", localId: params[i]!.localId, type: params[i]!.type, loc });
    const body: IrStmt[] = [];
    if (opts?.prefix) {
      body.push({
        kind: "exprStmt",
        expr: { kind: "libCall", fn: opts.prefix.fn, args: opts.prefix.argIndices.map(ref), type: VOID, loc },
        loc,
      });
    }
    const mainIdx = opts?.mainArgIndices ?? params.map((_, i) => i);
    body.push({
      kind: "exprStmt",
      expr: { kind: "libCall", fn, args: mainIdx.map(ref), type: VOID, loc },
      loc,
    });
    body.push({ kind: "return", value: ref(0), loc });
    L.liftedFns.push({
      name,
      params,
      returnType: recvT,
      locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      body,
      loc,
    });
  }
  return { kind: "call", callee: name, args: callArgs, type: recvT, loc };
}

/** Lowers a listener/callback argument, pinning the exact closure shape:
 * at most `maxParams` parameters and (when present) the parameter's IR
 * kind must satisfy `paramOk`. A value-returning closure adapts through
 * the cast-and-discard helper (Node ignores listener results). When
 * `dynTuple` is given (the event's payload types, every one
 * dyn-convertible) a CHECKED-DYNAMIC callback — a JS wrapper value like
 * test/common's mustCall result — adapts through the dynCheck function
 * boundary instead of fencing; handle-carrying events pass no tuple and
 * keep their fences. Returns the lowered closure and its param count. */
export function lowerCallbackArg(
  L: Lowerer,
  node: ts.Expression,
  what: string,
  maxParams: number,
  paramOk: (p: IrExpr["type"]) => boolean,
  paramHint: string,
  dynTuple?: readonly IrType[],
): { cb: IrExpr; nparams: number } {
  const cb = L.lowerExpr(node);
  if (cb.type.kind === "dyn" && dynTuple !== undefined) {
    const toT = funcOf([...dynTuple], VOID);
    return {
      cb: { kind: "dynCheck", value: cb, type: toT, loc: locOf(node) },
      nparams: dynTuple.length,
    };
  }
  if (
    dynTuple !== undefined &&
    cb.type.kind === "func" &&
    (cb.type.rest === true ||
      (cb.type.params.length > 0 && cb.type.params.some((p) => !paramOk(p)))) &&
    // (One world, U1a: an `any`/`unknown` parameter is the island value —
    // the same \$dyn — and boxes the same way.)
    cb.type.params.every((p) => p.kind === "dyn" || (L.sharedDynamic && p.kind === "jsval")) &&
    canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
  ) {
    // A plain-JS listener whose params carry no contextual type (a
    // hoisted `function onConn(socket)` — dyn params), or an
    // arguments-reading rest function: box it and adapt through the
    // dynCheck function boundary like the dyn flavor above — the event
    // payloads box into the checked-dynamic tree (handles by reference) and the body's
    // member uses dispatch at runtime.
    const boxed: IrExpr = { kind: "dynFrom", value: cb, type: DYN, loc: locOf(node) };
    const toT = funcOf([...dynTuple], VOID);
    return {
      cb: { kind: "dynCheck", value: boxed, type: toT, loc: locOf(node) },
      nparams: dynTuple.length,
    };
  }
  if (cb.type.kind !== "func" || cb.type.params.length > maxParams) {
    L.unsupported(
      "SC1090",
      node,
      `${what} with more than ${maxParams} parameter${maxParams === 1 ? "" : "s"} (${paramHint})`,
    );
  }
  const param = cb.type.params[0];
  if (param !== undefined && !paramOk(param)) {
    L.unsupported("SC1090", node, `${what} whose parameter is not supported (${paramHint})`);
  }
  const adapted = voidizedCallback(L, cb, locOf(node));
  return { cb: adapted, nparams: cb.type.params.length };
}

export const boolLit = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });

/** Lowers a handle-kind method receiver. The checker's control flow can
 * narrow an untyped binding to the handle class (`let server; server =
 * createServer(...)` — the keep-alive shape) so the STATIC lowering
 * claims the call while the binding's IR type is dyn: the receiver then
 * rides a dynCheck unwrap (a tag-checked reference extraction, identity
 * preserved — DYN_HANDLE_KINDS) onto the same entry points. */
/** True iff `t` is the {address: string, family: string, port: number}
 * record — server.address()'s materialized shape (lower-dgram's
 * AddressInfo check, another receiver). */
export function isAddressInfoRecord(L: Lowerer, t: IrType): boolean {
  if (t.kind !== "record") return false;
  const shape = L.shapes.get(t.shapeId);
  if (!shape || shape.tuple || shape.indexValue || shape.fields.length !== 3) return false;
  const want: [string, string][] = [["address", "string"], ["family", "string"], ["port", "f64"]];
  return shape.fields.every((f, i) => f.name === want[i]![0] && f.type.kind === want[i]![1]);
}

export function handleReceiver(L: Lowerer, node: ts.Expression, want: IrType): IrExpr {
  const recv = L.lowerExpr(node);
  if (recv.type.kind === "dyn" && DYN_HANDLE_KINDS.has(want.kind)) {
    return { kind: "dynCheck", value: recv, type: want, loc: locOf(node) };
  }
  return recv;
}
