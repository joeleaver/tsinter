/* typeof tests: error codes, caught values, aliases, unions and dynamic values. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, CAUGHT, DYN, IrExpr, IrType, STRING, SrcLoc, UNDEFINED_T, typeEquals } from "../../../ir/nodes.js";
import { bindingNeverReassigned } from "../calls/nullish-bindings.js";
import { implicitMonoFile } from "../calls/implicit-instances.js";
import { holdGetterRead, pureReemittable } from "./operands.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { probeLowerDyn, probeLower } from "./probes.js";
import { asDynOperand } from "./unary.js";
import { streamTextTest, unlessStreamText } from "../stream/text-buffer.js";

/** `typeof e === "lit"` / `typeof e !== "lit"` where e is a catch
   * binding: the runtime kind test over the snapshot's tag. Only the
   * primitive literals narrow ("string"/"number"/"boolean" — exactly what
   * the exception cell can distinguish); "object"/"function"/"undefined"
   * cannot be answered from the payload kinds (a thrown array and a thrown
   * record are both refs) and get the instanceof hint. Null when neither
   * side is a typeof over a catch binding (not this pattern). */
/** The %Error-rooted object type inside a checker type, or null: the
   * direct mapping when it IS one, else the first mappable %Error-rooted
   * constituent of an intersection (`Error & Record<"code", unknown>` —
   * what `err instanceof Error && "code" in err` narrows a catch binding
   * to; the refinement parts are type-level decoration, the VALUE is the
   * error object). */
  export function errorRootedObjectOf(L: Lowerer, t: ts.Type): IrType | null {
    const rooted = (m: IrType | null): m is IrType & { kind: "object" } => {
      if (m?.kind !== "object") return false;
      let info = L.classes.get(m.className) ?? null;
      while (info && info.base) info = info.base;
      return info?.def.name === "%Error";
    };
    const direct = L.mapTypeOf(t);
    if (rooted(direct)) return direct;
    if (t.isIntersectionType()) {
      for (const part of t.getTypes()) {
        const m = L.mapTypeOf(part);
        if (rooted(m)) return m;
      }
    }
    return null;
  }

/** `typeof e.code === "string"` / `"undefined"` (and the `!==` forms)
   * where e — through parens and as-casts — is a catch binding or a value
   * of %Error-rooted type: the runtime error's code slot is a string
   * exactly when present, so the typeof test IS the presence test (the
   * isErrnoException predicate's third conjunct,
   * `typeof (err as Record<string, unknown>).code === "string"`). The
   * as-cast changes the expression's TYPE, never the value — peeled like
   * lowerProcessStreamProperty's receiver match. Null for every other
   * shape, so the sibling typeof lowerings keep trying. */
  export function lowerErrorCodeTypeofTest(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    const negated = expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!ts.isTypeOfExpression(a)) continue;
      let prop: ts.Expression = a.expression;
      while (ts.isParenthesizedExpression(prop)) prop = prop.expression;
      if (!ts.isPropertyAccessExpression(prop) || prop.questionDotToken) continue;
      if (prop.name.text !== "code") continue;
      let recv: ts.Expression = prop.expression;
      while (ts.isParenthesizedExpression(recv) || ts.isAsExpression(recv) || ts.isTypeAssertion(recv)) recv = recv.expression;
      const errT = errorRootedObjectOf(L, L.typeOf(recv));
      if (!errT) continue;
      const caught = L.caughtLocalOf(recv);
      let receiver: IrExpr;
      if (caught) {
        // The checker proved the Error narrowing (errT above), so the
        // trusted extraction is sound — caughtRead itself would fence on
        // the intersection spelling.
        receiver = {
          kind: "caughtNarrow",
          value: { kind: "varRef", localId: caught.id, type: CAUGHT, loc },
          type: errT,
          loc,
        };
      } else {
        receiver = L.lowerExpr(recv);
        if (receiver.type.kind !== "object") continue;
      }
      if (!ts.isStringLiteral(b)) continue;
      if (b.text !== "string" && b.text !== "undefined") continue;
      const codeType = L.envValueType();
      if (codeType.kind !== "union") throw new Error("lowerer bug: error code type is not a union");
      const undefTag = L.armTag(codeType.unionId, UNDEFINED_T);
      const read: IrExpr = { kind: "libCall", fn: "error.code", args: [receiver], type: codeType, loc };
      // typeof === "string" ⇔ the code slot is present (NOT the undefined
      // arm); === "undefined" ⇔ absent. `!==` flips either.
      const isNotUndef = b.text === "string" ? !negated : negated;
      return {
        kind: "unionIsTag",
        unionId: codeType.unionId,
        tag: undefTag,
        ...(isNotUndef ? { negated: true as const } : {}),
        value: read,
        type: BOOL,
        loc,
      };
    }
    return null;
  }

  export function lowerCaughtTypeofTest(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    const negated = expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!ts.isTypeOfExpression(a)) continue;
      const local = L.caughtLocalOf(a.expression);
      if (!local) continue;
      if (!ts.isStringLiteral(b)) {
        L.unsupported(
          "SC1090",
          expr,
          "'typeof' catch-binding tests against non-literal strings",
        );
      }
      if (b.text === "string" || b.text === "number" || b.text === "boolean") {
        return {
          kind: "caughtTest",
          value: { kind: "varRef", localId: local.id, type: CAUGHT, loc },
          test: b.text,
          ...(negated ? { negated: true } : {}),
          type: BOOL,
          loc,
        };
      }
      L.unsupported(
        "SC1090",
        b,
        `'typeof' catch-binding tests against "${b.text}" (only "string"/"number"/"boolean" ` +
          `narrow a catch binding; use 'instanceof' for objects)`,
      );
    }
    return null;
  }

