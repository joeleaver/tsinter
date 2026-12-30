/* TextEncoder/TextDecoder: their constructors and calls. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { locOf } from "../../program.js";
import { droppableStatic } from "../exprs/operands.js";
import { presentRecv } from "../exprs/present.js";
import { undefinedAsAbsent } from "../exprs/undef-values.js";
import { foldedArgGuard, type ArgGuard } from "../exprs/literal-arg.js";
import { BOOL, BYTES_U8, F64, IrExpr, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { inPlaceOf } from "../exprs/carried-tests.js";

/** The WHATWG encoder pair, COMPOSED: `new TextDecoder().decode(bytes)`
   * and `new TextEncoder().encode(s)` — the encoder object between the two
   * calls never exists (the crypto/Date precedent; bare construction is
   * fenced in lowerNew with the composed hint). decode is the runtime's
   * WHATWG utf-8 decode with the leading BOM stripped; a zero-argument
   * decode() is "" like the spec's. encode IS Buffer.from(s, "utf8") —
   * ScrStr storage is well-formed UTF-8, so the bytes are identical (lone
   * surrogates became U+FFFD at string construction, exactly what the
   * spec's encoder emits). Null when this is neither composed form. */
  /** The constructor arguments a TextEncoder/TextDecoder may carry: the
   * decoder may spell the default label; anything else (other labels,
   * { fatal }/{ ignoreBOM } options) changes behavior the runtime doesn't
   * implement. The encoder takes none. */
  /* The decoder's options code (the record's %opts): 0 the defaults, 3 a
   * literal `{ fatal: true, ignoreBOM: true }` (paperclip's strict zip-entry
   * decoder) — every other bag refuses by name. */
  export function checkTextCodecCtor(L: Lowerer, recv: ts.NewExpression, cls: string): number {
    const ctorArgs = recv.arguments ?? [];
    if (cls === "TextDecoder") {
      const utf8Label = ctorArgs.length >= 1 && utf8LabelOf(L, ctorArgs[0]!) !== null;
      const bag = ctorArgs[1];
      if (ctorArgs.length === 2 && utf8Label && L.sharedDynamic && ts.isObjectLiteralExpression(bag!)) {
        const flags = new Map<string, boolean>();
        for (const p of bag.properties) {
          if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) break;
          const v = p.initializer.kind === ts.SyntaxKind.TrueKeyword ? true : p.initializer.kind === ts.SyntaxKind.FalseKeyword ? false : null;
          if (v === null || (p.name.text !== "fatal" && p.name.text !== "ignoreBOM") || flags.has(p.name.text)) break;
          flags.set(p.name.text, v);
        }
        if (flags.size === bag.properties.length && flags.get("fatal") === true && flags.get("ignoreBOM") === true) return 3;
      }
      if (ctorArgs.length > 1 || (ctorArgs.length === 1 && !utf8Label)) {
        L.noLowering(
          "new TextDecoder beyond the default utf-8",
          recv,
          "utf-8 with default options is the supported decoder: new TextDecoder().decode(bytes)",
        );
      }
    } else if (ctorArgs.length > 0) {
      L.noLowering("new TextEncoder with arguments", recv);
    }
    return 0;
  }

  /** The WHATWG labels of utf-8 (Encoding Standard §4.2), which Node's
   * TextDecoder folds as the standard does. */
  const UTF8_LABELS = ["unicode-1-1-utf-8", "unicode11utf8", "unicode20utf8", "utf-8", "utf8", "x-unicode20utf8"];

  /** The label argument's literal type where it names utf-8 — in any
   * case, inside ASCII whitespace, as the standard's get-an-encoding
   * reads a label — or null. */
  function utf8LabelOf(L: Lowerer, label: ts.Expression): string | null {
    const t = L.typeOf(label);
    if (!t.isStringLiteralType()) return null;
    return UTF8_LABELS.includes(t.value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "").toLowerCase()) ? t.value : null;
  }

  /** The guard of a TextDecoder label the program text does not prove
   * (SEMANTICS.md S162 item 8): it passes when the value held is a utf-8
   * label in any case, inside ASCII whitespace, or undefined (the
   * constructor's 'utf-8' default); any other value stops by name where
   * Node would decode another encoding or throw its RangeError. Null when
   * proven, or when there is no label. Place it before the decoder is
   * made: Node reads the label in the constructor. */
  export function textDecoderLabelGuard(L: Lowerer, recv: ts.NewExpression): ArgGuard | null {
    const label = recv.arguments?.[0];
    const lit = label === undefined ? null : utf8LabelOf(L, label);
    return lit === null ? null : foldedArgGuard(L, label!, lit, UTF8_LABELS, "the label of new TextDecoder",
      { undefinedOk: true, trimAsciiWhitespace: true });
  }

  /** `decode(bytes)` under `{ fatal: true, ignoreBOM: true }`: the bytes'
   * utf-8 text with a leading BOM kept; input that is not well-formed
   * utf-8 (its text does not encode back to the same bytes — the
   * replacement decode changes every ill-formed subpart) throws Node's
   * TypeError ERR_ENCODING_INVALID_ENCODED_DATA. */
  function strictUtf8Decode(L: Lowerer, bytes: IrExpr, loc: SrcLoc): IrExpr {
    const b = L.declareHiddenLocal("%tdBytes", BYTES_U8);
    const s = L.declareHiddenLocal("%tdText", STRING);
    const bRef: IrExpr = { kind: "varRef", localId: b.id, type: BYTES_U8, loc };
    const sRef: IrExpr = { kind: "varRef", localId: s.id, type: STRING, loc };
    const utf8: IrExpr = { kind: "strLit", value: "utf8", type: STRING, loc };
    return {
      kind: "seqExpr",
      stmts: [
        { kind: "varDecl", localId: b.id, init: bytes, loc },
        { kind: "varDecl", localId: s.id, init: { kind: "bytesIntrinsic", method: "toString", receiver: bRef, args: [utf8], type: STRING, loc }, loc },
        {
          kind: "if",
          cond: {
            kind: "unary",
            op: "!",
            operand: {
              kind: "bytesIntrinsic",
              method: "equals",
              receiver: { kind: "libCall", fn: "buffer.fromStr", args: [sRef, utf8], bytesKind: "internal", type: BYTES_U8, loc },
              args: [bRef],
              type: BOOL,
              loc,
            },
            type: BOOL,
            loc,
          },
          then: [{ kind: "exprStmt", expr: nodeThrowExpr(1, "ERR_ENCODING_INVALID_ENCODED_DATA", "The encoded data was not valid for encoding utf-8", VOID, loc), loc }],
          else_: null,
          loc,
        },
      ],
      result: sRef,
      type: STRING,
      loc,
    };
  }

  /** The stdlib TextEncoder/TextDecoder class a value's checker type
   * names ("TextEncoder" | "TextDecoder"), or null. */
  export function textCodecClassOf(L: Lowerer, node: ts.Expression): "TextEncoder" | "TextDecoder" | null {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    const name = sym?.name;
    if (name !== "TextEncoder" && name !== "TextDecoder") return null;
    const stdlib = L.checker.declarationsOf(sym!).some(
      (d) => (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) && L.isStdlibFile(d.getSourceFile()),
    );
    return stdlib ? name : null;
  }

  export function lowerTextCodecCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    const member = access.name.text;
    if (member !== "decode" && member !== "encode") return null;
    const recv = access.expression;
    let cls: string | undefined;
    // A codec VALUE (`const enc = new TextEncoder(); enc.encode(s)`): the
    // receiver evaluates for its effects, then the same lowering as the
    // composed form. Construction already checked the codec's options.
    let receiverEffect: IrExpr | null = null;
    if (ts.isNewExpression(recv) && ts.isIdentifier(recv.expression)) {
      const sym = L.resolveValueSymbol(recv.expression);
      cls = sym?.name;
      if (!sym || !L.isStdlibSymbol(sym)) return null;
    } else {
      const valueCls = textCodecClassOf(L, recv);
      if (valueCls === null || !L.isStdlibMember(access)) return null;
      cls = valueCls;
    }
    if (!(cls === "TextDecoder" && member === "decode") && !(cls === "TextEncoder" && member === "encode")) {
      return null;
    }
    const loc = locOf(call);
    let ctorOpts = 0;
    let label: ArgGuard | null = null;
    if (ts.isNewExpression(recv)) {
      ctorOpts = checkTextCodecCtor(L, recv, cls);
      if (cls === "TextDecoder") label = textDecoderLabelGuard(L, recv);
    } else receiverEffect = presentRecv(L, access, L.lowerExpr(recv));
    // The label's check runs as the decoder is made: before the input.
    const withReceiver = (e: IrExpr): IrExpr =>
      label !== null
        ? { kind: "seqExpr", stmts: [...label.bind, ...label.check], result: e, type: e.type, loc }
        : receiverEffect === null || droppableStatic(receiverEffect)
          ? inPlaceOf(receiverEffect ?? [], e)
          : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: receiverEffect, loc }], result: e, type: e.type, loc };
    if (cls === "TextDecoder") {
      if (call.arguments.length === 0) {
        // decode() with no input is "" per spec — nothing to evaluate.
        return withReceiver({ kind: "strLit", value: "", type: STRING, loc });
      }
      if (call.arguments.length !== 1) {
        L.noLowering(
          "decode with a stream option",
          call,
          "streaming decode has no lowering — decode whole buffers",
        );
      }
      const argNode = call.arguments[0]!;
      let arg = L.lowerExpr(argNode);
      // An ArrayBuffer decodes its whole storage (WasmGC lanes).
      if (arg.type.kind === "arraybuffer") arg = { kind: "libCall", fn: "ab.asView", args: [arg], type: BYTES_U8, loc };
      if (!(arg.type.kind === "bytes" && arg.type.elem === "u8")) {
        L.noLowering(
          `TextDecoder.decode of '${L.fmt(arg.type)}' values`,
          argNode,
          "Uint8Array/Buffer input decodes (ArrayBuffer values have no representation)",
        );
      }
      if (ctorOpts === 3) return withReceiver(strictUtf8Decode(L, arg, loc));
      if (receiverEffect !== null && receiverEffect.type.kind === "record" &&
          L.shapes.get(receiverEffect.type.shapeId)?.fields.some((f) => f.name === "%opts")) {
        // A decoder VALUE: its options decide, read after the receiver and
        // the argument evaluate (Node's order).
        const recT = receiverEffect.type;
        const d = L.declareHiddenLocal("%tdDec", recT);
        const a = L.declareHiddenLocal("%tdArg", BYTES_U8);
        const aRef: IrExpr = { kind: "varRef", localId: a.id, type: BYTES_U8, loc };
        return {
          kind: "seqExpr",
          stmts: [
            { kind: "varDecl", localId: d.id, init: receiverEffect, loc },
            { kind: "varDecl", localId: a.id, init: arg, loc },
          ],
          result: {
            kind: "ternary",
            cond: {
              kind: "bin",
              op: "===",
              left: { kind: "recordGet", obj: { kind: "varRef", localId: d.id, type: recT, loc }, shapeId: recT.shapeId, field: "%opts", type: F64, loc },
              right: { kind: "numLit", value: 3, type: F64, loc },
              type: BOOL,
              loc,
            },
            then: strictUtf8Decode(L, aRef, loc),
            else_: { kind: "libCall", fn: "text.decode", args: [aRef], type: STRING, loc },
            type: STRING,
            loc,
          },
          type: STRING,
          loc,
        };
      }
      return withReceiver({ kind: "libCall", fn: "text.decode", args: [arg], type: STRING, loc });
    }
    if (call.arguments.length !== 1) {
      L.noLowering(
        `TextEncoder.encode with ${call.arguments.length} arguments`,
        call,
        call.arguments.length === 0 ? "pass the string (a zero-argument encode is an empty Uint8Array)" : undefined,
      );
    }
    // GH #104 (SEMANTICS.md S119): an input holding undefined is the default "".
    const s = undefinedAsAbsent(L, L.lowerExprExpecting(call.arguments[0]!, STRING), { kind: "strLit", value: "", type: STRING, loc });
    const enc: IrExpr = { kind: "strLit", value: "utf8", type: STRING, loc };
    return withReceiver({ kind: "libCall", fn: "buffer.fromStr", args: [s, enc], bytesKind: "Uint8Array", type: BYTES_U8, loc });
  }
