/* ServerResponse: its property assignments and method calls (writeHead, setHeader, write, end, ...). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { builtinEventName } from "../events/builtin-names.js";
import {
  arrayOf,
  BOOL,
  DYN,
  F64,
  HTTPRES_T,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  STRING,
  UNDEFINED_T,
  SrcLoc,
  typeKey,
  VOID,
} from "../../../ir/nodes.js";
import { atHeaderKey, checkedHeaders, headerKeyGuard, staticHeaderKeyOf } from "./h2-headers.js";
import {
  NARROW_DATA_HINT,
  requireStatementPosition,
  receiverReturningCall,
  lowerCallbackArg,
  boolLit,
  handleReceiver,
} from "./shared.js";

/** `res.statusCode = 404` / `res.statusMessage = "Nope"` — Node's
 * writable ServerResponse properties (the implicit head reads them):
 * routed from stmts/expr-statement.ts's property-assignment path beside the
 * close-override hook. Null when the target isn't one of the two. */
export function lowerHttpResPropertyAssignment(L: Lowerer, left: ts.Expression,
  right: ts.Expression, loc: SrcLoc,): IrStmt | null {
  if (!ts.isPropertyAccessExpression(left) || left.questionDotToken) return null;
  const name = left.name.text;
  if (name !== "statusCode" && name !== "statusMessage") return null;
  if (L.mapTypeOf(L.typeOf(left.expression))?.kind !== "httpRes") return null;
  if (!L.isStdlibMember(left)) return null;
  const receiver = L.lowerExpr(left.expression);
  const value = name === "statusCode"
    ? L.lowerExprExpecting(right, F64)
    : L.lowerExprExpecting(right, STRING);
  const fn: IrLibFn = name === "statusCode" ? "http.resStatusSet" : "http.resStatusMsgSet";
  return {
    kind: "exprStmt",
    expr: { kind: "libCall", fn, args: [receiver, value], type: VOID, loc },
    loc,
  };
}

/** The typed getHeader result: `number | string | undefined` (what the
 * typed setHeader can store). */
export function resHeaderValueType(L: Lowerer): IrType {
  const arms = [F64, STRING, UNDEFINED_T];
  arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return { kind: "union", unionId: L.unions.intern(arms) };
}

/** Method calls on ServerResponse receivers: setHeader/writeHead/write/
 * end. Null for other receivers. */