/** The static `typeof` answer for a union ARM's IR type, or null when the
   * arm has no fixed answer. Unit arms are known (`typeof undefined` is
   * "undefined", `typeof null` is "object" — JS's oldest wart, preserved
   * exactly); every ref kind is a JS object ("object"), func arms would be
   * "function" (unions never carry them — defensive), and the jsval/dyn/
   * caught/void/union kinds cannot appear as arms. A function-with-
   * properties hybrid record (its `%call` slot, GH #142) is "function". */
  export function typeofAnswer(L: Lowerer, arm: IrType): string | null {
    if (arm.kind === "record" && L.shapes.get(arm.shapeId)?.fields.some((f) => f.name === "%call" && f.internal === true && f.type.kind === "func")) return "function";
    switch (arm.kind) {
      case "f64": return "number";
      case "string": return "string";
      case "bool": return "boolean";
      case "undefinedT": return "undefined";
      case "func": return "function";
      case "symbol": return "symbol";
      case "bigint": return "bigint";
      case "nullT":
      case "array": case "map": case "set": case "regex": case "bytes":
      case "url": case "searchParams": case "stats": case "spawnRes": case "child":
      case "netServer": case "netSocket": case "httpReq": case "httpRes":
      case "httpClientReq": case "secureCtx": case "fsWatcher": case "fileHandle":
      case "childStream": case "procStream":
      case "object": case "record": case "promise":
        return "object";
      default:
        return null;
    }
  }

/** ALIASED-TYPEOF narrowing (npm-static JS): the narrows a condition
   * PROVES about typeof-aliased operands when it evaluates to `polarity` —
   * ms's `var type = typeof val; if (type === 'string' && val.length > 0)`
   * shape, which tsc narrows only for CONST aliases. The walk follows the
   * checker's own condition structure: parens, `!`, `&&` under true, `||`
   * under false, and ===/!== leaves against string literals. A leaf
   * qualifies when the alias is a never-reassigned var/let/const local
   * initialized `typeof <param>`, the operand is a never-written
   * identifier PARAMETER of a function containing the test (so `typeof
   * val` is a post-entry constant and the alias can never be stale — the
   * condition itself still lowers as the plain string comparison), the
   * operand's type maps to a union whose arms all have static typeof
   * answers, and EXACTLY ONE arm answers the literal. The result feeds
   * L.narrowingAliases: branch-scoped typeOf overrides, bridged by
   * maybeNarrow's ordinary unionNarrow. */
  export function aliasTypeofNarrows(L: Lowerer, cond: ts.Expression, polarity: boolean): { sym: ts.Symbol; tsArm: ts.Type }[] {
    const out: { sym: ts.Symbol; tsArm: ts.Type }[] = [];
    const strip = (e: ts.Expression): ts.Expression => {
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      return e;
    };
    const walk = (e0: ts.Expression, pol: boolean): void => {
      const e = strip(e0);
      if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
        walk(e.operand, !pol);
        return;
      }
      if (!ts.isBinaryExpression(e)) return;
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken && pol) {
        walk(e.left, true);
        walk(e.right, true);
        return;
      }
      if (k === ts.SyntaxKind.BarBarToken && !pol) {
        walk(e.left, false);
        walk(e.right, false);
        return;
      }
      const positive =
        (k === ts.SyntaxKind.EqualsEqualsEqualsToken && pol) ||
        (k === ts.SyntaxKind.ExclamationEqualsEqualsToken && !pol);
      if (!positive) return;
      const leaf = aliasTypeofArmOf(L, e, strip);
      if (leaf) out.push(leaf);
    };
    if (implicitMonoFile(cond.getSourceFile())) walk(cond, polarity);
    return out;
  }

