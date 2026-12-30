/* Object.prototype methods on typed receivers: toString, and the
 * primitive-prototype calls. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, STRING, isUnitType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { lowerNumberToStringRadix } from "../stdlib-members/numbers.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { droppableStatic } from "../exprs/operands.js";
import { undefRecvGuard } from "../exprs/undef-guards.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { inPlaceOf } from "../exprs/carried-tests.js";

/** Radix-free `.toString()` on a PRIMITIVE receiver: numbers take the
   * STATIC JS-exact number formatter — the same `toString` node templates
   * and String(n) lower to (Number::toString with radix 10 IS that
   * conversion, per spec) — booleans the "true"/"false" texts, and strings
   * the identity read (String.prototype.toString returns `this`). The
   * explicit-radix number form keeps its island lowering (ISLAND_SURFACE);
   * null for other receivers, argument shapes, or non-lib members (a
   * user's own `.toString` takes the ordinary paths). */
  export function lowerNumberToStringCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(call, access)) return null;
    if (access.name.text !== "toString" || call.arguments.length !== 0) return null;
    const recvKind = L.mapTypeOf(L.typeOf(access.expression))?.kind;
    if (recvKind !== "f64" && recvKind !== "bool" && recvKind !== "string") return null;
    if (!L.isStdlibMember(access)) return null;
    const operand = undefRecvGuard(L, L.lowerExpr(access.expression), "toString", locOf(call));
    if (operand.type.kind === "string") return operand; // identity, receiver evaluated
    if (operand.type.kind !== "f64" && operand.type.kind !== "bool") return null;
    return { kind: "toString", operand, type: STRING, loc: locOf(call) };
  }

/** Radix-free `.toString()` on a UNION receiver whose every arm has one
   * (string identity, JS-exact number/bool texts, and the Buffer arm's
   * utf8 decode — Node's default encoding): the per-union ToString
   * helper dispatches on the tag, so `chunk.toString()` over the ngrok
   * `Buffer | string` listener param needs no narrowing. Unit-armed
   * unions stay out — `(undefined).toString()` THROWS in JS, and
   * claiming it here would silently print "undefined" instead. Null for
   * other receivers/arms (the narrow-first fences stay). */
  export function lowerUnionToStringCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "toString" || call.arguments.length !== 0) return null;
    const recvT = L.mapTypeOf(L.typeOf(access.expression));
    if (recvT?.kind !== "union") return null;
    if (!L.isStdlibMember(access)) return null;
    const def = L.unions.get(recvT.unionId);
    const stringable = def?.arms.every(
      (a) =>
        a.kind === "string" || a.kind === "f64" || a.kind === "bool" ||
        (a.kind === "bytes" && a.elem === "u8"),
    );
    if (!stringable) return null;
    // Unit U (SEMANTICS.md S119): a union holding undefined throws Node's
    // TypeError reading the member.
    const operand = undefRecvGuard(L, L.lowerExpr(access.expression), "toString", locOf(call));
    if (operand.type.kind !== "union") return null;
    return { kind: "toString", operand, type: STRING, loc: locOf(call) };
  }

/** `x.toString()` resolving to Object.prototype.toString (stdlib
   * provenance, zero arguments) on a RECORD or program-class receiver:
   * the spec's default answer is the constant "[object Object]". Records
   * carry no method storage at all, and a class receiver folds only when
   * neither its chain nor ANY subclass declares toString (dynamic
   * dispatch could reach an override otherwise — and a resolved override
   * is the USER's symbol, which never lands here). Pure receivers elide
   * evaluation; effectful ones evaluate through an interned identity
   * helper so the receiver's effects keep their place. */
  export function lowerDefaultToStringCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "toString" || call.arguments.length !== 0) return null;
    if (!L.isStdlibMember(access)) return null;
    const recvT = L.mapTypeOf(L.typeOf(access.expression));
    if (!recvT) return null;
    if (recvT.kind === "object") {
      const info = L.classes.get(recvT.className);
      // Runtime-provided classes (Error, EventEmitter, streams) have real
      // toString stories of their own — only source-declared classes fold.
      if (!info || !info.decl) return null;
      if (L.findMethodOn(info, "toString") !== null) return null;
      if (L.overrideBelow(info, "toString")) return null;
      if (findGenericMethodOn(L, info, "toString") !== null) return null;
    } else if (recvT.kind !== "record") {
      return null;
    }
    const loc = locOf(call);
    const constant: IrExpr = { kind: "strLit", value: "[object Object]", type: STRING, loc };
    // `(<A>{}).toString()` — assertion-wrapped literals and plain reads
    // have nothing to evaluate; pureObjectToStringReceiver widens
    // pureReceiverNode with the empty object literal.
    const lowered = L.lowerExpr(access.expression);
    const mayUndef = mayHoldSlotUndef(lowered);
    if (pureObjectToStringReceiver(access.expression) && !mayUndef) return constant;
    const recv = undefRecvGuard(L, lowered, "toString", loc);
    const key = `objToStr:${typeKey(recv.type)}`;
    let helper = L.widthHelpers.get(key);
    if (!helper) {
      helper = `%obj.tostr.${L.widthHelpers.size}`;
      L.widthHelpers.set(key, helper);
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "o.0", name: "o", type: recv.type }],
        returnType: STRING,
        locals: [{ id: "o.0", name: "o", type: recv.type, mutable: false }],
        body: [{ kind: "return", value: { ...constant }, loc }],
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [recv], type: STRING, loc };
  }

