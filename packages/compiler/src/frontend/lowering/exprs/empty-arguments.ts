/* Library arguments whose slot may hold undefined, for the types
 * empty-use.ts answers for (SEMANTICS.md S119): `s.replace(re, …)`,
 * `new Map(m)`, `a.union(b)`, `Buffer.compare(a, b)`. Node either throws a
 * TypeError of the callee's own, or goes on as if the argument were absent;
 * the same value then stands in for it here (an empty Map for `new Map(…)`,
 * the text "undefined" for a replaced pattern). */
import * as ts from "../../ts7/adapter.js";
import { type IrExpr, type IrType, BYTES_U8, F64, STRING, type SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { EMPTY_CHECK, withEmptyUse } from "../../../ir/empty-use.js";
import { nodeThrowExpr } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import { isUndefExpr, undefElse } from "./undef-values.js";

/** What an undefined argument does: the TypeError's message (and code), or
 * the value that acts as it does. */
export type EmptyArgument = { readonly throws: string; readonly code?: string } | { readonly acts: IrExpr };

const badType = (what: string, wanted: string): EmptyArgument => ({
  throws: `The ${what} argument must be ${wanted}. Received undefined`,
  code: "ERR_INVALID_ARG_TYPE",
});
const BUFFER = "an instance of Buffer or Uint8Array";
const BUFFER_SOURCE = "of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object";
const BUFFER_VALUE = "one of type number or string or an instance of Buffer or Uint8Array";
const BUFFER_DATA = "of type string or an instance of Buffer, TypedArray, or DataView";

/** The Buffer members that refuse an undefined buffer, by argument. */
const BUFFER_METHODS: Readonly<Record<string, EmptyArgument>> = {
  equals: badType('"otherBuffer"', BUFFER),
  compare: badType('"target"', BUFFER),
  copy: badType('"target"', BUFFER),
  indexOf: badType('"value"', BUFFER_VALUE),
  lastIndexOf: badType('"value"', BUFFER_VALUE),
  includes: badType('"value"', BUFFER_VALUE),
  set: { throws: "Cannot convert undefined or null to object" },
};

const SET_METHODS: ReadonlySet<string> = new Set([
  "union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom",
]);

/** What Node does with an undefined `arg` of type `t`, an argument of
 * `call`; undefined where this file has no answer. */
export function emptyArgument(L: Lowerer, call: ts.CallExpression | ts.NewExpression, arg: ts.Expression, t: IrType, loc: SrcLoc): EmptyArgument | undefined {
  const args = call.arguments ?? [];
  const index = args.findIndex((a) => a === arg);
  // An argument after it runs before Node looks at this one.
  if (index < 0 || !args.slice(index + 1).every(runsNothing)) return undefined;
  if (ts.isNewExpression(call)) return index === 0 ? constructed(L, call, t, loc, args.length) : undefined;
  const access = call.expression;
  if (!ts.isPropertyAccessExpression(access) || !L.isStdlibMember(access)) return undefined;
  const name = access.name.text;
  if (L.isStdlibGlobal(access.expression, "Buffer")) {
    if (name === "compare") return badType(index === 0 ? '"buf1"' : '"buf2"', BUFFER);
    if (index !== 0) return undefined;
    if (name === "from") return badType("first", BUFFER_SOURCE);
    if (name === "byteLength") return badType('"string"', "of type string or an instance of Buffer or ArrayBuffer");
    return undefined;
  }
  if (index !== 0) return undefined;
  if (name === "keyFor" && L.isStdlibGlobal(access.expression, "Symbol")) return { throws: "undefined is not a symbol" };
  if (name === "fromEntries" && L.isStdlibGlobal(access.expression, "Object")) return { throws: "undefined is not iterable" };
  if (t.kind === "array") return undefined;
  if (name === "from" && L.isStdlibGlobal(access.expression, "Array")) return { throws: "undefined is not iterable (cannot read property Symbol(Symbol.iterator))" };
  const recv = L.mapTypeOf(L.typeOf(access.expression))?.kind;
  if (recv === "string" && t.kind === "regex") return searched(name, loc);
  if (recv === "set" && t.kind === "set" && SET_METHODS.has(name)) return { throws: `Set.prototype.${name} argument must be an object` };
  if (t.kind !== "bytes") return undefined;
  if (recv === "bytes") return Object.hasOwn(BUFFER_METHODS, name) ? BUFFER_METHODS[name] : undefined;
  const of = L.checker.getSymbolAtLocation(access.name);
  const owner = of === undefined ? undefined : L.checker.declarationsOf(of)[0]?.parent;
  const ownerName = owner !== undefined && (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) ? owner.name?.text : undefined;
  if (name === "decode" && ownerName === "TextDecoder") return { acts: emptyBytes(t, loc) };
  if (name === "update" && (ownerName === "Hash" || ownerName === "Hmac")) return badType('"data"', BUFFER_DATA);
  return undefined;
}

function constructed(L: Lowerer, call: ts.NewExpression, t: IrType, loc: SrcLoc, count: number): EmptyArgument | undefined {
  const C = call.expression;
  if (!ts.isIdentifier(C)) return undefined;
  const symbol = L.resolveValueSymbol(C);
  if (!symbol || !L.isStdlibSymbol(symbol)) return undefined;
  if (C.text === "Map" && t.kind === "map") return { acts: { kind: "mapNew", type: t, loc } };
  if (C.text === "Set" && t.kind === "set") return { acts: { kind: "setNew", type: t, loc } };
  if (C.text === "DataView") return { throws: "First argument to DataView constructor must be an ArrayBuffer" };
  // (`new Uint8Array(undefined, 1, 2)` is empty too, but an offset into
  // an empty buffer is refused: its own lowering answers it.)
  if (C.text.endsWith("Array") && count === 1 && C.text !== "Array" && (t.kind === "bytes" || t.kind === "arraybuffer" || t.kind === "array")) {
    if (t.kind === "array") return { acts: { kind: "arrayLit", elems: [], type: t, loc } };
    return t.kind === "bytes" ? { acts: emptyBytes(t, loc) } : { acts: { kind: "libCall", fn: "ab.new", args: [{ kind: "numLit", value: 0, type: F64, loc }], type: t, loc } };
  }
  return undefined;
}

const emptyBytes = (t: IrType, loc: SrcLoc): IrExpr => ({ kind: "bytesNew", source: null, type: t, loc });

/** A string method's undefined pattern: `match` and `search` make an empty
 * regex of it, `replace` looks for the text, `split` for nothing. */
function searched(name: string, loc: SrcLoc): EmptyArgument | undefined {
  const re = (pattern: string, flags = ""): EmptyArgument => ({ acts: { kind: "regexLit", pattern, flags, type: { kind: "regex" }, loc } });
  switch (name) {
    case "match":
    case "search":
      return re("(?:)");
    case "matchAll":
      return re("(?:)", "g");
    case "replace":
      return re("undefined");
    case "replaceAll":
      return re("undefined", "g");
    case "split":
      return re("(?!)");
    default:
      return undefined;
  }
}

/** Whether evaluating `e` runs no code of the program's. */
function runsNothing(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) return runsNothing(e.expression);
  return ts.isIdentifier(e) || ts.isLiteralExpression(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand));
}

