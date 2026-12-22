/* The Buffer-only instance methods (the encoding argument: buf-encoding.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, BYTES_U8, DYN, F64, IrExpr, IrType, STRING, SrcLoc } from "../../../ir/nodes.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { lowerDynObjectLiteral } from "../exprs/dyn-object-literal.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { bufEncoding, type BufEnc } from "./buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { withEsFnName } from "../fn-names.js";
import { splitStreamText } from "../stream/text-buffer.js";

/** The Buffer-declared comparison/search/mutation methods on a u8
 * receiver: equals, compare, indexOf/lastIndexOf/includes (number,
 * string-with-encoding, and Buffer needles), fill, copy, swap16/32/64,
 * and write. Null when `name` isn't one of them (the numeric families
 * and the generic bytes surface try next). Encodings must be literals
 * (bufEncoding's fence); a trailing string-typed argument is the
 * encoding, exactly Node's overloads. */
export function lowerBufferInstanceMethod(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression, name: string, loc: SrcLoc): IrExpr | null {
  const args = call.arguments;
  const nArgs = args.length;
  if (args.some(ts.isSpreadElement)) return null;
  const isStringArg = (i: number): boolean => L.mapTypeOf(L.typeOf(args[i]!))?.kind === "string";
  const u8Arg = (i: number): IrExpr => {
    const v = L.lowerExpr(args[i]!);
    if (!(v.type.kind === "bytes" && v.type.elem === "u8")) {
      L.noLowering(
        `.${name} of '${L.fmt(v.type)}' values`,
        args[i]!,
        "a Buffer/Uint8Array argument is the lowered shape (narrow unions first)",
      );
    }
    return v;
  };

  // The checked-dynamic crossing for a compare/equals argument slot: dyn
  // passes through, convertible statics (the invalid-input probes'
  // literals) wrap in dynFrom, `undefined` literals ride the same wrap.
  // Fences (never returns) when the value cannot cross — an island jsval.
  const chkArg = (i: number): IrExpr => {
    // Object literals take the dyn literal path directly (method members
    // box as dyn functions — the typed record fence never applies).
    if (ts.isObjectLiteralExpression(args[i]!)) {
      return lowerDynObjectLiteral(L, args[i] as ts.ObjectLiteralExpression);
    }
    const v = L.lowerExpr(args[i]!);
    if (v.type.kind === "dyn") return v;
    if (v.kind === "unitLit" || L.dynConvertible(v.type)) {
      return withEsFnName(L, { kind: "dynFrom", value: v, type: DYN, loc: v.loc }, args[i]!);
    }
    L.noLowering(
      `.${name} of '${L.fmt(v.type)}' values`,
      args[i]!,
      "a Buffer/Uint8Array argument is the lowered shape (narrow unions first)",
    );
  };
  const argIrKind = (i: number): IrType | null => L.mapTypeOf(L.typeOf(args[i]!));

  if (name === "equals") {
    if (nArgs !== 1) L.noLowering(`.equals with ${nArgs} arguments`, call);
    if (argIrKind(0)?.kind === "bytes") {
      const other = u8Arg(0);
      const receiver = lowerMemberRecv(L, access);
      return { kind: "bytesIntrinsic", method: "equals", receiver, args: [other], type: BOOL, loc };
    }
    // Not statically bytes (the invalid-input probes, untyped JS
    // helpers): Node's "otherBuffer" argument ladder runs at runtime.
    const receiver = lowerMemberRecv(L, access);
    return { kind: "libCall", fn: "bytes.equalsChk", args: [receiver, chkArg(0)], type: BOOL, loc };
  }
  if (name === "compare") {
    if (nArgs > 5) L.noLowering(`.compare with ${nArgs} arguments`, call);
    const fast =
      nArgs >= 1 &&
      argIrKind(0)?.kind === "bytes" &&
      call.arguments.slice(1).every((a) => L.mapTypeOf(L.typeOf(a))?.kind === "f64");
    if (fast) {
      const target = u8Arg(0);
      const idx = call.arguments.slice(1).map((a) => L.lowerExprExpecting(a, F64));
      const receiver = lowerMemberRecv(L, access);
      return { kind: "bytesIntrinsic", method: "compareBuf", receiver, args: [target, ...idx], type: F64, loc };
    }
    // An absent/ill-typed target or offset (`a.compare()`, string
    // offsets, explicit undefined): Node's target/targetStart/targetEnd/
    // sourceStart/sourceEnd ladder runs at runtime; absent slots pass
    // the undefined dyn (Node defaults apply there).
    const receiver = lowerMemberRecv(L, access);
    const slots: IrExpr[] = [];
    for (let i = 0; i < 5; i++) slots.push(i < nArgs ? chkArg(i) : dynUndefinedExpr(loc));
    return { kind: "libCall", fn: "bytes.compareChk", args: [receiver, ...slots], type: F64, loc };
  }
  if (name === "indexOf" || name === "lastIndexOf" || name === "includes") {
    if (nArgs < 1 || nArgs > 3) L.noLowering(`.${name} with ${nArgs} arguments`, call);
    // The overloads: (v), (v, byteOffset), (v, encoding), (v, byteOffset,
    // encoding) — a trailing string-typed arg is the encoding.
    let enc: BufEnc = { canonical: "utf8", guard: null };
    let offNode: ts.Expression | undefined;
    if (nArgs === 3) {
      offNode = args[1]!;
      enc = bufEncoding(L, `.${name}`, args[2]!);
    } else if (nArgs === 2) {
      if (isStringArg(1)) enc = bufEncoding(L, `.${name}`, args[1]!);
      else offNode = args[1]!;
    }
    const encName = enc.canonical;
    const resultT = name === "includes" ? BOOL : F64;
    const vT = L.mapTypeOf(L.typeOf(args[0]!));
    const receiver = lowerMemberRecv(L, access);
    if (vT?.kind === "f64") {
      // A number needle wraps & 0xFF at runtime (Buffer semantics; Node
      // never looks at the encoding: it is evaluated, not checked).
      const v = L.lowerExprExpecting(args[0]!, F64);
      const off = offNode ? [L.lowerExprExpecting(offNode, F64)] : [];
      const method = name === "indexOf" ? "indexOfNum" : name === "lastIndexOf" ? "lastIndexOfNum" : "includesNum";
      const evalOnly = enc.guard && { ...enc.guard, check: [] };
      return guardedOperands(L, evalOnly, [receiver, v, ...off], [],
        ([r, ...numArgs]) => ({ kind: "bytesIntrinsic", method, receiver: r!, args: numArgs, type: resultT, loc }), loc);
    }
    let needle: IrExpr;
    let align = 1;
    if (vT?.kind === "string") {
      needle = L.lowerExprExpecting(args[0]!, STRING);
      if (encName === "utf16le") align = 2;
    } else if (vT?.kind === "bytes" && vT.elem === "u8") {
      needle = L.lowerExpr(args[0]!);
    } else {
      L.noLowering(
        `.${name} of '${L.checker.typeToString(L.typeOf(args[0]!))}' values`,
        args[0]!,
        "string, number, and Buffer/Uint8Array needles search (narrow unions first)",
      );
    }
    const alignLit: IrExpr = { kind: "numLit", value: align, type: F64, loc };
    const off = offNode ? [L.lowerExprExpecting(offNode, F64)] : [];
    return guardedOperands(L, enc.guard, [receiver, needle, ...off], [], ([r, n, ...o]) => {
      // A string needle is encoded with the encoding, inside the call.
      const encoded: IrExpr = vT?.kind === "string"
        ? { kind: "libCall", fn: "buffer.fromStr", args: [n!, { kind: "strLit", value: encName, type: STRING, loc }], type: BYTES_U8, loc }
        : n!;
      const inBytes = (b: IrExpr): IrExpr => ({ kind: "bytesIntrinsic", method: name, receiver: b, args: [encoded, alignLit, ...o], type: resultT, loc });
      // A receiver that is a stream's string searches its own text.
      if (vT?.kind !== "string" || name === "lastIndexOf" && o.length > 0) return inBytes(r!);
      return splitStreamText(L, r!, loc, (s) => name === "lastIndexOf"
        ? { kind: "libCall", fn: "string.lastIndexOf", args: [s, n!], type: F64, loc }
        : { kind: "strIntrinsic", method: name, receiver: s, args: [n!, ...o], type: resultT, loc }, inBytes);
    }, loc);
  }
  if (name === "fill") {
    if (nArgs < 1 || nArgs > 4) L.noLowering(`.fill with ${nArgs} arguments`, call);
    // A trailing string-typed arg past the value is the encoding.
    let encNode: ts.Expression | undefined;
    let idxNodes = call.arguments.slice(1);
    if (idxNodes.length > 0 && isStringArg(nArgs - 1)) {
      encNode = idxNodes[idxNodes.length - 1];
      idxNodes = idxNodes.slice(0, -1);
    }
    if (idxNodes.length > 2) L.noLowering(`.fill with ${nArgs} arguments`, call);
    const idx = idxNodes.map((a) => L.lowerExprExpecting(a, F64));
    const receiverT = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverT?.kind !== "bytes") L.badType(access.expression, L.typeOf(access.expression));
    const vT = L.mapTypeOf(L.typeOf(args[0]!));
    const receiver = lowerMemberRecv(L, access);
    if (vT?.kind === "string") {
      const enc = encNode ? bufEncoding(L, ".fill", encNode, true) : { canonical: "utf8", guard: null };
      const s = L.lowerExprExpecting(args[0]!, STRING);
      const encLit: IrExpr = { kind: "strLit", value: enc.canonical, type: STRING, loc };
      return guardedOperands(L, enc.guard, [receiver, s, ...idx], [], ([r, v, ...i]) =>
        ({ kind: "bytesIntrinsic", method: "fillStr", receiver: r!, args: [v!, encLit, ...i], type: BYTES_U8, loc }), loc);
    }
    if (encNode) L.noLowering(".fill with an encoding on a non-string value", encNode);
    if (vT?.kind === "f64") {
      const v = L.lowerExprExpecting(args[0]!, F64);
      return { kind: "bytesIntrinsic", method: "fillNum", receiver, args: [v, ...idx], type: BYTES_U8, loc };
    }
    const pattern = u8Arg(0);
    return { kind: "bytesIntrinsic", method: "fill", receiver, args: [pattern, ...idx], type: BYTES_U8, loc };
  }
  if (name === "copy") {
    if (nArgs < 1 || nArgs > 4) L.noLowering(`.copy with ${nArgs} arguments`, call);
    const target = u8Arg(0);
    const idx = call.arguments.slice(1).map((a) => L.lowerExprExpecting(a, F64));
    const receiver = lowerMemberRecv(L, access);
    return { kind: "bytesIntrinsic", method: "copy", receiver, args: [target, ...idx], type: F64, loc };
  }
  if (name === "swap16" || name === "swap32" || name === "swap64") {
    if (nArgs !== 0) L.noLowering(`.${name} with ${nArgs} arguments`, call);
    const receiver = lowerMemberRecv(L, access);
    return { kind: "bytesIntrinsic", method: name, receiver, args: [], type: BYTES_U8, loc };
  }
  if (name === "write") {
    if (nArgs < 1 || nArgs > 4) L.noLowering(`.write with ${nArgs} arguments`, call);
    // (str), (str, enc), (str, offset), (str, offset, enc),
    // (str, offset, length), (str, offset, length, enc).
    let encNode: ts.Expression | undefined;
    let idxNodes = call.arguments.slice(1);
    if (idxNodes.length > 0 && isStringArg(nArgs - 1)) {
      encNode = idxNodes[idxNodes.length - 1];
      idxNodes = idxNodes.slice(0, -1);
    }
    if (idxNodes.length > 2) L.noLowering(`.write with ${nArgs} arguments`, call);
    const enc = encNode ? bufEncoding(L, "Buffer.write", encNode, true) : { canonical: "utf8", guard: null };
    const s = L.lowerExprExpecting(args[0]!, STRING);
    const encLit: IrExpr = { kind: "strLit", value: enc.canonical, type: STRING, loc };
    const offset: IrExpr = idxNodes[0]
      ? L.lowerExprExpecting(idxNodes[0], F64)
      : { kind: "numLit", value: 0, type: F64, loc };
    const len = idxNodes[1] ? [L.lowerExprExpecting(idxNodes[1], F64)] : [];
    const receiver = lowerMemberRecv(L, access);
    return guardedOperands(L, enc.guard, [receiver, s, offset, ...len], [], ([r, v, o, ...n]) =>
      ({ kind: "bytesIntrinsic", method: "writeStr", receiver: r!, args: [v!, encLit, o!, ...n], type: F64, loc }), loc);
  }
  return null;
}
