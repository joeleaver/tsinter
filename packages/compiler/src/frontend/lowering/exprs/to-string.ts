/* ToString coercion and template literals. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeClassLabel, IrExpr, IrType, STRING, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { spreadSourceArray } from "./spread-source.js";
import { asDynOperand } from "./unary.js";
import { undefElse, undefinedAsText } from "./undef-values.js";
import { slotOfAnswer } from "./phantom-read.js";
import { unionArmsToString } from "./union-to-string.js";
import { fenceUnknownU8Text } from "../u8-view-text.js";

export function templateRawTextOf(
  node: ts.NoSubstitutionTemplateLiteral | ts.TemplateHead | ts.TemplateMiddle | ts.TemplateTail,
): string {
  const own = (node as { rawText?: string }).rawText;
  if (own !== undefined) return own;
  const sf = node.getSourceFile();
  const start = node.getStart(sf);
  const end = node.getEnd();
  const tailTrim = node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? 2 : 1;
  return sf.text.slice(start + 1, end - tailTrim);
}

/** A dynamic (dyn or jsval) value about to convert: a byte view the
 * operand's own expression put in it must be of a known kind, Buffer or
 * Uint8Array, or the conversion stops by name (u8-view-text.ts). */
function fenceDynamicU8Text(L: Lowerer, e: IrExpr, node: ts.Node, what: string): void {
  if (e.type.kind === "dyn" || e.type.kind === "jsval") fenceUnknownU8Text(L, node, what, "composite");
}

/** An operand of string `+` / `+=` as text: ensureString, except that a
 * dynamic operand converts with ToPrimitive's DEFAULT hint (GH #134 —
 * `o + ""` calls an own `valueOf` before `toString`, where `String(o)`
 * calls `toString` first). */
export function ensureConcatString(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
  // One world (U1a/U1b): an island value is the same dynamic value.
  const d = e.type.kind === "jsval" && L.sharedDynamic ? asDynOperand(e) : e;
  fenceDynamicU8Text(L, e, node, "string concatenation");
  if (d.type.kind === "dyn") {
    return { kind: "toString", operand: d, hint: "default", type: STRING, loc: e.loc };
  }
  return ensureString(L, e, node);
}

/** `String(x)` (ECMA-262 22.1.1.1): ensureString, except that a dynamic
 * operand's symbol is its descriptive text ("Symbol(desc)"), where every
 * other ToString of a symbol is a TypeError (GH #600). */
export function ensureStringCall(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
  const d = e.type.kind === "jsval" && L.sharedDynamic ? asDynOperand(e) : e;
  fenceDynamicU8Text(L, e, node, "String()");
  if (d.type.kind === "dyn") {
    return { kind: "toString", operand: d, stringCall: true, type: STRING, loc: e.loc };
  }
  return ensureString(L, e, node);
}

export function ensureString(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
    fenceDynamicU8Text(L, e, node, "ToString");
    const k = e.type.kind;
    // GH #101 (SEMANTICS.md S119): a record, array or class-instance slot
    // holding undefined converts to the text "undefined" (the string,
    // number and boolean slots' own ToString already answers it).
    if (k === "record" || k === "array" || k === "object") {
      return undefElse(L, e, e.loc, (t) => ({ kind: "strLit", value: "undefined", type: t, loc: e.loc }), (read) => ensureStringOf(L, read, node));
    }
    return ensureStringOf(L, e, node);
  }

/** Does a value of type `t`, as a union arm, have a text ensureStringOf
 * gives without a fence? Scalars, a plain data record (no tuple, no own
 * `toString` field, no node class), an array of joinable elements, an
 * ArrayBuffer and the Error hierarchy; the rest keep the union's fence. */
function armHasText(L: Lowerer, t: IrType): boolean {
  switch (t.kind) {
    case "string": case "f64": case "bool": case "bigint": case "arraybuffer":
      return true;
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      // A record's own toString (String, templates) or valueOf (`+`)
      // would answer in Node: no "[object Object]" for it.
      return shape !== undefined && !shape.tuple && nodeClassLabel(shape) === null &&
        !shape.fields.some((f) => f.name === "toString" || f.name === "valueOf");
    }
    case "array":
      return joinable(L, t.elem);
    case "object":
      for (let c = L.classes.get(t.className) ?? null; c; c = c.base) if (c.builtinError) return true;
      return false;
    default:
      return false;
  }
}