/** `Buffer.concat`'s list, or Node's TypeError where the list, or the
 * element it comes to first, is undefined. */
export function checkedBufferList(L: Lowerer, list: IrExpr, loc: SrcLoc): IrExpr {
  const listT = arrayOf(BYTES_U8);
  const ref = (id: string, type: IrType): IrExpr => ({ kind: "varRef", localId: id, type, loc });
  const text = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const key = "empty.buffers";
  let name = L.retagHelpers.get(key);
  if (name === undefined) {
    name = `${EMPTY_CHECK}buffers`;
    L.retagHelpers.set(key, name);
    const i = ref("i.0", F64);
    const plus = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
    const message = plus(plus(text('The "list['), { kind: "toString", operand: i, type: STRING, loc }), text(`]" argument must be ${BUFFER}. Received undefined`));
    L.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: listT }],
      returnType: listT,
      locals: [{ id: "a.0", name: "a", type: listT, mutable: false }, { id: "i.0", name: "i", type: F64, mutable: true }],
      body: [
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
          cond: { kind: "bin", op: "<", left: i, right: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", listT), args: [], type: F64, loc }, type: { kind: "bool" }, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc }, loc },
          body: [{
            kind: "if",
            cond: isUndefExpr({ kind: "arrayGet", arr: ref("a.0", listT), index: i, type: BYTES_U8, loc }, false, loc),
            then: [{
              kind: "throw",
              value: { kind: "libCall", fn: "error.newCoded", args: [message, text("ERR_INVALID_ARG_TYPE")], type: { kind: "object", className: "%TypeError" }, loc },
              loc,
            }],
            else_: null,
            loc,
          }],
          loc,
        },
        { kind: "return", value: ref("a.0", listT), loc },
      ],
      loc,
    });
  }
  const callee = name;
  return undefElse(
    L, list, loc,
    (t) => nodeThrowExpr(1, "ERR_INVALID_ARG_TYPE", 'The "list" argument must be an instance of Array. Received undefined', t, loc),
    (read) => withEmptyUse<IrExpr>({ kind: "call", callee, args: [read], type: listT, loc }, { undefAnswer: "bytes" }),
  );
}
