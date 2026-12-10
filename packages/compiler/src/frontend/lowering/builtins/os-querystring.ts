/* os.userInfo / os.networkInterfaces, and querystring parse/stringify. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { QS_PARSE_DOCUMENTED_OPTIONS, QS_STRINGIFY_DOCUMENTED_OPTIONS, fenceOrDropOptionKey } from "../surfaces/options.js";
import { DYN, F64, IrExpr, IrType, STRING, SrcLoc } from "../../../ir/nodes.js";
import { optionMember } from "./args.js";

/** `os.userInfo()` — the passwd-entry snapshot, Node's uv_os_get_passwd
   * behind the call site's own mapped record shape: username = pw_name,
   * uid/gid = getuid/getgid, shell = pw_shell (as the `string | null`
   * union @types/node declares — POSIX always answers the string arm;
   * null is Node's Windows answer), homedir = pw_dir (the PASSWD home,
   * NOT os.homedir's $HOME-first cascade — Node's own split). The record
   * assembles field-by-field from scalar libCalls in the shape's
   * declaration order; unknown fields and the options argument fence. */
  export function lowerOsUserInfoCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (call.arguments.length !== 0) {
      L.noLowering(
        "userInfo with options",
        call,
        "the zero-argument call is the lowered form (Node's buffer encoding option has no lowering)",
      );
    }
    const fence: () => never = () =>
      L.noLowering(
        "userInfo() where the result is not the UserInfo record",
        call,
        "{ username, uid, gid, shell, homedir } is the supported result shape",
      );
    const result = L.mapTypeOf(L.typeOf(call));
    if (result?.kind !== "record") fence();
    const shape = L.shapes.get(result.shapeId);
    if (!shape || shape.tuple || shape.indexValue || shape.fields.length === 0) fence();
    const fields: { name: string; value: IrExpr }[] = [];
    for (const f of shape.fields) {
      if (f.name === "username" && f.type.kind === "string") {
        fields.push({ name: f.name, value: { kind: "libCall", fn: "os.userName", args: [], type: STRING, loc } });
      } else if (f.name === "uid" && f.type.kind === "f64") {
        fields.push({ name: f.name, value: { kind: "libCall", fn: "process.getuid", args: [], type: F64, loc } });
      } else if (f.name === "gid" && f.type.kind === "f64") {
        fields.push({ name: f.name, value: { kind: "libCall", fn: "process.getgid", args: [], type: F64, loc } });
      } else if (f.name === "homedir" && f.type.kind === "string") {
        fields.push({ name: f.name, value: { kind: "libCall", fn: "os.userHomedir", args: [], type: STRING, loc } });
      } else if (f.name === "shell") {
        // `string | null` (the @types/node shape) wraps the always-string
        // POSIX answer into its arm; a plain-string mapping takes it raw.
        const raw: IrExpr = { kind: "libCall", fn: "os.userShell", args: [], type: STRING, loc };
        if (f.type.kind === "string") {
          fields.push({ name: f.name, value: raw });
        } else if (f.type.kind === "union") {
          const tag = L.armTag(f.type.unionId, STRING);
          if (tag < 0) fence();
          fields.push({
            name: f.name,
            value: { kind: "unionWrap", unionId: f.type.unionId, tag, value: raw, type: f.type, loc },
          });
        } else {
          fence();
        }
      } else {
        fence();
      }
    }
    return { kind: "recordLit", fields, type: result, loc };
  }

  /** querystring's sep/eq arguments: an omitted argument, the literal
   * null, and the literal undefined all mean the default (Node's falsy
   * rule — parse(s, null, null, opts) is the canonical maxKeys spelling);
   * a string expression passes through (the runtime applies the same
   * falsy rule to '' at runtime). Everything else fences. */
  function qsSepEqArg(L: Lowerer, node: ts.Expression | undefined, dflt: string,
    what: string, loc: SrcLoc,): IrExpr {
    if (
      !node ||
      node.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isIdentifier(node) && node.text === "undefined")
    ) {
      return { kind: "strLit", value: dflt, type: STRING, loc };
    }
    const v = L.lowerExpr(node);
    if (v.type.kind !== "string") {
      L.noLowering(
        `${what} with a '${L.fmt(v.type)}' separator`,
        node,
        "pass a string, or null/undefined for the default (narrow unions first)",
      );
    }
    return v;
  }

  /** querystring.parse / querystring.decode: the scan runs in the runtime
   * (scr_qs_parse_into fills the result dictionary's overflow map), so the
   * frontend completes sep/eq/maxKeys to Node's defaults and verifies the
   * call site's mapped result IS the ParsedUrlQuery dictionary — a pure
   * index-signature record over `string | string[]` (an undefined arm
   * tolerated: @types/node's Dict) — the networkInterfaces verification
   * stance. The default decoder is the one lowered decoder; a custom
   * decodeURIComponent option fences by name. */
  export function lowerQuerystringParseCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (call.arguments.length > 4 || call.arguments.some(ts.isSpreadElement)) {
      L.noLowering(`querystring.parse with ${call.arguments.length} arguments`, call);
    }
    const fence: () => never = () =>
      L.noLowering(
        "querystring.parse where the result is not the ParsedUrlQuery dictionary",
        call,
        "the `{ [key: string]: string | string[] }` shape is the supported result",
      );
    const result = L.mapTypeOf(L.typeOf(call));
    if (result?.kind !== "record") fence();
    const dictShape = L.shapes.get(result.shapeId);
    if (!dictShape || dictShape.tuple || dictShape.fields.length > 0 || !dictShape.indexValue) fence();
    const iv = dictShape.indexValue;
    if (iv.kind !== "union") fence();
    const ivDef = L.unions.get(iv.unionId);
    if (!ivDef) fence();
    let sawStr = false;
    let sawArr = false;
    for (const arm of ivDef.arms) {
      if (arm.kind === "string") sawStr = true;
      else if (arm.kind === "array" && arm.elem.kind === "string") sawArr = true;
      // undefined rides @types/node's Dict; the f64 arm is the
      // header-family canonicalization (types.ts interns every
      // `string | string[]`-slotted dictionary as the one canonical
      // header shape, whose slot adds number type-level only — parse
      // never stores one).
      else if (arm.kind !== "undefinedT" && arm.kind !== "f64") fence();
    }
    if (!sawStr || !sawArr) fence();
    const str = call.arguments[0]
      ? L.lowerExprExpecting(call.arguments[0], STRING)
      : L.noLowering("querystring.parse without a query string", call);
    const sep = qsSepEqArg(L, call.arguments[1], "&", "querystring.parse", loc);
    const eq = qsSepEqArg(L, call.arguments[2], "=", "querystring.parse", loc);
    // The options walk: maxKeys lowers (Node's rule — > 0 caps the pair
    // count, 0 and negatives mean unlimited — lives in the runtime, so
    // any number expression works); a custom decodeURIComponent changes
    // every decoded byte and fences by name.
    let maxKeys: IrExpr = { kind: "numLit", value: 1000, type: F64, loc };
    const optsNode = call.arguments[3];
    if (optsNode) {
      if (!ts.isObjectLiteralExpression(optsNode)) {
        L.noLowering(
          "querystring.parse with a non-literal options argument",
          optsNode,
          "the supported form spells the options inline: parse(s, sep, eq, { maxKeys: n })",
        );
      }
      for (const p of optsNode.properties) {
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            "querystring.parse with this options shape",
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        if (m.name === "maxKeys") {
          maxKeys = L.lowerExprExpecting(m.value, F64);
        } else if (m.name === "decodeURIComponent") {
          L.noLowering(
            "querystring.parse with a custom decodeURIComponent",
            p,
            "the default decoder is the lowered surface (strict decodeURIComponent with Node's lenient fallback)",
          );
        } else {
          fenceOrDropOptionKey(
            L, p, m.name, "querystring.parse", QS_PARSE_DOCUMENTED_OPTIONS,
            "maxKeys is the supported option",
          );
        }
      }
    }
    return { kind: "libCall", fn: "qs.parse", args: [str, sep, eq, maxKeys], type: result, loc };
  }

  /** querystring.stringify / querystring.encode: the object crosses as a
   * dyn value (dynFrom — JSON-safe records and, in JS sources, dyn values
   * directly) and Node's encodeStringified rules run in the runtime
   * (scr_qs_stringify), so arrays expand to repeated keys and
   * null/undefined values are empty. The default encoder is the one
   * lowered encoder; a custom encodeURIComponent option fences by name. */
  export function lowerQuerystringStringifyCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (call.arguments.length > 4 || call.arguments.some(ts.isSpreadElement)) {
      L.noLowering(`querystring.stringify with ${call.arguments.length} arguments`, call);
    }
    const objNode = call.arguments[0];
    // stringify() / stringify(undefined) / stringify(null): Node answers
    // '' for every non-object — the constant folds.
    if (
      !objNode ||
      objNode.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isIdentifier(objNode) && objNode.text === "undefined")
    ) {
      return { kind: "strLit", value: "", type: STRING, loc };
    }
    // An inline literal types against the contextual index-signature
    // record, which has no slot for an accessor: a get accessor's value
    // would silently drop out of the output (Node reads it, `g=got`).
    let litNode: ts.Expression = objNode;
    while (ts.isParenthesizedExpression(litNode) || ts.isAsExpression(litNode) || ts.isSatisfiesExpression(litNode)) {
      litNode = litNode.expression;
    }
    if (ts.isObjectLiteralExpression(litNode)) {
      const accessor = litNode.properties.find((p) => ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p));
      if (accessor) {
        L.unsupported("SC1090", accessor, "get/set accessors in a querystring.stringify object literal");
      }
    }
    const objV = L.lowerExpr(objNode);
    let obj: IrExpr;
    if (objV.type.kind === "dyn") {
      obj = objV;
    } else if (objV.type.kind === "record" && L.dynConvertible(objV.type)) {
      obj = { kind: "dynFrom", value: objV, type: DYN, loc };
    } else {
      L.noLowering(
        `querystring.stringify of '${L.fmt(objV.type)}' values`,
        objNode,
        "pass a record of string/number/boolean values (arrays of those expand to repeated keys; null/undefined values serialize empty)",
      );
    }
    const sep = qsSepEqArg(L, call.arguments[1], "&", "querystring.stringify", loc);
    const eq = qsSepEqArg(L, call.arguments[2], "=", "querystring.stringify", loc);
    const optsNode = call.arguments[3];
    if (optsNode) {
      if (!ts.isObjectLiteralExpression(optsNode)) {
        L.noLowering(
          "querystring.stringify with a non-literal options argument",
          optsNode,
          "the supported form spells the options inline (and the only documented option, encodeURIComponent, has no lowering)",
        );
      }
      for (const p of optsNode.properties) {
        const m = optionMember(p);
        if (!m) {
          L.noLowering(
            "querystring.stringify with this options shape",
            p,
            "spreads and computed keys have no lowering — write each member inline",
          );
        }
        if (m.name === "encodeURIComponent") {
          L.noLowering(
            "querystring.stringify with a custom encodeURIComponent",
            p,
            "the default encoder (querystring.escape's component set) is the lowered surface",
          );
        } else {
          fenceOrDropOptionKey(
            L, p, m.name, "querystring.stringify", QS_STRINGIFY_DOCUMENTED_OPTIONS,
            "no stringify options have a lowering",
          );
        }
      }
    }
    return { kind: "libCall", fn: "qs.stringify", args: [obj, sep, eq], type: STRING, loc };
  }

  export function lowerOsNetworkInterfacesCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr {
    if (call.arguments.length !== 0) {
      L.noLowering(`networkInterfaces with ${call.arguments.length} arguments`, call, "networkInterfaces() takes no arguments");
    }
    // Annotated as a never-returning const so tsc's control flow narrows
    // through the structural checks below.
    const fence: () => never = () =>
      L.noLowering(
        "networkInterfaces() where the result is not the NetworkInterfaceInfo dictionary",
        call,
        "@types/node's NodeJS.Dict<NetworkInterfaceInfo[]> shape is the supported result",
      );
    const result = L.mapTypeOf(L.typeOf(call));
    if (result?.kind !== "record") fence();
    const dictShape = L.shapes.get(result.shapeId);
    if (!dictShape || dictShape.tuple || dictShape.fields.length > 0 || !dictShape.indexValue) fence();
    const iv = dictShape.indexValue;
    if (iv.kind !== "union") fence();
    const ivDef = L.unions.get(iv.unionId);
    const arrArm = ivDef?.arms.find((a) => a.kind === "array");
    if (!ivDef || ivDef.arms.length !== 2 || arrArm?.kind !== "array" || !ivDef.arms.some((a) => a.kind === "undefinedT")) fence();
    const info = arrArm.elem;
    if (info.kind !== "union") fence();
    const infoDef = L.unions.get(info.unionId);
    if (!infoDef || infoDef.arms.length !== 2) fence();
    // One arm per family, distinguished by scopeid: plain number = IPv6,
    // `number | undefined` = IPv4. Every other field is shared.
    let saw4 = false;
    let saw6 = false;
    for (const arm of infoDef.arms) {
      if (arm.kind !== "record") fence();
      const shape = L.shapes.get(arm.shapeId);
      if (!shape || shape.tuple || shape.indexValue || shape.fields.length !== 7) fence();
      const f = (name: string): IrType | undefined => shape.fields.find((x) => x.name === name)?.type;
      for (const s of ["address", "family", "mac", "netmask"]) {
        if (f(s)?.kind !== "string") fence();
      }
      if (f("internal")?.kind !== "bool") fence();
      const cidr = f("cidr");
      const cidrDef = cidr?.kind === "union" ? L.unions.get(cidr.unionId) : undefined;
      if (
        !cidrDef ||
        cidrDef.arms.length !== 2 ||
        !cidrDef.arms.some((a) => a.kind === "string") ||
        !cidrDef.arms.some((a) => a.kind === "nullT")
      ) {
        fence();
      }
      const scopeid = f("scopeid");
      if (scopeid?.kind === "f64") {
        saw6 = true;
      } else {
        const sDef = scopeid?.kind === "union" ? L.unions.get(scopeid.unionId) : undefined;
        if (
          !sDef ||
          sDef.arms.length !== 2 ||
          !sDef.arms.some((a) => a.kind === "f64") ||
          !sDef.arms.some((a) => a.kind === "undefinedT")
        ) {
          fence();
        }
        saw4 = true;
      }
    }
    if (!saw4 || !saw6) fence();
    return { kind: "libCall", fn: "os.networkInterfaces", args: [], type: result, loc };
  }
