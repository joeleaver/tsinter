/* User-code `fetch(url, init)` on the island-backed ambient global, and
 * the object literal built natively in the island (fetch's init, and
 * any lowering that knows a literal is island-bound). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, JSVAL, STRING } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { noteSpreadRead } from "../record-order/live.js";

/** USER-code `fetch(url)` / `fetch(url, init)` — the island-backed ambient
   * global (provenance, not the name: a user's own `fetch` never matches).
   * The engine's own fetch executes (the same one embedded npm code calls):
   * the url marshals in (strings; template
   * results), an init OBJECT LITERAL builds natively in the island through
   * the existing 'any'-contextual literal path (RequestInit maps to jsval,
   * so field values marshal individually and an AbortSignal handle passes
   * straight through), and the engine's promise bridges to a static
   * `promise of jsval` (jsBridgePromise) — `await fetch(...)` parks the
   * fiber like any await and resumes with the Response HANDLE. Member
   * reads/calls on the handle are engine ops; typed extraction happens at
   * the user's narrowing sites through the validated-exit machinery.
   * Without --dynamic every call site is its own SC2012. Null for
   * anything that isn't THE ambient fetch, so lowerCall keeps trying. */
  export function lowerFetchCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
    const callee = call.expression;
    if (!ts.isIdentifier(callee) || callee.text !== "fetch") return null;
    if (call.questionDotToken) return null;
    const symbol = L.resolveValueSymbol(callee);
    if (!symbol || !L.isStdlibSymbol(symbol)) return null;
    if (call.arguments.length < 1 || call.arguments.length > 2) return null;
    const loc = locOf(call);
    const fetchFn: IrExpr = { kind: "jsOp", op: "globalGet", name: "fetch", args: [], type: JSVAL, loc };
    // Init OBJECT LITERALS build natively in the island (the general
    // 'any'-contextual literal path can't claim them: the optional param's
    // contextual type is `RequestInit | undefined`, a union) — field
    // values marshal individually, so an AbortSignal HANDLE passes
    // through and dashed header keys ("content-type") are plain engine
    // property names. Non-literal inits marshal as a whole (JSON-safe
    // records; a signal field inside one fences with the boundary rule).
    const args = call.arguments.map((a, i) => {
      if (ts.isObjectLiteralExpression(a)) return lowerIslandObjectLiteral(L, a);
      const v = L.lowerExpr(a);
      // The host-fetch slice (SEMANTICS.md S098): a URL input is its href
      // — what fetch's `${input}` reads — so the module's request carries
      // the string Node's would.
      if (i === 0 && v.type.kind === "url") {
        return L.jsvalIn({ kind: "libCall", fn: "url.href", args: [v], type: STRING, loc: locOf(a) }, a);
      }
      return L.jsvalIn(v, a);
    });
    const raw: IrExpr = { kind: "jsOp", op: "callFn", args: [fetchFn, ...args], type: JSVAL, loc };
    return { kind: "jsBridgePromise", value: raw, type: { kind: "promise", inner: JSVAL }, loc };
  }

/** An object literal built NATIVELY in the island — one engine object,
   * each field marshaled individually (nested object/array literals
   * recurse, island handles pass straight through, everything else takes
   * the JSON-safe copy-marshal). The same jsOp the 'any'-contextual
   * literal path emits, callable from lowerings that KNOW the literal is
   * island-bound (fetch's init) even when the contextual type is a union
   * the generic path declines. Identifier AND string-literal keys — engine
   * property names have no identifier restriction ("content-type"). */
  export function lowerIslandObjectLiteral(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {
    const loc = locOf(expr);
    const args: IrExpr[] = [];
    // Leading spreads (`{ ...init, headers }`, the request-init idiom): each
    // source copies onto a fresh object in source order (CopyDataProperties,
    // the objSpread op) and the explicit properties merge last (JS's
    // later-wins). A spread after an explicit property keeps the fence (its
    // later-wins over that property is not this composition).
    const spreadSrcs: IrExpr[] = [];
    let sawProp = false;
    for (const prop of expr.properties) {
      if (ts.isSpreadAssignment(prop)) {
        if (sawProp) {
          L.unsupported("SC1090", prop, "an object spread after explicit properties in an island-built object literal (spreads must come first)");
        }
        const src = L.lowerExpr(prop.expression);
        noteSpreadRead(L, src.type);
        spreadSrcs.push(L.jsvalIn(src, prop.expression));
        continue;
      }
      sawProp = true;
      // A shorthand property (`{ body, headers }`): the binding's value under
      // its own name.
      if (ts.isShorthandPropertyAssignment(prop) && prop.objectAssignmentInitializer === undefined) {
        const nameLoc = locOf(prop.name);
        args.push({
          kind: "jsMarshal",
          value: { kind: "strLit", value: (prop.name as ts.Identifier).text, type: STRING, loc: nameLoc },
          type: JSVAL, loc: nameLoc,
        });
        args.push(L.jsvalIn(L.lowerShorthandValue(prop), prop.name));
        continue;
      }
      if (
        !ts.isPropertyAssignment(prop) ||
        !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
      ) {
        L.unsupported(
          "SC1090",
          prop,
          "this property form in an island-built object literal (only `name: value`, shorthand names and leading spreads are supported)",
        );
      }
      const nameLoc = locOf(prop.name);
      args.push({
        kind: "jsMarshal",
        value: { kind: "strLit", value: prop.name.text, type: STRING, loc: nameLoc },
        type: JSVAL, loc: nameLoc,
      });
      const init = prop.initializer;
      if (ts.isObjectLiteralExpression(init)) {
        args.push(lowerIslandObjectLiteral(L, init));
      } else if (ts.isArrayLiteralExpression(init) && !init.elements.some(ts.isSpreadElement)) {
        const elems = init.elements.map((el) => L.jsvalIn(L.lowerExpr(el), el));
        args.push({ kind: "jsOp", op: "arrLit", args: elems, type: JSVAL, loc: locOf(init) });
      } else {
        args.push(L.jsvalIn(L.lowerExpr(init), init));
      }
    }
    const lit: IrExpr = { kind: "jsOp", op: "objLit", args, type: JSVAL, loc };
    if (spreadSrcs.length === 0) return lit;
    let acc: IrExpr = { kind: "jsOp", op: "objLit", args: [], type: JSVAL, loc };
    for (const src of spreadSrcs) acc = { kind: "jsOp", op: "objSpread", args: [acc, src], type: JSVAL, loc };
    return args.length > 0 ? { kind: "jsOp", op: "objSpread", args: [acc, lit], type: JSVAL, loc } : acc;
  }