/** One ===/!== leaf of aliasTypeofNarrows — the qualification battery. */
  function aliasTypeofArmOf(L: Lowerer, e: ts.BinaryExpression,
    strip: (x: ts.Expression) => ts.Expression,): { sym: ts.Symbol; tsArm: ts.Type } | null {
    for (const [a0, b] of [
      [e.left, e.right],
      [e.right, e.left],
    ] as const) {
      if (!ts.isStringLiteral(b)) continue;
      const a = strip(a0);
      if (!ts.isIdentifier(a)) continue;
      const aliasSym = L.resolveValueSymbol(a);
      const aliasDecl = aliasSym ? L.checker.valueDeclarationOf(aliasSym) : undefined;
      if (!aliasSym || !aliasDecl || !ts.isVariableDeclaration(aliasDecl) || aliasDecl.initializer === undefined) continue;
      const init = strip(aliasDecl.initializer);
      if (!ts.isTypeOfExpression(init)) continue;
      const opnd = strip(init.expression);
      if (!ts.isIdentifier(opnd)) continue;
      if (!bindingNeverReassigned(L, aliasSym, aliasDecl)) continue;
      const valSym = L.resolveValueSymbol(opnd);
      const valDecl = valSym ? L.checker.valueDeclarationOf(valSym) : undefined;
      if (!valSym || !valDecl) continue;
      // v1: identifier PARAMETERS only — initialized at function entry,
      // before any alias can capture their typeof.
      if (!ts.isParameter(valDecl) || !ts.isIdentifier(valDecl.name)) continue;
      if (!bindingNeverReassigned(L, valSym, valDecl)) continue;
      const fn = valDecl.parent;
      if (!(e.pos >= fn.pos && e.end <= fn.end)) continue;
      const valT = L.typeOf(opnd); // override-aware: implicit bindings compose
      const mapped = L.mapTypeOf(valT);
      if (mapped?.kind !== "union") continue;
      const def = L.unions.get(mapped.unionId);
      const answers = def?.arms.map((a) => typeofAnswer(L, a));
      if (!def || !answers || !answers.every((s): s is string => s !== null)) continue;
      const tags = answers.flatMap((s, i) => (s === b.text ? [i] : []));
      if (tags.length !== 1) continue;
      const arm = def.arms[tags[0]!]!;
      // The checker-side arm: the union part whose (widened) mapping IS
      // the proven IR arm — what typeOf answers inside the branch.
      const parts = valT.isUnionType() ? valT.getTypes() : [valT];
      const tsArm = parts.find((p) => {
        const m = L.mapTypeOf(L.checker.getBaseTypeOfLiteralType(p));
        return m !== null && typeEquals(m, arm);
      });
      if (!tsArm) continue;
      return { sym: valSym, tsArm: L.checker.getBaseTypeOfLiteralType(tsArm) };
    }
    return null;
  }

/** `typeof v === "lit"` / `typeof v !== "lit"` where v is UNION-typed: the
   * arms whose static typeof answer equals the literal form a tag set, and
   * the test is a runtime tag test — one `unionIsTag` for a single matching
   * arm (the operand embeds once, so even effectful operands compose), a
   * short-circuit chain for several (pure reads only — the operand rides
   * every test, exactly the `== null` composition rule). When every arm
   * answers the same way only the slot's undefined is left to test for;
   * where the value cannot hold that, or no arm gives the literal, the
   * comparison is statically decided and folds to a bool literal — dropping only a side-effect-free read, the same
   * trust-the-checker bet as lowerUnitComparison. tsc's control-flow
   * narrowing then types the branches, and reads bridge through
   * maybeNarrow's unionNarrow as usual. Null when neither side is a typeof
   * over a union-typed operand or the literal side isn't a literal (the
   * bare-typeof value form then composes with strEq for pure operands). */
  export function lowerUnionTypeofTest(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    const negated = expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!ts.isTypeOfExpression(a)) continue;
      if (L.mapTypeOf(L.typeOf(a.expression))?.kind !== "union") continue;
      if (!ts.isStringLiteral(b)) continue; // bare-typeof + strEq handles pure operands
      const value = L.lowerExpr(a.expression);
      if (value.type.kind !== "union") continue; // defensive: an already-narrowed use
      const test = typeofTestOf(L, expr, value, b.text, negated, loc);
      if (test !== null) return test;
    }
    return null;
  }

