/* Tagged template calls. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, JSVAL, STRING, arrayOf } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { templateRawTextOf } from "../exprs/to-string.js";
import { ambientUndefinedFnSymbolOf, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse } from "../namespaces/order-fences.js";
import { reconcileOverloadReturn } from "./call.js";
import { implicitTagInstance } from "./implicit-instances.js";
import { completeArgs } from "./params.js";
import { v8CallSpelling } from "./v8-spelling.js";

/** Escape validity of a TAGGED template span's raw text: an invalid
   * escape is legal syntax in a tagged template (ES2018) but cooks to
   * UNDEFINED — a hole no string[] strings object can carry, so those
   * sites keep a named fence. Valid: \x?? (two hex), \u???? (four hex),
   * \u{...} (≤ 0x10FFFF), \0 not followed by a digit, and every
   * non-digit character escape (identity escapes included). Invalid:
   * malformed hex/unicode forms and the legacy octal / \8 \9 family. */
  function templateEscapesValid(raw: string): boolean {
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] !== "\\") continue;
      const c = raw[i + 1];
      if (c === undefined) return true; // trailing backslash: unreachable (the parser owns delimiters)
      if (c === "x") {
        if (!/^[0-9a-fA-F]{2}/.test(raw.slice(i + 2))) return false;
        i += 3;
        continue;
      }
      if (c === "u") {
        if (raw[i + 2] === "{") {
          const m = /^\{([0-9a-fA-F]+)\}/.exec(raw.slice(i + 2));
          if (!m || parseInt(m[1]!, 16) > 0x10ffff) return false;
          i += 1 + m[0].length;
          continue;
        }
        if (!/^[0-9a-fA-F]{4}/.test(raw.slice(i + 2))) return false;
        i += 5;
        continue;
      }
      if (c === "0") {
        if (/[0-9]/.test(raw[i + 2] ?? "")) return false;
        i += 1;
        continue;
      }
      if (/[1-9]/.test(c)) return false;
      i += 1; // any other escaped character (identity escapes, \n, line continuations)
    }
    return true;
  }

