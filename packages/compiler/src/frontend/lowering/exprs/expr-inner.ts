/* lowerExprInner: the expression dispatch, one arm per expression kind. */
import { stubByDefinition } from "../island/marshal-in.js";
import { lowerExecErrorMember } from "../child-options/exec-error.js";
import * as ts from "../../ts7/adapter.js";
import { UNSUPPORTED, unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { blockedBindingUseDiag } from "../../../diagnostics/registry/type-rules.js";
import { requiresDynamicPackageDiag } from "../../../diagnostics/registry/dynamic.js";
import { isDynClassDecl, lowerDynClass } from "../objmodel/dyn-class.js";
import { isGlobalBox, lowerBuiltinBox, lowerBuiltinBoxCall } from "../objmodel/builtin-box.js";
import { lowerCodegenSite } from "../objmodel/codegen.js";
import { lowerHasOwnPropertyCall, lowerObjectPrototypeRead } from "../objmodel/statics.js";
import { lowerEs5Ref, lowerObjModelDelete, lowerObjModelInstanceof, lowerObjModelNew } from "../objmodel/operators.js";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { Lowerer } from "../lowerer.js";
import { forgetSpreadSnapshots } from "../record-order/copies.js";
import {
  BOOL,
  FN_PROTO_STUB,
  DYN,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  JSVAL,
  NULL_T,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  VOID,
  arrayOf,
  canBoxFuncIntoDyn,
  funcOf,
  isUnitType,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { fencedValue, liftClassReceiver, lowerConstructorName } from "../class-views.js";
import {
  cjsClassExprWholeExportOf,
  isCjsJsFile,
  isJsSourceFile,
  isModuleExportsAccess,
  isNodeEsmFile,
  locOf,
} from "../../program.js";
import { builtinFenceHintOf, builtinModuleConstExprOf, builtinModulesArrayLit, builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { UNSUPPORTED_EXPR } from "../surfaces/syntax.js";
import { sideEffectFreeOptionValue } from "../surfaces/options.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { PoisonError, nodeThrowExpr } from "../lower-errors.js";
import { boxFactsOf, evaluatedOnce, fnDefinitionOf } from "../fn-box-facts.js";
import { neverTaintedJsType } from "../binding-types.js";
import { esFuncNameOf } from "../fn-names.js";
import { typedCtorStaticMember } from "../typed-ctor-value.js";
import { islandHoleStep, islandLitElems } from "../dyn-array-make.js";
import { armBag, bagPart } from "../dyn-arm-bag.js";
import { armForOfLiteral } from "../dyn-arm-forof.js";
import { isTimerHandleTyped } from "../builtins/timers-console.js";
import { lowerProcessVersionsProbe } from "../builtins/process-properties.js";
import { stubBuiltinModuleOf, unsupportedModuleFeatureOf } from "../../shared.js";
import { stubModuleOf, stubTouch } from "../stub-builtins.js";
import { fenceEnumObjectValue, lowerEnumAccess } from "../lower-enums.js";
import { ambientNsRootOf, ambientUndefReadType, ambientUndefVarRootOf, ambientUndefinedFnSymbolOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse, fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { lowerNsIdentifierValue, nsMemberIdentOf } from "../namespaces/references.js";
import { lowerAmbientGlobalTypeof, lowerAmbientGlobalUse } from "../ambient-globals.js";
import { lowerGlobalObjectAssign } from "../global-object-assign.js";
import { lowerArrayExtrasRead } from "../array-extras/members.js";
import { expandoMemberRead } from "../lower-expando.js";
import { lowerTlsRootCertificates } from "../server/tls.js";
import { lowerStaticFieldRead } from "../classes/statics.js";
import { lowerTaggedTemplate } from "../calls/tagged-template.js";
import { v8SpreadSpelling } from "../calls/v8-spelling.js";
import { nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { mixinFnOfCallee } from "../lower-mixins.js";
import { lowerExecCompanionRead } from "../regex/exec-companion.js";
import { underConstAssertion } from "../../types/const-assertion.js";
import { unitOnlyUnion } from "../../types/type-queries.js";
import { lowerYield } from "../lower-generators.js";
import { lowerBigIntLiteral } from "../lower-bigint.js";
import { lowerStreamStateProperty } from "../stream/properties.js";
import { dtsAwaitedResult } from "../lower-dts.js";
import { arraySpreadSpelling } from "./array-literal.js";
import { builtinConvFnValue, requireBuiltinTokenUse } from "./builtin-tokens.js";
import { lowerTernary, pureCondExpr } from "./conditional.js";
import {
  abstractPropertyDeclOf,
  lowerExpr,
  GLOBAL_REFLECT_STATICS,
  parenIsWriteReceiver,
  stdlibAnyArgument,
  ERR_CTOR_CHAIN_KEYS,
  lowerStreamObjectProperty,
  primitiveCtorClosure,
} from "./dispatch.js";
import { refuseDeclaredDynamicClassInstanceof } from "./instanceof.js";
import { checkedDynKeyGet } from "./keyed-reads.js";
import {
  isRequireMainFilename,
  lowerReplacedExportsRead,
  cjsExportAccessorRead,
  lowerCjsExportTableThisMember,
  realSourcePath,
} from "./module-reads.js";
import { assertedRecvGuard } from "./narrowing.js";
import { literalComputedKey } from "./object-literal-keys.js";
import { conditionalSpreadOf, withLiteralOrder } from "./object-literal-members.js";
import { droppableStatic, bindOnce, evaluateArgsFirst, afterArgs, pureReemittable } from "./operands.js";
import { chainTailClaimed, chainGuardedByQuestionDot } from "./optional-chain.js";
import { probeLower } from "./probes.js";
import { lowerMatchGroupsRead } from "./regex-groups.js";
import {
  argumentsCountIsStatic,
  sloppyTsScript,
  libCallbackUndefinedThis,
  builtinListenerThis,
  refuseListenerThis,
  refuseSloppyThis,
  explicitThisParam,
} from "./this-arguments.js";
import { templateRawTextOf } from "./to-string.js";
import { typeofAnswer } from "./typeof.js";
import { lowerIncDec } from "./unary.js";
import { undefRecvGuard } from "./undef-guards.js";
import { mayHoldSlotUndef, undefinedAsText, isUndefExpr } from "./undef-values.js";

export function lowerExprInner(L: Lowerer, expr: ts.Expression): IrExpr {
    const loc = locOf(expr);
    // GH #238 (review): an Error-family prototype read through the global
    // object (`globalThis.Error.prototype`) answered undefined; only the
    // `Error.prototype` spelling is modeled.
    if (L.sharedDynamic && !L.engine && (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr))) {
      const key = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : null;
      let recv = expr.expression;
      while (ts.isParenthesizedExpression(recv)) recv = recv.expression;
      const recvName = ts.isPropertyAccessExpression(recv) ? recv.name.text
        : ts.isElementAccessExpression(recv) && ts.isStringLiteralLike(recv.argumentExpression) ? recv.argumentExpression.text : null;
      const base = ts.isPropertyAccessExpression(recv) || ts.isElementAccessExpression(recv) ? recv.expression : null;
      if ((key === "prototype" || key === "name" || key === "length") && recvName !== null && /^(Error|TypeError|RangeError|SyntaxError|ReferenceError|URIError|EvalError|AggregateError)$/.test(recvName) &&
          base !== null && ts.isIdentifier(base) && stdlibGlobalNameOf(L, base) === "globalThis") {
        L.unsupported("SC1090", expr, `${recvName}.${key} read through the global object (globalThis.${recvName}.${key}; only the plain ${recvName}.${key} spelling is modeled)`);
      }
    }
    // GH #238 (review, round 3): a run-time key read of an Error-family
    // constructor (`Error[k]`) and a reflective read of its own properties
    // (`Object.getOwnPropertyDescriptor(Error, "prototype")`) answered
    // undefined; only `Error.prototype` / `Error["prototype"]` are modeled.
    if (L.sharedDynamic && !L.engine) {
      const errCtor = (e: ts.Expression): string | null => {
        let x = e;
        while (ts.isParenthesizedExpression(x)) x = x.expression;
        if (!ts.isIdentifier(x) || !/^(Error|TypeError|RangeError|SyntaxError|ReferenceError|URIError|EvalError|AggregateError)$/.test(x.text)) return null;
        return L.isStdlibGlobal(x, x.text) ? x.text : null;
      };
      if (ts.isElementAccessExpression(expr) && !ts.isStringLiteralLike(expr.argumentExpression) && !ts.isNumericLiteral(expr.argumentExpression)) {
        const n = errCtor(expr.expression);
        if (n !== null) L.unsupported("SC1090", expr, `a run-time key read of the ${n} constructor's members (${n}[key]; only ${n === "Error" ? "Error.prototype" : n + "'s named members"} is modeled)`);
      }
      if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.expression) &&
          (expr.expression.expression.text === "Object" || expr.expression.expression.text === "Reflect") &&
          /^(getOwnPropertyDescriptor|getOwnPropertyDescriptors|getOwnPropertyNames|getOwnPropertySymbols|ownKeys|has|hasOwn|keys|values|entries|assign|getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|freeze|isFrozen|seal|isSealed|preventExtensions|isExtensible)$/.test(expr.expression.name.text) &&
          expr.arguments.length >= 1) {
        // (GH #245: any argument position — `Object.assign({}, Error)` reads
        // its own enumerable properties as a source)
        for (const a of expr.arguments) {
          if (ts.isSpreadElement(a)) continue;
          const n = errCtor(a);
          if (n !== null) L.unsupported("SC1090", expr, `${expr.expression.expression.text}.${expr.expression.name.text} over the ${n} constructor (its own properties are not modeled)`);
        }
      }
      // GH #245: the Error-family constructors' own `name` and `length`
      // answer Node's values (they read undefined and the lowering's own
      // function-value length); the other own-property questions — the
      // hasOwnProperty / propertyIsEnumerable methods and `in` — stop by
      // name.
      const memberKey = ts.isPropertyAccessExpression(expr) ? expr.name.text
        : ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : null;
      if ((ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) && (memberKey === "name" || memberKey === "length")) {
        // (review: the bracket spelling and `?.` too — the constructor is
        // never nullish)
        const n = errCtor(expr.expression);
        let up: ts.Node = expr.parent;
        while (ts.isParenthesizedExpression(up)) up = up.parent;
        const written = (ts.isBinaryExpression(up) && up.left === expr && up.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && up.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
          ((ts.isPrefixUnaryExpression(up) || ts.isPostfixUnaryExpression(up)) && (up.operator === ts.SyntaxKind.PlusPlusToken || up.operator === ts.SyntaxKind.MinusMinusToken)) ||
          ts.isDeleteExpression(up);
        if (n !== null && !written) {
          const loc = locOf(expr);
          return memberKey === "name"
            ? { kind: "strLit", value: n, type: STRING, loc }
            : { kind: "numLit", value: n === "AggregateError" ? 2 : 1, type: F64, loc };
        }
      }
      if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
          /^(hasOwnProperty|propertyIsEnumerable|toString|toLocaleString|valueOf)$/.test(expr.expression.name.text)) {
        const n = errCtor(expr.expression.expression);
        if (n !== null) L.unsupported("SC1090", expr, `${n}.${expr.expression.name.text}(…) (the ${n} constructor's own properties are not modeled)`);
      }
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.InKeyword) {
        const n = errCtor(expr.right);
        if (n !== null) {
          // zod's module load asks `"captureStackTrace" in Error`: the
          // constructors' own data properties (V8: length, name,
          // prototype; Error's captureStackTrace and stackTraceLimit, which
          // the other kinds inherit from Error) answer true, as in Node.
          const k = ts.isStringLiteralLike(expr.left) ? expr.left.text : null;
          if (k !== null && ["length", "name", "prototype", "captureStackTrace", "stackTraceLimit"].includes(k)) {
            return { kind: "boolLit", value: true, type: BOOL, loc: locOf(expr) };
          }
          // A literal key that names nothing on the constructor's chain
          // (its own statics, Function.prototype's and Object.prototype's
          // members) keeps the dynamic value's answer, as before GH #245
          // (U34B-ERR-01's `"nope" in Error` is false, as in Node); the
          // chain's unmodeled names and run-time keys stop by name.
          if (k === null || ERR_CTOR_CHAIN_KEYS.has(k)) {
            L.unsupported("SC1090", expr, `'in' on the ${n} constructor for a key other than its own length, name, prototype, captureStackTrace or stackTraceLimit (its other properties are not modeled)`);
          }
        }
      }
    }

    // An optional chain's guarded receiver: already evaluated by the
    // enclosing optChain — read the bind temp instead of re-lowering.
    const chainRecv = L.chainRecvByNode.get(expr);
    if (chainRecv) return { ...chainRecv, loc };

    if (ts.isBigIntLiteral(expr)) return lowerBigIntLiteral(expr);
    // SEMANTICS.md S132 and units U3 + U4 (objmodel/).
    if (ts.isIdentifier(expr) || ts.isNewExpression(expr) || ts.isCallExpression(expr) || ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
      const cg = lowerCodegenSite(L, expr);
      if (cg !== null) return cg;
    }
    if (ts.isCallExpression(expr)) {
      const hop = lowerHasOwnPropertyCall(L, expr);
      if (hop !== null) return hop;
      const bc = lowerBuiltinBoxCall(L, expr);
      if (bc !== null) return bc;
    }
    if (ts.isIdentifier(expr)) {
      const box = lowerBuiltinBox(L, expr);
      if (box !== null) return box;
      const ref = lowerEs5Ref(L, expr);
      if (ref !== null) return ref;
    }
    // An ambient global read (or called) off the global object.
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr) || ts.isCallExpression(expr)) {
      const amb = lowerAmbientGlobalUse(L, expr);
      if (amb !== null) return amb;
    }
    if (ts.isClassExpression(expr) && isDynClassDecl(L, expr)) return lowerDynClass(L, expr);
    if (ts.isPropertyAccessExpression(expr)) {
      const op = lowerObjectPrototypeRead(L, expr);
      if (op !== null) return op;
    }
    // `x.constructor.name` over a typed program-class instance: the run-time
    // class's name (class-views.ts).
    if (
      ts.isPropertyAccessExpression(expr) && !expr.questionDotToken && expr.name.text === "name" &&
      ts.isPropertyAccessExpression(expr.expression) && !expr.expression.questionDotToken && expr.expression.name.text === "constructor"
    ) {
      const cn = lowerConstructorName(L, expr.expression.expression, loc);
      if (cn !== null) return cn;
    }
    if (ts.isDeleteExpression(expr)) {
      const del = lowerObjModelDelete(L, expr);
      if (del !== null) return del;
    }
    if (ts.isNewExpression(expr)) {
      const nw = lowerObjModelNew(L, expr);
      if (nw !== null) return nw;
    }
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
      refuseDeclaredDynamicClassInstanceof(L, expr);
      const io = lowerObjModelInstanceof(L, expr);
      if (io !== null) return io;
    }

    if (ts.isNumericLiteral(expr)) {
      const value = Number(expr.text.replace(/_/g, ""));
      // Ask 4's representability input: a DECIMAL INTEGER source spelling
      // that does not survive the trip through f64 (parse, format back,
      // compare) rides the literal so the library integer-boundary check
      // can refuse on the author's source text. `expr.text` is the
      // scanner's COOKED value (already the nearest double), so the
      // source spelling comes from the file text; numeric separators are
      // spelling sugar and strip first. Round-tripping literals (every
      // integer within ±(2^53−1)) and non-integer spellings carry
      // nothing, so the IR is unchanged for programs that held their
      // numbers.
      const spelled = expr.getText().replace(/_/g, "");
      if (/^\d+$/.test(spelled) && String(Number(spelled)) !== spelled) {
        return { kind: "numLit", value: Number(spelled), spelling: spelled, type: F64, loc };
      }
      return { kind: "numLit", value, type: F64, loc };
    }
    if (expr.kind === ts.SyntaxKind.TrueKeyword) {
      return { kind: "boolLit", value: true, type: BOOL, loc };
    }
    if (expr.kind === ts.SyntaxKind.FalseKeyword) {
      return { kind: "boolLit", value: false, type: BOOL, loc };
    }
    if (expr.kind === ts.SyntaxKind.NullKeyword) {
      // A unit literal: representable only where a union slot's coercion
      // immediately wraps it (coerceToExpected), or against a union in
      // ===/!== (lowerUnitComparison). Anything else fails on its type.
      return { kind: "unitLit", unit: "null", type: NULL_T, loc };
    }
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return { kind: "strLit", value: expr.text, type: STRING, loc };
    }
    if (ts.isRegularExpressionLiteral(expr)) return L.lowerRegexLiteral(expr);
    if (ts.isTemplateExpression(expr)) return L.lowerTemplate(expr);
    if (ts.isTaggedTemplateExpression(expr)) {
      // `String.raw` — the ONE lowered tag: the template's RAW text,
      // escapes staying characters (String.raw`C:\System` keeps the
      // backslash; the wslpath idiom). Substitutions splice exactly like
      // an untagged template, just over the raw spans. Every other tag
      // is the general lowering — an interned per-site strings object
      // plus an ordinary call (lowerTaggedTemplate).
      if (
        ts.isPropertyAccessExpression(expr.tag) &&
        L.stdlibGlobalMember(expr.tag, "String") === "raw"
      ) {
        if (ts.isNoSubstitutionTemplateLiteral(expr.template)) {
          return { kind: "strLit", value: templateRawTextOf(expr.template), type: STRING, loc };
        }
        const t = expr.template;
        const pieces: IrExpr[] = [];
        const headRaw = templateRawTextOf(t.head);
        if (headRaw !== "") pieces.push({ kind: "strLit", value: headRaw, type: STRING, loc });
        // GH #117 sweep: the tag receives every substitution VALUE before
        // it stringifies any (`String.raw\`${a}-${a.reverse()}\`` joins the
        // reversed array twice) — unlike an untagged template, whose
        // ToString runs per substitution.
        const subs = t.templateSpans.map((span) => L.caughtToString(span.expression) ?? L.lowerExpr(span.expression));
        const bound = evaluateArgsFirst(L, subs, loc);
        t.templateSpans.forEach((span, i) => {
          pieces.push(L.ensureString(bound.values[i]!, span.expression));
          const raw = templateRawTextOf(span.literal);
          if (raw !== "") {
            pieces.push({ kind: "strLit", value: raw, type: STRING, loc: locOf(span.literal) });
          }
        });
        if (pieces.length === 0) return { kind: "strLit", value: "", type: STRING, loc };
        if (pieces.length === 1) return afterArgs(bound.stmts, undefinedAsText(L, pieces[0]!, loc), loc);
        return afterArgs(bound.stmts, pieces.reduce((acc, p) => ({ kind: "strConcat", left: acc, right: p, type: STRING, loc })), loc);
      }
      return lowerTaggedTemplate(L, expr);
    }
    if (ts.isParenthesizedExpression(expr)) {
      const inner = L.lowerExpr(expr.expression);
      // A JSDoc cast of a checked-dynamic value to a composite type, as the
      // receiver of a WRITE (`(/** @type {{x: number}} */ (q)).x = 9`): the
      // member write would go through the checked cast's COPY, and Node
      // writes the original — refused by name (the #107 review).
      // (The checker may already type the inner read as the cast, so the
      // inner value arrives as that checked cast: a dynCheck to a
      // composite IS the copy.)
      const composite = (t: IrType | null): boolean =>
        t !== null && (t.kind === "record" || t.kind === "object" || t.kind === "union" || t.kind === "array");
      if (
        isJsSourceFile(expr.getSourceFile()) && parenIsWriteReceiver(expr) &&
        ((inner.kind === "dynCheck" && composite(inner.type)) || inner.type.kind === "dyn")
      ) {
        const cast = inner.kind === "dynCheck" ? inner.type : L.mapTypeOf(L.typeOf(expr));
        if (composite(cast)) {
          L.unsupported(
            "SC1090",
            expr,
            `JSDoc @type casts that change a value's type ('${L.fmt(DYN)}' cast to '${L.fmt(cast!)}' — a comment cast has no runtime check; narrow with instanceof instead)`,
          );
        }
      }
      // A JSDoc cast in JavaScript (`/** @type {Dimension} */ (node)`):
      // the parentheses carry a type the inner value does not have. A
      // reference value cast to a DIFFERENT class/union/record has no
      // lowering (no checked downcast exists for comment casts): name it
      // (GH #107: the value kept its own class under the cast's type — an
      // ICE, or a thrown lowerer bug at a union read). Same-type casts and
      // casts of primitives and dyn values erase as before.
      if (
        (inner.type.kind === "object" || inner.type.kind === "union" || inner.type.kind === "record") &&
        isJsSourceFile(expr.getSourceFile())
      ) {
        const cast = L.mapTypeOf(L.typeOf(expr));
        if (cast && cast.kind !== "dyn" && cast.kind !== "jsval" && !typeEquals(cast, inner.type)) {
          // A cast never changes identity: only a widening that keeps the
          // reference — a subclass to its base (`upcast`) — lowers. A cast
          // that would need a conversion (an object or record re-shaped
          // into a record, which COPIES) stays refused: a write through it
          // would land on the copy (`(/** @type {{x: number}} */ (this)).x
          // = 0`).
          const diagsBefore = L.diags.length;
          try {
            const widened = L.coerceInto(expr, inner, cast);
            if (typeEquals(widened.type, cast) && widened.kind === "upcast" && widened.value === inner) return widened;
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            L.diags.length = diagsBefore;
          }
          L.diags.length = diagsBefore;
          L.unsupported(
            "SC1090",
            expr,
            `JSDoc @type casts that change a value's type ('${L.fmt(inner.type)}' cast to '${L.fmt(cast)}' — a comment cast has no runtime check; narrow with instanceof instead)`,
          );
        }
      }
      return inner;
    }
    // Type-level wrappers: `satisfies` and `!` erase completely; the runtime
    // value is the inner expression's. `as` erases too UNLESS the inner
    // value is dyn ('unknown') — then the cast is THE dynamic boundary and
    // compiles to a runtime validation (see lowerAsExpression). A cast
    // between non-dyn IR types can't change representation (the inner
    // expression's own lowering/mapType already rejects what doesn't map).
    // `x!` erases the TYPE but must NARROW the VALUE: tsc types the
    // assertion as the non-nullish type, so a union-typed inner bridges to
    // the asserted arm (`groups.get(k)!.push(v)` — the Map get-or-init
    // idiom). Unlike checker-PROVEN narrowing, `!` is an unchecked
    // assertion, so the extraction is CHECKED: a lying `!` (the value
    // still held undefined/null, or another arm) throws the catchable
    // TypeError — divergence 38's stance, matching the widening-site
    // traps. Sub-union assertions and non-union inners keep their
    // historic erasure (the widening sites re-tag with traps already).
    if (ts.isNonNullExpression(expr)) {
      const inner = L.lowerExpr(expr.expression);
      if (inner.type.kind === "union") {
        const target = L.mapTypeOf(L.typeOf(expr));
        if (target && target.kind !== "union" && !typeEquals(target, inner.type)) {
          const helper = L.narrowedArmHelper(inner.type.unionId, target, loc);
          if (helper) {
            return { kind: "call", callee: helper, args: [assertedRecvGuard(L, expr, inner, loc)], type: target, loc };
          }
        }
        return inner;
      }
      return L.maybeNarrow(inner, expr);
    }
    if (ts.isSatisfiesExpression(expr)) {
      return L.lowerExpr(expr.expression);
    }
    if (ts.isAsExpression(expr) || ts.isTypeAssertion(expr)) return L.lowerAsExpression(expr);
    if (ts.isVoidExpression(expr)) {
      // `void e` in VALUE position is the undefined value after evaluating
      // e. A side-effect-free operand drops entirely (`void 0` — the
      // classic undefined spelling; the surrounding slot's coercion wraps
      // the unit like any bare `undefined`). Effectful operands compile
      // where the value is DISCARDED — statement position
      // (lowerExprStatement) and void-returning arrow bodies — but here
      // the value is consumed and the effect would need to sequence before
      // it, which no expression shape carries: fence by name.
      if (sideEffectFreeOptionValue(expr.expression)) {
        return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
      }
      L.unsupported(
        "SC1090",
        expr,
        "'void' with an effectful operand in value position (hoist the operand to its own statement — statement-position 'void e' and void-returning arrow bodies compile)",
      );
    }
    // Literals in an `any`-typed slot (the CONTEXTUAL type is what the
    // record/array lowerings would consult) build natively in the island:
    // each value lowers statically and marshals in. An UNMAPPABLE
    // contextual type falls back to the literal's own type, exactly like
    // lowerObjectLiteral's fallback — a package call's options parameter
    // is often an unmappable intersection while the literal's own type
    // absorbs to jsval (a bare-jsval field, an npm-typed member).
    // Units U3 + U4: spreading globalThis (`{ ...globalThis }`) copies the
    // global object's own enumerable properties, which no value here holds
    // (the box's keys are a stand-in): stopped by name.
    if (ts.isObjectLiteralExpression(expr)) {
      for (const p of expr.properties) {
        if (ts.isSpreadAssignment(p) && isGlobalBox(L, p.expression)) {
          L.unsupported("SC1090", p, "spreading globalThis into an object literal (copying the global object's own properties)");
        }
        // GH #238 review, GH #244: `{ __proto__: v }` (a non-computed,
        // non-shorthand key) sets the new object's prototype in JavaScript;
        // it is not an own key, which is what a record would make of it.
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "__proto__") {
          L.unsupported("SC1090", p, "a `__proto__: value` entry in an object literal (it sets the object's prototype, GH #244)");
        }
      }
    }
    // ... and the Object statics that list, copy, describe or seal it
    // (`Object.assign({}, globalThis)`): some lower statically over the
    // checker's `typeof globalThis`, so they stop here, by name.
    // `Object.assign(globalThis, { k, … })` installs globals (global-object-assign.ts).
    if (ts.isCallExpression(expr)) {
      const installs = lowerGlobalObjectAssign(L, expr);
      if (installs !== null) return installs;
    }
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.expression) &&
        expr.expression.expression.text === "Object" && GLOBAL_REFLECT_STATICS.has(expr.expression.name.text) &&
        expr.arguments.some((a) => isGlobalBox(L, a)) && L.isStdlibGlobal(expr.expression.expression, "Object")) {
      L.unsupported("SC1090", expr, `Object.${expr.expression.name.text} over globalThis (reflecting over the global object's own properties)`);
    }
    if (
      (ts.isObjectLiteralExpression(expr) || ts.isArrayLiteralExpression(expr)) &&
      (() => {
        // Unit H (S115 (d)): a literal SPREADING an island value (`[...x]`,
        // `{ ...x }` with `x: any`) builds as the island literal — the
        // copy-out idiom — and enters a typed slot as a fresh value,
        // element- / field-checked by the exit.
        // Units U3 + U4: a JavaScript literal the object model reaches
        // (objmodel/es5-analysis.ts collectEs5) is a dynamic object.
        // (One with a runtime computed key — a symbol key — builds through
        // the runtime-keyed dynamic literal below instead: the island
        // literal has no computed-key form.)
        // S125-L (M4): an options bag on the dynamic arm is the dynamic
        // object Node builds, and so is every literal nested in it
        // (dyn-arm-bag.ts).
        // S125 (M) (A): so is a for-of head literal on the arm
        // (dyn-arm-forof.ts).
        if (L.sharedDynamic && ((ts.isObjectLiteralExpression(expr) && armBag(L, expr)) || (ts.isArrayLiteralExpression(expr) && armForOfLiteral(L, expr)) || bagPart(L, expr))) return true;
        if (L.es5 !== null && L.es5.lits.has(expr)) {
          return !(ts.isObjectLiteralExpression(expr) && L.sharedDynamic && !L.engine && expr.properties.some((p) => {
            const n = ts.isSpreadAssignment(p) ? undefined : p.name;
            return n !== undefined && ts.isComputedPropertyName(n) && literalComputedKey(L, n) === null;
          }));
        }
        const islandSrc = (e: ts.Expression): boolean =>
          (L.typeOf(e).flags & ts.TypeFlags.Any) !== 0 || L.mapTypeOf(L.typeOf(e))?.kind === "jsval";
        if (L.dynamic && (ts.isObjectLiteralExpression(expr)
          ? expr.properties.some((p) => ts.isSpreadAssignment(p) && islandSrc(p.expression))
          : expr.elements.some((el) => ts.isSpreadElement(el) && islandSrc(el.expression)))) {
          return true;
        }
        const ctxTs = L.checker.getContextualType(expr);
        const mapped = (ctxTs ? L.mapTypeOf(ctxTs) : null) ?? L.mapTypeOf(L.typeOf(expr));
        // An `unknown` slot (console.log's `...data`, an `unknown` binding)
        // taking a literal of island members: the island literal, which
        // the slot then wraps.
        if (L.dynamic && mapped?.kind === "dyn" && L.mapTypeOf(L.typeOf(expr))?.kind === "jsval") return true;
        if (mapped?.kind !== "jsval") return false;
        // The one-world lanes without the engine: a literal whose own type
        // is a static composite the island cannot hold (a class instance,
        // a Map/Set, a RegExp, an accessor inside) builds statically, as
        // it did when `any` had no mapping; its consumer takes the typed
        // value (inspect, console.log) or the checked-dynamic box.
        if (L.sharedDynamic && !L.engine) {
          const own = L.mapTypeOf(L.typeOf(expr));
          if ((own?.kind === "record" || own?.kind === "array") && !L.boundarySafe(own) && !L.jsvalLiftable(own)) return false;
        }
        // With or without --dynamic (a TypeScript program on the one-world
        // lanes builds the same module either way when it never reaches
        // the engine, and refuses the same way when it cannot build):
        if (L.sharedDynamic) {
          // A computed key: the island literal has no form for it; the
          // static build (an index-signature record) does, as before U1a.
          if (ts.isObjectLiteralExpression(expr) && expr.properties.some((p) => !ts.isSpreadAssignment(p) && p.name !== undefined && ts.isComputedPropertyName(p.name))) return false;
          // An argument of a STANDARD-LIBRARY call whose parameter is
          // `any` (Object.is, util.inspect, assert, JSON.stringify): the
          // library has a static lowering over the literal's own type,
          // which it took when `any` had no mapping.
          const own = L.mapTypeOf(L.typeOf(expr));
          if ((own?.kind === "record" || own?.kind === "array") && stdlibAnyArgument(L, expr)) return false;
          // The source of a destructuring assignment (`[h, ...t] = [1, 2,
          // 3]`): its contextual type is the PATTERN's (a rest element
          // reads `any[]`), not a slot's — the literal builds its own
          // static type, as before U1a.
          const parent = expr.parent;
          if ((own?.kind === "record" || own?.kind === "array") && ts.isBinaryExpression(parent) && parent.right === expr &&
              parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
              (ts.isArrayLiteralExpression(parent.left) || ts.isObjectLiteralExpression(parent.left))) return false;
        }
        // The tsgo readonly-[] panic repair (see lowerArrayLiteral): an
        // EMPTY array literal under a const assertion is the empty tuple —
        // its `any` answer is a panicked query, not an island slot.
        if (ts.isArrayLiteralExpression(expr) && expr.elements.length === 0 && underConstAssertion(expr)) {
          return false;
        }
        // A JS variable INITIALIZER whose BINDING registered as a
        // checked-dynamic module global (the typedef-annotated
        // doc-builder consts whose JSDoc types degraded — DYN slots):
        // the island build could never land (no engine→dyn crossing
        // exists), so the literal takes its own world's path instead —
        // the dyn literal, or a static record the slot converts.
        if (
          isJsSourceFile(expr.getSourceFile()) &&
          ts.isVariableDeclaration(expr.parent) &&
          expr.parent.initializer === expr &&
          ts.isIdentifier(expr.parent.name)
        ) {
          const bindSym = L.checker.getSymbolAtLocation(expr.parent.name);
          const g = bindSym ? L.globalsBySymbol.get(bindSym) : undefined;
          if (g?.type.kind === "dyn") return false;
        }
        // A PROJECT-DECLARED contextual type that only ABSORBED to the
        // island (a doc-builder typedef whose field's JSDoc type
        // reference degraded to checker-`any` — the tsgo multi-file
        // value-as-type residue) is not an npm slot: when the literal's
        // OWN type maps statically, it builds that way — the binding's
        // checked-dynamic slot takes the dyn conversion. Genuinely
        // island slots (npm .d.ts provenance, plain `any`) keep the
        // native build.
        if (ctxTs !== undefined && (ctxTs.flags & ts.TypeFlags.Any) === 0) {
          // Intersection/tuple typedefs (`Line & {readonly soft: true}`)
          // carry provenance on the ALIAS symbol.
          const sym = ctxTs.getSymbol() ?? ctxTs.getAliasSymbol();
          const decls = sym ? L.checker.declarationsOf(sym) : [];
          const projectDeclared =
            decls.length > 0 &&
            decls.every((d) => {
              const sf = d.getSourceFile();
              return !sf.isDeclarationFile && !sf.fileName.includes("/node_modules/");
            });
          if (projectDeclared) {
            const own = L.mapTypeOf(L.typeOf(expr));
            if (own?.kind === "record" || own?.kind === "array") return false;
          }
        }
        return true;
      })()
    ) {
      if (ts.isObjectLiteralExpression(expr)) {
        // Two engine literals when a CONDITIONAL spread participates
        // (`{ a, ...(c ? { k: v } : {}) }` — the optional-key idiom): the
        // whole literal becomes `c ? objLit(with) : objLit(without)`. The
        // shared properties' nodes ride BOTH arms (exactly one arm
        // evaluates, so each property still evaluates once); the reorder
        // of `c` before earlier properties is unobservable because the
        // condition must be a side-effect-free read. The spread arm's keys
        // are truly ABSENT when the empty arm is taken — engine-exact
        // (`"k" in o` is false), which the static record path can't say.
        const argsWithout: IrExpr[] = [];
        const argsWith: IrExpr[] = [];
        const getters: { name: string; fn: IrExpr; loc: SrcLoc }[] = [];
        let spread: { cond: IrExpr; whenTrue: boolean } | null = null;
        // A MEMBER a JS file cannot lower or marshal: defer like a
        // statement fence, shaped by what the member IS. A FUNCTION-shaped
        // member (a generic function as a value, a signature with
        // checked-dynamic parameters — the doc-builder public aggregate's
        // degraded pieces) becomes a host closure that THROWS the captured
        // diagnostic when invoked — building the aggregate compiles and
        // only a CALL through the island stops the run. A DATA-shaped
        // member must NOT become a callable (the retired fence box's
        // silent wrong answers: typeof said "function", downstream errors
        // blamed the wrong thing — the withPlugins `plugins:` slot), so it
        // defines through the engine's getter machinery instead: READING
        // the member throws the diagnostic — the honest granularity, since
        // using the value is exactly what cannot be answered. `getterName`
        // null keeps the closure shape (function-shaped members, and the
        // conditional-spread arms where getters cannot combine).
        const islandMemberFence = (diagsBefore: number, err: unknown, valueNode: ts.Node, getterName: string | null = null): IrExpr | null => {
          if (
            !(err instanceof PoisonError) ||
            !isJsSourceFile(expr.getSourceFile()) ||
            // Units U3 + U4: a literal the object model reaches stops at its
            // construction, never as a getter an observer would print
            (L.es5 !== null && L.es5.lits.has(expr)) ||
            L.diagSink !== null ||
            L.diags.length <= diagsBefore ||
            L.diags.slice(diagsBefore).some((d) => d.code === "SC9001")
          ) {
            throw err;
          }
          const captured = L.diags.splice(diagsBefore);
          L.runtimeFences.record("rejected", ...captured);
          const first = captured[0]!;
          const pos = ts.getLineAndCharacterOfPosition(
            L.program.getSourceFile(first.loc.file) ?? expr.getSourceFile(),
            first.loc.start,
          );
          // One stub per definition (island/marshal-in.ts stubByDefinition): the
          // member's own function object, shared with every other crossing
          // of it.
          const defKey = fnDefinitionOf(L, valueNode);
          // A function-shaped member whose definition is not one object per
          // run (unnamed, or evaluated per call / per iteration) stops by
          // name: a shared stand-in would compare equal and share
          // properties where Node's objects do not.
          if (getterName === null && (defKey === undefined || !evaluatedOnce(defKey))) {
            const vloc = locOf(valueNode);
            return fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: vloc } as IrExpr, "SC1090",
              `a function value defined inside a function body or a loop crossing into dynamic code (each evaluation is a new function object in Node; this build's stand-in would be one shared object) is not supported yet [SC1090 at ${vloc.file}:${ts.getLineAndCharacterOfPosition(valueNode.getSourceFile(), valueNode.getStart()).line + 1}]`, vloc);
          }
          const reused = defKey === undefined ? undefined : stubByDefinition(L).get(defKey);
          const fnName = reused ?? `%fn${L.lambdaCounter++}_islfence`;
          if (defKey !== undefined && reused === undefined) stubByDefinition(L).set(defKey, fnName);
          if (reused === undefined) L.liftedFns.push({
            name: fnName,
            params: [],
            returnType: VOID,
            locals: [],
            captures: [],
            body: [
              {
                kind: "runtimeFence",
                code: first.code,
                message: `${first.message} [${first.code} at ${first.loc.file}:${pos.line + 1}]`,
                loc: locOf(valueNode),
              },
            ],
            loc: locOf(valueNode),
          });
          const fence: IrExpr = { kind: "closure", fnName, captures: [], type: funcOf([], VOID), loc: locOf(valueNode) };
          if (getterName !== null) {
            getters.push({ name: getterName, fn: L.jsvalIn(fence, valueNode), loc: locOf(valueNode) });
            return null;
          }
          // A function-shaped member: the stub's box reports the member's
          // own definition (name, length, kind, source), as Node does; only
          // a call through it stops by name.
          const lifted = L.jsvalIn(fence, valueNode);
          const facts = boxFactsOf(L, valueNode);
          return lifted.kind === "jsMarshal" ? { ...lifted, ...(facts ?? { fnProto: FN_PROTO_STUB }) } : lifted;
        };
        // The member's SHAPE decides the fence's granularity: syntactic
        // functions and checker-callable values keep the call-time
        // closure; everything else (call results, awaits, data reads —
        // the withPlugins `plugins:` shape) fences at the READ.
        const funcShapedMember = (p: ts.ObjectLiteralElementLike): boolean => {
          if (ts.isMethodDeclaration(p)) return true;
          const src: ts.Node | null = ts.isPropertyAssignment(p)
            ? p.initializer
            : ts.isShorthandPropertyAssignment(p)
              ? p.name
              : null;
          if (!src || !ts.isExpression(src)) return true; // unknown form: keep the closure shape
          let inner: ts.Expression = src;
          while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
          if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) return true;
          return L.checker.getCallSignatures(L.typeOf(src)).length > 0;
        };
        // GH #181: a getter's own-key position is its SOURCE position, as
        // in Node. The literal holds a placeholder (the engine undefined)
        // at that position, and defineGetter, which runs right after the
        // literal is built, replaces its value in place (objPut keeps an
        // existing key where it is), so a data member written after the
        // getter still enumerates after it. (Getters never combine with a
        // conditional spread, so only the plain literal takes the slot.)
        const pushGetterSlot = (name: ts.Identifier | ts.StringLiteral, at: ts.Node): void => {
          argsWithout.push(
            { kind: "jsMarshal", value: { kind: "strLit", value: name.text, type: STRING, loc: locOf(name) }, type: JSVAL, loc: locOf(name) },
            { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: locOf(at) },
          );
        };
        const pushProp = (
          name: ts.Identifier | ts.StringLiteral,
          value: IrExpr,
          valueNode: ts.Node,
          into: IrExpr[][],
        ): void => {
          const diagsBefore = L.diags.length;
          let marshaled: IrExpr;
          try {
            marshaled = L.jsvalIn(value, valueNode);
          } catch (err) {
            // A value that LOWERED but cannot cross (a promise, a class
            // instance): func-typed values keep the call-time closure;
            // data-shaped values fence at the read (the getter), unless a
            // conditional spread owns the literal (getters cannot combine).
            const asGetter = value.type.kind !== "func" && spread === null;
            const fence = islandMemberFence(diagsBefore, err, valueNode, asGetter ? name.text : null);
            if (fence === null) {
              // Registered as a fence getter: its key keeps its position.
              pushGetterSlot(name, valueNode);
              return;
            }
            marshaled = fence;
          }
          for (const args of into) {
            args.push({
              kind: "jsMarshal",
              value: { kind: "strLit", value: name.text, type: STRING, loc: locOf(name) },
              type: JSVAL, loc: locOf(name),
            });
            args.push(marshaled);
          }
        };
        const spreadSrcs: IrExpr[] = [];
        let sawPlainProp = false;
        for (const prop of expr.properties) {
          if (ts.isSpreadAssignment(prop)) {
            const cs = conditionalSpreadOf(prop.expression);
            if (cs && cs !== "unsupported" && !spread) {
              if (spreadSrcs.length > 0) {
                L.unsupported(
                  "SC1090",
                  prop,
                  "a conditional spread mixed with plain spreads in an 'any'-typed object literal",
                );
              }
              const cond = L.lowerCondition(cs.cond);
              if (!pureCondExpr(cond)) {
                L.unsupported(
                  "SC1090",
                  prop,
                  "conditional spreads with effectful conditions in an 'any'-typed object literal (bind the condition to a const first)",
                );
              }
              spread = { cond, whenTrue: cs.whenTrue };
              for (const p of cs.props) {
                const v = ts.isPropertyAssignment(p) ? L.lowerExpr(p.initializer) : L.lowerShorthandValue(p);
                pushProp(p.name, v, p, [argsWith]);
              }
              continue;
            }
            // A PLAIN spread (`{ ...options, plugins }` — the withPlugins
            // argument-rebuild shape): the source copies into the fresh
            // engine object through the spec's CopyDataProperties (the
            // objSpread op). Spreads must precede explicit properties
            // (the composition applies explicit keys AFTER the copies —
            // JS's later-wins — which a spread after them would invert);
            // mixing with a conditional spread keeps the fence.
            if (cs === undefined || cs === null) {
              if (sawPlainProp || spread) {
                L.unsupported(
                  "SC1090",
                  prop,
                  "object spread after explicit properties (or mixed with a conditional spread) in an 'any'-typed object literal — spreads must come first",
                );
              }
              spreadSrcs.push(L.jsvalIn(L.lowerExpr(prop.expression), prop.expression));
              continue;
            }
            L.unsupported(
              "SC1090",
              prop,
              "this spread form in an 'any'-typed object literal (one `...(c ? { k: v } : {})` conditional spread is supported — bind other shapes to a const and set keys explicitly)",
            );
          }
          sawPlainProp = true;
          // `name: value`, the shorthand `{ name }` (the value is the
          // identifier itself, resolved through the shorthand VALUE symbol
          // like the static record path), and METHODS — `{ load() {...} }`
          // is a function expression under a shorthand name, marshaled
          // like any closure value (this-uses keep the static path's
          // rejection); everything else keeps the fence. Identifier and
          // string-literal keys — engine property names have no
          // identifier restriction ("content-type").
          const name = prop.name;
          // A GET accessor (`get root() { return ROOT_INDENT; }` — the
          // doc-printer's self-referential root-indent shape): the body
          // lowers as a zero-param closure marshaled into the engine, and
          // the property defines through the engine's own getter
          // machinery AFTER the literal builds (the defineGetter op) —
          // reads through the handle invoke it natively. `this` in the
          // body keeps the object-method rejection; setters stay fenced.
          if (ts.isGetAccessorDeclaration(prop) && prop.body && name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) {
            // JavaScript: `this` is the receiver the getter runs with.
            if (!isJsSourceFile(expr.getSourceFile())) L.rejectThisInObjectMethod(prop.body);
            const gfn = L.jsvalIn(L.lowerLambda(prop), prop);
            // Units U3 + U4: an accessor's function is named `get <key>`
            {
              let box: IrExpr = gfn;
              while (box.kind === "jsMarshal" && box.value.kind !== "closure" && box.value.kind !== "varRef") box = box.value;
              if (box.kind === "jsMarshal" || box.kind === "dynFrom") (box as { fnName?: string }).fnName = `get ${name.text}`;
            }
            getters.push({ name: name.text, fn: gfn, loc: locOf(prop) });
            pushGetterSlot(name, prop);
            continue;
          }
          // A member VALUE that cannot lower at all (a generic function
          // referenced as a value — the aggregate's `align`): the same
          // call-time fence deferral pushProp applies to marshal failures.
          let value: IrExpr | null = null;
          const valueDiagsBefore = L.diags.length;
          try {
            value = ts.isPropertyAssignment(prop)
              ? L.lowerExpr(prop.initializer)
              : ts.isShorthandPropertyAssignment(prop)
                ? L.lowerShorthandValue(prop)
                : ts.isMethodDeclaration(prop) && prop.body
                  ? (isJsSourceFile(expr.getSourceFile()) || L.rejectThisInObjectMethod(prop.body), L.lowerLambda(prop))
                  : null;
          } catch (err) {
            const nameText =
              name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;
            const asGetter = nameText !== null && spread === null && !funcShapedMember(prop);
            value = islandMemberFence(valueDiagsBefore, err, prop, asGetter ? nameText : null);
            if (value === null) {
              // Registered as a fence getter: its key keeps its position.
              if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) pushGetterSlot(name, prop);
              continue;
            }
          }
          if (value && name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) {
            pushProp(name, value, prop, [argsWithout, argsWith]);
          } else {
            // A COMPUTED key (`{[k]: v}`) fences here regardless of what
            // `k` evaluates to at runtime — "__proto__" included, so the
            // wasm backend's own literal-key "__proto__" refusal
            // (assembler/expr/jsop/values.ts's jsOp:objLit-proto-key, review
            // round 3 R3)
            // never needs to worry about this form reaching it at all.
            L.unsupported(
              "SC1090",
              prop,
              "this property form in an 'any'-typed object literal (only `name: value`, shorthand names, methods, and get accessors are supported)",
            );
          }
        }
        const withGetters = (obj: IrExpr): IrExpr =>
          getters.reduce<IrExpr>(
            (acc, g) => ({
              kind: "jsOp",
              op: "defineGetter",
              args: [
                acc,
                { kind: "jsMarshal", value: { kind: "strLit", value: g.name, type: STRING, loc: g.loc }, type: JSVAL, loc: g.loc },
                g.fn,
              ],
              type: JSVAL,
              loc: g.loc,
            }),
            obj,
          );
        if (!spread) {
          if (spreadSrcs.length === 0) {
            return withGetters({ kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc });
          }
          // Plain spreads compose left to right onto a fresh object, the
          // explicit properties merging LAST (JS's later-wins): spread
          // sources evaluate before later property values by nesting
          // order, exactly the source order.
          let acc: IrExpr = { kind: "jsOp", op: "objLit", args: [], type: JSVAL, loc };
          for (const src of spreadSrcs) {
            acc = { kind: "jsOp", op: "objSpread", args: [acc, src], type: JSVAL, loc };
          }
          if (argsWithout.length > 0) {
            acc = {
              kind: "jsOp",
              op: "objSpread",
              args: [acc, { kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc }],
              type: JSVAL,
              loc,
            };
          }
          return withGetters(acc);
        }
        if (getters.length > 0) {
          L.unsupported("SC1090", expr, "get accessors combined with conditional spreads in an 'any'-typed object literal");
        }
        const withLit: IrExpr = { kind: "jsOp", op: "objLit", args: argsWith, type: JSVAL, loc };
        const withoutLit: IrExpr = { kind: "jsOp", op: "objLit", args: argsWithout, type: JSVAL, loc };
        return {
          kind: "ternary",
          cond: spread.cond,
          then: spread.whenTrue ? withLit : withoutLit,
          else_: spread.whenTrue ? withoutLit : withLit,
          type: JSVAL,
          loc,
        };
      }
      const firstSpread = expr.elements.findIndex(ts.isSpreadElement);
      if (firstSpread >= 0) {
        // SPREAD elements in an island array literal (`[...xs, 9]` over an
        // `any[]` — the island array itself, SEMANTICS.md S014's unit-H
        // amendment): the leading elements build the engine array, then
        // each later element appends in source order — a spread through
        // the engine's own `push(...src)` (its iterator protocol and V8's
        // spread TypeError texts), a plain element through `push(v)`.
        const acc = L.declareHiddenLocal("%arrlit", JSVAL);
        const accRef = (): IrExpr => ({ kind: "varRef", localId: acc.id, type: JSVAL, loc });
        const str = (value: string): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value, type: STRING, loc }, type: JSVAL, loc });
        const stmts: IrStmt[] = [{
          kind: "varDecl",
          localId: acc.id,
          init: {
            kind: "jsOp",
            op: "arrLit",
            ...islandLitElems(L, expr.elements.slice(0, firstSpread)),
            type: JSVAL,
            loc,
          },
          loc,
        }];
        for (const el of expr.elements.slice(firstSpread)) {
          if (ts.isSpreadElement(el)) {
            const lowered = L.lowerExpr(el.expression);
            // A typed array of primitives spreads VALUES: no part of it is
            // shared, so its crossing needs no copy check.
            const src = L.jsvalIn(lowered, el.expression);
            // The source drains through the iterator protocol with V8's
            // ARRAY-literal wording for a non-iterable (`n is not
            // iterable`, `f is not a function or its return value is not
            // iterable`), never the call-spread text; the drained elements
            // then append in order.
            const pack: IrExpr = {
              kind: "libCall",
              fn: "dyn.iterPack",
              args: [
                { kind: "dynFromJsval", value: src, type: DYN, loc },
                { kind: "strLit", value: arraySpreadSpelling(el.expression), type: STRING, loc },
              ],
              type: DYN,
              loc,
            };
            stmts.push({
              kind: "exprStmt",
              expr: {
                kind: "jsOp",
                op: "callSpread",
                name: v8SpreadSpelling(el.expression.getText()),
                args: [
                  accRef(),
                  { kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc },
                  { kind: "jsMarshal", value: pack, type: JSVAL, loc },
                  str("push"),
                  str("push"),
                ],
                type: JSVAL,
                loc,
              },
              loc,
            });
          } else {
            if (ts.isOmittedExpression(el) && L.undefSlots) {
              // A hole after a spread (GH #214 H3): the length steps past
              // it, as the literal's evaluation does (the next element, or
              // nothing, then lands after it).
              stmts.push(islandHoleStep(accRef(), loc));
              continue;
            }
            const v = L.jsvalIn(L.lowerExpr(el), el);
            stmts.push({
              kind: "exprStmt",
              expr: { kind: "jsOp", op: "callMethod", name: "push", args: [accRef(), v], type: JSVAL, loc },
              loc,
            });
          }
        }
        return { kind: "seqExpr", stmts, result: accRef(), type: JSVAL, loc };
      }
      return { kind: "jsOp", op: "arrLit", ...islandLitElems(L, expr.elements), type: JSVAL, loc };
    }
    if (ts.isTypeOfExpression(expr)) {
      const ambTypeof = lowerAmbientGlobalTypeof(L, expr);
      if (ambTypeof !== null) return ambTypeof;
      // `typeof queueMicrotask` / `typeof DOMException` on a STDLIB global
      // whose declared type is callable or constructable: folds to
      // "function" BEFORE the operand lowers — the identity-token story
      // (JS files) deliberately represents these values as strings, and
      // the TS-file fence would name a value the program never needs; an
      // identifier read has no side effects to preserve. Node's answer for
      // every function and constructor global is "function" (the harness's
      // `typeof queueMicrotask === 'function'` probes). Shadowing locals
      // have non-stdlib symbols and keep the ordinary path.
      if (ts.isIdentifier(expr.expression)) {
        // The CommonJS module globals in a file Node loads as an ES
        // module (.mjs, ESM syntax, or a package.json "type": "module"
        // scope — board #281): never defined there, and `typeof` of an
        // unbound name is "undefined" (no ReferenceError).
        const name = expr.expression.text;
        if (
          (name === "require" || name === "__filename" || name === "__dirname") &&
          L.isStdlibGlobal(expr.expression, name) &&
          isNodeEsmFile(expr.getSourceFile())
        ) {
          return { kind: "strLit", value: "undefined", type: STRING, loc };
        }
        const sym = L.checker.getSymbolAtLocation(expr.expression);
        if (L.isStdlibSymbol(sym)) {
          const t = L.typeOf(expr.expression);
          if (
            L.checker.getCallSignatures(t).length > 0 ||
            L.checker.getConstructSignatures(t).length > 0
          ) {
            return { kind: "strLit", value: "function", type: STRING, loc };
          }
        }
      }
      // `typeof Math` / `typeof process` / `typeof globalThis.console`
      // (any spelling of a stdlib global, aliases included) whose declared
      // type is a non-callable OBJECT type: "object", before the operand
      // lowers — a JavaScript source's operand would otherwise be the
      // identity token's string carrier and answer "string" (GH #74).
      {
        let target: ts.Expression = expr.expression;
        while (ts.isParenthesizedExpression(target)) target = target.expression;
        if (stdlibGlobalNameOf(L, target) !== null) {
          const t = L.typeOf(target);
          if (L.checker.getCallSignatures(t).length > 0 || L.checker.getConstructSignatures(t).length > 0) {
            return { kind: "strLit", value: "function", type: STRING, loc };
          }
          if ((t.flags & ts.TypeFlags.Object) !== 0) {
            return { kind: "strLit", value: "object", type: STRING, loc };
          }
        }
        // `typeof process.cwd`: a stdlib global's own non-optional METHOD
        // member is a function in Node; the member itself has no value
        // form here (its calls lower at call sites only).
        if (
          ts.isPropertyAccessExpression(target) &&
          !target.questionDotToken &&
          stdlibGlobalNameOf(L, target.expression) !== null &&
          L.isStdlibMember(target) &&
          L.checker.getCallSignatures(L.typeOf(target)).length > 0
        ) {
          return { kind: "strLit", value: "function", type: STRING, loc };
        }
        // `typeof process.getuid` / `getgid`: @types/node types them
        // optional (`getuid?: () => number`, absent on Windows), but on
        // every POSIX host the builds target they are methods: "function".
        if (
          ts.isPropertyAccessExpression(target) &&
          !target.questionDotToken &&
          (target.name.text === "getuid" || target.name.text === "getgid") &&
          stdlibGlobalNameOf(L, target.expression) === "process" &&
          L.isStdlibMember(target)
        ) {
          return { kind: "strLit", value: "function", type: STRING, loc };
        }
      }
      // A Timeout/Immediate handle is an OBJECT in Node (`typeof timer ===
      // "object"` is the defensive unref probe); the numeric timer id is
      // only scriptc's representation of it, so the f64 fold below would
      // answer "number". The operand still evaluates.
      // Only where the value IS the numeric handle (a traced call typed
      // Immediate may lower to something else: S092's undefined answer).
      if (
        (isTimerHandleTyped(L, expr.expression, "Timeout") || isTimerHandleTyped(L, expr.expression, "Immediate")) &&
        probeLower(L, expr.expression)?.type.kind === "f64"
      ) {
        const handle = L.lowerExpr(expr.expression);
        const obj: IrExpr = { kind: "strLit", value: "object", type: STRING, loc };
        if (mayHoldSlotUndef(L, handle)) {
          return bindOnce(L, handle, loc, (read) => ({
            kind: "ternary",
            cond: isUndefExpr(read, false, loc),
            then: { kind: "strLit", value: "undefined", type: STRING, loc },
            else_: obj,
            type: STRING,
            loc,
          }));
        }
        return droppableStatic(handle) ? obj : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: handle, loc }], result: obj, type: STRING, loc };
      }
      // Island values ask the engine; static primitives constant-fold to
      // the JS answer (the operand still evaluates — JS evaluates typeof
      // operands too — but primitives here are side-effect-free varRefs/
      // literals after lowering, so folding away the value is safe only
      // when the operand is trivial; otherwise keep it simple and reject).
      let operand = L.lowerExpr(expr.expression);
      if (operand.type.kind === "jsval") {
        return { kind: "jsOp", op: "typeof", args: [operand], type: STRING, loc };
      }
      // (GH #245 review) a read that lowered to the bare undefined / null
      // unit (an absent member of a JavaScript literal: `typeof o.stack`)
      // has no side effect: its typeof folds (it was an internal compiler
      // error).
      {
        // (through the pass-through wrappers a slot coercion may add, and a
        // sequence whose statements run first — Unit U's undefined-receiver
        // guard: `typeof o.missing`)
        const stmts: IrStmt[] = [];
        let u0: IrExpr = operand;
        for (;;) {
          if (u0.kind === "upcast" || u0.kind === "downcast" || u0.kind === "unionWrap") u0 = (u0 as unknown as { value: IrExpr }).value;
          else if (u0.kind === "seqExpr") {
            stmts.push(...(u0 as IrExpr & { kind: "seqExpr" }).stmts);
            u0 = (u0 as IrExpr & { kind: "seqExpr" }).result;
          } else break;
        }
        if (u0.kind === "unitLit") {
          const lit: IrExpr = { kind: "strLit", value: u0.unit === "null" ? "object" : "undefined", type: STRING, loc };
          return stmts.length === 0 ? lit : { kind: "seqExpr", stmts, result: lit, type: STRING, loc };
        }
      }
      // A checker-narrowed dyn read arrives as a VALIDATED extraction
      // (maybeNarrow's dynCheck bridge). typeof needs no extraction — the
      // dyn kind table answers the question directly, and answers it even
      // where the flow type lied (the extraction would throw instead) —
      // so unwrap back to the dyn value and take the dyn.typeof path.
      if (operand.kind === "dynCheck" && operand.value.type.kind === "dyn") {
        operand = operand.value;
      }
      const FOLD: Partial<Record<string, string>> = {
        f64: "number", string: "string", bool: "boolean", func: "function",
        array: "object", object: "object", record: "object",
        symbol: "symbol", bigint: "bigint",
        map: "object", set: "object", promise: "object", bytes: "object",
        regexp: "object", generator: "object", classval: "function",
        undefinedT: "undefined", nullT: "object",
      };
      // GH #142: a function-with-properties hybrid (`(() => T) & { a }`,
      // types.ts's chalk shape) is a record carrying its callable in the
      // reserved `%call` slot — but the JS value is the function.
      const folded = L.hybridCallUnwrap(operand) !== operand ? "function" : FOLD[operand.type.kind];
      if (folded && mayHoldSlotUndef(L, operand)) {
        // Unit U (SEMANTICS.md S119): a plain-typed value may still hold
        // undefined on the WasmGC lanes — ask it at run time.
        return bindOnce(L, operand, loc, (read) => ({
          kind: "ternary",
          cond: isUndefExpr(read, false, loc),
          then: { kind: "strLit", value: "undefined", type: STRING, loc },
          else_: { kind: "strLit", value: folded, type: STRING, loc },
          type: STRING,
          loc,
        }));
      }
      if (folded && droppableStatic(operand)) {
        return { kind: "strLit", value: folded, type: STRING, loc };
      }
      // An operand with effects (a host read such as a stat field or a
      // FileHandle's fd): it evaluates once, as JS evaluates typeof's
      // operand, and the answer is its type's.
      if (folded) {
        const lit: IrExpr = { kind: "strLit", value: folded, type: STRING, loc };
        return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: operand, loc }], result: lit, type: STRING, loc };
      }
      // A union operand: every arm's typeof answer is static, so the value
      // form is a ternary chain over runtime TAG tests (arms grouped by
      // answer; the last group needs no test). The operand rides several
      // tests, so only side-effect-free reads compose — and when every arm
      // agrees the whole expression folds to that one string (dropping only
      // the pure read, the trust-the-checker bet lowerUnitComparison makes).
      if (operand.type.kind === "union" && pureReemittable(operand)) {
        const def = L.unions.get(operand.type.unionId);
        const answers = def?.arms.map((a) => typeofAnswer(L, a));
        if (def && answers && answers.every((s): s is string => s !== null)) {
          const groups = new Map<string, number[]>();
          answers.forEach((s, i) => groups.set(s, [...(groups.get(s) ?? []), i]));
          const ordered = [...groups.entries()];
          let result: IrExpr = { kind: "strLit", value: ordered[ordered.length - 1]![0], type: STRING, loc };
          for (const [answer, tags] of ordered.slice(0, -1).reverse()) {
            let test: IrExpr = { kind: "unionIsTag", unionId: operand.type.unionId, tag: tags[0]!, negated: false, value: operand, type: BOOL, loc };
            for (const t of tags.slice(1)) {
              test = { kind: "logical", op: "||", left: test, right: { kind: "unionIsTag", unionId: operand.type.unionId, tag: t, negated: false, value: operand, type: BOOL, loc }, type: BOOL, loc };
            }
            result = { kind: "ternary", cond: test, then: { kind: "strLit", value: answer, type: STRING, loc }, else_: result, type: STRING, loc };
          }
          // Unit U (SEMANTICS.md S119): a union with no undefined arm
          // still holds undefined on the WasmGC lanes (its reserved tag,
          // which no arm test above matches).
          if (L.undefSlots && !def.arms.some((a) => a.kind === "undefinedT")) {
            result = { kind: "ternary", cond: isUndefExpr(operand, false, loc), then: { kind: "strLit", value: "undefined", type: STRING, loc }, else_: result, type: STRING, loc };
          }
          return result;
        }
      }
      if (operand.type.kind === "dyn") {
        // Bare typeof on a dyn value: the runtime's kind→string table
        // (null answers "object", boxed closures "function" — JS-exact
        // for every dyn kind; "bigint"/"symbol" have no producers).
        return { kind: "libCall", fn: "dyn.typeof", args: [operand], type: STRING, loc };
      }
      L.unsupported("SC1090", expr, "typeof expressions on statically-typed values");
    }
    if (ts.isIdentifier(expr)) {
      if (L.isSelfReference(expr)) {
        return { kind: "selfRef", type: L.ctx.selfType!, loc };
      }
      // `arguments` in a variadic JS function (the rest-marked form): the
      // synthetic trailing dyn-array param — lambdaSignature marked the
      // type and lowerLambda declared the local.
      if (expr.text === "arguments" && L.ctx.argumentsLocal) {
        return { kind: "varRef", localId: L.ctx.argumentsLocal.id, type: DYN, loc };
      }
      // A `const x = promisify(execFile)` binding as a VALUE: the
      // promisified function never exists at runtime (its calls lower to
      // the interned async-exec helper) — call it directly.
      {
        const sym = L.resolveValueSymbol(expr);
        if (sym && L.promisifiedExecFile.has(sym)) {
          L.unsupported(
            "SC1090",
            expr,
            `a promisified execFile as a value (call '${expr.text}' directly)`,
          );
        }
      }
      // Union-typed bindings read through tsc's control-flow narrowing:
      // when the checker types this USE as a single arm, maybeNarrow
      // bridges the tagged representation with a unionNarrow.
      const local = L.resolveLocal(expr);
      if (local) {
        if (local.type.kind === "caught") return L.caughtRead(expr, local, loc);
        return L.maybeNarrow({ kind: "varRef", localId: local.id, type: local.type, loc }, expr);
      }
      // `import x = N.y` aliases resolve transparently through globalOf/
      // fnSigOf below; their source-order guards live here (a no-op for
      // every non-import= binding — see namespaces/order-fences.ts).
      fenceEarlyAliasUse(L, expr, expr);
      const g = L.globalOf(expr);
      // Unit U2b (dyn-arm-spec.ts): a module-scope speculative binding read
      // where no split fixed its arm — the next pass binds it eagerly.
      if (g && L.specBindings.size > 0) {
        const sym = L.resolveValueSymbol(expr);
        const spec = sym ? L.specBindings.get(sym) : undefined;
        if (spec !== undefined && spec.owner === null && !L.specFixed.has(sym!)) {
          L.specRetry.add(spec.key);
          L.unsupported("SC1090", expr, "a speculative typed binding read outside its split (internal: retried without speculation)");
        }
      }
      if (g) {
        // A global typed by a class that never REGISTERED (its collection
        // fenced): the initializing assignment never lowered, so the read
        // can only observe garbage — and the emitter would name a struct
        // that does not exist. The blocked-binding cascade names the use;
        // without this the validator's registration check ICEs on the live
        // reference (`@this {T}` inference — signature 07).
        if (L.typeNamesUnregisteredClass(g.type)) {
          L.pushDiag(blockedBindingUseDiag(expr.text, loc));
          throw new PoisonError();
        }
        return L.maybeNarrow({ kind: "varRef", localId: g.id, type: g.type, loc }, expr);
      }
      // `undefined` — tsc's intrinsic global (a local shadowing the name
      // resolved above): a unit literal, exactly like the `null` keyword.
      if (expr.text === "undefined" && L.typeOf(expr).flags & ts.TypeFlags.Undefined) {
        return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
      }
      // `__dirname` / `__filename` — the CommonJS module globals: per-
      // MODULE compile-time constants, the containing file's REAL
      // location (Node's exact values when the same tree runs in place;
      // locals shadowing the names resolved above). In a file with ESM
      // syntax Node never defines them (ReferenceError) — fence rather
      // than invent a value there.
      if (
        (expr.text === "__dirname" || expr.text === "__filename") &&
        L.isStdlibGlobal(expr, expr.text)
      ) {
        const sf = expr.getSourceFile();
        if (isNodeEsmFile(sf)) {
          L.unsupported(
            "SC1090",
            expr,
            `'${expr.text}' in an ES module (Node defines the CJS module globals only in CommonJS modules)`,
          );
        }
        // Node's CJS loader names the module by its REAL path (symlinks
        // resolved), so the constants do too.
        const real = realSourcePath(sf.fileName);
        const value = expr.text === "__dirname" ? dirname(real) : real;
        return { kind: "strLit", value, type: STRING, loc };
      }
      const sig = L.fnSigOf(expr);
      if (sig && L.isTopLevelFnSymbol(expr)) {
        // A declared function used as a value: a zero-capture closure. The
        // backend interns one per function so `f === f` holds (JS identity).
        // The value's type is the completed ABI signature — exact-arity, so
        // optional/default/rest declarations pass the value fence first.
        L.noteEdge(sig.name);
        // dynRest slots stay out of the VALUE type's param list (fn.length
        // semantics); the rest marker carries the trailing dyn-array ABI.
        const funcType: IrType = {
          kind: "func",
          params: sig.params.filter((p) => p.mode !== "dynRest").map((p) => p.type),
          ret: sig.returnType,
          ...(sig.params.some((p) => p.mode === "dynRest" || p.mode === "islandRest") ? { rest: true as const } : {}),
          // An island rest (`...args: any[]`): the last declared slot IS the
          // rest array — a boxed call packs the surplus into it (U1b).
          ...(sig.params.some((p) => p.mode === "islandRest") ? { restAbi: "jsval" as const } : {}),
        };
        L.admitFunctionValue(expr, expr, sig.params, funcType);
        return { kind: "closure", fnName: sig.name, captures: [], type: funcType, loc };
      }
      {
        // A generic function as a VALUE: monomorphized by flow — the
        // reference's pinned concrete signature (contextual type or an
        // instantiation expression) names the instance; unpinned
        // references fence inside (lowerGenericFnValue).
        const gfn = L.genericFnOf(expr);
        if (gfn) return L.lowerGenericFnValue(expr, gfn);
      }
      // A CJS export-table ACCESSOR read (`tmpdir.path`, or a destructured
      // binding aliasing one): the getter is a real function of module
      // scope — its body reads module globals, so it lifts like a lambda
      // (interned per declaration) and every read is a call. Node runs the
      // getter per read; so does this.
      {
        const acc = cjsExportAccessorRead(L, expr);
        if (acc) return acc;
      }
      // A binding destructured from a baked constants object
      // (http2.constants / crypto.constants): the literal — the
      // declaration emitted nothing (builtinConstantsDestructureDecl).
      {
        const h2c = L.builtinConstantBindingOf(expr);
        if (h2c) return h2c;
      }
      // Builtin-module import bindings: constants (path.sep, os.EOL) read
      // as interned string literals; functions have no closure
      // representation (they lower to libCall at call sites only); members
      // with no lowering at all fence with the module-qualified name.
      {
        const bi = L.builtinImportOf(expr);
        if (bi) {
          const c = builtinModuleConstExprOf(L, bi.module, bi.member, loc);
          if (c !== undefined) return c;
          // module.builtinModules — the baked Node v24 list, a fresh
          // string[] per read.
          if (bi.module === "module" && bi.member === "builtinModules") {
            return builtinModulesArrayLit(loc);
          }
          // tls.rootCertificates: a runtime-valued module constant (the
          // cached bundled-CA array) — the one member read that lowers
          // to a libCall instead of a baked literal.
          {
            const roots = lowerTlsRootCertificates(L, bi, loc);
            if (roots) return roots;
          }
          // JavaScript sources: a builtin member taken as a bare VALUE is
          // the same identity-token story as stdlib globals below (the
          // harness adds worker_threads.Worker to its identity Set) —
          // identity uses only (builtinTokenUseOk), anything else refuses.
          if (isJsSourceFile(expr.getSourceFile())) {
            requireBuiltinTokenUse(L, expr, `${bi.module}.${bi.member}`);
            return { kind: "strLit", value: `[builtin ${bi.module}.${bi.member}]`, type: STRING, loc };
          }
          if (builtinModuleFnOf(L, bi.module, bi.member)) {
            L.unsupported(
              "SC1090",
              expr,
              `library functions as values (call '${expr.text}' directly)`,
            );
          }
          L.noLowering(
            `${bi.module}.${bi.member}`,
            expr,
            builtinFenceHintOf(bi.module, bi.member),
            L.resolveValueSymbol(expr),
          );
        }
      }
      // A builtin namespace import used as a bare VALUE (`const f = fs`):
      // the namespace object has no representation — members lower at
      // their access sites only. The CommonJS namespace binding
      // (`const lib = require("./lib.js")`) gets the same fence.
      if (L.builtinNamespaceModuleOf(expr) !== null || L.cjsLocalModuleBindingOf(expr)) {
        L.unsupported(
          "SC1090",
          expr,
          `module namespace objects as values (access '${expr.text}' members directly)`,
        );
      }
      if (L.islandGlobalFnOf(expr)) {
        // Island-backed functions have no closure representation (they
        // lower to engine ops at call sites only).
        L.unsupported(
          "SC1090",
          expr,
          `library functions as values (call '${expr.text}' directly)`,
        );
      }
      // npm import bindings in a STATIC build: the binding's value lives
      // in the embedded engine — the per-package requires-dynamic
      // diagnostic, not the generic fallthrough. (Under --dynamic these
      // resolve as jsval globals above.)
      if (!L.dynamic) {
        const pkg = L.npmPackageOfSymbol(L.resolveValueSymbol(expr) ?? undefined);
        if (pkg) {
          L.pushDiag(requiresDynamicPackageDiag(pkg, loc));
          throw new PoisonError();
        }
      }
      // Bindings imported from an UNSUPPORTED builtin module: coverage
      // analyzes past import fences, so uses of `spawn` from
      // child_process reach lowering — the use site reports the same
      // "the '<module>' module" diagnostic as the import line, and the
      // report groups them into one blocker. (Builds never get here: the
      // import already failed preflight.)
      {
        const stubSpec = stubModuleOf(L, expr);
        if (stubSpec !== null) stubTouch(L, expr, stubSpec);
        const spec = L.fencedBuiltinImportOf(expr);
        if (spec !== null && stubBuiltinModuleOf(spec) !== null) stubTouch(L, expr, spec);
        if (spec !== null) {
          L.pushDiag(unsupportedDiag("SC1010", loc, unsupportedModuleFeatureOf(spec)));
          throw new PoisonError();
        }
      }
      // The globals `Infinity` and `NaN` (lib-declared, provenance-checked
      // like every stdlib name): non-finite numLits — `-Infinity` arrives
      // through the unary-minus literal fold. Arithmetic, comparisons, and
      // formatting are IEEE-exact in C (String(Infinity) is "Infinity" and
      // String(NaN) is "NaN" in the number formatter; `NaN !== NaN` holds
      // because f64 compares are IEEE compares).
      if (expr.text === "Infinity" || expr.text === "NaN") {
        const sym = L.checker.getSymbolAtLocation(expr);
        if (L.isStdlibSymbol(sym)) {
          return { kind: "numLit", value: expr.text === "NaN" ? NaN : Infinity, type: F64, loc };
        }
      }
      // The primitive constructors as VALUES (`const f = String`, an
      // option table's `type: Boolean` field, `opt.type === Number`): the
      // interned coercion closure — one synthesized module function per
      // constructor per program, so every reference is the SAME zero-
      // capture closure and `===` is JS identity (the type mapping in
      // types.ts pins the one concrete signature `(value: string) =>
      // primitive`; direct calls `String(x)` never reach here — the call
      // lowering intercepts them with the wider static coercions).
      // JavaScript sources keep the identity-token path below.
      if (
        (expr.text === "String" || expr.text === "Number" || expr.text === "Boolean") &&
        !isJsSourceFile(expr.getSourceFile()) &&
        L.isStdlibSymbol(L.checker.getSymbolAtLocation(expr))
      ) {
        return primitiveCtorClosure(L, expr.text, loc);
      }
      // The lib fence's IDENTIFIER chokepoint: the real standard library
      // resolves names the old minimal ambient world never declared
      // (Symbol, Reflect, Infinity, Date, ...) — and the adopted
      // @types/node resolves its whole global surface (Buffer, fetch,
      // setInterval, URL, ...). Reaching one that no lowering above
      // claimed is SC2020, never an ICE — EXCEPT in JavaScript sources,
      // where a stdlib global taken as a VALUE (never called through this
      // path — call sites lower earlier) whose every use is an IDENTITY
      // use becomes an opaque IDENTITY TOKEN: an interned string naming
      // the global. The identity uses (builtinTokenUseOk: ===/!==, `!`
      // and conditions, Set/array membership queries, the harness's
      // knownGlobals Set) are exact — one global, one token, always
      // truthy. Anything else would observe the string carrier where Node
      // has the object (typeof "string", a callee's member reads — GH
      // #74), so it refuses by name: no runtime object exists for the
      // global here.
      {
        const sym = L.checker.getSymbolAtLocation(expr);
        if (L.isStdlibSymbol(sym) || expr.text === "globalThis") {
          {
            const conv = builtinConvFnValue(L, expr, stdlibGlobalNameOf(L, expr) ?? expr.text);
            if (conv !== null) return conv;
          }
          if (isJsSourceFile(expr.getSourceFile())) {
            const canonical = stdlibGlobalNameOf(L, expr) ?? expr.text;
            requireBuiltinTokenUse(L, expr, canonical);
            return { kind: "strLit", value: `[builtin ${canonical}]`, type: STRING, loc };
          }
          // The families with a WHY: each hint states what makes the
          // surface genuinely non-static (or what to use instead).
          const globalHints: Record<string, string | undefined> = {
            BigInt: "the BigInt function as a value has no lowering — call it directly (BigInt(x), BigInt.asIntN, BigInt.asUintN)",
            Proxy: "property-access metaprogramming has no static lowering (every property read must resolve at compile time)",
            Reflect: "reflective property access has no static lowering — read and call members directly",
            Intl: "locale- and ICU-backed behavior lives outside the static runtime (no locale data beyond localeCompare's root collation) — what lowers: the composed new Intl.NumberFormat(\"en-US\").format(x) and x.toLocaleString(\"en-US\") with default options",
            SharedArrayBuffer: "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage",
            ArrayBuffer: "no free-standing ArrayBuffer value exists — typed arrays own their storage (new Uint8Array(n) allocates; new Uint8Array(new ArrayBuffer(n)) erases the buffer into the view)",
            WeakRef: "deref()-after-collect exposes GC timing — genuinely dynamic; hold a strong reference instead",
            FinalizationRegistry: "finalization callbacks expose GC timing — genuinely dynamic; release resources explicitly instead",
            eval: "runtime code evaluation cannot be compiled ahead of time",
          };
          L.noLowering(expr.text, expr, globalHints[expr.text], sym ?? undefined);
        }
      }
      // `declare const __VERSION__: string` — an ambient global NOTHING
      // defines (a bundler define in the real pipeline; scriptc has no
      // define mechanism, and neither does Node running the source —
      // the oracle). The read compiles to exactly what Node does at the
      // access: the catchable ReferenceError "<name> is not defined".
      // Stdlib/@types/node ambients never reach here (their chokepoint
      // is above); only user-file declares do.
      {
        const sym = L.resolveValueSymbol(expr);
        const decl = sym ? L.checker.declarationsOf(sym)[0] : undefined;
        if (
          decl !== undefined &&
          ts.isVariableDeclaration(decl) &&
          decl.initializer === undefined &&
          ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Ambient
        ) {
          const declared = L.mapTypeOf(L.typeOf(expr));
          // (guarded: a global the program defined stops by name here —
          // the uses that cross read it earlier, ambient-globals.ts)
          if (declared && declared.kind !== "void") return nsUndefRead(L, expr.text, expr, declared);
        }
      }
      // An ambient `declare function` nothing defines, taken as a VALUE
      // (call sites lower earlier, in lowerCall): the same story as the
      // ambient `declare const` above — Node erases the declaration and
      // the read throws the catchable ReferenceError at the access.
      {
        if (ambientUndefinedFnSymbolOf(L, expr)) {
          const t = ambientUndefReadType(L, expr);
          if (t) return nsUndefRead(L, expr.text, expr, t);
        }
      }
      // A read of a TRAP binding — a declaration whose own initializer
      // provably threw (module init unwound there), so this reference can
      // never execute: any lowering is sound, and the trap keeps the
      // shape honest. Typed by the use site when it maps, the F64 dummy
      // otherwise (never observed — never even reached).
      {
        const sym = L.resolveValueSymbol(expr);
        if (sym !== null && L.trapBindings.has(sym)) {
          const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr) ?? F64;
          return nsUndefRead(L, expr.text, expr, t);
        }
      }
      // A program CLASS NAME as a value: the classRef over the class's
      // immortal class object (member accesses and construction never
      // reach here — their hooks claim the property/new forms first).
      {
        const sym = L.resolveValueSymbol(expr);
        const classInfo = sym ? L.classBySymbol.get(sym) : undefined;
        // A GENERIC class name whose CONTEXTUAL type pins one instantiation
        // (`const B: new (v: string) => Counter<string> = Counter`): the
        // value is that instantiation's class object — the generic-fn
        // pinning rule on the static side. Unpinned references fall
        // through to classValueRef's family fence.
        if (classInfo?.generic) {
          const ctxT = L.checker.getContextualType(expr);
          const mapped = ctxT ? L.mapTypeOf(ctxT) : null;
          const instInfo = mapped?.kind === "classval" ? L.classes.get(mapped.className) : undefined;
          if (instInfo && instInfo.genericInstance?.family === classInfo) {
            return L.classValueRef(instInfo, expr);
          }
        }
        if (classInfo) {
          // A decorated name a replacing decorator can REBIND: the value
          // is the decoration result — the mutable classval global %init
          // assigned at the class statement (TC39's name binding), never
          // the declaration's own class object.
          const decoratedGlobal = classInfo.classDecorators?.valueGlobalId;
          if (decoratedGlobal !== undefined) {
            return {
              kind: "varRef",
              localId: decoratedGlobal,
              type: { kind: "classval", className: classInfo.def.name },
              loc,
            };
          }
          return L.classValueRef(classInfo, expr);
        }
        // The enum OBJECT as a value (member reads never reach here — the
        // access hooks fold them): iteration, storage, reverse lookups
        // through variables all land on this pointed fence.
        if (sym) fenceEnumObjectValue(L, expr, sym);
        // A MIXIN function as a first-class value: no runtime function
        // exists — calls instantiate a class per call site
        // (lower-mixins.ts). Generic mixins took the generic-fn value
        // fence above; this names the non-generic spelling.
        if (mixinFnOfCallee(L, expr)) {
          L.unsupported(
            "SC1090",
            expr,
            `the mixin function '${expr.text}' as a value (mixin calls compile per call site — call it directly)`,
          );
        }
      }
      // A NAMESPACE object as a first-class value: members lower at their
      // qualified access sites; the object itself has no runtime
      // representation (ambient namespaces compile to Node's
      // ReferenceError instead — the object never exists at runtime).
      {
        const ns = lowerNsIdentifierValue(L, expr);
        if (ns) return ns;
      }
      // Preflight guarantees no unresolved identifiers; anything else here
      // is a blocked declaration's binding (the SC2004 cascade) or a
      // binding form we don't model yet.
      L.rejectUnresolved(expr, `the reference to '${expr.text}' (a binding form with no lowering)`);
    }
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
      return L.lowerLambda(expr);
    }
    // `class {…}` in expression position: a class definition plus a
    // classRef over it (top-level evaluation positions only — each
    // evaluation mints a distinct class in JS, and the immortal class
    // object is exact exactly when the expression evaluates once).
    if (ts.isClassExpression(expr)) {
      return L.lowerClassExpression(expr);
    }
    // `identity<number>` / `Box<number>` — an INSTANTIATION EXPRESSION (a
    // generic function or class reference with explicit type arguments, in
    // value position): the expression's own checker type is the
    // substituted signature, so it pins the instance like a
    // contextually-typed reference. For a generic CLASS the value is the
    // instantiation's class object (classRef — construction, statics,
    // identity and instanceof through it ride the classval machinery).
    if (ts.isExpressionWithTypeArguments(expr) && ts.isIdentifier(expr.expression)) {
      const gfn = L.genericFnOf(expr.expression);
      if (gfn) return L.lowerGenericFnValue(expr, gfn);
      const clsSym = L.resolveValueSymbol(expr.expression);
      const cls = clsSym ? L.classBySymbol.get(clsSym) : undefined;
      if (cls?.generic) {
        const t = L.typeOf(expr);
        const mapped = L.mapTypeOf(t);
        const instInfo = mapped?.kind === "classval" ? L.classes.get(mapped.className) : undefined;
        if (!instInfo) L.badType(expr, t);
        return L.classValueRef(instInfo, expr);
      }
    }
    if (expr.kind === ts.SyntaxKind.ThisKeyword) {
      // Only arrows can see an enclosing method's `this` (JS lexical-this);
      // `this` in plain nested functions is already a tsc error under
      // noImplicitThis, so the generic scope walk here is preflight-safe.
      const local = L.resolveThis();
      if (local) {
        const ref: IrExpr = { kind: "varRef", localId: local.id, type: local.type, loc };
        // a TypeScript plain function's captured receiver (FnCtx.lexThis,
        // a dyn local) is the program's one dynamic value
        if (local.type.kind === "dyn" && L.sharedDynamic && !isJsSourceFile(expr.getSourceFile())) {
          if (sloppyTsScript(expr.getSourceFile())) refuseSloppyThis(L, expr);
          if (builtinListenerThis(L, expr)) refuseListenerThis(L, expr);
          return { kind: "jsMarshal", value: ref, type: JSVAL, loc };
        }
        return ref;
      }
      // `this` in a plain JS FUNCTION (not a method): the AMBIENT
      // RECEIVER (libCall dyn.this — scr_dyn_this_get). Firing sites bind
      // the emitting handle around each listener call (Node calls
      // listeners with `this` === the server/socket/req/res:
      // `server.listen(0, function() { this.address().port })`), dyn OBJ
      // method dispatch binds the object, and apply/call bind their
      // thisArg — so the wrapper idiom `fn.apply(this, arguments)`
      // (test/common's mustCall) forwards the receiver. With no binding
      // the read answers the strict-mode plain-call undefined, the old
      // constant. TypeScript keeps the fence (noImplicitThis makes it a
      // compile-time story there).
      if (isJsSourceFile(expr.getSourceFile())) {
        return { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc };
      }
      // docs/design/vue-object-model.md (C), D2: a TypeScript plain
      // function whose `this` the checker types `any` (noImplicitThis off --
      // Vue's prototype mixins, `const vm: Component = this`) reads the same
      // ambient receiver Node binds: a dynamic method call's object, `new`'s
      // instance, call/apply/bind's thisArg, undefined for a plain call.
      if (((L.checker.getTypeAtLocation(expr).flags & ts.TypeFlags.Any) !== 0 && !explicitThisParam(expr)) || libCallbackUndefinedThis(L, expr)) {
        if (sloppyTsScript(expr.getSourceFile())) refuseSloppyThis(L, expr);
        if (builtinListenerThis(L, expr)) refuseListenerThis(L, expr);
        const dynThis: IrExpr = { kind: "libCall", fn: "dyn.this", args: [], type: DYN, loc };
        return L.sharedDynamic ? { kind: "jsMarshal", value: dynThis, type: JSVAL, loc } : dynThis;
      }
      L.unsupported("SC1080", expr);
    }
    if (expr.kind === ts.SyntaxKind.SuperKeyword) {
      // super(...) and super.method(...) are handled at their call sites;
      // any other super position (field reads, bare references) stays out.
      L.unsupported("SC1090", expr, "'super' outside super() and super.method() calls");
    }
    if (ts.isNewExpression(expr)) return L.lowerNew(expr);
    if (ts.isAwaitExpression(expr)) {
      if (!L.ctx.isAsync) {
        // A tsc-clean occurrence here is outside both an async function
        // and an async module initializer. CommonJS/script files are
        // normally rejected by tsc before lowering; keep the defensive
        // boundary for malformed/upstream ASTs.
        L.unsupported("SC1090", expr, "top-level await (await outside async functions)");
      }
      const value = L.lowerExpr(expr.expression);
      // A promise-or-absent union (`Promise<T> | undefined` values, calls
      // of `(...) => Promise<void> | void` callbacks): the await handles
      // both arms — the promise arm parks like any await, a unit arm takes
      // exactly one microtask hop (JS: await of a non-thenable) and yields
      // itself. The result is void when the inner is void and the only
      // unit is undefined; otherwise the union of the inner type and the
      // unit arms — what the checker types the await as.
      if (value.type.kind === "union") {
        const def = L.unions.get(value.type.unionId);
        const promiseTag = def ? def.arms.findIndex((a) => a.kind === "promise") : -1;
        if (
          def &&
          promiseTag >= 0 &&
          def.arms.every((a, i) => i === promiseTag || isUnitType(a))
        ) {
          const promiseArm = def.arms[promiseTag]!;
          const inner = promiseArm.kind === "promise" ? promiseArm.inner : VOID;
          const units = def.arms.filter(isUnitType);
          if (inner.kind === "union" || inner.kind === "dyn" || inner.kind === "jsval") {
            // A union inner would need an arm-wise re-tag into the result
            // union; dyn/jsval inners have their own boundary stories.
            L.unsupported(
              "SC1090",
              expr,
              `awaiting '${L.fmt(value.type)}' (the promise's inner type has no combined result union — await the promise arm after narrowing instead)`,
            );
          }
          let type: IrType;
          if (inner.kind === "void" && units.every((u) => u.kind === "undefinedT")) {
            type = VOID;
          } else if (inner.kind === "void") {
            // `Promise<void> | null`: the result would mix undefined and
            // null units with no non-unit arm — degenerate; keep it out.
            L.unsupported(
              "SC1090",
              expr,
              `awaiting '${L.fmt(value.type)}' (narrow the null away first)`,
            );
          } else {
            const arms = [inner, ...units];
            arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
            type = { kind: "union", unionId: L.unions.intern(arms) };
          }
          return { kind: "awaitUnionExpr", value, promiseTag, type, loc };
        }
      }
      if (value.type.kind !== "promise") {
        // A CHECKED-DYNAMIC operand (`await v` where v rode an untyped
        // binding — a destructured helper's return, a dyn call result):
        // the runtime decides — a dyn promise adopts (rejections
        // re-throw), anything else takes JS's one-hop non-thenable await
        // and answers itself. Thenable adoption stays unmodeled
        // (SEMANTICS.md).
        // One world (U1a): the island bridge below awaits the same \$dyn value
        // (the WasmGC lanes have no async.awaitDyn), its result retyped dyn.
        if (value.type.kind === "dyn" && L.sharedDynamic) {
          const bridged: IrExpr = { kind: "jsBridgePromise", value: { kind: "jsMarshal", value, type: JSVAL, loc }, type: { kind: "promise", inner: JSVAL }, loc };
          return { kind: "dynFromJsval", value: { kind: "awaitExpr", value: bridged, type: JSVAL, loc }, type: DYN, loc };
        }
        if (value.type.kind === "dyn") {
          return { kind: "libCall", fn: "async.awaitDyn", args: [value], type: DYN, loc };
        }
        // A jsval whose CHECKER type is a promise is a package-returned
        // promise: the value lives in the engine. Bridge it — a static
        // promise the engine promise settles (fulfillment = the retained
        // handle or void, rejection = the bridged reason) — and await
        // THAT: the fiber parks like any await, resumes with the settled
        // jsval, or re-throws the crossed rejection.
        if (value.type.kind === "jsval") {
          // ANY island value bridges — the runtime's Promise.resolve(v)
          // .then(...) wiring awaits thenables and non-thenables exactly
          // like JS (`await reg.load()` where the checker only knows
          // 'any' must still park on the returned engine promise).
          const mapped = L.mapTypeOf(L.typeOf(expr.expression));
          const inner: IrType = mapped?.kind === "promise" && mapped.inner.kind === "void" ? VOID : JSVAL;
          const bridged: IrExpr = {
            kind: "jsBridgePromise",
            value,
            type: { kind: "promise", inner },
            loc,
          };
          return { kind: "awaitExpr", value: bridged, type: inner, loc };
        }
        // A TYPED non-promise operand (`await 42`, an awaited record):
        // JS awaits non-thenables through exactly one microtask turn and
        // yields the value itself — evaluate the operand, hop, answer it.
        // Void operands (an awaited void call) hop and stay void.
        if (value.type.kind === "void") {
          return {
            kind: "seqExpr",
            stmts: [{ kind: "exprStmt", expr: value, loc }],
            result: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
            type: VOID,
            loc,
          };
        }
        // A bare-UNIT operand (`await null`, `await undefined` — the
        // async-hooks tests' turn-forcing idiom): same one-hop non-thenable
        // await, but a bare unit has no standalone representation (locals
        // and results may not carry bare unit types) — the value rides the
        // unit-only union, its literal wrapping into the matching arm (the
        // `const x = null` slot rule).
        if (isUnitType(value.type)) {
          const uT = unitOnlyUnion(L.unions);
          const wrapped = L.coerceToExpected(value, uT);
          const vLocal = L.declareHiddenLocal("%awaited", uT);
          return {
            kind: "seqExpr",
            stmts: [
              { kind: "varDecl", localId: vLocal.id, init: wrapped, loc },
              {
                kind: "exprStmt",
                expr: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
                loc,
              },
            ],
            result: { kind: "varRef", localId: vLocal.id, type: uT, loc },
            type: uT,
            loc,
          };
        }
        {
          const vLocal = L.declareHiddenLocal("%awaited", value.type);
          return {
            kind: "seqExpr",
            stmts: [
              { kind: "varDecl", localId: vLocal.id, init: value, loc },
              {
                kind: "exprStmt",
                expr: { kind: "libCall", fn: "async.hop", args: [], type: VOID, loc },
                loc,
              },
            ],
            result: { kind: "varRef", localId: vLocal.id, type: value.type, loc },
            type: value.type,
            loc,
          };
        }
      }
      return dtsAwaitedResult(L, expr, { kind: "awaitExpr", value, type: value.type.inner, loc });
    }
    if (ts.isYieldExpression(expr)) return lowerYield(L, expr);
    if (ts.isPrefixUnaryExpression(expr)) return L.lowerPrefixUnary(expr);
    // `x++` / `x--` in expression position: yields the OLD value.
    if (ts.isPostfixUnaryExpression(expr)) return lowerIncDec(L, expr, false);
    if (ts.isBinaryExpression(expr)) return L.lowerBinary(expr);
    if (ts.isCallExpression(expr)) {
      // The tail of an optional chain whose `?.` sits deeper
      // (`x?.trim().toLowerCase()`): the whole tail short-circuits with
      // the guard, so it lowers as one chain (dyn/island receivers keep
      // their own undefined-propagating reads — see chainTailClaimed).
      if (chainTailClaimed(L, expr)) return L.lowerOptionalChain(expr);
      return L.lowerCall(expr);
    }
    if (ts.isArrayLiteralExpression(expr)) return L.lowerArrayLiteral(expr);
    if (ts.isObjectLiteralExpression(expr)) {
      forgetSpreadSnapshots(L, expr);
      return withLiteralOrder(L, expr, L.lowerObjectLiteral(expr));
    }
    if (ts.isElementAccessExpression(expr)) return L.lowerElementAccess(expr);
    if (ts.isConditionalExpression(expr)) return lowerTernary(L, expr);

    if (ts.isPropertyAccessExpression(expr)) {
      // `import.meta.main` (Node 24): true exactly in the module Node was
      // started with — the build's entry; a compile-time constant.
      if (ts.isMetaProperty(expr.expression) && expr.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
          expr.expression.name.text === "meta" && expr.name.text === "main") {
        return { kind: "boolLit", value: expr.getSourceFile().fileName === L.entry.fileName, type: BOOL, loc: locOf(expr) };
      }
      // `super.x`: the base chain's GETTER, called directly (super
      // dispatch is static in JS — never through the dynamic class).
      // super.method() calls are routed at the call site; a bare super
      // property read lands here.
      if (expr.expression.kind === ts.SyntaxKind.SuperKeyword) {
        return L.lowerSuperAccessorRead(expr);
      }
      // `import.meta.url` / `.filename` / `.dirname`: per-MODULE
      // compile-time constants, the module's SOURCE location at build time,
      // symlinks resolved as Node's loader resolves them (SEMANTICS.md
      // S139: Node's exact values when the binary runs beside the tree it
      // was built from; they do not follow a moved binary). In a CommonJS
      // module Node refuses the whole file at parse ("Cannot use
      // 'import.meta' outside a module"), so the build refuses by name.
      // The rest of import.meta (resolve, the object itself) keeps the
      // module-loader fence.
      if (
        ts.isMetaProperty(expr.expression) &&
        expr.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
        expr.expression.name.text === "meta" &&
        (expr.name.text === "url" || expr.name.text === "filename" || expr.name.text === "dirname")
      ) {
        if (!isNodeEsmFile(expr.getSourceFile())) {
          L.unsupported(
            "SC1090",
            expr,
            "'import.meta' in a CommonJS module (Node refuses the file: SyntaxError: Cannot use 'import.meta' outside a module)",
          );
        }
        const file = realSourcePath(expr.getSourceFile().fileName);
        const value =
          expr.name.text === "url" ? pathToFileURL(file).href : expr.name.text === "filename" ? file : dirname(file);
        return { kind: "strLit", value, type: STRING, loc: locOf(expr) };
      }
      // Enum member reads (`E.A`) fold to their compile-time constants —
      // claimed FIRST so no receiver-shaped path (records, islands, the
      // identifier fence on the enum object) sees them. lower-enums.ts.
      {
        const en = lowerEnumAccess(L, expr);
        if (en) return en;
      }
      // Item 10: `Float32Array.name` / `.length` / `.BYTES_PER_ELEMENT`
      // fold to Node's constants (typed-ctor-value.ts).
      {
        const tc = typedCtorStaticMember(L, expr);
        if (tc) return tc;
      }
      // `require.main.filename` / `require.main?.filename` — CommonJS
      // entry-module identity: in a compiled binary require.main IS the
      // entry module (never undefined in a CJS graph, so the chain's guard
      // folds away), and its filename is the ENTRY file's real path —
      // Node's exact value when the same tree runs in place, exactly the
      // __filename stance. Checked BEFORE the optional-chain gate: the
      // checker types the chain `string | undefined`, but the value is a
      // compile-time string.
      if (isRequireMainFilename(L, expr)) {
        return { kind: "strLit", value: L.entry.fileName, type: STRING, loc };
      }
      // Optional chaining `a?.b`: the guard lowers here (a tag test around
      // the plain property lowering below); the handled marker keeps this
      // re-entrant dispatch from looping.
      if (expr.questionDotToken && !L.chainHandled.has(expr)) {
        // (`process.versions?.electron`: versions is never nullish, and the
        // probe reads undefined — no guard to build.)
        const probe = lowerProcessVersionsProbe(L, expr);
        if (probe) return probe;
        return L.lowerOptionalChain(expr);
      }
      // `a?.b.c` — the tail of a chain whose token sits deeper: the whole
      // tail short-circuits with the guard.
      if (!expr.questionDotToken && chainTailClaimed(L, expr)) {
        return L.lowerOptionalChain(expr);
      }
      // Island receiver: o.x is an engine property read (getProp may throw
      // — reading off null/undefined — bridged catchably like everything
      // at the boundary). `o?.x` arrives here too, through the chain
      // lowering's re-dispatch (a questionDotToken past the gate above is
      // always chain-handled; the receiver reads back as the chain's
      // bound handle).
      // One world (U1b): `s._readableState.<name>` types its inner access
      // 'any' (an island receiver now) — the state-read surface claims it
      // first, as it did over the checked-dynamic spelling.
      if (L.sharedDynamic) {
        const state = lowerStreamStateProperty(L, expr);
        if (state) return state;
      }
      // GH #135: `arguments.constructor` is Object in Node; this tier's
      // `arguments` is an array (SEMANTICS.md S081), whose constructor
      // would answer Array — refused by name rather than answered wrong.
      if (
        expr.name.text === "constructor" &&
        ts.isIdentifier(expr.expression) &&
        expr.expression.text === "arguments" &&
        (L.checker.getSymbolAtLocation(expr.expression)?.declarations ?? []).length === 0
      ) {
        L.unsupported("SC1090", expr, "reading 'constructor' of a function's 'arguments' object (Node answers Object; this tier's arguments is an array, SEMANTICS.md S081)");
      }
      if (L.isIslandExpr(expr.expression)) {
        // (A typed class instance behind the checker's `any`: its live view,
        // made while lowering — liftClassReceiver.)
        const receiver = liftClassReceiver(L, L.lowerExpr(expr.expression));
        // The checker said 'any' but the VALUE lives in the checked-dynamic tree (`this`
        // in a plain JS function — dyn.this — or a checked-dynamic local
        // behind an any-typed spelling): the property read is the checked-dynamic tree's
        // own keyed read, dyn results and dyn chains exactly like every
        // checked-dynamic member access (a nullish receiver throws V8's
        // catchable TypeError, exactly Node). Never a jsOp over a dyn —
        // the two dynamic worlds don't share a value representation.
        if (receiver.type.kind === "dyn") {
          return checkedDynKeyGet(L, {
            kind: "dynKeyGet",
            key: { kind: "strLit", value: expr.name.text, type: STRING, loc },
            value: receiver,
            type: DYN,
            loc,
          });
        }
        const read: IrExpr = { kind: "jsOp", op: "getProp", name: expr.name.text, args: [receiver], type: JSVAL, loc };
        // A member the .d.ts DECLARES as a primitive exits eagerly to that
        // static type (`f.mediaType` on a package handle IS a string):
        // primitives copy by value across the boundary — no aliasing, no
        // cost — and every static consumer (intrinsics, templates,
        // comparisons) works on the result. Trust-but-verify: a lying
        // declaration throws the catchable TypeError instead of smuggling
        // a mistyped handle into string ops. A Uint8Array member exits the
        // same way (`result.audio.uint8Array` — the generated-media
        // payload) as a validated u8 COPY, the boundary's aliasing stance
        // (divergences 44/45; engine Buffers pass — they ARE Uint8Arrays).
        // Other composites stay handles (eager JSON copies would change
        // aliasing), and chain-handled reads stay jsval (the chain's unit
        // path is the engine's undefined — see lowerOptionalChain).
        if (!expr.questionDotToken) {
          const declared = L.mapTypeOf(L.typeOf(expr));
          if (
            declared &&
            (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string" ||
              (declared.kind === "bytes" && declared.elem === "u8"))
          ) {
            return { kind: "jsExit", value: read, type: declared, loc };
          }
        }
        return read;
      }
      // `m.groups` on a match result whose regex is statically known:
      // the compile-time record projection over the honest slice (or
      // Node's undefined when the pattern has no named groups) — see
      // lowerMatchGroupsRead.
      // Board #301: `.index` / `.input` / `.groups` of an exec/match result
      // binding with hidden companions (regex/exec-companion.ts).
      {
        const c = lowerExecCompanionRead(L, expr);
        if (c !== null) return c;
      }
      {
        const g = lowerMatchGroupsRead(L, expr);
        if (g !== null) return g;
      }
      // `m.index` on a for-of-over-matchAll binding reads the companion-
      // index array at this iteration's cursor — always a number: every
      // drained row matched, so the lib's `.index` is never undefined
      // here (lowerForOfMatchAll).
      if (expr.name.text === "index" && !expr.questionDotToken && ts.isIdentifier(expr.expression)) {
        const sym = L.checker.getSymbolAtLocation(expr.expression);
        const companion = sym !== undefined ? L.matchAllIndexBindings.get(sym) : undefined;
        if (companion !== undefined) {
          return {
            kind: "arrayGet",
            arr: { kind: "varRef", localId: companion.idxsLocalId, type: arrayOf(F64), loc },
            index: { kind: "varRef", localId: companion.curLocalId, type: F64, loc },
            type: F64,
            loc,
          };
        }
      }
      // `arguments.length` in a TYPED function whose signature is
      // FIXED-ARITY (no optional/default/rest parameters): tsc enforces
      // exact arity at every DIRECT call site and call/apply/bind
      // indirection is fenced, so where every invocation is such a call
      // (argumentsCountIsStatic proves it) the actual count IS the
      // declared count — a compile-time constant. Anywhere else (a value,
      // a callback, a wider signature) the count is a runtime fact and
      // the read refuses (GH #22). Arrows don't bind `arguments` (the walk
      // skips them, exactly JS's scoping); variable-arity signatures keep
      // the fence (the count would need a hidden argc). The JS-source
      // variadic `arguments` object (dynRest) was claimed at identifier
      // lowering.
      if (
        expr.name.text === "length" &&
        !expr.questionDotToken &&
        ts.isIdentifier(expr.expression) &&
        expr.expression.text === "arguments" &&
        !L.ctx.argumentsLocal &&
        L.typeOf(expr.expression).getSymbol()?.name === "IArguments" &&
        L.isStdlibSymbol(L.typeOf(expr.expression).getSymbol())
      ) {
        let fn: ts.Node | undefined = expr.parent;
        while (
          fn !== undefined &&
          !ts.isFunctionDeclaration(fn) && !ts.isFunctionExpression(fn) &&
          !ts.isMethodDeclaration(fn) && !ts.isConstructorDeclaration(fn) &&
          !ts.isGetAccessorDeclaration(fn) && !ts.isSetAccessorDeclaration(fn)
        ) {
          fn = ts.isSourceFile(fn) ? undefined : fn.parent;
        }
        if (fn !== undefined) {
          // A `this:` parameter is a type annotation, never an argument;
          // a `void`-typed parameter may be omitted by the caller (tsc's
          // trailing-void rule), so its count is not fixed.
          const realParams = (fn as ts.FunctionLikeDeclaration).parameters.filter(
            (p) => !(ts.isIdentifier(p.name) && p.name.text === "this"),
          );
          const voidish = (p: ts.ParameterDeclaration): boolean =>
            p.type !== undefined &&
            (p.type.kind === ts.SyntaxKind.VoidKeyword ||
              (ts.isUnionTypeNode(p.type) && p.type.types.some((t) => t.kind === ts.SyntaxKind.VoidKeyword)));
          const fixedArity = realParams.every(
            (p) => p.questionToken === undefined && p.initializer === undefined &&
              p.dotDotDotToken === undefined && !voidish(p),
          );
          // Board #164: only TypeScript enforces the arity — a JavaScript
          // caller may pass any count (`m(1, 2)` on a parameterless method
          // is legal JS), so a JS-source function never folds. And tsc
          // enforces it only at DIRECT calls: a function taken as a value
          // reaches callers that pass more than it declares — every
          // builtin callback slot (`[1, 2].map(function () { ... })` gets
          // element, index and array), any wider function-typed slot TS
          // assignability admits, a method reached through a base or
          // structural type that declares more parameters (GH #22) — so
          // the fold needs argumentsCountIsStatic's proof first.
          const jsSource = isJsSourceFile(fn.getSourceFile());
          if (fixedArity && !jsSource && !argumentsCountIsStatic(L, fn as ts.FunctionLikeDeclaration)) {
            L.unsupported(
              "SC1090",
              expr,
              "'arguments.length' in a function that can be called with more arguments than it declares (it is used as a value, passed as a callback, or reachable through a wider signature — the count is not static there)",
            );
          }
          if (fixedArity && !jsSource) {
            return {
              kind: "numLit",
              value: realParams.length,
              type: F64,
              loc,
            };
          }
          L.unsupported(
            "SC1090",
            expr,
            jsSource
              ? "'arguments.length' in a JavaScript method, constructor or accessor (callers may pass any count, which this function has no hidden argc for)"
              : "'arguments.length' in functions with optional, default, or rest parameters (the count varies per call — a fixed-arity signature folds to a constant)",
          );
        }
      }
      // CommonJS namespace binding (`const lib = require("./lib.js")`):
      // `lib.member` IS the member — the export table is alias plumbing,
      // so the NAME resolves exactly like a bare identifier reference
      // (resolveValueSymbol lands on the exporter's declaration and every
      // existing path — globals, function values, classes — applies).
      if (!expr.questionDotToken && L.cjsLocalModuleBindingOf(expr.expression)) {
        // A binding whose dep is a class-expression WHOLE export
        // (`module.exports = class {…}`): the member surface is the
        // CLASS's — `C.name` folds to NamedEvaluation's answer and own
        // statics read their globals (lowerStaticFieldRead resolves the
        // binding through the expression's own symbol). The plain
        // member-name delegation below would resolve `name` against the
        // stdlib var instead — a wrong VALUE, not a fence. Unknown
        // members fall through to the delegation (expando statics ride
        // their pre-registered export globals).
        const viaClass = lowerStaticFieldRead(L, expr);
        if (viaClass) return viaClass;
        return lowerExpr(L, expr.name);
      }
      // `module.exports` READ in a CommonJS file whose whole export IS a
      // class expression (`module.exports = class …{}`): the read answers
      // the class VALUE — `new module.exports()` inside the module is the
      // requirer's `new C()` spelled locally. Top-level reads ABOVE the
      // assignment fall through to their existing fences (Node still
      // answers the original export object there); function bodies
      // resolve unconditionally — they run after the module evaluated,
      // the same approximation identifier exports already make. Every
      // other module.exports read keeps its existing story.
      if (!expr.questionDotToken && isModuleExportsAccess(expr) && isCjsJsFile(expr.getSourceFile())) {
        const whole = cjsClassExprWholeExportOf(expr.getSourceFile());
        if (whole) {
          let inBody = false;
          for (let p: ts.Node = expr.parent; !ts.isSourceFile(p); p = p.parent) {
            if (ts.isFunctionLike(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) {
              inBody = true;
              break;
            }
          }
          if (inBody || expr.getStart() > whole.stmt.getEnd()) {
            return L.classValueRef(L.lowerClassExpressionInfo(whole.classExpr), expr);
          }
        }
      }
      // `module.exports.Sub` / `exports.Sub` READ in the same module: an
      // EXPRESSION-valued member rides its pre-registered export global —
      // exactly what requirers see through `require('./x').Sub`, and the
      // global IS the storage every `exports.Sub =` statement assigns, so
      // the read is Node's live member. Identifier-valued members have no
      // global (pure alias plumbing) and fall through unchanged; write
      // positions belong to the export-assignment machinery.
      {
        const sf = expr.getSourceFile();
        const cjsMemberRecv =
          isModuleExportsAccess(expr.expression) ||
          (ts.isIdentifier(expr.expression) &&
            expr.expression.text === "exports" &&
            !L.resolveLocal(expr.expression) &&
            !L.globalOf(expr.expression));
        const writePos =
          ts.isBinaryExpression(expr.parent) &&
          expr.parent.left === expr &&
          expr.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        if (!expr.questionDotToken && cjsMemberRecv && !writePos && isCjsJsFile(sf)) {
          const sym =
            L.checker.getSymbolAtLocation(expr.name) ??
            L.cjsModuleExportSymbol(sf, expr.name.text);
          const resolved =
            sym !== undefined && sym.flags & ts.SymbolFlags.Alias
              ? L.checker.getAliasedSymbol(sym)
              : sym;
          const g =
            (sym ? L.globalsBySymbol.get(sym) : undefined) ??
            (resolved ? L.globalsBySymbol.get(resolved) : undefined);
          if (g) return { kind: "varRef", localId: g.id, type: g.type, loc };
        }
      }
      // Namespace-qualified reads (`N.x`, `A.B.C.f`, import= alias
      // chains): the member is a compile-time-known declaration of a
      // lowered namespace block — it resolves exactly like a bare
      // identifier reference (globals, function values, classes), guarded
      // by the namespace source-order fences (namespaces/order-fences.ts).
      if (!expr.questionDotToken) {
        const nsMember = nsMemberIdentOf(L, expr);
        if (nsMember) {
          const memberSym = L.checker.getSymbolAtLocation(nsMember);
          if (memberSym) fenceEarlyNsMemberRef(L, expr, memberSym);
          return lowerExpr(L, nsMember);
        }
        // Expando function members (`foo.bar` after `foo.bar = 12`): the
        // member's module global (lower-expando.ts), before the ambient-
        // namespace fence — a declare-namespace merge over a real function
        // (`declare namespace Foo { var baz: number }` + `function Foo`)
        // reads its assigned members, not the ambient ReferenceError.
        {
          const ex = expandoMemberRead(L, expr);
          if (ex) return L.maybeNarrow(ex, expr);
        }
        // An AMBIENT namespace receiver (`M.x` where only `declare
        // namespace M` exists): the namespace object never exists at
        // runtime — Node's exact catchable ReferenceError at the access,
        // the ambient `declare const` stance.
        const ambientRoot = ambientNsRootOf(L, expr.expression);
        if (ambientRoot !== null) {
          const t = ambientUndefReadType(L, expr);
          if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
        }
      }
      // `exports.<name>` READS in a module whose export object was
      // REPLACED (`module.exports = ...`): `exports` still references the
      // ORIGINAL object — Node's aliasing rule — so when nothing ever
      // attached this name to it (`exports.<name> =` nowhere in the
      // file), the honest answer is undefined. tsc types the read off the
      // REPLACEMENT (its CJS model is identity-blind), which is exactly
      // the silent divergence this lowering closes. Reads in modules with
      // real `exports.<name> =` attachments keep their fences.
      {
        const ex = lowerReplacedExportsRead(L, expr);
        if (ex) return ex;
      }
      // `this.<name>` inside a CJS export-table getter: Node binds the
      // receiver to module.exports — the read is the sibling getter's
      // lifted call.
      {
        const tm = lowerCjsExportTableThisMember(L, expr);
        if (tm) return tm;
      }
      const handled =
        L.lowerProcessEnvGet(expr) ??
        L.lowerServerProperty(expr) ??
        // diagnostics_channel Channel receivers — name/hasSubscribers
        // over the f64 channel handle.
        L.lowerDcChannelProperty(expr) ??
        // TracingChannel receivers — the five event channels and
        // hasSubscribers over the f64 tracing handle.
        L.lowerDcTracingChannelProperty(expr) ??
        L.lowerTestCtxProperty(expr) ??
        L.lowerProcessProperty(expr) ??
        L.lowerProcessStreamProperty(expr) ??
        L.lowerFsConstantsProperty(expr) ??
        // http2.constants.NGHTTP2_CANCEL (any constants-object spelling):
        // the baked-literal table.
        L.lowerBuiltinConstantsProperty(expr) ??
        // Builtin namespace imports (`path.sep`, `os.EOL`,
        // `fs.constants.R_OK` where the root is `import * as ...`): the
        // same constants and per-member fences as named builtin imports.
        L.lowerNamespaceBuiltinProperty(expr) ??
        L.lowerJsonProperty(expr) ??
        lowerExecErrorMember(L, expr) ??
        L.lowerErrorCodeProperty(expr) ??
        L.lowerNumberStaticProperty(expr) ??
        L.lowerMathProperty(expr) ??
        // An array-extending interface's named member (array-extras/).
        lowerArrayExtrasRead(L, expr) ??
        L.lowerIntrinsicProperty(expr) ??
        // The _readableState/_writableState scalar READS (the suite's
        // asserts) — checked before the generic stream property surface:
        // the inner access maps no type of its own.
        lowerStreamStateProperty(L, expr) ??
        lowerStreamObjectProperty(L, expr) ??
        L.lowerUnionProperty(expr) ??
        L.lowerFieldRead(expr);
      // A union-typed field read narrows like an identifier when the
      // checker has narrowed this use to one arm.
      if (handled) return L.maybeNarrow(handled, expr);
      // `globalThis.<name>` that no lowering above claimed
      // (globalThis.crypto, globalThis.SubtleCrypto, globalThis.localStorage
      // — the harness's capability-conditional knownGlobals adds): the
      // PROPERTY spelling of the identifier chokepoint's JS rule — a stdlib
      // global taken as a VALUE in a JavaScript source is the same opaque
      // IDENTITY TOKEN the bare spelling answers (`globalThis.crypto` IS
      // `crypto` — one global, one token, or identity flows through Sets
      // and === would disagree between the two spellings). TypeScript
      // sources keep the SC2020 member fence below, like the bare form.
      if (
        !expr.questionDotToken &&
        stdlibGlobalNameOf(L, expr.expression) === "globalThis" &&
        isJsSourceFile(expr.getSourceFile())
      ) {
        const canonical = stdlibGlobalNameOf(L, expr);
        if (canonical !== null) {
          requireBuiltinTokenUse(L, expr, canonical);
          return { kind: "strLit", value: `[builtin ${canonical}]`, type: STRING, loc };
        }
      }
      // A JS receiver whose CHECKER type has no mapping (`mustCallChecks
      // .length` where the binding is an evolving any[] living as a
      // checked-dynamic global): the stdlib member fence below would blame
      // the unmappable checker type (`any[].length`), but the VALUE is a
      // dyn node — lower the receiver first and read through the dyn keyed
      // read (ARR answers length; everything else JS's own-property
      // answer). Mapped receivers keep the fence-first order: their
      // members' gaps are real surface gaps ([1,2].entries), not
      // representation artifacts. `.length` on a receiver whose checker
      // ARRAY type lowers to the checked-dynamic representation —
      // `unknown[]`, the collapsed `(string | object)[]`, and the `any[]`
      // an Array.isArray guard narrows a collapsed union to — is the checked-dynamic tree
      // array's OWN length (a keyed read the ARR kind answers exactly),
      // never an `Array.prototype` surface gap; both source languages.
      // Prototype-method VALUE reads (`ps.map` unparenthesized) keep the
      // fence-first order: a stored-member undefined would mis-answer
      // them, and calls dispatch through the dyn method machinery
      // instead.
      if (
        (isJsSourceFile(expr.getSourceFile()) &&
          (L.mapTypeOf(L.typeOf(expr.expression)) === null ||
            // One world (U1b): the island type is the unmapped JS value's
            // type now (the `arguments` object, an any-typed member).
            (L.sharedDynamic && L.mapTypeOf(L.typeOf(expr.expression))?.kind === "jsval") ||
            // A never-tainted receiver type maps (never rides as f64) but
            // its VALUE lowered checked-dynamic — same dyn read.
            neverTaintedJsType(L, expr.expression, L.typeOf(expr.expression)))) ||
        (expr.name.text === "length" &&
          (L.checkerAnyArray(expr.expression) ||
            (L.checker.isArrayType(L.typeOf(expr.expression)) &&
              L.mapTypeOf(L.typeOf(expr.expression))?.kind === "dyn")))
      ) {
        const recv = L.lowerExpr(expr.expression);
        if (recv.type.kind === "dyn") {
          const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
          const opt = chainGuardedByQuestionDot(expr.expression);
          return L.maybeNarrow(
            checkedDynKeyGet(L, { kind: "dynKeyGet", key, ...(opt ? { optional: true as const } : {}), value: recv, type: DYN, loc }),
            expr,
          );
        }
      }
      // `f.name` / `f.length` / own properties on a FUNCTION-typed JS
      // value (the mustCall wrapper's function-instance members): read
      // through the dyn box — the closure's own-property table answers
      // first (defineProperties writes land there), then the box's
      // best-effort static name and the declared arity; anything else is
      // the own-property answer, undefined. Function.prototype METHOD
      // names stay fenced (a stored-member undefined would mis-answer
      // `f.call` as a value). JS files only; TS keeps the fence.
      if (
        !["apply", "bind", "call", "toString", "constructor", "prototype", "caller", "arguments"].includes(expr.name.text) &&
        isJsSourceFile(expr.getSourceFile())
      ) {
        const probed = probeLower(L, expr.expression);
        if (
          probed?.type.kind === "func" &&
          canBoxFuncIntoDyn(probed.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
        ) {
          const fnName = esFuncNameOf(L, expr.expression);
          const boxed: IrExpr = {
            kind: "dynFrom",
            value: probed,
            type: DYN,
            ...(fnName !== null ? { fnName } : {}),
            loc,
          };
          const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
          return L.maybeNarrow(checkedDynKeyGet(L, { kind: "dynKeyGet", key, value: boxed, type: DYN, loc }), expr);
        }
      }
      // A NARROWED IteratorResult receiver (`if (!r.done) r.value` — the
      // checker narrows to IteratorYieldResult/IteratorReturnResult, whose
      // own type cannot map: the shared record shape needs BOTH channels):
      // the receiver's LOWERED record still carries the field, so the read
      // is an ordinary recordGet — maybeNarrow then bridges the union slot
      // to the checker's narrowed arm, exactly like a union field read.
      if (expr.name.text === "done" || expr.name.text === "value") {
        const recvSym = L.typeOf(expr.expression).getSymbol();
        if (
          (recvSym?.name === "IteratorYieldResult" || recvSym?.name === "IteratorReturnResult") &&
          L.checker.declarationsOf(recvSym).some(
            (d) => ts.isInterfaceDeclaration(d) && L.isStdlibFile(d.getSourceFile()),
          )
        ) {
          const recv = L.lowerExpr(expr.expression);
          if (recv.type.kind === "record") {
            const shape = L.shapes.get(recv.type.shapeId);
            const field = shape?.fields.find((f) => f.name === expr.name.text);
            if (field) {
              return L.maybeNarrow(
                { kind: "recordGet", obj: recv, shapeId: recv.type.shapeId, field: field.name, type: field.type, loc },
                expr,
              );
            }
          }
        }
      }
      // A chain rooted at an initializer-less ambient `declare const/var`
      // whose declared type has NO mapping (mappable roots compose through
      // the bare-read undefRead and never reach here): Node throws the
      // catchable ReferenceError at the ROOT read before any member
      // matters, so the whole access lowers to that throw — typed by the
      // use site, or by the context it flows into (the throw never
      // returns, so the dummy is never observed).
      {
        const ambientRoot = ambientUndefVarRootOf(L, expr);
        if (ambientRoot !== null) {
          const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr);
          if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
        }
      }
      // A member read through a NULLISH generic binding (`const i: I<A &
      // B> = null as any; const _i: I<A> = i.something` — the receiver
      // provably holds null/undefined forever): the read throws Node's
      // exact TypeError at the access.
      if (ts.isIdentifier(expr.expression) && expr.questionDotToken === undefined) {
        const unit = nullishGenericBindingUnitOf(L, L.resolveValueSymbol(expr.expression));
        if (unit !== null) {
          const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr) ?? F64;
          return nodeThrowExpr(
            1,
            "",
            `Cannot read properties of ${unit} (reading '${expr.name.text}')`,
            t,
            loc,
          );
        }
      }
      // The lib fence's PROPERTY chokepoint: a stdlib-declared member that
      // no lowering above claimed ([1,2].entries, Math.SQRT2, Promise.all,
      // re.exec as a value, ...) reports SC2020 here.
      L.stdlibMemberFence(expr);
      // The npm chokepoint: a member on a package-typed receiver in a
      // static build — attributed to the package, like every other site.
      L.npmMemberFence(expr);
      // A property read rooted at a BLOCKED binding: the declaration
      // carries the real diagnostic — the SC2004 cascade, not a generic
      // "property access" rejection.
      {
        let root: ts.Expression = expr.expression;
        while (ts.isPropertyAccessExpression(root)) root = root.expression;
        if (ts.isIdentifier(root) && L.isBlockedBinding(L.resolveValueSymbol(root))) {
          L.pushDiag(blockedBindingUseDiag(root.text, loc));
          throw new PoisonError();
        }
      }
      // Nothing claimed the member. Lower the RECEIVER before rejecting:
      // when the receiver itself is the blocker (`(await import(x)).y` —
      // the dynamic import is the unsupported part), ITS diagnostic is the
      // honest one, not a generic recitation about the outer dot. A
      // receiver that lowers cleanly means the MEMBER is the gap — name
      // the property and the receiver's type instead of "property access".
      const recvLowered = L.lowerExpr(expr.expression);
      // A dyn receiver — JSON.parse's `any`, or `unknown` the checker
      // narrowed to `object` — reads through the dyn keyed read: member
      // or undefined (JS's own-property answer), throwing JS's TypeError
      // on undefined/null receivers unless an earlier `?.` guards the
      // chain. Scalar-narrowed occurrences bridge via maybeNarrow's
      // validated dynCheck as usual.
      // (S133 (k): on the one-world lanes a jsval receiver — the result of
      // a call through a declared interface over a dynamic implementation,
      // `schema.safeParse(v).success` — is that same dynamic value.)
      if (recvLowered.type.kind === "dyn" || (L.sharedDynamic && recvLowered.type.kind === "jsval")) {
        const recvDyn: IrExpr = recvLowered.type.kind === "dyn" ? recvLowered : { kind: "dynFromJsval", value: recvLowered, type: DYN, loc };
        const key: IrExpr = { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) };
        const opt = chainGuardedByQuestionDot(expr.expression);
        return L.maybeNarrow(
          checkedDynKeyGet(L, { kind: "dynKeyGet", key, ...(opt ? { optional: true as const } : {}), value: recvDyn, type: DYN, loc }),
          expr,
        );
      }
      // The lowered receiver is a RECORD the checker spelled wider —
      // `s.match(re).groups.key` in a JS file: the checker says
      // `{ [key: string]: string } | undefined`, but the groups
      // projection already answered the record arm (its null trap
      // included). Declared fields read directly; an index-signature
      // shape serves undeclared keys through the overflow read, exactly
      // the dot-access rule on checker-spelled hybrids.
      if (recvLowered.type.kind === "record") {
        const recvShape = L.shapes.get(recvLowered.type.shapeId);
        const field = recvShape?.fields.find((f) => f.name === expr.name.text);
        if (field) {
          return L.maybeNarrow(
            { kind: "recordGet", obj: recvLowered, shapeId: recvLowered.type.shapeId, field: field.name, type: field.type, loc },
            expr,
          );
        }
        if (recvShape?.indexValue !== undefined && !recvShape.tuple) {
          return L.maybeNarrow(
            {
              kind: "recordKeyGet",
              obj: recvLowered,
              shapeId: recvLowered.type.shapeId,
              key: { kind: "strLit", value: expr.name.text, type: STRING, loc: locOf(expr.name) },
              overflowOnly: true,
              type: recvShape.indexValue,
              loc,
            },
            expr,
          );
        }
        // A key the shape does not declare, in a JavaScript source (a
        // TypeScript source cannot spell it): a record value has exactly
        // its type's shape (SEMANTICS.md S128), so the key is absent and
        // the read answers undefined, as in Node — commander's
        // `!!config.mandatory` on its `_optionEx({}, ...)` instance. A
        // receiver slot holding undefined throws Node's "Cannot read
        // properties of undefined" TypeError first.
        if (
          recvShape !== undefined && recvShape.indexValue === undefined && !recvShape.tuple &&
          isJsSourceFile(expr.getSourceFile())
        ) {
          // (fb73ae21 review) the fold asks the record which keys it has: a
          // KEY observation of its type (S125 (b)), so a width copy into
          // this type — which would drop the key the original carries
          // (fast-string-truncated-width's `truncationOptions.limit` on a
          // `{}`-inferred parameter) — refuses by name instead of reading
          // undefined.
          L.keyObservedTypes.push(recvLowered.type);
          const undef: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
          if (recvLowered.kind === "varRef" && !mayHoldSlotUndef(L, recvLowered)) return undef;
          const checked = undefRecvGuard(L, recvLowered, expr.name.text, loc);
          return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: checked, loc }], result: undef, type: UNDEFINED_T, loc };
        }
      }
      // The lowered receiver is a STRING the checker spelled `any` (a
      // per-call-site instance of a JavaScript function with untyped
      // parameters: `for (const char of s)` over a string-instanced `s`):
      // its `length` is the string's.
      if (recvLowered.type.kind === "string" && expr.name.text === "length" && !expr.questionDotToken) {
        return { kind: "strIntrinsic", method: "length", receiver: recvLowered, args: [], type: F64, loc } as IrExpr;
      }
      // An ABSTRACT property through an abstract-typed receiver: the
      // declaration is erased at runtime — Node defines no field for it,
      // each concrete subclass declares its OWN (at its own layout
      // position), so no shared base slot exists to read. Abstract
      // ACCESSORS are the supported spelling: they declare a vtable slot.
      if (recvLowered.type.kind === "object" && abstractPropertyDeclOf(L, expr)) {
        L.unsupported(
          "SC1090",
          expr,
          `reading the abstract property '${expr.name.text}' through a '${L.checker.typeToString(L.typeOf(expr.expression))}'-typed receiver (abstract property declarations are erased at runtime, so no shared slot exists — type the receiver as the concrete class, or declare an abstract getter instead)`,
        );
      }
      L.unsupported(
        "SC1090",
        expr,
        `reading '${expr.name.text}' from a value of type '${L.checker.typeToString(L.typeOf(expr.expression))}'`,
      );
    }

    // Meta-properties, named: `new.target` reflects HOW a function was
    // invoked (compiled functions are never constructors of themselves —
    // no runtime invocation record exists), and `import.meta`/
    // `import.defer` are module-loader surface a native binary does not
    // carry.
    if (ts.isMetaProperty(expr)) {
      const name =
        expr.keywordToken === ts.SyntaxKind.NewKeyword ? "new.target" : `import.${expr.name.text}`;
      L.unsupported(
        "SC1090",
        expr,
        name === "new.target"
          ? "'new.target' (no runtime invocation record exists in compiled code)"
          : `'${name}' (module-loader metadata has no equivalent in a compiled binary)`,
      );
    }

    const entry = UNSUPPORTED_EXPR[expr.kind];
    if (entry) L.unsupported(entry.code as `SC${number}` & keyof typeof UNSUPPORTED, expr, entry.feature);
    L.unsupported("SC1090", expr, `syntax '${ts.SyntaxKind[expr.kind]}'`);
  }
