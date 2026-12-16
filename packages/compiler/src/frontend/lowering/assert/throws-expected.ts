/* The expected argument of assert.throws / rejects / doesNotReject:
 * its classification (message, class, regex, object shape, error
 * value) and the arguments each form passes to the interned helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { own } from "../own.js";
import { BOOL, DYN, IrExpr, RUNTIME_ERROR_CLASSES, SrcLoc, typeEquals } from "../../../ir/nodes.js";
import { lowerMessageArg } from "./common.js";

/* ── assert.throws / assert.rejects / assert.doesNotReject ─────────────── */

/** One key of an expected-error OBJECT shape (Node's expectedException
 * over the static error surface): ids follow the C runtime's slot order
 * (0 code, 1 message, 2 name); the value is the lowered string or regex
 * expression, kept in the literal's own property order so argument
 * evaluation stays source-ordered. enameBake is the compile-time
 * "/source/flags" rendering of a regex-LITERAL name value — the
 * missing-exception ` (${expected.name})` detail needs the name's
 * rendering, not a match. */
interface ThrowsShapeKey {
  id: number;
  kind: "str" | "re";
  value: IrExpr;
  enameBake: string | null;
  // INC-24 P6: was THIS key's value spelled as a regex literal directly
  // at the call site? The generated helper is DEDUPED/SHARED across
  // every call site with the same (id, kind, enameBake) signature — its
  // own body sees `value` only as a wrapper PARAMETER ref, never as the
  // original expression, so this can't be recovered inside the helper
  // the way assert.match's own (non-wrapper-mediated) literal check can.
  // Threaded through as an EXTRA runtime argument instead (see
  // expectedArgs/shapeSlotStmts below), exactly like msg/hasMsg already
  // are. Only meaningful for kind "re".
  isLiteral: boolean;
}

/** The classified expected argument of throws/rejects/doesNotReject.
 * "message" is Node's string form (the value IS the assertion message);
 * the rest select a synthesized catch body in the interned helper. */
export type ThrowsExpected =
  | { form: "bare" }
  | { form: "message"; msg: IrExpr; hasMsg: IrExpr }
  | { form: "class"; className: string; displayName: string }
  // isLiteral: same rationale as ThrowsShapeKey's own field above — the
  // helper is deduped/shared, so this must be threaded as an extra
  // runtime argument, not recovered from `value`'s own IrExpr kind
  // inside the (possibly-shared) helper body.
  | { form: "regex"; value: IrExpr; isLiteral: boolean }
  | { form: "shape"; keys: ThrowsShapeKey[] }
  // An error-INSTANCE expected (Node compares name, message, and the
  // expected's own enumerable keys with isDeepStrictEqual): the value
  // crosses as a dyn error and the runtime runs the per-key walk
  // (assert.expectsErrDyn). Carried as DYN — a checked-dynamic value
  // passes through, a static %Error boxes (the identity-cached crossing).
  | { form: "errValue"; value: IrExpr };

const SHAPE_KEY_IDS: Record<string, number | undefined> = { code: 0, message: 1, name: 2 };

/** inspect renders regex flags in GETTER order (dgimsuvy), not source
 * order — the same reordering the regex flags getter applies. */
function regexFlagsGetterOrder(flags: string): string {
  return [..."dgimsuvy"].filter((f) => flags.includes(f)).join("");
}

/** Strip what does not change which value an expression is: parentheses,
 * `as` and `<T>` assertions, `satisfies`, and a non-null `!`. */
function skipValueWrappers(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isTypeAssertion(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e)
  ) {
    e = e.expression;
  }
  return e;
}

/** The flags of a regex VALUE the frontend can see statically: an
 * identifier bound by a `const` declaration whose initializer is a regex
 * literal (through parentheses, type assertions, `satisfies` and `!`, and
 * through an import's alias). null when the value is anything else — a parameter, a
 * property, a `let`, a computed value — whose flags only the run time
 * knows. A const binding always holds the object its literal made, and a
 * regex's flags never change, so the answer is exact. */
function staticRegexFlagsOf(L: Lowerer, node: ts.Expression): string | null {
  const e = skipValueWrappers(node);
  if (!ts.isIdentifier(e)) return null;
  let sym = L.resolveValueSymbol(e);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (!decl || !ts.isVariableDeclaration(decl)) return null;
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return null;
  const init = decl.initializer === undefined ? undefined : skipValueWrappers(decl.initializer);
  if (init === undefined || !ts.isRegularExpressionLiteral(init)) return null;
  return init.text.slice(init.text.lastIndexOf("/") + 1);
}