/** unionTypeofIs, once per evaluation of `value`; a stream's string in the
   * union's Buffer arm answers "string". */
  function typeofTestOf(L: Lowerer, expr: ts.BinaryExpression, value: IrExpr, text: string, negated: boolean, loc: SrcLoc): IrExpr | null {
    if (streamTextTest(L, value, loc) === null) return holdGetterRead(L, value, loc, (read) => unionTypeofIs(L, expr, read, text, negated, loc));
    const asText: IrExpr = { kind: "boolLit", value: (text === "string") !== negated, type: BOOL, loc };
    return unlessStreamText(L, value, loc, () => asText, (read) => unionTypeofIs(L, expr, read, text, negated, loc)!);
  }

/** lowerUnionTypeofTest's test of one operand: is `typeof value` the text
   * `text`? Null when an arm's typeof is not static. */
  function unionTypeofIs(L: Lowerer, expr: ts.BinaryExpression, value: IrExpr, text: string, negated: boolean, loc: SrcLoc): IrExpr | null {
    if (value.type.kind !== "union") return null;
    const unionId = value.type.unionId;
    const def = L.unions.get(unionId);
    const answers = def?.arms.map((a) => typeofAnswer(L, a));
    if (!def || !answers || !answers.every((s): s is string => s !== null)) return null;
    const tags = answers.flatMap((s, i) => (s === text ? [i] : []));
    // Unit U (SEMANTICS.md S119): a union with no undefined arm still
    // holds undefined where a read found nothing (an array element past
    // the end, a hole). Its typeof is "undefined", which no arm answers.
    if (!answers.includes("undefined") && mayHoldSlotUndef(value)) {
      if (text === "undefined") return isUndefExpr(value, negated, loc);
      if (tags.length === def.arms.length) return isUndefExpr(value, !negated, loc);
    }
    if (tags.length === 0 || tags.length === def.arms.length) {
      if (!pureReemittable(value)) {
        L.unsupported(
          "SC1090",
          expr,
          "statically-decided 'typeof' tests over effectful operands (bind the value to a const first)",
        );
      }
      return { kind: "boolLit", value: (tags.length !== 0) !== negated, type: BOOL, loc };
    }
    const isTag = (tag: number): IrExpr => ({
      kind: "unionIsTag", unionId, tag, negated, value, type: BOOL, loc,
    });
    if (tags.length === 1) return isTag(tags[0]!);
    if (!pureReemittable(value)) {
      L.unsupported(
        "SC1090",
        expr,
        "'typeof' tests matching several union arms over operands that aren't plain reads (bind the value to a const first)",
      );
    }
    // Tag-in-set as a short-circuit chain (De Morgan for `!==`).
    let acc = isTag(tags[0]!);
    for (const t of tags.slice(1)) {
      acc = { kind: "logical", op: negated ? "&&" : "||", left: acc, right: isTag(t), type: BOOL, loc };
    }
    return acc;
  }

