/* http2 sessions and streams: their method calls, the end-stream option,
 * and the `{ ...req.headers }` snapshot helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { builtinEventName } from "../events/builtin-names.js";
import {
  arrayOf,
  BOOL,
  BYTES_U8,
  DYN,
  F64,
  HTTP2SESSION_T,
  HTTP2STREAM_T,
  HTTPREQ_T,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  NETSOCKET_T,
  STRING,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { h2HeadersCallbackAdapter, lowerH2HeadersArg } from "./h2-headers.js";
import {
  requireStatementPosition,
  ERROR_T,
  voidizedCallback,
  lowerCallbackArg,
  boolLit,
  handleReceiver,
} from "./shared.js";

/** The `{ ...req.headers }` SNAPSHOT helper, interned per target shape —
 * the envSnapshotHelper pattern over http.reqHeaderPairs: a fresh
 * pure-index record whose overflow holds every header (lowercased names,
 * arrival order), each value wrapped at the slot union's string arm. Null
 * when the shape is not a pure index-signature record with a string arm
 * (the caller fences). */
export function headersSnapshotHelper(L: Lowerer, shapeId: string, loc: SrcLoc): string | null {
  const shape = L.shapes.get(shapeId);
  if (!shape || shape.tuple || shape.fields.length > 0 || !shape.indexValue) return null;
  const iv = shape.indexValue;
  if (iv.kind !== "union") return null;
  const strTag = L.armTag(iv.unionId, STRING);
  if (strTag < 0) return null;
  const key = `headers.snapshot:${shapeId}`;
  const existing = L.widthHelpers.get(key);
  if (existing) return existing;
  const name = `%headers.snapshot.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const recT: IrType = { kind: "record", shapeId };
  const pairsT = arrayOf(STRING);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const pairAt = (offset: number): IrExpr => ({
    kind: "arrayGet",
    arr: ref("ps.0", pairsT),
    index:
      offset === 0
        ? ref("i.0", F64)
        : { kind: "bin", op: "+", left: ref("i.0", F64), right: num(offset), type: F64, loc },
    type: STRING,
    loc,
  });
  const body: IrStmt[] = [
    {
      kind: "varDecl",
      localId: "ps.0",
      init: { kind: "libCall", fn: "http.reqHeaderPairs", args: [ref("r.0", HTTPREQ_T)], type: pairsT, loc },
      loc,
    },
    {
      kind: "varDecl",
      localId: "out.0",
      init: { kind: "recordLit", fields: [], type: recT, loc },
      loc,
    },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: {
        kind: "bin",
        op: "<",
        left: ref("i.0", F64),
        right: { kind: "arrIntrinsic", method: "length", receiver: ref("ps.0", pairsT), args: [], type: F64, loc },
        type: BOOL,
        loc,
      },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(2), type: F64, loc },
        loc,
      },
      body: [
        {
          kind: "recordKeySet",
          obj: ref("out.0", recT),
          shapeId,
          key: pairAt(0),
          value: { kind: "unionWrap", unionId: iv.unionId, tag: strTag, value: pairAt(1), type: iv, loc },
          loc,
        },
      ],
      loc,
    },
    { kind: "return", value: ref("out.0", recT), loc },
  ];
  L.liftedFns.push({
    name,
    params: [{ localId: "r.0", name: "r", type: HTTPREQ_T }],
    returnType: recT,
    locals: [
      { id: "r.0", name: "r", type: HTTPREQ_T, mutable: false },
      { id: "ps.0", name: "ps", type: pairsT, mutable: false },
      { id: "out.0", name: "out", type: recT, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ],
    body,
    loc,
  });
  return name;
}

/** The `endStream` boolean of an h2 options object literal, as a literal
 * bool. Returns undefined when absent (or the arg is absent). Fences on
 * a non-literal endStream value or unknown keys that would matter. */
function h2EndStreamOption(L: Lowerer, node: ts.Expression | undefined): boolean | undefined {
  if (node === undefined) return undefined;
  if (!ts.isObjectLiteralExpression(node)) {
    L.noLowering("h2 options argument", node, "pass the options as an object literal ({ endStream: true })");
  }
  let end: boolean | undefined;
  for (const prop of (node as ts.ObjectLiteralExpression).properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) {
      L.noLowering("h2 options with spreads or computed keys", prop, "use plain `name: value` entries");
    }
    const key = (prop.name as ts.Identifier).text;
    if (key === "endStream") {
      if ((prop as ts.PropertyAssignment).initializer.kind === ts.SyntaxKind.TrueKeyword) end = true;
      else if ((prop as ts.PropertyAssignment).initializer.kind === ts.SyntaxKind.FalseKeyword) end = false;
      else L.noLowering("a non-literal endStream option", (prop as ts.PropertyAssignment).initializer, "spell it true or false");
    }
    // Other keys (waitForTrailers, exclusive, parent, weight) are accepted
    // and ignored — the honest-defaults stance (they tune framing this
    // core does not model; a use that DEPENDS on them fails downstream).
  }
  return end;
}

/** Method calls on ClientHttp2Session / ServerHttp2Session receivers.
 * Null for other receivers (the chain keeps trying). */
export function lowerH2SessionMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "http2Session") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  const receiver = () => handleReceiver(L, access.expression, HTTP2SESSION_T);
  if (name === "request") {
    const pairs = args.length >= 1 && !ts.isObjectLiteralExpression(args[0]!) === false && args.length >= 1
      ? null : null;
    void pairs;
    // arg0: headers (optional), arg1: options (optional).
    const headersArg = args.length >= 1 ? lowerH2HeadersArg(L, args[0]!) : { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc } as IrExpr;
    const end = h2EndStreamOption(L, args[1]);
    const endF64: IrExpr = { kind: "numLit", value: end === undefined ? -1 : end ? 1 : 0, type: F64, loc };
    return { kind: "libCall", fn: "http2.sessionRequest", args: [receiver(), headersArg, endF64], type: HTTP2STREAM_T, loc };
  }
  if (name === "close") {
    requireStatementPosition(L, call, "session.close(...)");
    if (args.length === 0) {
      return { kind: "libCall", fn: "http2.sessionClose", args: [receiver()], type: VOID, loc };
    }
    const { cb } = lowerCallbackArg(L, args[0]!, "close callbacks", 0, () => false, "use ()", []);
    return { kind: "libCall", fn: "http2.sessionCloseCb", args: [receiver(), cb], type: VOID, loc };
  }
  if (name === "destroy") {
    requireStatementPosition(L, call, "session.destroy(...)");
    return { kind: "libCall", fn: "http2.sessionDestroy", args: [receiver()], type: VOID, loc };
  }
  if (name === "settings") {
    // session.settings(obj[, cb]): the settings record crosses as a dyn
    // value (the checked-dynamic boundary — object literals box); the
    // callback fires on the peer's ACK ((err, settings, duration) in the
    // dyn flavor, zero-arg in the typed one).
    requireStatementPosition(L, call, "session.settings(...)");
    if (args.length === 0) {
      return { kind: "libCall", fn: "http2.sessionSettings0", args: [receiver()], type: VOID, loc };
    }
    const v = L.lowerExpr(args[0]!);
    const settingsArg: IrExpr = v.type.kind === "dyn" ? v : { kind: "dynFrom", value: v, type: DYN, loc };
    if (args.length >= 2) {
      const cbV = L.lowerExpr(args[1]!);
      if (cbV.type.kind === "dyn") {
        // The dyn callback keeps Node's exact (err, settings, duration)
        // shape — the runtime fires it through the checked-dynamic tree.
        return { kind: "libCall", fn: "http2.sessionSettingsDynCb", args: [receiver(), settingsArg, cbV], type: VOID, loc };
      }
      const { cb } = lowerCallbackArg(L, args[1]!, "settings callbacks", 0, () => false, "use () — or a dynamic (mustCall-wrapped) callback for the (err, settings, duration) shape", []);
      return { kind: "libCall", fn: "http2.sessionSettingsCb0", args: [receiver(), settingsArg, cb], type: VOID, loc };
    }
    return { kind: "libCall", fn: "http2.sessionSettings", args: [receiver(), settingsArg], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `session.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "an http2 session event name");
    if (event === "localSettings" || event === "remoteSettings") {
      // The settings payload crosses as a dyn value: dyn (mustCall)
      // listeners fire with the settings record; zero-arg typed
      // listeners register plainly.
      const local = boolLit(event === "localSettings", loc);
      const cbV = L.lowerExpr(args[1]!);
      if (cbV.type.kind === "dyn") {
        return named({ kind: "libCall", fn: "http2.sessionOnSettingsDyn", args: [receiver(), cbV, once, local], type: VOID, loc });
      }
      const { cb } = lowerCallbackArg(L, args[1]!, `${event} listeners`, 0,
        () => false, "use () — or a dynamic (mustCall-wrapped) listener for the (settings) payload", []);
      return named({ kind: "libCall", fn: "http2.sessionOnSettings0", args: [receiver(), cb, once, local], type: VOID, loc });
    }
    if (event === "close") {
      const { cb } = lowerCallbackArg(L, args[1]!, "close listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "http2.sessionOnClose", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error", "use (err) or ()", [ERROR_T]);
      return named({ kind: "libCall", fn: "http2.sessionOnError", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "connect") {
      const { cb } = lowerCallbackArg(L, args[1]!, "connect listeners", 2,
        (p) => p.kind === "http2Session" || p.kind === "netSocket", "use (session, socket) or ()",
        [HTTP2SESSION_T, NETSOCKET_T]);
      return named({ kind: "libCall", fn: "http2.sessionOnConnect", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "stream") {
      const cb = h2HeadersCallbackAdapter(L, args[1]!, "stream listeners", "http2Stream", false, loc);
      return named({ kind: "libCall", fn: "http2.sessionOnStream", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "goaway") {
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 3) {
        L.unsupported("SC1090", args[1]!, "goaway listeners with more than three parameters or returning a value");
      }
      if (cb.type.params.some((p) => p.kind !== "f64" && p.kind !== "bytes")) {
        L.unsupported("SC1090", args[1]!, "goaway listeners whose parameters are not (errorCode, lastStreamID, opaqueData?)");
      }
      return named({ kind: "libCall", fn: "http2.sessionOnGoaway", args: [receiver(), voidizedCallback(L, cb, loc), once], type: VOID, loc });
    }
    L.noLowering(`session.${name}("${event ?? "?"}", ...)`, args[0]!,
      '"close", "error", "connect", "stream", and "goaway" are the supported session events');
  }
  L.noLowering(`session.${name}`, call,
    "close/destroy/request and on(\"close\"|\"error\"|\"connect\"|\"stream\"|\"goaway\") are the lowered session members");
}

/** Method calls on ClientHttp2Stream / ServerHttp2Stream receivers. */
export function lowerH2StreamMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "http2Stream") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  const receiver = () => handleReceiver(L, access.expression, HTTP2STREAM_T);
  if (name === "respond") {
    requireStatementPosition(L, call, "stream.respond(...)");
    const headersArg = args.length >= 1
      ? lowerH2HeadersArg(L, args[0]!)
      : { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc } as IrExpr;
    const end = h2EndStreamOption(L, args[1]);
    return { kind: "libCall", fn: "http2.streamRespond", args: [receiver(), headersArg, boolLit(end ?? false, loc)], type: VOID, loc };
  }
  if (name === "write" || name === "end") {
    requireStatementPosition(L, call, `stream.${name}(...)`);
    const minArgs = name === "write" ? 1 : 0;
    if (args.length < minArgs || args.length > 1) {
      // end() with a trailing callback is common; accept (data?, cb?) by
      // dropping a trailing closure arg (fire-and-forget — the finish
      // callback is not modeled here).
      if (!(name === "end" && args.length === 2)) {
        L.noLowering(`${name} with ${args.length} arguments`, call, `use ${name}(data${name === "write" ? "" : "?"})`);
      }
    }
    if (args.length === 0) {
      return { kind: "libCall", fn: "http2.streamEnd", args: [receiver()], type: VOID, loc };
    }
    const data = L.lowerExpr(args[0]!);
    const isBytes = data.type.kind === "bytes";
    if (data.type.kind !== "string" && !isBytes) {
      L.noLowering(`${name} with '${L.fmt(data.type)}' data`, args[0]!, "the chunk is a string or a Uint8Array here");
    }
    const fn: IrLibFn = name === "write"
      ? (isBytes ? "http2.streamWriteBytes" : "http2.streamWrite")
      : (isBytes ? "http2.streamEndBytes" : "http2.streamEndStr");
    return { kind: "libCall", fn, args: [receiver(), data], type: VOID, loc };
  }
  if (name === "close") {
    requireStatementPosition(L, call, "stream.close(...)");
    const code: IrExpr = args.length >= 1 ? L.lowerExpr(args[0]!) : { kind: "numLit", value: 0, type: F64, loc };
    if (code.type.kind !== "f64") {
      L.noLowering("stream.close with a non-numeric code", args[0]!, "the code is a number (http2.constants.NGHTTP2_*)");
    }
    if (args.length >= 2) {
      const { cb } = lowerCallbackArg(L, args[1]!, "close callbacks", 0, () => false, "use ()", []);
      return { kind: "libCall", fn: "http2.streamCloseCb", args: [receiver(), code, cb], type: VOID, loc };
    }
    return { kind: "libCall", fn: "http2.streamClose", args: [receiver(), code], type: VOID, loc };
  }
  if (name === "destroy") {
    requireStatementPosition(L, call, "stream.destroy(...)");
    return { kind: "libCall", fn: "http2.streamDestroy", args: [receiver()], type: VOID, loc };
  }
  if (name === "setEncoding") {
    const enc = L.lowerExpr(args[0]!);
    if (enc.type.kind !== "string") L.noLowering("setEncoding with a non-string encoding", args[0]!, "pass \"utf8\"");
    if (ts.isExpressionStatement(call.parent) || ts.isArrowFunction(call.parent)) {
      return { kind: "libCall", fn: "http2.streamSetEncoding", args: [receiver(), enc], type: VOID, loc };
    }
    // The chaining spelling (`client.request(h).setEncoding("utf8")`):
    // same write, the result is the receiver — Node's return-this.
    return { kind: "libCall", fn: "http2.streamSetEncodingRet", args: [receiver(), enc], type: HTTP2STREAM_T, loc };
  }
  if (name === "resume" || name === "pause") {
    requireStatementPosition(L, call, `stream.${name}(...)`);
    return { kind: "libCall", fn: name === "resume" ? "http2.streamResume" : "http2.streamPause", args: [receiver()], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `stream.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "an http2 stream event name");
    if (event === "data") {
      const { cb } = lowerCallbackArg(L, args[1]!, "data listeners", 1,
        (p) => (p.kind === "bytes" && p.elem === "u8") || p.kind === "string" || p.kind === "dyn",
        "use (chunk) or ()", [BYTES_U8]);
      return named({ kind: "libCall", fn: "http2.streamOnData", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "end" || event === "close" || event === "aborted") {
      const { cb } = lowerCallbackArg(L, args[1]!, `${event} listeners`, 0, () => false, "use ()", []);
      const fn: IrLibFn = event === "end" ? "http2.streamOnEnd" : event === "close" ? "http2.streamOnClose" : "http2.streamOnAborted";
      return named({ kind: "libCall", fn, args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error", "use (err) or ()", [ERROR_T]);
      return named({ kind: "libCall", fn: "http2.streamOnError", args: [receiver(), cb, once], type: VOID, loc });
    }
    if (event === "response") {
      const cb = h2HeadersCallbackAdapter(L, args[1]!, "response listeners", null, true, loc);
      return named({ kind: "libCall", fn: "http2.streamOnResponse", args: [receiver(), cb, once], type: VOID, loc });
    }
    L.noLowering(`stream.${name}("${event ?? "?"}", ...)`, args[0]!,
      '"data", "end", "close", "aborted", "error", and "response" are the supported stream events');
  }
  L.noLowering(`stream.${name}`, call,
    "respond/write/end/close/destroy/setEncoding/resume/pause and on(...) are the lowered stream members");
}
