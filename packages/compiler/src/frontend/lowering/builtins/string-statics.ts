/* `String.fromCharCode` / `String.raw`, and a string's one-argument `lastIndexOf`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { afterArgs, evaluateArgsFirst } from "../exprs/operands.js";
import { ensureString } from "../exprs/to-string.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { undefCallSpreadGuard } from "../exprs/undef-guards.js";
import { F64, IrExpr, STRING, arrayOf, typeEquals } from "../../../ir/nodes.js";

/** `String.fromCharCode(...codes)` on THE String global: every argument
   * lowers as a number and packs into ONE f64[] array-literal argument
   * (the path.join convention) — or ONE whole-array spread forwards the
   * array itself. Other String statics (fromCodePoint, raw) fall through
   * to the member fence. Null for non-String receivers. */
  export function lowerStringStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    const member = L.stdlibGlobalMember(access, "String");
    if (member !== "fromCharCode" && member !== "raw") return null;
    const loc = locOf(call);
    // String.raw(template, ...substitutions): the template's `raw` member
    // is a string[] read off any record that carries one (the lib's
    // parameter type — an object literal or a TemplateStringsArray-shaped
    // record); each substitution stringifies through the static ToString
    // (numbers/booleans/strings — the toString node; records print
    // "[object Object]" there like JS) and packs into ONE string[]
    // literal, the fromCharCode convention. The runtime interleaves per
    // the spec's loop.
    if (member === "raw") {
      if (call.arguments.length < 1 || call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.noLowering(
          `String.raw with ${call.arguments.length === 0 ? "no template" : "spread substitutions"}`,
          call,
        );
      }
      const tmplNode = call.arguments[0]!;
      // GH #117 sweep: the template and every substitution evaluate before
      // any substitution stringifies.
      const subNodes = call.arguments.slice(1);
      const bound = evaluateArgsFirst(L, [tmplNode, ...subNodes].map((a) => L.lowerExpr(a)), loc);
      const tmpl = bound.values[0]!;
      const rawT = arrayOf(STRING);
      let raw: IrExpr | null = null;
      if (tmpl.type.kind === "record") {
        const shape = L.shapes.get(tmpl.type.shapeId);
        const rawField = shape?.fields.find((f) => f.name === "raw");
        if (rawField && typeEquals(rawField.type, rawT)) {
          raw = { kind: "recordGet", obj: tmpl, shapeId: tmpl.type.shapeId, field: "raw", type: rawT, loc };
        }
      }
      if (raw === null) {
        L.noLowering(
          "String.raw over this template shape",
          tmplNode,
          "the template must carry a string[] `raw` member: String.raw({ raw: [...] }, ...subs)",
        );
      }
      const subs = subNodes.map((a, i): IrExpr => {
        const v = bound.values[i + 1]!;
        // GH #104 (SEMANTICS.md S119): a substitution holding undefined
        // is the text "undefined".
        if (v.type.kind === "string") return undefinedAsText(L, v, loc);
        if (v.type.kind === "record") return ensureString(L, v, a);
        if (v.type.kind === "f64" || v.type.kind === "bool") {
          return { kind: "toString", operand: v, type: STRING, loc };
        }
        L.noLowering(
          `String.raw substitutions of type '${L.fmt(v.type)}'`,
          a,
          "numbers, strings, booleans, and records stringify statically",
        );
      });
      const packedSubs: IrExpr = { kind: "arrayLit", elems: subs, type: rawT, loc };
      return afterArgs(bound.stmts, { kind: "libCall", fn: "string.raw", args: [raw, packedSubs], type: STRING, loc }, loc);
    }
    const spread = call.arguments.find(ts.isSpreadElement);
    if (spread) {
      if (call.arguments.length !== 1) {
        L.noLowering(
          "String.fromCharCode with a mixed spread call",
          call,
          "spread a whole array (String.fromCharCode(...codes)) or pass plain arguments",
        );
      }
      // A typed-array/Buffer spread (String.fromCharCode(...data.slice(4, 8))
      // — the magic-number ASCII probe) passes the bytes value through; the
      // runtime reads its elements like the packed-array form.
      const spreadT = L.mapTypeOf(L.typeOf(spread.expression));
      if (spreadT?.kind === "bytes") {
        const packed = L.lowerExpr(spread.expression);
        if (packed.type.kind !== "bytes") L.badType(spread.expression, L.typeOf(spread.expression));
        return { kind: "libCall", fn: "string.fromCharCode", args: [packed], type: STRING, loc };
      }
      const packed = undefCallSpreadGuard(L, L.lowerExprExpecting(spread.expression, arrayOf(F64)), spread.expression, locOf(spread));
      return { kind: "libCall", fn: "string.fromCharCode", args: [packed], type: STRING, loc };
    }
    const elems = call.arguments.map((a) => L.lowerExprExpecting(a, F64));
    const packed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(F64), loc };
    return { kind: "libCall", fn: "string.fromCharCode", args: [packed], type: STRING, loc };
  }

/** `s.lastIndexOf(needle)` on string receivers — a libCall (scr_lib.c)
   * rather than a strIntrinsic, but the same UTF-16 index semantics as
   * indexOf. The lib's fromIndex parameter has no lowering (Node clamps
   * it with ToIntegerOrInfinity; nothing in the corpus wants it) and
   * fences per site. Null for non-string receivers / other members. */
  export function lowerStringLastIndexOfCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "lastIndexOf") return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "string") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    if (call.arguments.length !== 1) {
      L.noLowering(
        "lastIndexOf with a fromIndex argument",
        call,
        "the one-argument form lowers",
      );
    }
    const receiver = L.lowerExprExpecting(access.expression, STRING);
    const needle = L.lowerExprExpecting(call.arguments[0]!, STRING);
    return { kind: "libCall", fn: "string.lastIndexOf", args: [receiver, needle], type: F64, loc };
  }
