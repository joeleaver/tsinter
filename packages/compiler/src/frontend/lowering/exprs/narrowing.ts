/* Narrowed reads (maybeNarrow) and the asserted-receiver guards a
 * narrowing or a cast owes. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, IrType, STRING, SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { checkedBridge } from "../narrowing-checked.js";
import { soleAncestorArm } from "../lower-class-unions.js";
import { asDynOperand } from "./unary.js";

const EQUALITY = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** Does the use of `node` take the union `u` itself: an operand of `===`,
 * `!==`, `==` or `!=` (identity, whatever the arm), or a value whose
 * contextual type is that union (`const t: A | R = v`, an argument or a
 * return of that type)? */
function takesUnion(L: Lowerer, node: ts.Node, u: IrType): boolean {
  let outer: ts.Node = node;
  while (outer.parent.kind === ts.SyntaxKind.ParenthesizedExpression) outer = outer.parent;
  const p = outer.parent;
  if (ts.isBinaryExpression(p) && EQUALITY.has(p.operatorToken.kind)) return true;
  const ct = L.checker.getContextualType(node as ts.Expression);
  const mapped = ct === undefined ? null : L.mapTypeOf(ct);
  return mapped !== null && typeEquals(mapped, u);
}

/** Checker-driven union narrowing. tsc's control-flow analysis narrows a
   * union-typed reference at use sites (`if (r.kind === "ok") { ...r... }`
   * types `r` as the ok-arm inside the branch); the IR value is still the
   * tagged union, so the read is bridged with a `unionNarrow` extracting
   * the arm's payload. The extraction is tag-UNCHECKED at runtime —
   * soundness rests entirely on tsc having proven the tag (the project's
   * trust-the-checker thesis; see docs/ir.md). A checker type that maps to
   * the same union (unnarrowed use), to a SUB-union (partial narrowing —
   * unrepresentable without a re-tag), or to nothing (`never` in an
   * exhaustive default) leaves the expression union-typed. */
  export function maybeNarrow(L: Lowerer, expr: IrExpr, node: ts.Node): IrExpr {
    // A checked read every arm of which answers its member (unit N2,
    // narrowing-checked.ts perArmMember): the union, as declared.
    if (L.narrowingAssert?.isRaw(node) === true) return expr;
    // A dyn read tsc narrowed to a SCALAR (a typeof test proved the kind):
    // bridge with a VALIDATED extraction — dynCheck, the checked-cast
    // machinery — rather than a trusted one. After the guard the check
    // never fires; a read smuggled past it throws a catchable TypeError
    // instead of misreading the payload (the dyn boundary's usual stance).
    // Object/array narrowings stay dyn-typed and keep their fences.
    if (expr.type.kind === "dyn") {
      const narrowed = L.mapTypeOf(L.typeOf(node));
      if (
        narrowed &&
        (narrowed.kind === "f64" || narrowed.kind === "bool" || narrowed.kind === "string")
      ) {
        L.narrowingAssert?.noteValidated(node);
        return { kind: "dynCheck", value: expr, type: narrowed, loc: expr.loc };
      }
      // An `instanceof Uint8Array` narrow: the checked-dynamic tree's bytes kind, extracted
      // with the same validated copy the checked cast uses (a Buffer that
      // crossed in rides the kind too — it IS a Uint8Array in Node).
      if (narrowed?.kind === "bytes" && narrowed.elem === "u8") {
        L.narrowingAssert?.noteValidated(node);
        return { kind: "dynCheck", value: expr, type: narrowed, loc: expr.loc };
      }
      // An `instanceof Error` narrow: the checked-dynamic tree's error encoding rebuilds a
      // fresh %Error (name/message/code from the marker object — a COPY,
      // the unknown boundary's stance; SEMANTICS.md 67), validated like
      // every dyn extraction.
      if (narrowed?.kind === "object" && narrowed.className === "%Error") {
        L.narrowingAssert?.noteValidated(node);
        return { kind: "dynCheck", value: expr, type: narrowed, loc: expr.loc };
      }
      return expr;
    }
    // One world (U1a): an island value narrowed by `instanceof Error` takes
    // the checked-dynamic arm's validated %Error extraction above (the
    // same \$dyn value; SEMANTICS.md 67's rebuild).
    if (expr.type.kind === "jsval" && L.sharedDynamic) {
      const narrowed = L.mapTypeOf(L.typeOf(node));
      if (narrowed?.kind === "object" && narrowed.className === "%Error") {
        L.narrowingAssert?.noteValidated(node);
        return { kind: "dynCheck", value: asDynOperand(expr), type: narrowed, loc: expr.loc };
      }
      return expr;
    }
    // instanceof narrowing for classes: tsc types this USE as a subclass of
    // the IR value's class (only a dynamic instanceof test narrows a class
    // type), so the read bridges with an unchecked static downcast — the
    // same trust-the-checker contract as the union bridge below.
    if (expr.type.kind === "object") {
      const narrowed = L.mapTypeOf(L.typeOf(node));
      if (
        narrowed?.kind === "object" &&
        narrowed.className !== expr.type.className &&
        L.isSubclassOf(narrowed.className, expr.type.className)
      ) {
        // Checked (S122) in a program that answers class questions of more
        // than class instances (LowererMode.subclassChecks).
        return checkFresh(L, node, { kind: "downcast", value: expr, type: narrowed, ...(L.subclassChecks ? { classUnion: true } : {}), loc: expr.loc });
      }
      return expr;
    }
    if (expr.type.kind !== "union") return expr;
    // A JavaScript `let` widened to its assigned union (jsLetAssignedUnion):
    // the checker's type is the binding's declared class, not a control-flow
    // proof, so a read keeps the union; a member read or call through it
    // takes Node's TypeError on the unit arms.
    if (expr.kind === "varRef" && L.jsWidenedLets.has(expr.localId)) {
      const p = node.parent;
      const narrowedT = L.mapTypeOf(L.typeOf(node));
      if (p !== undefined && ts.isPropertyAccessExpression(p) && p.expression === node && p.questionDotToken === undefined && narrowedT?.kind === "object") {
        const tag = L.armTag(expr.type.unionId, narrowedT);
        if (tag >= 0) return { kind: "unionNarrow", unionId: expr.type.unionId, tag, value: assertedRecvGuardFor(L, expr, p.name.text, expr.loc), type: narrowedT, loc: expr.loc };
      }
      return expr;
    }
    const narrowed = L.mapTypeOf(L.typeOf(node));
    // `Array.isArray(u)` on a `string | readonly string[]` union: the lib
    // predicate narrows the READONLY arm to `any[]` (tsc's readonly-array
    // quirk), which maps to the island's array-of-handles (or nothing) —
    // but the tag test proved the union's one array arm, so the bridge is
    // the same trusted unionNarrow the mapped case below builds (the
    // certs configuredTlds shape).
    if (!narrowed || (narrowed.kind === "array" && narrowed.elem.kind === "jsval")) {
      const t = L.typeOf(node);
      const anyElem =
        L.checker.isArrayType(t) &&
        ((L.checker.getTypeArguments(t as ts.TypeReference)[0]?.flags ?? 0) &
          (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
      if (anyElem) {
        const def = L.unions.get(expr.type.unionId);
        const arrayTags = def ? def.arms.flatMap((a, i) => (a.kind === "array" ? [i] : [])) : [];
        if (arrayTags.length === 1) {
          const arm = def!.arms[arrayTags[0]!]!;
          return checkFresh(L, node, { kind: "unionNarrow", unionId: expr.type.unionId, tag: arrayTags[0]!, value: expr, type: arm, loc: expr.loc });
        }
      }
    }
    // A checker type narrowed to a UNIT arm (the `=== undefined` branch)
    // also stays union-typed: a unit arm has no payload to extract, and
    // nothing useful reads such a value anyway. (Standalone undefined maps
    // to void and standalone null to nothing, so the isUnitType guard is
    // defensive.)
    if (!narrowed || narrowed.kind === "union" || narrowed.kind === "void" || isUnitType(narrowed)) {
      return expr;
    }
    const tag = L.armTag(expr.type.unionId, narrowed);
    if (tag < 0) {
      // `x: Base | { … }` past `x instanceof Derived`: the one class arm's
      // payload, then the class narrowing above, both checked (S122): a
      // write the checker did not track, or a type guard that lies, may
      // have put another arm's value or another class's instance there. A
      // use that takes the union itself (its contextual type is that union)
      // reads it unnarrowed, as before: Node hands on the value whatever it
      // is. (A union of two or more classes narrows where it is used:
      // lower-class-unions.ts.)
      const arm = narrowed.kind === "object" ? soleAncestorArm(L, expr.type.unionId, narrowed.className) : null;
      if (arm === null || takesUnion(L, node, expr.type)) return expr;
      L.answeredClassQuestion = true;
      const payload = checkFresh(L, node, { kind: "unionNarrow", unionId: expr.type.unionId, tag: arm.tag, value: expr, type: arm.type, classUnion: true, loc: expr.loc });
      return checkFresh(L, node, { kind: "downcast", value: payload, type: narrowed, classUnion: true, loc: expr.loc });
    }
    return checkFresh(L, node, {
      kind: "unionNarrow",
      unionId: expr.type.unionId,
      tag,
      value: expr,
      type: narrowed,
      loc: expr.loc,
    });
  }

/** Narrowing assert mode (narrowing-assert.ts): the bridge, marked for a
 * run-time check when the analysis proves its read fresh, and the checked
 * residual (unit N2, narrowing-checked.ts) where it does not; off, as
 * built. */
function checkFresh(L: Lowerer, node: ts.Node, e: Extract<IrExpr, { kind: "downcast" | "unionNarrow" }>): IrExpr {
  const na = L.narrowingAssert;
  if (na === null) return e;
  return na.isChecked(node) ? checkedBridge(L, na, node, e) : na.mark(node, e);
}

/** GH #86 re-review (SEMANTICS.md S119): `e!.m`, `e![0]`, `(e as T).m` on a
 * union holding undefined or null. The assertion lets the value through,
 * as in Node, and the member read is what throws — `Cannot read properties
 * of null (reading 'm')` with the value's own name. A plain slot has no
 * null to carry past the assertion, and a record field read has no
 * catchable path, so the check runs on the union, before the narrowing. */
export function assertedRecvGuard(L: Lowerer, node: ts.Expression, inner: IrExpr, loc: SrcLoc): IrExpr {
  if (inner.type.kind !== "union") return inner;
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n.parent) || ts.isNonNullExpression(n.parent)) n = n.parent;
  const p = n.parent;
  // A write target (`e!.k = v`): the write itself throws `Cannot set
  // properties of undefined (setting 'k')`, after `v` evaluates.
  if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n && ts.isBinaryExpression(p.parent) && p.parent.left === p && p.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) return inner;
  let member: string | null = null;
  if (ts.isPropertyAccessExpression(p) && p.expression === n && p.questionDotToken === undefined) member = p.name.text;
  else if (ts.isElementAccessExpression(p) && p.expression === n && p.questionDotToken === undefined) {
    const a = p.argumentExpression;
    if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a) || ts.isNumericLiteral(a)) member = a.text;
  }
  if (member === null) return inner;
  return assertedRecvGuardFor(L, inner, member, loc);
}