export function lowerHttpResMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "httpRes") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  if (name === "setHeader") {
    requireStatementPosition(L, call, "res.setHeader(...)");
    if (args.length !== 2) {
      L.noLowering(`setHeader with ${args.length} arguments`, call, "the supported form is setHeader(name, value)");
    }
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    const header = L.lowerExprExpecting(args[0]!, STRING);
    const value = L.lowerExpr(args[1]!);
    if (value.type.kind === "f64") {
      // Node stores the number itself (getHeader answers it; the head
      // writes String(n)).
      return { kind: "libCall", fn: "http.resSetHeaderNum", args: [receiver, header, value], type: VOID, loc };
    }
    if (value.type.kind === "union") {
      // `number | string` (a getHeader answer handed back): an interned
      // helper picks the arm's setter by the runtime tag.
      const def = L.unions.get(value.type.unionId);
      const numTag = def ? def.arms.findIndex((a) => a.kind === "f64") : -1;
      const strTag = def ? def.arms.findIndex((a) => a.kind === "string") : -1;
      if (def && def.arms.length === 2 && numTag >= 0 && strTag >= 0) {
        const unionId = value.type.unionId;
        const key = `server.setHeaderU:${unionId}`;
        const existing = L.arrHofHelpers.get(key);
        const name = existing ?? `%server.setHeaderU.${L.arrHofHelpers.size}`;
        if (!existing) {
          L.arrHofHelpers.set(key, name);
          const uT = value.type;
          const r: IrExpr = { kind: "varRef", localId: "r.0", type: HTTPRES_T, loc };
          const n: IrExpr = { kind: "varRef", localId: "n.0", type: STRING, loc };
          const u: IrExpr = { kind: "varRef", localId: "u.0", type: uT, loc };
          L.liftedFns.push({
            name,
            params: [
              { localId: "r.0", name: "r", type: HTTPRES_T },
              { localId: "n.0", name: "n", type: STRING },
              { localId: "u.0", name: "u", type: uT },
            ],
            returnType: VOID,
            locals: [
              { id: "r.0", name: "r", type: HTTPRES_T, mutable: false },
              { id: "n.0", name: "n", type: STRING, mutable: false },
              { id: "u.0", name: "u", type: uT, mutable: false },
            ],
            body: [{
              kind: "if",
              cond: { kind: "unionIsTag", unionId, tag: numTag, negated: false, value: u, type: BOOL, loc },
              then: [{
                kind: "exprStmt",
                expr: {
                  kind: "libCall", fn: "http.resSetHeaderNum",
                  args: [r, n, { kind: "unionNarrow", unionId, tag: numTag, value: u, type: F64, loc }],
                  type: VOID, loc,
                },
                loc,
              }],
              else_: [{
                kind: "exprStmt",
                expr: {
                  kind: "libCall", fn: "http.resSetHeader",
                  args: [r, n, { kind: "unionNarrow", unionId, tag: strTag, value: u, type: STRING, loc }],
                  type: VOID, loc,
                },
                loc,
              }],
              loc,
            }],
            loc,
          });
        }
        return { kind: "call", callee: name, args: [receiver, header, value], type: VOID, loc };
      }
    }
    if (value.type.kind !== "string") {
      L.noLowering(
        `setHeader with a '${L.fmt(value.type)}' value`,
        args[1]!,
        "header values are strings or numbers here",
      );
    }
    return { kind: "libCall", fn: "http.resSetHeader", args: [receiver, header, value], type: VOID, loc };
  }
  if (name === "writeHead") {
    if (args.length < 1 || args.length > 3) {
      L.noLowering(
        `writeHead with ${args.length} arguments`,
        call,
        "the supported forms are writeHead(status[, statusMessage][, headers]) — headers as a literal object, a Record, or a flat [name, value, ...] array",
      );
    }
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    const status = L.lowerExprExpecting(args[0]!, F64);
    // The optional statusMessage: a string-typed second argument is the
    // reason phrase (Node's overload split); it rides the composing
    // helper as a resWriteHeadReason prefix before the head goes out
    // (Node's order: the headers-sent and status checks, then the
    // reason).
    let msg: IrExpr | null = null;
    let headersNode: ts.Expression | undefined;
    if (args.length === 2) {
      if (L.mapTypeOf(L.typeOf(args[1]!))?.kind === "string") msg = L.lowerExprExpecting(args[1]!, STRING);
      else headersNode = args[1];
    } else if (args.length === 3) {
      msg = L.lowerExprExpecting(args[1]!, STRING);
      headersNode = args[2];
    }
    // Node answers the response (`return this` — the chaining shape
    // res.writeHead(...).end(...)): statement position keeps the plain
    // void call; a consumed result (or a statusMessage prefix) rides the
    // receiver-returning helper.
    const headResult = (fn: IrLibFn, callArgs: IrExpr[]): IrExpr => {
      if (msg === null && ts.isExpressionStatement(call.parent)) {
        return { kind: "libCall", fn, args: callArgs, type: VOID, loc };
      }
      if (msg === null) return receiverReturningCall(L, fn, callArgs, HTTPRES_T, loc);
      // With a message the helper's parameter list gains the msg at slot
      // 2, after the status (source order), feeding the
      // resWriteHeadReason prefix; the head call itself re-selects around
      // it.
      const withMsg = [callArgs[0]!, callArgs[1]!, msg, ...callArgs.slice(2)];
      return receiverReturningCall(L, fn, withMsg, HTTPRES_T, loc, {
        prefix: { fn: "http.resWriteHeadReason", argIndices: [0, 1, 2] },
        mainArgIndices: [0, 1, ...callArgs.slice(2).map((_, i) => i + 3)],
      });
    };
    if (headersNode === undefined) {
      return headResult("http.resWriteHead", [receiver, status]);
    }
    // The headers argument: an OBJECT LITERAL with identifier or
    // string-literal keys and string-typed values, packed into parallel
    // name/value arrays (evaluation order is the literal's own) — any
    // RECORD whose values are strings / `string | undefined` (absent
    // entries drop), flattened through the interned env.pairs helper —
    // or Node's FLAT ARRAY form ([name, value, name, value, ...]: a
    // string[] value, repeated names writing one line each).
    if (!ts.isObjectLiteralExpression(headersNode)) {
      let v = L.lowerExpr(headersNode);
      // One world (U1a/U1b): an 'any' headers value IS the checked-dynamic
      // value — the runtime OBJ walk below serves it.
      if (v.type.kind === "jsval" && L.sharedDynamic) v = { kind: "dynFromJsval", value: v, type: DYN, loc: v.loc };
      if (v.type.kind === "array" && v.type.elem.kind === "string") {
        return headResult("http.resWriteHeadPairs", [receiver, status, v]);
      }
      if (v.type.kind === "dyn") {
        // A checked-dynamic headers value (an untyped JS helper's
        // parameter — the suite's test(headers) idiom): the runtime OBJ
        // walk sets each entry, loud fences for non-string/number values.
        return headResult("http.resWriteHeadDyn", [receiver, status, v]);
      }
      if (v.type.kind !== "record") {
        L.noLowering(
          `writeHead with a '${L.fmt(v.type)}' headers argument`,
          headersNode,
          "pass an object literal, a Record<string, string>, or a flat [name, value, ...] string array — or call setHeader per entry before writeHead(status)",
        );
      }
      const helper = L.headersToPairsHelper(v.type.shapeId, locOf(headersNode));
      if (helper === null) {
        L.noLowering(
          `writeHead headers of '${L.fmt(v.type)}' values`,
          headersNode,
          "header values must be strings (or string | undefined) — convert numbers with String(n)",
        );
      }
      const pairs: IrExpr = { kind: "call", callee: helper, args: [v], type: arrayOf(STRING), loc };
      return headResult("http.resWriteHeadPairs", [receiver, status, pairs]);
    }
    const names: IrExpr[] = [];
    const values: IrExpr[] = [];
    const checks: IrStmt[] = [];
    for (const prop of headersNode.properties) {
      const key = ts.isPropertyAssignment(prop) ? staticHeaderKeyOf(L, prop) : null;
      if (!ts.isPropertyAssignment(prop) || key === null) {
        L.noLowering(
          "writeHead headers with dynamic keys, spreads, or shorthand entries",
          prop,
          "each header must be a `name: value` entry whose key is a literal (or a string-literal-typed const: [PORTLESS_HEADER])",
        );
      }
      const guard = headerKeyGuard(L, prop, key);
      let value = L.lowerExpr(prop.initializer);
      if (value.type.kind === "f64") {
        // Node formats number values via String(n) — the same ToString.
        value = { kind: "toString", operand: value, type: STRING, loc };
      }
      if (value.type.kind !== "string") {
        L.noLowering(
          `writeHead header values of type '${L.fmt(value.type)}'`,
          prop.initializer,
          "header values are strings or numbers here",
        );
      }
      names.push({ kind: "strLit", value: key, type: STRING, loc });
      values.push(atHeaderKey(guard, value));
      if (guard !== null) checks.push(...guard.check);
    }
    const namesArr: IrExpr = { kind: "arrayLit", elems: names, type: arrayOf(STRING), loc };
    const valuesArr: IrExpr = { kind: "arrayLit", elems: values, type: arrayOf(STRING), loc };
    return headResult("http.resWriteHeadN", [receiver, status, namesArr, checkedHeaders(L, valuesArr, checks, loc)]);
  }
  if (name === "write" || name === "end") {
    requireStatementPosition(L, call, `res.${name}(...)`);
    const minArgs = name === "write" ? 1 : 0;
    const maxArgs = name === "write" ? 1 : 2;
    if (args.length < minArgs || args.length > maxArgs) {
      L.noLowering(
        `${name} with ${args.length} arguments`,
        call,
        name === "write"
          ? "the supported form is write(data)"
          : "the supported forms are end(), end(data), end(callback), and end(data, callback)",
      );
    }
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    // end's callback forms — end(cb) / end(data, cb): the callback fires
    // deferred once the body went out (Node's 'finish' emit), through
    // the resOnFinish slot registered just before the end call in an
    // interned composing helper.
    let cbArg: IrExpr | null = null;
    let dataNode: ts.Expression | undefined = args[0];
    if (name === "end" && args.length === 2) {
      const { cb } = lowerCallbackArg(L, args[1]!, "end callbacks", 0, () => false, "use ()", []);
      cbArg = cb;
    } else if (name === "end" && args.length === 1 &&
               L.mapTypeOf(L.typeOf(args[0]!))?.kind !== "string" &&
               L.mapTypeOf(L.typeOf(args[0]!))?.kind !== "bytes") {
      const probe = L.typeOf(args[0]!);
      if (L.mapTypeOf(probe)?.kind === "func" || L.mapTypeOf(probe) === null || L.mapTypeOf(probe)?.kind === "dyn") {
        const { cb } = lowerCallbackArg(L, args[0]!, "end callbacks", 0, () => false, "use ()", []);
        cbArg = cb;
        dataNode = undefined;
      }
    }
    const endWithCb = (fn: IrLibFn, callArgs: IrExpr[], cb: IrExpr): IrExpr => {
      const all = [...callArgs, cb];
      const key = `server.endcb:${fn}:${all.map((a) => typeKey(a.type)).join(",")}`;
      const existing = L.arrHofHelpers.get(key);
      const helper = existing ?? `%server.endcb.${L.arrHofHelpers.size}`;
      if (!existing) {
        L.arrHofHelpers.set(key, helper);
        const params = all.map((a, i) => ({ localId: `p${i}.0`, name: `p${i}`, type: a.type }));
        const ref = (i: number): IrExpr => ({ kind: "varRef", localId: params[i]!.localId, type: params[i]!.type, loc });
        L.liftedFns.push({
          name: helper,
          params,
          returnType: VOID,
          locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
          body: [
            {
              kind: "exprStmt",
              expr: { kind: "libCall", fn: "http.resOnFinish", args: [ref(0), ref(all.length - 1)], type: VOID, loc },
              loc,
            },
            {
              kind: "exprStmt",
              expr: { kind: "libCall", fn, args: callArgs.map((_, i) => ref(i)), type: VOID, loc },
              loc,
            },
          ],
          loc,
        });
      }
      return { kind: "call", callee: helper, args: all, type: VOID, loc };
    };
    if (dataNode === undefined) {
      if (cbArg !== null) return endWithCb("http.resEnd", [receiver], cbArg);
      return { kind: "libCall", fn: "http.resEnd", args: [receiver], type: VOID, loc };
    }
    const data = L.lowerExpr(dataNode);
    if (data.type.kind === "string") {
      const fn: IrLibFn = name === "write" ? "http.resWrite" : "http.resEndStr";
      if (cbArg !== null) return endWithCb(fn, [receiver, data], cbArg);
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "bytes" && data.type.elem === "u8") {
      const fn: IrLibFn = name === "write" ? "http.resWriteBytes" : "http.resEndBytes";
      if (cbArg !== null) return endWithCb(fn, [receiver, data], cbArg);
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "dyn") {
      // An untyped JS payload — the net.sockWriteDyn story.
      const fn: IrLibFn = name === "write" ? "http.resWriteDyn" : "http.resEndDyn";
      if (cbArg !== null) return endWithCb(fn, [receiver, data], cbArg);
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    L.noLowering(`${name} of '${L.fmt(data.type)}' data`, dataNode ?? call, NARROW_DATA_HINT);
  }
  if (name === "getHeader" || name === "hasHeader" || name === "removeHeader") {
    // The header CRUD trio (setHeader's readers): getHeader answers the
    // value as SET — `number | string | undefined` (the typed setHeader
    // takes strings and numbers);
    // removeHeader drops every case-insensitive match before the head
    // goes out; hasHeader is the boolean probe.
    if (name === "removeHeader") requireStatementPosition(L, call, "res.removeHeader(...)");
    if (args.length !== 1) {
      L.noLowering(`${name} with ${args.length} arguments`, call, `the supported form is ${name}(name)`);
    }
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    const header = L.lowerExprExpecting(args[0]!, STRING);
    if (name === "getHeader") {
      return { kind: "libCall", fn: "http.resGetHeader", args: [receiver, header], type: resHeaderValueType(L), loc };
    }
    if (name === "hasHeader") {
      return { kind: "libCall", fn: "http.resHasHeader", args: [receiver, header], type: BOOL, loc };
    }
    return { kind: "libCall", fn: "http.resRemoveHeader", args: [receiver, header], type: VOID, loc };
  }
  if (name === "destroy") {
    requireStatementPosition(L, call, "res.destroy()");
    if (args.length !== 0) {
      L.noLowering(`destroy with ${args.length} arguments`, call, "destroy() takes no arguments here");
    }
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    return { kind: "libCall", fn: "http.resDestroy", args: [receiver], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `res.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "an http response event name");
    const receiver = handleReceiver(L, access.expression, HTTPRES_T);
    if (event === "close") {
      const { cb } = lowerCallbackArg(L, args[1]!, "close listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "http.resOnClose", args: [receiver, cb, once], type: VOID, loc });
    }
    L.noLowering(
      `res.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
      args[0]!,
      '"close" is the supported response event (as a literal)',
    );
  }
  L.noLowering(
    `ServerResponse.${name}`,
    call,
    "setHeader, getHeader, hasHeader, removeHeader, writeHead, write, end, destroy, headersSent, statusCode, statusMessage, and on/once of close are the supported ServerResponse members",
    L.checker.getSymbolAtLocation(access.name),
  );
}
