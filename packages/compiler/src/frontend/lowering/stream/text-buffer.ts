/* A Readable.from stream's string in a slot typed Buffer (SEMANTICS.md
 * S166, backend/wasm/bytes-text.ts): `read()` is `Buffer | null` and a
 * listener's parameter may be typed Buffer, while Node hands both the
 * string. What a use answers from its operand's STATIC type (`typeof`, a
 * console rendering, `instanceof`) asks the value here first.
 *
 * Only in a program that calls Readable.from: in any other a Buffer slot
 * holds a Buffer, and every use lowers as it did. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, STRING, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { bindOnce } from "../exprs/operands.js";

const makesStreams = new WeakMap<Lowerer, boolean>();

/** Does the program call `Readable.from`? */
function callsReadableFrom(L: Lowerer): boolean {
  const known = makesStreams.get(L);
  if (known !== undefined) return known;
  const visit = (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "from" &&
      L.checker.getTypeAtLocation(n.expression.expression).getSymbol()?.name === "Readable") ||
    n.forEachChild((c) => visit(c) || undefined) === true;
  const found = L.program.getSourceFiles().some((sf) =>
    !sf.isDeclarationFile && sf.text.includes("Readable") && /\.\s*from\b/.test(sf.text) && visit(sf));
  makesStreams.set(L, found);
  return found;
}

const isU8 = (t: IrType): boolean => t.kind === "bytes" && t.elem === "u8";

/** Is `read` (re-emittable) a stream's string in a Buffer slot, its own or
 * its union's Buffer arm? Null where its type rules that out. A union that
 * has a string arm holds the string there. */
export function streamTextTest(L: Lowerer, read: IrExpr, loc: SrcLoc): IrExpr | null {
  const t = read.type;
  const isText = (value: IrExpr): IrExpr => ({ kind: "libCall", fn: "bytes.isText", args: [value], type: BOOL, loc });
  if (isU8(t)) return callsReadableFrom(L) ? isText(read) : null;
  if (t.kind !== "union") return null;
  const arms = L.unions.get(t.unionId)?.arms ?? [];
  const tag = arms.findIndex(isU8);
  if (tag < 0 || arms.some((a) => a.kind === "string") || !callsReadableFrom(L)) return null;
  return {
    kind: "logical", op: "&&",
    left: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: read, type: BOOL, loc },
    right: isText({ kind: "unionNarrow", unionId: t.unionId, tag, value: read, type: arms[tag]!, loc }),
    type: BOOL, loc,
  };
}

/** Can `value`, of type Buffer, be a stream's string? A library call
 * answers a Buffer it made. */
export function mayBeStreamText(L: Lowerer, value: IrExpr): boolean {
  return isU8(value.type) && value.kind !== "libCall" && callsReadableFrom(L);
}

/** `other(value)`, with `text` for a stream's string where `value` can be
 * one. `text` receives the string of a Buffer-typed value. */
export function splitStreamText(L: Lowerer, value: IrExpr, loc: SrcLoc,
  text: (s: IrExpr) => IrExpr, other: (v: IrExpr) => IrExpr): IrExpr {
  if (!mayBeStreamText(L, value)) return other(value);
  return bindOnce(L, value, loc, (read) => {
    const else_ = other(read);
    return {
      kind: "ternary",
      cond: streamTextTest(L, read, loc)!,
      then: text({ kind: "libCall", fn: "bytes.text", args: [read], type: STRING, loc }),
      else_, type: else_.type, loc,
    };
  });
}

/** `other(value)`, or `answer()` where `value` is a stream's string in a
 * Buffer slot of any type (streamTextTest). */
export function unlessStreamText(L: Lowerer, value: IrExpr, loc: SrcLoc, answer: () => IrExpr, other: (v: IrExpr) => IrExpr): IrExpr {
  if (value.type.kind === "union" ? !callsReadableFrom(L) : !mayBeStreamText(L, value)) return other(value);
  return bindOnce(L, value, loc, (read) => {
    const else_ = other(read);
    const cond = streamTextTest(L, read, loc);
    return cond === null ? else_ : { kind: "ternary", cond, then: answer(), else_, type: else_.type, loc };
  });
}
