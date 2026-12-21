/* `new` of the runtime-provided and stdlib value classes: errors,
 * emitters, streams, RegExp, URL, StringDecoder, the text codecs and the
 * typed arrays (classes/new.ts's lowerNew dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { lowerWeakRefNew } from "../lower-weakref.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrStmt,
  JSVAL,
  RUNTIME_EMITTER_CLASS,
  STRING,
  URL_T,
  SrcLoc,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { bufEncoding } from "../containers/buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { textDecoderLabelGuard } from "../builtins/text-codec.js";
import { undefinedAsAbsent } from "../exprs/undef-values.js";
import { lowerSearchParamsNew, lowerUrlBaseArgs } from "../builtins/url.js";
import { fencedValue } from "../class-views.js";
import { lowerStreamNew } from "../stream/construct.js";
import { builtinStreamInfoOf } from "./builtin-bases.js";
import type { NewOfIdentifier } from "./new-callee.js";
import { fenceUnknownU8Text } from "../u8-view-text.js";

// `new X(...)` of a runtime-provided or stdlib value class: the builtin
// errors, EventEmitter, the stream classes, RegExp, URL, URLSearchParams,
// the Date / FormData / Blob stops, StringDecoder, WeakRef and
// FinalizationRegistry, the text codecs and the typed arrays. Undefined
// when the callee is none of them.
export function lowerBuiltinNew(
  L: Lowerer,
  expr: NewOfIdentifier,
  symbol: ts.Symbol | null,
  loc: SrcLoc,
): IrExpr | undefined {
  // `new Error(msg?)` (and TypeError/RangeError/SyntaxError): the
  // runtime-provided classes construct through one libCall — the result
  // TYPE names which builtin, and the message completes to "" exactly
  // like Node's message property default.
  const errInfo = L.builtinErrorInfoOf(symbol);
  // `new DOMException(message?, nameOrOptions?)`: both arguments cross
  // as dyn values (absent → the dyn undefined), and the runtime owns
  // WebIDL's resolution — ToString of the message ("" for undefined),
  // name from a string / an options object's `name` member (with the
  // `cause` own-property record) / "Error" for absent, and the legacy
  // numeric code from the name table.
  if (errInfo && errInfo.def.name === "%DOMException") {
    const args = expr.arguments ?? [];
    if (args.length > 2) {
      L.noLowering(`new DOMException with ${args.length} arguments`, expr);
    }
    const toDynArg = (a: ts.Expression | undefined): IrExpr => {
      if (!a) return dynUndefinedExpr(loc);
      const v = L.lowerExpr(a);
      if (v.type.kind === "dyn") return v;
      if (v.kind === "unitLit" || (v.type.kind !== "jsval" && L.dynConvertible(v.type))) {
        return { kind: "dynFrom", value: v, type: DYN, loc };
      }
      L.noLowering(
        `new DOMException with a '${L.fmt(v.type)}' argument`,
        a,
        "message strings and string/options-object names lower (Node ToStrings other values — convert explicitly)",
      );
    };
    const msgArg = toDynArg(args[0]);
    const nameArg = toDynArg(args[1]);
    return {
      kind: "libCall",
      fn: "error.newDom",
      args: [msgArg, nameArg],
      type: { kind: "object", className: "%DOMException" },
      loc,
    };
  }
  if (errInfo) {
    const msg = L.errorMessageArg(expr.arguments ?? [], loc, expr);
    return {
      kind: "libCall",
      fn: "error.new",
      args: [msg],
      type: { kind: "object", className: errInfo.def.name },
      loc,
    };
  }
  // `new EventEmitter()`: the runtime-provided emitter constructs
  // through one libCall. Zero arguments — the options bag
  // (@types/node's captureRejections) has no lowering.
  const emitterInfo = L.builtinEmitterInfoOf(symbol);
  if (emitterInfo) {
    if ((expr.arguments ?? []).length > 0) {
      L.unsupported("SC1090", expr.arguments![0]!, "EventEmitter constructor options ('captureRejections')");
    }
    return {
      kind: "libCall",
      fn: "emitter.new",
      args: [],
      type: { kind: "object", className: RUNTIME_EMITTER_CLASS },
      loc,
    };
  }
  // `new Readable({...})` and the other stream classes: the options
  // object parses structurally in the stream spoke.
  const streamInfo = builtinStreamInfoOf(L, symbol);
  if (streamInfo) return lowerStreamNew(L, expr, streamInfo);
  // `new URL(input)`: the WHATWG URL class (stdlib/@types provenance —
  // a user's own `class URL` resolves through classBySymbol in lowerNew).
  // An input string and an optional base (lowerUrlBaseArgs routes the
  // base); invalid input or base throws a catchable TypeError
  // ("Invalid URL"), like Node.
  // `new RegExp(pattern, flags?)`: runtime construction over the same
  // libregexp engine the literals ride. The pattern compiles EAGERLY,
  // so bad input throws Node's catchable SyntaxError at construction.
  // String arguments only (Node also accepts a RegExp to copy — that
  // form keeps the fence).
  if (symbol && symbol.name === "RegExp" && L.isStdlibSymbol(symbol)) {
    const args = expr.arguments ?? [];
    if (args.length > 2) {
      L.noLowering(`new RegExp with ${args.length} arguments`, expr);
    }
    const strArg = (a: ts.Expression | undefined, what: string): IrExpr => {
      if (!a) return { kind: "strLit", value: "", type: STRING, loc };
      const v0 = L.lowerExpr(a);
      // A dynamic argument (paperclip's `new RegExp(value.textValidation
      // .pattern)` over a parsed record): Node's ToString of it, undefined
      // the absent argument; a RegExp to copy stops by name (S151).
      if (L.sharedDynamic && !L.engine && (v0.type.kind === "jsval" || v0.type.kind === "dyn")) {
        // A byte view's text depends on its kind (S089 (b), u8-view-text.ts).
        fenceUnknownU8Text(L, a, "new RegExp", "strict", v0.type);
        const dv = v0.type.kind === "dyn" ? v0 : ({ kind: "dynFromJsval", value: v0, type: DYN, loc } as IrExpr);
        const tmp = L.declareHiddenLocal("%rxArg", DYN);
        const ref = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: DYN, loc });
        return {
          kind: "seqExpr",
          stmts: [{ kind: "varDecl", localId: tmp.id, init: dv, loc }],
          result: {
            kind: "ternary",
            cond: { kind: "dynTest", test: "regex", value: ref(), type: BOOL, loc },
            then: fencedValue(L, { kind: "strLit", value: "", type: STRING, loc }, "SC2020",
              `new RegExp copying a RegExp held in a dynamic value is not supported yet (SEMANTICS.md S151) [SC2020 at ${loc.file}:${ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1}]`, loc),
            else_: {
              kind: "ternary",
              cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc },
              then: { kind: "strLit", value: "", type: STRING, loc },
              else_: { kind: "libCall", fn: "dyn.toStringCoerce", args: [ref()], type: STRING, loc },
              type: STRING,
              loc,
            },
            type: STRING,
            loc,
          },
          type: STRING,
          loc,
        };
      }
      const v = v0;
      if (v.type.kind !== "string") {
        L.noLowering(
          `new RegExp with a '${L.fmt(v.type)}' ${what}`,
          a,
          "string arguments are the lowered form (a RegExp copy or ToString coercion has no lowering)",
        );
      }
      // GH #104 (SEMANTICS.md S119): a slot holding undefined is an
      // absent pattern or flags argument — `new RegExp(u)` is /(?:)/.
      return undefinedAsAbsent(L, v, { kind: "strLit", value: "", type: STRING, loc });
    };
    const pattern = strArg(args[0], "pattern");
    const flags = strArg(args[1], "flags argument");
    return { kind: "libCall", fn: "regex.new", args: [pattern, flags], type: { kind: "regex" }, loc };
  }
  if (symbol && symbol.name === "URL" && L.isStdlibSymbol(symbol)) {
    const args = expr.arguments ?? [];
    if (args.length === 0 || args.length > 2) {
      L.noLowering(
        `new URL with ${args.length} argument${args.length === 1 ? "" : "s"}`,
        expr,
        "an input string and an optional base are the supported form",
        symbol,
      );
    }
    return lowerUrlBaseArgs(
      L,
      "new URL",
      expr,
      (input) => ({ kind: "libCall", fn: "url.new", args: [input], type: URL_T, loc }),
      (input, base) => ({ kind: "libCall", fn: "url.newBase", args: [input, base], type: URL_T, loc }),
    );
  }
  // `new URLSearchParams(init?)`: the WHATWG list (stdlib provenance —
  // see lowerSearchParamsNew for the lowered init shapes).
  if (symbol && symbol.name === "URLSearchParams" && L.isStdlibSymbol(symbol)) {
    return lowerSearchParamsNew(L, expr, loc);
  }
  // `new Date(...)` NOT consumed by the composed toISOString lowering
  // (lowerDateCall claims that form before the receiver lowers): Date
  // values have no representation — point at what does compile.
  // On the WasmGC lanes a Date, FormData or Blob value is the dynamic
  // value (types.ts) and no such object is ever built: the arguments
  // evaluate as Node evaluates them, then a named stop -- paperclip's
  // live in code its workload does not reach (SEMANTICS.md S149).
  if (symbol && (symbol.name === "Date" || symbol.name === "FormData" || symbol.name === "Blob") &&
      L.sharedDynamic && (L.isStdlibSymbol(symbol) || L.nodeTypesOnlySymbol(symbol)) && !(expr.arguments ?? []).some((a) => ts.isSpreadElement(a))) {
    const what = symbol.name === "Date" ? "a Date object (new Date(...) as a value"
      : symbol.name === "FormData" ? "a FormData object (new FormData()" : "a Blob object (new Blob(...)";
    const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
    const stmts: IrStmt[] = (expr.arguments ?? []).map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
    const fenced = fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, "SC1090",
      `${what}; SEMANTICS.md S149) is not supported yet [SC1090 at ${loc.file}:${line}]`, loc);
    return stmts.length === 0 ? fenced : { kind: "seqExpr", stmts, result: fenced, type: JSVAL, loc };
  }
  if (symbol && symbol.name === "Date" && L.isStdlibSymbol(symbol)) {
    L.noLowering(
      "new Date",
      expr,
      "Date values have no representation — Date.now() and the composed new Date(ms?).toISOString() form compile",
      symbol,
    );
  }
  // `new StringDecoder(encoding?)` (node:string_decoder): the decoder
  // is a two-field record — the CANONICAL encoding name (aliases fold
  // at compile time, exactly what `.encoding` answers in Node) and
  // the packed-f64 pending state starting at 0 (nothing buffered).
  // The encoding must be a literal (Node's alias set); omitted means
  // utf8, Node's default.
  if (symbol && symbol.name === "StringDecoder" && L.isStdlibSymbol(symbol)) {
    const args = expr.arguments ?? [];
    if (args.length > 1) {
      L.noLowering("new StringDecoder with 2 arguments", expr, undefined, symbol);
    }
    const enc = args.length === 1 ? bufEncoding(L, "new StringDecoder", args[0]!, true) : { canonical: "utf8", guard: null };
    const decT = L.mapTypeOf(L.typeOf(expr));
    if (decT?.kind !== "record") L.badType(expr, L.typeOf(expr));
    return guardedOperands(L, enc.guard, [], [], () => ({
      kind: "recordLit",
      fields: [
        { name: "%enc", value: { kind: "strLit", value: enc.canonical, type: STRING, loc } },
        { name: "%pending", value: { kind: "numLit", value: 0, type: F64, loc } },
      ],
      type: decT,
      loc,
    }), loc);
  }
  // `new TextEncoder()` / `new TextDecoder()` (default utf-8): the
  // codec is its one-field record (types.ts), the encoding name the
  // `.encoding` property answers. The composed forms
  // (`new TextEncoder().encode(s)`) never build it (lowerTextCodecCall
  // claims those before the receiver lowers).
  // new WeakRef(target) / new FinalizationRegistry(cleanup) (lower-weakref.ts)
  {
    const wr = lowerWeakRefNew(L, expr, symbol ?? undefined);
    if (wr !== null) return wr;
  }
  if (symbol && (symbol.name === "TextDecoder" || symbol.name === "TextEncoder") && L.isStdlibSymbol(symbol)) {
    const opts = L.checkTextCodecCtor(expr, symbol.name);
    const codecT = L.mapTypeOf(L.typeOf(expr));
    if (codecT?.kind !== "record") L.badType(expr, L.typeOf(expr));
    // The options bag is a literal of literals (checkTextCodecCtor):
    // nothing in it evaluates observably. An unproven label is checked.
    const label = symbol.name === "TextDecoder" ? textDecoderLabelGuard(L, expr) : null;
    return guardedOperands(L, label, [], [], () => ({
      kind: "recordLit",
      fields: [
        { name: "%enc", value: { kind: "strLit", value: "utf-8", type: STRING, loc } },
        ...(symbol.name === "TextDecoder" ? [{ name: "%opts", value: { kind: "numLit", value: opts, type: F64, loc } as IrExpr }] : []),
      ],
      type: codecT,
      loc,
    }), loc);
  }
  // `new Uint8Array(...)` / `new Uint32Array(...)` / `new
  // Float32Array(...)`: the typed-array constructors with a runtime
  // representation (stdlib provenance — see lowerBytesNew for the
  // lowered argument shapes; a user's own class with one of the names
  // resolves through classBySymbol in lowerNew).
  const bytesNew = L.lowerBytesNew(expr, symbol);
  if (bytesNew) return bytesNew;
  return undefined;
}