/** Array.prototype.toString's join covers these element kinds. */
function joinable(L: Lowerer, elem: IrType): boolean {
  if (elem.kind === "f64" || elem.kind === "string" || elem.kind === "bool" || elem.kind === "bigint") return true;
  return elem.kind === "union" && (L.unions.get(elem.unionId)?.arms.every((a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || a.kind === "bigint" || isUnitType(a)) ?? false);
}

function ensureStringOf(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
    if (e.type.kind === "string") return e;
    // String(1n) / `${1n}` / "" + 1n: the decimal text, no suffix
    if (e.type.kind === "bigint") return { kind: "toString", operand: e, type: STRING, loc: e.loc };
    // String(ab) / `${ab}`: Object.prototype.toString's tag, after the
    // value evaluates.
    if (e.type.kind === "arraybuffer") {
      return {
        kind: "seqExpr",
        stmts: [{ kind: "exprStmt", expr: e, loc: e.loc }],
        result: { kind: "strLit", value: "[object ArrayBuffer]", type: STRING, loc: e.loc },
        type: STRING,
        loc: e.loc,
      };
    }
    if (e.type.kind === "dyn") {
      // String(u) / `${u}`: a runtime dispatch over the dyn kind — Node's
      // String() exactly (undefined/null texts, JS number formatting,
      // strings verbatim, arrays via join, objects as "[object Object]").
      return { kind: "toString", operand: e, type: STRING, loc: e.loc };
    }
    if (e.type.kind === "jsval") {
      // String(v) in the engine — JS-exact (and Node-exact in templates).
      return { kind: "jsOp", op: "toStr", args: [e], type: STRING, loc: e.loc };
    }
    if (e.type.kind === "object") {
      // String(err) / `${err}` over the Error hierarchy: Error.prototype
      // .toString — the ONE runtime implementation (overriding it is
      // fenced), "name: message" with the empty-side elisions, exactly
      // Node's String(err), which carries no stack either.
      for (let c = L.classes.get(e.type.className) ?? null; c; c = c.base) {
        if (c.builtinError) {
          return { kind: "libCall", fn: "error.toString", args: [L.upcastTo(e, "%Error")], type: STRING, loc: e.loc };
        }
      }
    }
    if (e.type.kind === "union") {
      // `${u}` — the arm's ToString via a per-union interned helper
      // (sc_us_*), Node-exact per arm kind: unit arms are the known texts
      // "undefined"/"null", string arms pass through, f64/bool arms use the
      // JS-exact formatters.
      const def = L.unions.get(e.type.unionId);
      const stringable = def?.arms.every(
        (a) =>
          a.kind === "undefinedT" || a.kind === "nullT" ||
          a.kind === "string" || a.kind === "f64" || a.kind === "bool" || a.kind === "bigint",
      );
      if (stringable) {
        return { kind: "toString", operand: e, type: STRING, loc: e.loc };
      }
      // An object arm: arm by arm, each with its own kind's rule (and
      // fence), the arms the checker narrowed away skipped.
      const perArm = unionArmsToString(L, e, node, (arm) => armHasText(L, arm), (arm) => ensureStringOf(L, arm, node));
      if (perArm !== null) return perArm;
      const slot = slotOfAnswer(e);
      if (slot !== null) return ensureStringOf(L, slot, node);
      L.unsupported("SC1090", node, `string conversions of unions with object arms (${NARROW_FIRST})`);
    }
    if (e.type.kind === "symbol") {
      // JS splits here: `${sym}` and concatenation THROW a TypeError,
      // String(sym) answers "Symbol(desc)". One shared lowering cannot
      // honor both — fence with the sanctioned spelling instead of
      // guessing the context.
      L.unsupported(
        "SC1090",
        node,
        "string conversions of symbol values (template literals throw in JS — call .toString() explicitly)",
      );
    }
    if (isUnitType(e.type)) {
      // `${undefined}` / "" + null: Node prints "undefined"/"null", but
      // these only arise spelled literally — reject rather than special-case.
      L.unsupported(
        "SC1090",
        node,
        `string conversions of '${e.type.kind === "undefinedT" ? "undefined" : "null"}' values`,
      );
    }
    if (e.type.kind === "array") {
      // `${[1,2,3]}` / String(arr): Array.prototype.toString IS join(",")
      // — the SAME intrinsic the .join() lowering emits, fenced to the
      // same element kinds (f64/string/bool, unions of those with unit
      // arms printing empty). Nested arrays would need JS's recursive
      // dispatch — the join fence already tells that story.
      if (joinable(L, e.type.elem)) {
        const sep: IrExpr = { kind: "strLit", value: ",", type: STRING, loc: e.loc };
        return { kind: "arrIntrinsic", method: "join", receiver: e, args: [sep], type: STRING, loc: e.loc };
      }
    }
    if (e.type.kind === "record") {
      // `${obj}` / String(obj): a plain data record has no toString of its
      // own (a func-typed `toString` FIELD would shadow the prototype's —
      // JS would call it, so that shape keeps the fence), and a TUPLE
      // prints its elements like an array (fenced where they differ in
      // type) — every other record is Object.prototype.toString's constant.
      const shape = L.shapes.get(e.type.shapeId);
      const nodeClass = shape ? nodeClassLabel(shape) : null;
      if (nodeClass !== null) {
        L.unsupported("SC1090", node, `string conversions of ${nodeClass} instances (Node prints '[object <class>]')`);
      }
      // A tuple whose elements share one joinable type prints as the array
      // of them does (not in a JavaScript source: see tupleNumberIndices).
      const elem = shape?.tuple === true ? shape.fields[0]?.type : undefined;
      if (elem !== undefined && joinable(L, elem) && !isJsSourceFile(node.getSourceFile())) {
        const arr = spreadSourceArray(L, e, elem, e.loc);
        if (arr.type.kind === "array") return ensureStringOf(L, arr, node);
      }
      if (shape && !shape.tuple && !shape.fields.some((f) => f.name === "toString")) {
        return { kind: "toString", operand: e, type: STRING, loc: e.loc };
      }
    }
    if (e.type.kind !== "f64" && e.type.kind !== "bool") L.badType(node, L.typeOf(node));
    return { kind: "toString", operand: e, type: STRING, loc: e.loc };
  }

/** `new String(x)` (stdlib provenance, ≤1 argument) in a ToString
   * position: the wrapper's only distinguishers are typeof and identity —
   * neither is observable where the value immediately stringifies — so the
   * span lowers as the argument's own ToString (`new String()` is "").
   * Every other position keeps the wrapper-object constructor fence. */
  function stringWrapperToString(L: Lowerer, node: ts.Expression): IrExpr | null {
    let e = node;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (!ts.isNewExpression(e) || !ts.isIdentifier(e.expression)) return null;
    const symbol = L.resolveValueSymbol(e.expression);
    if (symbol?.name !== "String" || !L.isStdlibSymbol(symbol)) return null;
    const args = e.arguments ?? [];
    if (args.length > 1 || args.some(ts.isSpreadElement)) return null;
    if (args.length === 0) return { kind: "strLit", value: "", type: STRING, loc: locOf(e) };
    return L.caughtToString(args[0]!) ?? L.ensureString(L.lowerExpr(args[0]!), args[0]!);
  }

export function lowerTemplate(L: Lowerer, expr: ts.TemplateExpression): IrExpr {
    const loc = locOf(expr);
    const pieces: IrExpr[] = [];
    if (expr.head.text !== "") {
      pieces.push({ kind: "strLit", value: expr.head.text, type: STRING, loc });
    }
    for (const span of expr.templateSpans) {
      pieces.push(
        stringWrapperToString(L, span.expression) ??
          L.caughtToString(span.expression) ??
          ((): IrExpr => {
            const v = L.lowerExpr(span.expression);
            // One world (U1a): a `void` substitution is its effects, then
            // "undefined" (an awaited Promise<void>).
            if (v.type.kind === "void" && L.sharedDynamic) {
              const sl = locOf(span.expression);
              return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: v, loc: sl }], result: { kind: "strLit", value: "undefined", type: STRING, loc: sl }, type: STRING, loc: sl };
            }
            return L.ensureString(v, span.expression);
          })(),
      );
      if (span.literal.text !== "") {
        pieces.push({ kind: "strLit", value: span.literal.text, type: STRING, loc: locOf(span.literal) });
      }
    }
    if (pieces.length === 0) return { kind: "strLit", value: "", type: STRING, loc };
    // Unit U (S119): a lone substitution is ToString, not the slot itself.
    if (pieces.length === 1) return undefinedAsText(pieces[0]!, loc);
    return pieces.reduce((acc, p) => ({ kind: "strConcat", left: acc, right: p, type: STRING, loc }));
  }