/** assertedRecvGuard's check for a known member name: Node's TypeError
 * when the union holds one of its unit arms, the value otherwise. */
export function assertedRecvGuardFor(L: Lowerer, inner: IrExpr, member: string, loc: SrcLoc): IrExpr {
  if (inner.type.kind !== "union") return inner;
  const unionId = inner.type.unionId;
  const arms = L.unions.get(unionId)?.arms ?? [];
  const units = arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
  if (units.length === 0) return inner;
  const t = inner.type;
  const key = `assertedrecv:${unionId}:${member}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%union.recv.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    const body: IrStmt[] = units.map((i) => ({
      kind: "if",
      cond: { kind: "unionIsTag", unionId, tag: i, negated: false, value: x, type: BOOL, loc },
      then: [
        {
          kind: "throw",
          value: {
            kind: "libCall",
            fn: "error.new",
            args: [{ kind: "strLit", value: `Cannot read properties of ${arms[i]!.kind === "undefinedT" ? "undefined" : "null"} (reading '${member}')`, type: STRING, loc }],
            type: { kind: "object", className: "%TypeError" },
            loc,
          },
          loc,
        },
      ],
      else_: null,
      loc,
    }));
    body.push({ kind: "return", value: x, loc });
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body,
      loc,
    });
  }
  return { kind: "call", callee: name, args: [inner], type: t, loc };
}

/** `inner` (a union with unit arms), or a named stop when it holds one:
 * a computed-key read through a possibly undefined or null value, whose
 * Node TypeError names the runtime key (docs/design/ts-directives.md). */
export function unitArmFence(L: Lowerer, inner: IrExpr, loc: SrcLoc): IrExpr {
  if (inner.type.kind !== "union") return inner;
  const unionId = inner.type.unionId;
  const arms = L.unions.get(unionId)?.arms ?? [];
  const units = arms.flatMap((a, i) => (isUnitType(a) ? [i] : []));
  if (units.length === 0) return inner;
  const t = inner.type;
  const key = `unitfence:${unionId}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%union.recv.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    const body: IrStmt[] = units.map((i) => {
      const what = arms[i]!.kind === "nullT" ? "null" : "undefined";
      return {
        kind: "if",
        cond: { kind: "unionIsTag", unionId, tag: i, negated: false, value: x, type: BOOL, loc },
        then: [{ kind: "runtimeFence", code: "SC1090", message: `a computed-key read through ${what} (Node throws TypeError: Cannot read properties of ${what} (reading <the key>))`, loc }],
        else_: null,
        loc,
      } as IrStmt;
    });
    body.push({ kind: "return", value: x, loc });
    L.liftedFns.push({
      name,
      params: [{ localId: "x.0", name: "x", type: t }],
      returnType: t,
      locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
      body,
      loc,
    });
  }
  return { kind: "call", callee: name, args: [inner], type: t, loc };
}