/** A shape key's regex VALUE that is statically global or sticky refuses
 * the build (SEMANTICS.md S003's regex amendment): on a failed comparison
 * Node runs a shape key's regex a second time, moving its lastIndex again,
 * which one verdict cannot reproduce. A value whose flags only the run
 * time knows is fenced there instead (the wasm assembler's
 * assert.shapeRe, a named S122 fence). */
function refuseStatefulShapeRegex(L: Lowerer, surface: string, valueNode: ts.Expression): void {
  const flags = staticRegexFlagsOf(L, valueNode);
  if (flags === null || !/[gy]/.test(flags)) return;
  L.unsupported(
    "SC1090",
    valueNode,
    `${surface} with a shape key holding a global or sticky regex value`,
    "Node runs a shape key's regex a second time when it reports a failed comparison, moving its lastIndex again " +
      "(SEMANTICS.md S003) — spell the regex as a literal in the expected object, or drop its g/y flag",
  );
}

/** Classify the expected argument: string → message, regex value → the
 * regex test over String(error), an error-class identifier → instanceof,
 * an object LITERAL over name/message/code (string or regex values) →
 * the per-key shape comparison. Anything else fences honestly. */
function classifyThrowsExpected(
  L: Lowerer,
  surface: string,
  node: ts.Expression,
  loc: SrcLoc,
): ThrowsExpected {
  const expectedT = L.mapTypeOf(L.typeOf(node));
  if (expectedT?.kind === "string") {
    const m = lowerMessageArg(L, node, loc);
    return { form: "message", msg: m.msg, hasMsg: m.hasMsg };
  }
  if (expectedT?.kind === "regex") {
    return { form: "regex", value: L.lowerExpr(node), isLiteral: ts.isRegularExpressionLiteral(node) };
  }
  const sym = ts.isIdentifier(node) ? L.resolveValueSymbol(node) : null;
  const info = (sym && L.builtinErrorInfoOf(sym)) ?? (sym && L.classBySymbol.get(sym)) ?? null;
  // A rebindable decorated name: the runtime expectation is the decoration
  // result's interval, not the declaration's — no static class check.
  if (info?.classDecorators?.valueGlobalId !== undefined) {
    L.unsupported(
      "SC1090",
      node,
      "assert.throws/rejects against a decorated class whose decorators may replace it",
    );
  }
  if (info && L.inHierarchy(info)) {
    const rec = RUNTIME_ERROR_CLASSES.get(info.def.name);
    return {
      form: "class",
      className: info.def.name,
      displayName: rec ? rec.lib : info.def.name.replace(/^%/, ""),
    };
  }
  let obj: ts.Expression = node;
  while (ts.isParenthesizedExpression(obj)) obj = obj.expression;
  if (ts.isObjectLiteralExpression(obj)) {
    if (obj.properties.length === 0) {
      L.noLowering(
        `${surface} with an empty expected object`,
        obj,
        "Node rejects this (the error 'may not be an empty object') — name at least one of name/message/code",
      );
    }
    // Duplicate keys keep the LAST value (JS object-literal semantics);
    // property order is preserved for argument evaluation.
    const byId = new Map<number, ThrowsShapeKey>();
    for (const prop of obj.properties) {
      const named =
        ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop) ? prop : null;
      if (!named || !(ts.isIdentifier(named.name) || ts.isStringLiteral(named.name))) {
        L.noLowering(
          `${surface} with this expected-object property form`,
          prop,
          "plain `key: value` properties are the lowered form",
        );
      }
      const keyName = named.name.text;
      const id = own(SHAPE_KEY_IDS, keyName);
      if (id === undefined) {
        L.noLowering(
          `${surface} comparing the '${keyName}' property of the thrown error`,
          prop,
          "the static error surface carries name, message, and code — compare other properties in a catch block",
        );
      }
      const valueNode = ts.isPropertyAssignment(named) ? named.initializer : named.name;
      const value = L.lowerExpr(valueNode);
      if (value.type.kind === "string") {
        byId.set(id, { id, kind: "str", value, enameBake: null, isLiteral: false });
      } else if (value.type.kind === "regex") {
        const isLit = ts.isRegularExpressionLiteral(valueNode);
        // doesNotReject refuses every shape form itself (lowerAssertRejects),
        // with Node's own reason, which this must not pre-empt.
        if (!isLit && surface !== "assert.doesNotReject") refuseStatefulShapeRegex(L, surface, valueNode);
        let bake: string | null = null;
        if (isLit) {
          const text = valueNode.text;
          const cut = text.lastIndexOf("/");
          bake = `/${text.slice(1, cut)}/${regexFlagsGetterOrder(text.slice(cut + 1))}`;
        }
        byId.set(id, { id, kind: "re", value, enameBake: bake, isLiteral: isLit });
      } else {
        L.noLowering(
          `${surface} expected-object values of type '${L.fmt(value.type)}'`,
          valueNode,
          "string and regular-expression values are the lowered comparisons",
        );
      }
    }
    return { form: "shape", keys: [...byId.values()] };
  }
  // An error INSTANCE (`assert.rejects(p, expectedError)` — the
  // tracingChannel suite's shape): the value crosses as a dyn error and
  // the runtime compares per Node's expectsError key walk. A
  // checked-dynamic expected rides directly; a static %Error boxes.
  if (expectedT?.kind === "dyn") {
    const value = L.lowerExpr(node);
    if (value.type.kind === "dyn") return { form: "errValue", value };
  }
  if (expectedT?.kind === "object" && expectedT.className === "%Error") {
    const value = L.lowerExpr(node);
    if (value.type.kind === "object") {
      return { form: "errValue", value: { kind: "dynFrom", value, type: DYN, loc } };
    }
  }
  // A plain expected object held in a VARIABLE (`const oor = { code: ... };
  // assert.throws(fn, oor)` — the suite's shared expectation records): the
  // same runtime key walk as an error instance — Node's expectsError reads
  // the expected's own keys only, so a convertible record crosses as its
  // dyn object. Records carrying regex members are not convertible and
  // keep the fence (the runtime walk would deep-compare, not test).
  if (expectedT?.kind === "record" && L.dynConvertible(expectedT)) {
    const value = L.lowerExpr(node);
    // JS-lane locals holding object literals lower to dyn already; a
    // typed record crosses through dynFrom.
    if (value.type.kind === "dyn") return { form: "errValue", value };
    if (typeEquals(value.type, expectedT)) {
      return { form: "errValue", value: { kind: "dynFrom", value, type: DYN, loc } };
    }
  }
  L.noLowering(
    `${surface} with this expected-error shape`,
    node,
    "an error CLASS (Error/TypeError/... or a class extending them), an error instance, a message string, " +
      "a regular expression, or an object literal over name/message/code are the lowered forms",
  );
}