/** pureReceiverNode plus the empty object literal — the default-toString
   * fold's receiver test (an empty literal allocates and nothing more,
   * which the discard cannot observe). */
  function pureObjectToStringReceiver(node: ts.Expression): boolean {
    let e = node;
    while (
      ts.isParenthesizedExpression(e) || ts.isAsExpression(e) ||
      ts.isNonNullExpression(e) || ts.isTypeAssertion(e)
    ) {
      e = e.expression;
    }
    if (ts.isObjectLiteralExpression(e) && e.properties.length === 0) return true;
    return pureReceiverNode(e);
  }

/** Side-effect-free receiver test for the CONSTANT primitive-prototype
   * answers (hasOwnProperty below): the constant elides the receiver's
   * evaluation, which is only honest when evaluating it could do nothing —
   * identifiers, literals, and parens over those. */
  function pureReceiverNode(node: ts.Expression): boolean {
    let e = node;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) {
      e = e.expression;
    }
    return (
      ts.isIdentifier(e) ||
      ts.isStringLiteralLike(e) ||
      ts.isNumericLiteral(e) ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.ThisKeyword
    );
  }

/** The remaining PRIMITIVE prototype surface with a static story, in both
   * member spellings (`x.hasOwnProperty(...)` and `x['hasOwnProperty'](...)`
   * — JS resolves the two identically, so the element spelling routes here
   * from lowerCall's element-access hook):
   *   - `n.toExponential()` and both `n.toFixed()` forms — the static
   *     runtime formatters (num.toExponential's shortest-mantissa form,
   *     num.toFixed0's ties-up integer fast path, and num.toFixed's exact
   *     binary-value rounding for an explicit fractionDigits).
   *   - `hasOwnProperty(lit)` on number/boolean receivers — the boxes own
   *     NOTHING, so any key answers false (a compile-time constant; the
   *     receiver must be effect-free since the constant elides it).
   *   - `hasOwnProperty(lit)` on string receivers — "length" is true,
   *     a canonical array index answers `index < s.length` (indices ARE
   *     own properties of the box, per spec), every other literal false.
   *   - the element-access spellings of `toString()` (the primitive
   *     lowering above) and `charAt(i)` — the two the element hook needs
   *     beyond this file's own claims.
   * Null elsewhere: non-literal keys, other members, other receivers. */
  export function lowerPrimitiveProtoCall(L: Lowerer, call: ts.CallExpression,
    recv: ts.Expression, name: string, memberSym: ts.Symbol | undefined,): IrExpr | null {
    if (call.questionDotToken) return null;
    if (!L.isStdlibSymbol(memberSym)) return null;
    const recvKind = L.mapTypeOf(L.typeOf(recv))?.kind;
    if (recvKind !== "f64" && recvKind !== "bool" && recvKind !== "string") return null;
    const loc = locOf(call);
    if (name === "toString" && call.arguments.length === 0) {
      const operand = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
      if (operand.type.kind === "string") return operand; // identity
      if (operand.type.kind !== "f64" && operand.type.kind !== "bool") return null;
      return { kind: "toString", operand, type: STRING, loc };
    }
    // `n.toString(radix)` — Step 2B (stdlib-members/numbers.ts).
    if (name === "toString" && recvKind === "f64" && call.arguments.length === 1 &&
        !ts.isSpreadElement(call.arguments[0]!)) {
      const operand = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
      if (operand.type.kind !== "f64") return null;
      return lowerNumberToStringRadix(L, operand, call.arguments[0]!, loc);
    }
    if ((name === "toExponential" || name === "toFixed") && recvKind === "f64" &&
        call.arguments.length === 0) {
      const operand = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
      if (operand.type.kind !== "f64") return null;
      const fn = name === "toExponential" ? "num.toExponential" : "num.toFixed0";
      return { kind: "libCall", fn, args: [operand], type: STRING, loc };
    }
    if (name === "toFixed" && recvKind === "f64" && call.arguments.length === 1) {
      const operand = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
      let digits = L.lowerExpr(call.arguments[0]!);
      // The optional parameter also admits undefined. Exact unit values
      // become the default 0 after preserving any evaluation effects; an
      // optional number selects 0 at runtime through the same narrowed
      // nullish IR used by `digits ?? 0`.
      const zero: IrExpr = { kind: "numLit", value: 0, type: F64, loc: digits.loc };
      const defaultUnitDigits = (value: IrExpr): IrExpr =>
        droppableStatic(value)
          ? inPlaceOf(value, zero)
          : {
              kind: "seqExpr",
              stmts: [{ kind: "exprStmt", expr: value, loc: value.loc }],
              result: zero,
              type: F64,
              loc: value.loc,
            };
      if (digits.type.kind === "undefinedT" || digits.type.kind === "void") {
        digits = defaultUnitDigits(digits);
      } else if (digits.type.kind === "union") {
        const def = L.unions.get(digits.type.unionId);
        if (def?.arms.every(isUnitType)) {
          digits = defaultUnitDigits(digits);
        } else if (
          def?.arms.length === 2 &&
          def.arms.some((arm) => arm.kind === "f64") &&
          def.arms.some((arm) => arm.kind === "undefinedT")
        ) {
          digits = { kind: "nullish", left: digits, right: zero, type: F64, loc: digits.loc };
        }
      }
      if (operand.type.kind !== "f64" || digits.type.kind !== "f64") return null;
      return { kind: "libCall", fn: "num.toFixed", args: [operand, digits], type: STRING, loc };
    }
    // Number.prototype.toLocaleString("en-US") — the spec makes it
    // NumberFormat(locale).format(this), so the en-US embedded formatter
    // answers exactly. The unlowered forms fence by NAME: no locale (the
    // host environment's default, which a compiled binary cannot carry),
    // other locales (ICU data the binary does not embed), options bags.
    if (name === "toLocaleString" && recvKind === "f64") {
      if (call.arguments.length === 0) {
        L.noLowering(
          "Number.prototype.toLocaleString without a locale",
          call,
          "the default locale is the host environment's, which a compiled binary cannot carry — " +
            'pass it explicitly: x.toLocaleString("en-US")',
        );
      }
      if (call.arguments.length > 1) {
        L.noLowering(
          "Number.prototype.toLocaleString with an options bag",
          call,
          "the embedded data covers DEFAULT options only (decimal notation, up to 3 fraction " +
            'digits, grouping) — x.toLocaleString("en-US")',
        );
      }
      const locNode = call.arguments[0]!;
      if (ts.isSpreadElement(locNode) || !ts.isStringLiteralLike(locNode) || locNode.text !== "en-US") {
        L.noLowering(
          !ts.isSpreadElement(locNode) && ts.isStringLiteralLike(locNode)
            ? `Number.prototype.toLocaleString at locale "${locNode.text}"`
            : "Number.prototype.toLocaleString with a non-literal locale",
          locNode,
          '"en-US" (Node\'s default-build locale) is the one locale whose data the runtime embeds — ' +
            "everything else is ICU data the binary does not carry",
        );
      }
      const operand = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
      if (operand.type.kind !== "f64") return null;
      return { kind: "libCall", fn: "intl.numFormatEnUs", args: [operand], type: STRING, loc };
    }
    if (name === "charAt" && recvKind === "string" && call.arguments.length === 1 &&
        !ts.isSpreadElement(call.arguments[0]!)) {
      const receiver = L.lowerExpr(recv);
      if (receiver.type.kind !== "string") return null;
      const idx = L.lowerExprExpecting(call.arguments[0]!, F64);
      return { kind: "strIntrinsic", method: "charAt", receiver, args: [idx], type: STRING, loc };
    }
    if (name !== "hasOwnProperty" || call.arguments.length !== 1) return null;
    const argNode = call.arguments[0]!;
    if (!ts.isStringLiteralLike(argNode)) return null;
    const key = argNode.text;
    // Unit U (SEMANTICS.md S119): a primitive slot holding undefined has no
    // members: Node's TypeError, ahead of the statically decided answer.
    const probed = pureReceiverNode(recv) ? L.lowerExpr(recv) : null;
    const checked = probed !== null ? undefRecvGuard(L, probed, name, loc) : null;
    const done = (answer: IrExpr): IrExpr =>
      checked === probed ? answer : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: checked!, loc }], result: answer, type: BOOL, loc };
    if (recvKind === "string") {
      if (/^(0|[1-9][0-9]*)$/.test(key) && Number(key) <= 2 ** 32 - 2) {
        // A canonical array index: an own property exactly when it is in
        // range — `index < s.length` (UTF-16 units, the box's indices).
        const receiver = undefRecvGuard(L, L.lowerExpr(recv), name, loc);
        if (receiver.type.kind !== "string") return null;
        const len: IrExpr = { kind: "strIntrinsic", method: "length", receiver, args: [], type: F64, loc };
        return { kind: "bin", op: "<", left: { kind: "numLit", value: Number(key), type: F64, loc }, right: len, type: BOOL, loc };
      }
      if (!pureReceiverNode(recv)) return null; // the constant elides the receiver
      return done({ kind: "boolLit", value: key === "length", type: BOOL, loc });
    }
    // Number/Boolean boxes own nothing: false for every key.
    if (!pureReceiverNode(recv)) return null;
    return done({ kind: "boolLit", value: false, type: BOOL, loc });
  }