/** Tagged templates `tag\`a${x}b\`` — ES's call: tag(strings, ...values).
   * The strings object is the per-SITE interned cooked array (the
   * templateStrings node: one immortal string[] per occurrence, so the
   * spec's identity contract holds — the same site evaluated twice hands
   * the tag the SAME array; two sites never share). TemplateStringsArray
   * maps to string[] (types.ts), so the array rides the ordinary
   * slot-directed coercion into whatever the tag's first parameter wants
   * — string[] exactly, an `any` slot through the dyn boundary, a rest
   * pack's first element. `.raw` does not exist on the lowered object:
   * reads fence per member, and String.raw itself lowered above (the raw
   * spans splice directly, no array materializes).
   *
   * Tag forms: a top-level declared function (the direct-call fast path —
   * overload sets reconcile through the resolved signature exactly like
   * plain calls), an island value under --dynamic (engine method/function
   * call: the engine side sees a plain marshaled array — a tag reading
   * `.raw` there answers undefined where Node carries the raw spans), and
   * a checked-dynamic value (the dynCall boundary — a non-function tag
   * throws Node's catchable TypeError). Everything else — generic tags,
   * method tags, function-value bindings — fences by name. */
  export function lowerTaggedTemplate(L: Lowerer, expr: ts.TaggedTemplateExpression): IrExpr {
    const loc = locOf(expr);
    const pieces = ts.isNoSubstitutionTemplateLiteral(expr.template)
      ? [expr.template]
      : [expr.template.head, ...expr.template.templateSpans.map((s) => s.literal)];
    for (const p of pieces) {
      if (!templateEscapesValid(templateRawTextOf(p))) {
        L.unsupported(
          "SC1090",
          p,
          "tagged templates with invalid escape sequences (the span cooks to undefined, which the strings array cannot carry)",
        );
      }
    }
    const strings: IrExpr = {
      kind: "templateStrings",
      key: `${loc.file}:${expr.template.getStart()}`,
      cooked: pieces.map((p) => p.text),
      type: arrayOf(STRING),
      loc,
    };
    const values: readonly ts.Expression[] = ts.isNoSubstitutionTemplateLiteral(expr.template)
      ? []
      : expr.template.templateSpans.map((s) => s.expression);

    // Island tags (--dynamic): the engine call forms, mirroring lowerCall's
    // island paths — a property-access tag is a method call (this = the
    // receiver, JS-exact), any other island tag a function call. The
    // strings argument builds ENGINE-NATIVE with its `.raw` property (the
    // tplStrings op): a JSON marshal would drop `.raw`, and tags dispatch
    // on it (the outdent idiom treats a raw-less argument as its OPTIONS
    // form and answers a function). A fresh array per evaluation — tags
    // caching by strings identity re-compute per call (SEMANTICS.md).
    const islandStrings = (): IrExpr => ({
      kind: "jsOp",
      op: "tplStrings",
      args: [
        ...pieces.map((p): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value: p.text, type: STRING, loc }, type: JSVAL, loc })),
        ...pieces.map((p): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value: templateRawTextOf(p), type: STRING, loc }, type: JSVAL, loc })),
      ],
      type: JSVAL,
      loc,
    });
    if (ts.isPropertyAccessExpression(expr.tag) && L.isIslandExpr(expr.tag.expression)) {
      const receiver = L.lowerExpr(expr.tag.expression);
      const args = [
        islandStrings(),
        ...values.map((a) => L.jsvalIn(L.lowerExpr(a), a)),
      ];
      return {
        kind: "jsOp", op: "callMethod", name: expr.tag.name.text,
        args: [receiver, ...args], type: JSVAL, loc,
      };
    }
    if (L.isIslandExpr(expr.tag)) {
      const callee = L.lowerExpr(expr.tag);
      const args = [
        islandStrings(),
        ...values.map((a) => L.jsvalIn(L.lowerExpr(a), a)),
      ];
      const spelling = v8CallSpelling(expr.tag);
      return { kind: "jsOp", op: "callFn", ...(spelling !== undefined ? { spelling } : {}), args: [callee, ...args], type: JSVAL, loc };
    }

    // Direct call of a top-level declared function — the plain-call fast
    // path with the strings array as the leading completed argument.
    if (ts.isIdentifier(expr.tag) && !L.isSelfReference(expr.tag)) {
      if (L.isTopLevelFnSymbol(expr.tag) && !L.peekLocal(expr.tag)) {
        fenceEarlyAliasUse(L, expr.tag, expr);
        {
          const g = L.genericFnOf(expr.tag);
          // An implicit-any JAVASCRIPT tag (drizzle's `sql(strings,
          // ...params)`): its strings parameter takes the site's strings
          // array as a DYNAMIC value — a frozen array carrying its frozen
          // `.raw`, interned per site (the tplStringsDyn node) — so every
          // read, alias, store and integrity question in the tag's body is
          // the dynamic object model's answer, as in Node (SEMANTICS.md
          // S080); each substitution binds its own type, as in a call.
          // TypeScript generic tags keep the fence.
          if (g !== null && g.implicitParams !== undefined && isJsSourceFile(g.decl.getSourceFile()) && L.sharedDynamic && !L.engine) {
            const instance = implicitTagInstance(L, expr, g, values);
            const site: IrExpr = {
              kind: "tplStringsDyn",
              key: `${loc.file}:${expr.template.getStart()}`,
              cooked: pieces.map((p) => p.text),
              raw: pieces.map((p) => templateRawTextOf(p).replace(/\r\n?/g, "\n")),
              type: DYN,
              loc,
            };
            const args = completeArgs(L, values, instance.params, loc, expr, [site]);
            return { kind: "call", callee: instance.name, args, type: instance.returnType, loc };
          }
          if (g) L.unsupported("SC1090", expr, "tagged templates with generic tag functions");
        }
        const sig = L.fnSigOf(expr.tag);
        if (sig) {
          L.noteEdge(sig.name);
          const args = completeArgs(L, values, sig.params, loc, expr, [strings]);
          return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
        }
        // An ambient `declare function` nothing defines: Node throws
        // ReferenceError reading the tag before the template object is
        // built — the plain-call stance (nsUndefRead) reproduces it. An
        // `any`-typed result takes the DYN dummy rather than F64 so
        // downstream any-shaped consumers (`tag\`...\` as string`) keep
        // compiling — the read always throws first, the dummy is never
        // observed either way.
        if (ambientUndefinedFnSymbolOf(L, expr.tag)) {
          const mapped = L.mapTypeOf(L.typeOf(expr));
          const t =
            mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped)
              ? mapped
              : (L.typeOf(expr).flags & ts.TypeFlags.Any) !== 0
                ? DYN
                : F64;
          return nsUndefRead(L, expr.tag.text, expr, t);
        }
      }
    }

    // Checked-dynamic tags (`var f: any; f\`abc\``, dyn property chains):
    // the dynCall boundary — arguments convert into dyn, a non-function
    // tag throws Node's catchable "<name> is not a function" TypeError.
    const callee = L.lowerExpr(expr.tag);
    if (callee.type.kind === "dyn") {
      const args = [
        L.coerceInto(expr.template, strings, DYN),
        ...values.map((a) => L.lowerExprExpecting(a, DYN)),
      ];
      const calleeName = v8CallSpelling(expr.tag) ?? "value";
      return { kind: "dynCall", callee, calleeName, args, type: DYN, loc };
    }
    L.unsupported(
      "SC1090",
      expr,
      "tagged templates with this tag form (top-level functions and dynamic values tag; call the function directly otherwise)",
    );
  }