/** The shared expected/message argument split (arguments 2 and 3): a
 * string expected IS the message and excludes a third argument (Node
 * throws ERR_INVALID_ARG_TYPE there). */
export function throwsArguments(
  L: Lowerer,
  surface: string,
  expr: ts.CallExpression,
  loc: SrcLoc,
): { expected: ThrowsExpected; msg: IrExpr; hasMsg: IrExpr } {
  const expectedNode = expr.arguments[1];
  // A literal `undefined` expected counts as omitted (Node reads the
  // message from the THIRD argument in that spelling).
  const expected: ThrowsExpected =
    expectedNode && !(ts.isIdentifier(expectedNode) && expectedNode.text === "undefined")
      ? classifyThrowsExpected(L, surface, expectedNode, loc)
      : { form: "bare" };
  if (expected.form === "message") {
    if (expr.arguments.length === 3) {
      L.noLowering(
        `${surface} with a string expected argument AND a message`,
        expr.arguments[2]!,
        "Node rejects this form (the string IS the message) — use an expected shape second",
      );
    }
    return { expected, msg: expected.msg, hasMsg: expected.hasMsg };
  }
  const { msg, hasMsg } = lowerMessageArg(L, expr.arguments[2], loc);
  return { expected, msg, hasMsg };
}

/** The extra call-site arguments a form carries into its helper, in the
 * helper's own parameter order. A "re" value additionally carries an
 * isLiteral flag right after its own value (INC-24 P6 — see
 * ThrowsShapeKey/ThrowsExpected's own comments on why this can't be
 * recovered inside the, possibly call-site-shared, helper body). */
export function expectedArgs(expected: ThrowsExpected, loc: SrcLoc): IrExpr[] {
  const flag = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  if (expected.form === "regex") return [expected.value, flag(expected.isLiteral)];
  if (expected.form === "shape") {
    const out: IrExpr[] = [];
    for (const k of expected.keys) {
      out.push(k.value);
      if (k.kind === "re") out.push(flag(k.isLiteral));
    }
    return out;
  }
  if (expected.form === "errValue") return [expected.value];
  return [];
}