/** `typeof v === "lit"` / `typeof v !== "lit"` where v is `unknown`-typed
   * (dyn): the runtime kind test over the dyn node's tag. Only the kinds a
   * later read can bridge narrow ("string"/"number"/"boolean") plus
   * "undefined" (no payload to read); "object"/"function" tests keep the
   * fence — an object-narrowed `unknown` read has no lowering anyway (a
   * checked cast `v as T` is the supported extraction). Null when neither
   * side is a typeof over a dyn-typed operand (not this pattern). */
  export function lowerDynTypeofTest(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
    const negated = expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    for (const [a, b] of [
      [expr.left, expr.right],
      [expr.right, expr.left],
    ] as const) {
      if (!ts.isTypeOfExpression(a)) continue;
      const declared = L.mapTypeOf(L.typeOf(a.expression));
      let value: IrExpr;
      if (declared?.kind === "dyn") {
        value = L.lowerExpr(a.expression);
        if (value.type.kind !== "dyn") continue; // defensive: an already-narrowed use
      } else if (L.caughtLocalOf(a.expression)) {
        continue; // the caught lowering's territory (it ran first and declined)
      } else {
        // `typeof (value as T).field === "string"` — the raw-object
        // validation idiom (routes.ts's isValidRoute): the `as` is erasure
        // in JS, so the READ is the dyn KEYED read of the un-cast value —
        // a missing key answers undefined and the guard goes false,
        // Node-exact — never the checked cast (validating T here would
        // throw on exactly the values the guard exists to reject).
        const unparen = (e: ts.Expression): ts.Expression => {
          while (ts.isParenthesizedExpression(e)) e = e.expression;
          return e;
        };
        let keyed: IrExpr | null = null;
        const pn = unparen(a.expression);
        if (ts.isPropertyAccessExpression(pn) && !pn.questionDotToken && ts.isIdentifier(pn.name)) {
          const recv = unparen(pn.expression);
          if (ts.isAsExpression(recv) || ts.isTypeAssertion(recv)) {
            const inner = unparen(recv.expression);
            const obj0 = probeLower(L, inner);
            // One world (U1a): an island value is the same \$dyn value.
            const obj = obj0 && L.sharedDynamic ? asDynOperand(obj0) : obj0;
            if (obj?.type.kind === "dyn") {
              keyed = {
                kind: "dynKeyGet",
                key: { kind: "strLit", value: pn.name.text, type: STRING, loc },
                value: obj,
                type: DYN,
                loc,
              };
            }
          }
        }
        if (keyed) {
          value = keyed;
        } else {
          // A narrowing residue of `unknown`: a `!== undefined` (or truthy)
          // guard ahead of the typeof test spells the operand `{}`/`{} |
          // null` — no useful static mapping, but the READ is still the dyn
          // value (`if (obj.name !== undefined) { if (typeof obj.name !==
          // "string") ... }`, the validateConfig idiom). Probe the lowering
          // and claim exactly the dyn results; anything else keeps its
          // sibling lowerings and fences untouched.
          const probed = probeLowerDyn(L, a.expression);
          if (probed?.type.kind !== "dyn") continue;
          value = probed;
        }
      }
      if (!ts.isStringLiteral(b)) {
        L.unsupported(
          "SC1090",
          expr,
          "'typeof' tests on 'unknown' values against non-literal strings",
        );
      }
      if (b.text === "string" || b.text === "number" || b.text === "boolean" || b.text === "undefined") {
        return {
          kind: "dynTest",
          test: b.text,
          ...(negated ? { negated: true as const } : {}),
          value,
          type: BOOL,
          loc,
        };
      }
      // `typeof v === "object"`: the dyn answers exactly (object, array,
      // bytes, and null kinds — JS's oldest wart preserved). tsc narrows
      // the branch to `object | null`; reads past the narrow take the
      // checked-cast path per site.
      if (b.text === "object") {
        return {
          kind: "dynTest",
          test: "object",
          ...(negated ? { negated: true as const } : {}),
          value,
          type: BOOL,
          loc,
        };
      }
      // `typeof v === "function"`: a REAL runtime test since the checked-dynamic tree's
      // function kind exists (boxed closures — the mustCall guard
      // `if (typeof fn !== 'function') throw` answers honestly).
      if (b.text === "function") {
        return {
          kind: "dynTest",
          test: "function",
          ...(negated ? { negated: true as const } : {}),
          value,
          type: BOOL,
          loc,
        };
      }
      // Kinds a dyn box can NEVER hold — no conversion into 'unknown'
      // exists for bigints or symbols (dynFrom's domain is JSON-safe data
      // + bytes + Error + functions), so the test's answer is a
      // compile-time constant: false for ===, true for !==. The capability
      // probes this settles (`typeof ms === 'bigint'` in dual-mode number
      // helpers) then FOLD their impossible arm (lowerTernary), which is
      // what lets the reachable arm compile statically.
      if (b.text === "symbol") {
        return { kind: "boolLit", value: negated, type: BOOL, loc };
      }
      // A BigInt CAN be held (the BIGINT kind): the runtime typeof answers.
      if (b.text === "bigint") {
        return {
          kind: "strEq",
          negated,
          left: { kind: "libCall", fn: "dyn.typeof", args: [value], type: STRING, loc },
          right: { kind: "strLit", value: "bigint", type: STRING, loc },
          type: BOOL,
          loc,
        };
      }
      L.unsupported(
        "SC1090",
        b,
        `'typeof' tests against "${b.text}" on 'unknown' values (only "string"/"number"/` +
          `"boolean"/"undefined"/"object" narrow; use a checked cast — 'v as T' — to extract)`,
      );
    }
    return null;
  }
