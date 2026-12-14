/* Expression statements (lowerExprStatement) and the void-ternary
 * statement form. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { lowerYieldStarStatement } from "../lower-generators.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, STRING, VOID, isUnitType } from "../../../ir/nodes.js";
import { cjsExportAssignmentOf, isCjsJsFile, isJsSourceFile, locOf, requireSpecOf } from "../../program.js";
import { COMPOUND_ASSIGN_OPS } from "../surfaces/syntax.js";
import { ambientUndefVarRootOf, nsUndefRead } from "../namespaces/ambient-reads.js";
import { nsWritableTarget } from "../namespaces/references.js";
import { lowerAmbientGlobalAssign } from "../ambient-globals.js";
import { lowerArrayExtrasWrite } from "../array-extras/members.js";
import { expandoWritableTarget, lowerExpandoAssignStmt } from "../lower-expando.js";
import { nullishExprUnitOf, nullishGenericBindingUnitOf } from "../calls/nullish-bindings.js";
import { lowerStreamUnderscoreAssign } from "../stream/subclass.js";
import { lowerHttpResPropertyAssignment } from "../server/http-res.js";
import { lowerServerCloseOverrideAssignment } from "../server/net-server.js";
import { createRequireCalleeFileOf, createRequireSpecOf } from "../builtins/create-require.js";
import { lowerProcessExitCodeWrite } from "../builtins/process-properties.js";
import { boundTargetParts, abstractPropertyDeclOf } from "../exprs/dispatch.js";
import { probeLower } from "../exprs/probes.js";
import { symbolFieldInfo } from "../exprs/field-target.js";
import { lowerArrayLengthWrite } from "../stdlib-members/array-length-fill.js";
import { canonicalBuiltinModule, isRelativeSpecifier, stubBuiltinModuleOf } from "../../shared.js";
import { probeNodeRequireRefusal } from "../../npm.js";
import { lowerRegexLastIndexIncDec, lowerRegexLastIndexWrite } from "../regex/members.js";
import { lowerTypedErrorExpandoWrite } from "../typed-error-dyn.js";
import { lowerCjsExportStatement, isEsModuleStamp } from "./cjs-exports.js";
import { lowerDestructuringAssignParts } from "./destructuring-assign.js";
import { lowerDeleteStatement, bindAssignTargetParts, lowerMemberNullishAssign, lowerCompoundToTarget, lowerIncDecToTarget, droppedPureStdlibStatement } from "./expr-statement-helpers.js";
import { lowerJsvalDestructuringChain } from "./jsval-patterns.js";
import { lowerDynPrivateAssign } from "../exprs/private-dyn.js";

/** `c ? f() : g()` whose value nobody reads (a statement, a void
   * arrow's concise body — `(er, v) => er ? rej(er) : res(v)`), with a
   * VOID arm: an arm that produces no value has no ternary
   * representation (GH #107: the void ternary was an ICE), and in this
   * position none is needed — it is `if (c) f(); else g();`, exactly
   * Node's evaluation. Arms lower as statements, so nested void
   * ternaries chain. Null when the expression is not such a ternary.
   * `wholeVoid`: the caller USES the value (an implicit-any instance's
   * concise body is its return), so only a ternary whose every arm is void
   * — whose value is undefined either way — may lower as a statement; a
   * mixed one (`c ? x : log("none")`) must keep its value arm. */
  export function lowerVoidTernaryStatement(L: Lowerer, expr: ts.Expression, wholeVoid = false): IrStmt | null {
    while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
    if (!ts.isConditionalExpression(expr)) return null;
    const hasVoid = (t: ts.Type): boolean =>
      (t.flags & ts.TypeFlags.Void) !== 0 || (t.isUnionType() && t.getTypes().some((p) => (p.flags & ts.TypeFlags.Void) !== 0));
    if (wholeVoid) {
      if ((L.typeOf(expr).flags & ts.TypeFlags.Void) === 0) return null;
    } else if (!hasVoid(L.typeOf(expr)) && !hasVoid(L.typeOf(expr.whenTrue)) && !hasVoid(L.typeOf(expr.whenFalse))) {
      return null;
    }
    const cond = L.lowerCondition(expr.condition);
    const arm = (e: ts.Expression): IrStmt[] => [lowerExprStatement(L, e)];
    if (cond.kind === "boolLit") return { kind: "block", body: arm(cond.value ? expr.whenTrue : expr.whenFalse), loc: locOf(expr) };
    return { kind: "if", cond, then: arm(expr.whenTrue), else_: arm(expr.whenFalse), loc: locOf(expr) };
  }

  /** Expression-position statements: assignments, calls. Shared with
   * for-loop init/update. Parens unwrap first — `(x = v);` is the plain
   * assignment, and `({ a, b } = e);` (destructuring ASSIGNMENT, which JS
   * requires parenthesized in statement position) lands in the
   * object-literal-target branch below. */
  export function lowerExprStatement(L: Lowerer, expr: ts.Expression): IrStmt {
    const stmtNode = expr.parent;
    while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
    // `o.#k = v` through a dynamic value: Node's brand check (exprs/private-dyn.ts).
    const privateWrite = lowerDynPrivateAssign(L, expr);
    if (privateWrite !== null) return { kind: "block", body: privateWrite.stmts, loc: locOf(expr) };
    // Assignment statements over the no-storage binding families:
    //   - `f1 = f2` where the RHS roots at an ambient-undefined name:
    //     Node evaluates the RHS first and dies on the root's
    //     ReferenceError before any binding is touched — the statement IS
    //     that throw;
    //   - `a = b` between NULLISH generic bindings: the value is known
    //     and the target has no storage — nothing happens;
    //   - a write to a DEAD binding (registration proved every write's
    //     RHS side-effect-free): Node builds the value and drops it —
    //     nothing happens.
    if (
      ts.isBinaryExpression(expr) &&
      expr.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(expr.left)
    ) {
      const rhsRoot = ambientUndefVarRootOf(L, expr.right);
      if (rhsRoot !== null) {
        return {
          kind: "exprStmt",
          expr: nsUndefRead(L, rhsRoot.text, expr.right, F64),
          loc: locOf(expr),
        };
      }
      const targetSym = L.resolveValueSymbol(expr.left);
      if (targetSym !== null) {
        if (nullishGenericBindingUnitOf(L, targetSym) !== null && nullishExprUnitOf(L, expr.right) !== null) {
          return { kind: "block", body: [], loc: locOf(expr) };
        }
        if (L.deadBindings.has(targetSym)) {
          return { kind: "block", body: [], loc: locOf(expr) };
        }
      }
    }
    // A bare module-namespace binding in STATEMENT position (`ns;` for
    // `import * as ns from ...` — the corpus's canonical "the import
    // linked" assertion): Node evaluates an initialized binding (namespace
    // bindings initialize at link, never TDZ — mid-cycle self-references
    // included) and discards the value — zero observable effect, whatever
    // the target module's kind (compiled ESM, a CJS facade, or an edge the
    // program's startup crash precedes). A no-op, exactly Node. VALUE
    // positions keep the first-class-namespace fences.
    if (ts.isIdentifier(expr)) {
      const sym = L.checker.getSymbolAtLocation(expr);
      if (sym !== undefined && L.checker.declarationsOf(sym).some((d) => ts.isNamespaceImport(d))) {
        return { kind: "block", body: [], loc: locOf(expr) };
      }
    }
    // `yield* inner();` — statement-position delegation desugars to the
    // forwarding loop (lower-generators); value positions keep the fence.
    {
      const delegated = lowerYieldStarStatement(L, expr);
      if (delegated) return delegated;
    }
    // CommonJS module statements in a JS file: the module machinery owns
    // them. A bare `require("./x");` is a side-effect load — it lowers to
    // the required module's guarded %init call at exactly this position,
    // WHEREVER it sits (top level, inside a top-level if, inside a
    // function — Node evaluates the module at the first require and cache-
    // hits after); builtin requires load nothing and lower to a no-op.
    // Export assignments assign their pre-registered export globals
    // (collectGlobals); identifier/shorthand table properties are pure
    // alias plumbing and lower to nothing.
    const topLevelJs =
      stmtNode !== undefined &&
      ts.isExpressionStatement(stmtNode) &&
      ts.isSourceFile(stmtNode.parent) &&
      isJsSourceFile(stmtNode.parent);
    if (
      requireSpecOf(expr) !== null &&
      ts.isCallExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      // A binding NAMED require made by createRequire is not the CJS
      // global — the expression path owns it (lowerCreateRequireCall).
      createRequireCalleeFileOf(L, expr.expression) === null
    ) {
      const sf = expr.getSourceFile();
      // A bare require of a package NOTHING INSTALLED resolves, in ANY
      // CommonJS JS file (the export-assignment spellings tsgo marks
      // external included): Node throws MODULE_NOT_FOUND at exactly this
      // site (message with the one-entry require stack), CATCHABLE — the
      // optional-dependency try/require pattern. The compiled statement
      // IS that throw, wherever it sits.
      if (isCjsJsFile(sf)) {
        const spec = requireSpecOf(expr)!;
        if (
          !isRelativeSpecifier(spec) &&
          canonicalBuiltinModule(spec) === null
        ) {
          const refusal = probeNodeRequireRefusal(sf.fileName, spec);
          if (refusal !== null) {
            const loc = locOf(expr);
            return {
              kind: "throw",
              value: {
                kind: "libCall",
                fn: "error.new",
                args: [{ kind: "strLit", value: refusal.message, type: STRING, loc }],
                type: { kind: "object", className: "%Error" },
                loc,
              },
              loc,
            };
          }
        }
      }
      if (isCjsJsFile(sf)) {
        const init = L.requireInitStmt(requireSpecOf(expr)!, expr);
        if (init) return init;
        return { kind: "block", body: [], loc: locOf(expr) };
      }
      if (topLevelJs) return { kind: "block", body: [], loc: locOf(expr) };
      L.unsupported(
        "SC1090",
        expr,
        "require() outside the module's top level (move it to the top of the file)",
      );
    }
    // R2 (SEMANTICS.md S129): a statement-position `require("v8")` through
    // a createRequire binding loads a stub builtin — nothing observable.
    if (
      ts.isCallExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      createRequireCalleeFileOf(L, expr.expression) !== null
    ) {
      const spec = createRequireSpecOf(L, expr)?.spec ?? null;
      if (spec !== null && stubBuiltinModuleOf(spec) !== null) return { kind: "block", body: [], loc: locOf(expr) };
    }
    if (topLevelJs && ts.isExpressionStatement(stmtNode)) {
      const cjs = cjsExportAssignmentOf(stmtNode);
      if (cjs) return lowerCjsExportStatement(L, cjs);
      // The tsc CJS interop stamp — `Object.defineProperty(exports,
      // "__esModule", { value: true });` at a module's top — lowers to
      // NOTHING: the compiled module system has no reflective exports
      // object to mark, and the marker's one job (import interop) is
      // already modeled statically by the checker and the CJS lexer link
      // check. Every tsc-emitted dist file opens with it, and the generic
      // defineProperty fence would throw at module load.
      if (isEsModuleStamp(expr)) return { kind: "block", body: [], loc: locOf(expr) };
    }
    // Statement-position `delete` — the two honest receivers: process.env
    // keys (unsetenv(3) — later reads and spawned children observe the
    // removal, exactly Node) and PURE index-signature records (an overflow
    // Map delete; hybrids fence — a declared struct slot cannot be
    // removed). JS's boolean result is constant true in these shapes, and
    // statement position discards it anyway; value-position deletes keep
    // the expression fence.
    if (ts.isDeleteExpression(expr)) return lowerDeleteStatement(L, expr);
    {
      const voidTernary = lowerVoidTernaryStatement(L, expr);
      if (voidTernary) return voidTernary;
    }
    // Statement-position `void e` — the fire-and-forget idiom (`void
    // poll();`, `void main();` — lint-visible "I meant to drop this
    // promise"): the operand evaluates for effect and the undefined result
    // is unobservable here, so it lowers as the operand statement itself.
    // Value-position `void` keeps the syntax fence (a standalone undefined
    // VALUE needs a union slot to live in).
    if (ts.isVoidExpression(expr)) return lowerExprStatement(L, expr.expression);
    if (ts.isBinaryExpression(expr)) {
      const opKind = expr.operatorToken.kind;
      // Statement-position comma (`({} = a, [] = a);`, `i++, j++` in a
      // for-incrementor): both operands run for effect in source order and
      // both values are discarded — a block of the two statement
      // lowerings. Chains associate left, so recursion flattens them.
      if (opKind === ts.SyntaxKind.CommaToken) {
        return {
          kind: "block",
          body: [lowerExprStatement(L, expr.left), lowerExprStatement(L, expr.right)],
          loc: locOf(expr),
        };
      }
      // `k = v` / `pw.a.b = v` over an ambient global: the global object.
      {
        const amb = lowerAmbientGlobalAssign(L, expr);
        if (amb) return amb;
      }
      // An array-extending interface's named member (array-extras/).
      {
        const xw = lowerArrayExtrasWrite(L, expr);
        if (xw) return xw;
      }
      // Board #301: `re.lastIndex = v` (and `+=`/`-=`).
      {
        const li = lowerRegexLastIndexWrite(L, expr);
        if (li) return li;
      }
      // GH #194: JS evaluates a member target's receiver (and an element
      // target's key) BEFORE the right-hand side, so a right-hand side that
      // reassigns a binding the chain reads must not move the write.
      if (opKind === ts.SyntaxKind.EqualsToken || opKind === ts.SyntaxKind.QuestionQuestionEqualsToken || COMPOUND_ASSIGN_OPS[opKind] !== undefined) {
        const pre = bindAssignTargetParts(L, expr);
        if (pre !== null) {
          try {
            const write = lowerExprStatement(L, expr);
            return { kind: "block", body: [...pre.stmts, write], loc: locOf(expr) };
          } finally {
            for (const n of pre.nodes) boundTargetParts.delete(n);
          }
        }
      }
      if (opKind === ts.SyntaxKind.EqualsToken) {
        // Expando function members (`foo.bar = 12`, `foo[SYM] = v` on a
        // module-level function/callable const): the member's module
        // global (lower-expando.ts) — claimed by symbol identity before
        // any receiver-shape path.
        {
          const ex = lowerExpandoAssignStmt(L, expr);
          if (ex) return ex;
        }
        if (ts.isElementAccessExpression(expr.left)) return L.lowerElementWrite(expr);
        if (ts.isPropertyAccessExpression(expr.left)) {
          // `process.env.NAME = v` — setenv(3): later env reads and spawned
          // children observe the write, exactly Node. Values are strings
          // (Node stringifies everything; a non-string RHS fences instead
          // of silently diverging). The computed-key form lands in
          // lowerElementWrite.
          if (L.isProcessEnv(expr.left.expression) && !expr.left.questionDotToken) {
            const loc = locOf(expr);
            const key: IrExpr = { kind: "strLit", value: expr.left.name.text, type: STRING, loc: locOf(expr.left.name) };
            const value = L.lowerExpr(expr.right);
            if (value.type.kind !== "string") {
              L.unsupported(
                "SC1090",
                expr.right,
                `assigning '${L.fmt(value.type)}' values to process.env (env values are strings — convert first: \`\${v}\`)`,
              );
            }
            return {
              kind: "exprStmt",
              expr: { kind: "libCall", fn: "process.envSet", args: [key, value], type: VOID, loc },
              loc,
            };
          }
          if (expr.left.expression.kind === ts.SyntaxKind.SuperKeyword) {
            // `super.x = v`: the base chain's SETTER, called directly over
            // this method's own `this` — super dispatch is static in JS.
            return L.lowerSuperAccessorWrite(expr.left, expr.right, locOf(expr));
          }
          if (L.isIslandExpr(expr.left.expression)) {
            // o.x = v on an island receiver: engine property write; the
            // value marshals in (a static RHS crosses by value/copy).
            const obj = L.lowerExpr(expr.left.expression);
            const loc = locOf(expr);
            // Dispatch follows the RUNTIME world (383(d)): a checker-'any'
            // receiver whose value LOWERED checked-dynamic (`bag.nested.x
            // = v` behind an 'object'-typed bag) takes the dyn keyed
            // write — the routed JSVAL arm lands it on the real engine
            // object.
            if (obj.type.kind === "dyn") {
              const key: IrExpr = { kind: "strLit", value: expr.left.name.text, type: STRING, loc: locOf(expr.left.name) };
              const value = L.coerceToExpected(L.lowerExpr(expr.right), DYN);
              if (value.type.kind !== "dyn") {
                L.unsupported("SC1100", expr.right, `assigning '${L.fmt(value.type)}' values through 'unknown' receivers`);
              }
              return {
                kind: "exprStmt",
                expr: { kind: "libCall", fn: "dyn.keySet", args: [obj, key, value], type: VOID, loc },
                loc,
              };
            }
            const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
            return {
              kind: "exprStmt",
              expr: { kind: "jsOp", op: "setProp", name: expr.left.name.text, args: [obj, value], type: VOID, loc },
              loc,
            };
          }
          // wrapper.close = fn — the net.Server close-override idiom
          // (routed to server/net-server.ts; the generic fences stay for
          // everything else).
          {
            const closeOverride = lowerServerCloseOverrideAssignment(L, expr.left, expr.right, locOf(expr));
            if (closeOverride) return closeOverride;
          }
          // res.statusCode = 404 / res.statusMessage = "..." — Node's
          // writable ServerResponse properties (same routing).
          {
            const resProp = lowerHttpResPropertyAssignment(L, expr.left, expr.right, locOf(expr));
            if (resProp) return resProp;
          }
          // `N.x = v` — a namespace-qualified write: exported `let`
          // members are module globals, so the qualified spelling assigns
          // exactly like the bare one inside the namespace body.
          if (!expr.left.questionDotToken) {
            const nsT = nsWritableTarget(L, expr.left);
            if (nsT) {
              const value = L.lowerExprExpecting(expr.right, nsT.type);
              return { kind: "assign", localId: nsT.id, value, loc: locOf(expr) };
            }
          }
          // `C.x = v` — a static-field write through the DECLARING class's
          // own name: the field's module global assigns. Writes through a
          // SUBCLASS name (`D.x = v` creates an OWN property on D in JS —
          // different storage) and through class VALUES (the same dynamic
          // story) are named fences, never a silently-wrong global write.
          if (!expr.left.questionDotToken && ts.isIdentifier(expr.left.expression)) {
            // The receiver must BE the class exactly (its name, or a
            // const binding holding a class expression) — a general class
            // VALUE could hold a subclass, where JS creates an own
            // property instead of writing this storage.
            const classInfo = L.exactClassOfReceiver(expr.left.expression);
            if (classInfo) {
              const found = L.findStaticOn(classInfo, expr.left.name.text);
              if (found?.field !== undefined) {
                if (found.declarer !== classInfo) {
                  L.unsupported(
                    "SC1090",
                    expr.left,
                    `assigning the inherited static '${expr.left.name.text}' through a subclass name (JS creates an OWN property on the subclass — assign through '${found.declarer.def.jsName ?? found.declarer.def.name}' instead)`,
                  );
                }
                if (found.field.readonly) {
                  L.unsupported(
                    "SC1090",
                    expr.left,
                    `assigning the readonly static '${expr.left.name.text}'`,
                  );
                }
                const value = L.lowerExprExpecting(expr.right, found.field.type);
                return { kind: "assign", localId: found.field.globalId, value, loc: locOf(expr) };
              }
            } else {
              const recvT = L.mapTypeOf(L.typeOf(expr.left.expression));
              if (recvT?.kind === "classval") {
                // A static write through a class VALUE: sound exactly when
                // the value can only BE the declaring class — a LEAF class
                // (no strict descendants can flow into the slot, so JS's
                // own-property creation lands on the declarer) whose OWN
                // field it is. That is the decorator-mutates-statics shape
                // (`t.count = 0` inside `@count`). Everything else keeps
                // the pointed dynamic-story fences.
                const vInfo = L.classes.get(recvT.className);
                const vFound = vInfo ? L.findStaticOn(vInfo, expr.left.name.text) : null;
                if (
                  vInfo && vFound?.field !== undefined && vFound.declarer === vInfo &&
                  vInfo.subclasses.length === 0 && !vFound.field.readonly
                ) {
                  const value = L.lowerExprExpecting(expr.right, vFound.field.type);
                  return { kind: "assign", localId: vFound.field.globalId, value, loc: locOf(expr) };
                }
                if (vInfo && vFound?.field !== undefined && vFound.field.readonly) {
                  L.unsupported(
                    "SC1090",
                    expr.left,
                    `assigning the readonly static '${expr.left.name.text}'`,
                  );
                }
                L.unsupported(
                  "SC1090",
                  expr.left,
                  `assigning the static '${expr.left.name.text}' through a class value (JS creates an OWN property on the runtime class — assign through the declaring class's name${vInfo && vInfo.subclasses.length > 0 ? ", which subclasses here" : ""})`,
                );
              }
            }
          }
          // `h.onDone = cb` on a CHECKED-DYNAMIC receiver (a JS `let h =
          // {}` evolving object, an implicit-any param, a dyn member
          // chain): the dyn keyed write — the value converts INTO dyn
          // (closures box), the runtime sets the member on OBJ receivers
          // and throws Node's TypeErrors on the rest. The receiver is
          // PROBED (probeLower) and claimed exactly when it lowers to
          // dyn; typed receivers keep their own lowerings and fences.
          if (!expr.left.questionDotToken) {
            const recv = probeLower(L, expr.left.expression);
            if (recv && recv.type.kind === "dyn") {
              const loc = locOf(expr);
              const key: IrExpr = { kind: "strLit", value: expr.left.name.text, type: STRING, loc: locOf(expr.left.name) };
              const value = L.lowerExprExpecting(expr.right, DYN);
              return {
                kind: "exprStmt",
                expr: { kind: "libCall", fn: "dyn.keySet", args: [recv, key, value], type: VOID, loc },
                loc,
              };
            }
          }
          // `events.defaultMaxListeners = v` in STATEMENT position — the
          // module-property write Node validates (the lowerBinary
          // expression twin): the value crosses into the checked-dynamic tree, the runtime
          // ladder throws Node's exact errors, valid numbers apply.
          if (!expr.left.questionDotToken && expr.left.name.text === "defaultMaxListeners") {
            const bi = L.builtinMemberOf(expr.left);
            if (bi && bi.module === "events" && bi.member === "defaultMaxListeners") {
              const loc = locOf(expr);
              const rhs = L.lowerExpr(expr.right);
              if (rhs.type.kind === "dyn" || rhs.kind === "unitLit" || L.dynConvertible(rhs.type)) {
                const dynVal: IrExpr =
                  rhs.type.kind === "dyn" ? rhs : { kind: "dynFrom", value: rhs, type: DYN, loc };
                return {
                  kind: "exprStmt",
                  expr: {
                    kind: "libCall",
                    fn: "emitter.setDefaultMaxChk",
                    args: [dynVal, { kind: "strLit", value: "defaultMaxListeners", type: STRING, loc }],
                    type: VOID,
                    loc,
                  },
                  loc,
                };
              }
            }
          }
          // `r._read = fn` / `w._write = fn` (and the other underscore
          // methods) on a runtime-stream-rooted receiver: Node's
          // own-property shadow of the prototype method — the runtime
          // callback slot swaps its closure (collection fences subclass
          // fields with these names, so no field target can split-brain).
          {
            const viaStream = lowerStreamUnderscoreAssign(L, expr);
            if (viaStream) return viaStream;
          }
          // `process.exitCode = v` (Node's validating setter).
          {
            const viaExit = lowerProcessExitCodeWrite(L, expr.left, expr.right, locOf(expr));
            if (viaExit) return viaExit;
          }
          // `a.length = n` on an array (Node's ArraySetLength).
          {
            const viaLen = lowerArrayLengthWrite(L, expr.left, expr.right, locOf(expr));
            if (viaLen) return viaLen;
          }
          const target = L.fieldTarget(expr.left);
          if (target) {
            const value = L.lowerExprExpecting(expr.right, target.fieldType);
            return L.fieldSetStmt(target, value, locOf(expr), expr.left);
          }
          // `e.code = v` on a typed error: an own property of its
          // encoding, as in Node (GH #193, typed-error-dyn.ts).
          {
            const viaErr = lowerTypedErrorExpandoWrite(L, expr.left, expr.right, locOf(expr));
            if (viaErr) return viaErr;
          }
          // A write to an ABSTRACT property through an abstract-typed
          // receiver: the read fence's write twin (the declaration is
          // erased at runtime — no shared slot exists to write).
          if (abstractPropertyDeclOf(L, expr.left)) {
            L.unsupported(
              "SC1090",
              expr.left,
              `writing the abstract property '${expr.left.name.text}' through a '${L.checker.typeToString(L.typeOf(expr.left.expression))}'-typed receiver (abstract property declarations are erased at runtime, so no shared slot exists — type the receiver as the concrete class, or declare an abstract accessor pair instead)`,
            );
          }
          // Dot WRITE to an undeclared key of an index-signature shape:
          // the same deliberate fence as the dotted read, with the same
          // fix in the message (brackets are the index-signature form).
          const recvIr = L.mapTypeOf(L.typeOf(expr.left.expression));
          if (recvIr?.kind === "record") {
            const shape = L.shapes.get(recvIr.shapeId);
            if (shape?.indexValue && !shape.fields.some((f) => f.name === (expr.left as ts.PropertyAccessExpression).name.text)) {
              L.unsupported(
                "SC1090",
                expr.left,
                `dot writes to index-signature keys (spell it r["${expr.left.name.text}"] = v — brackets are the index-signature form)`,
              );
            }
          }
        }
        if (ts.isObjectLiteralExpression(expr.left) || ts.isArrayLiteralExpression(expr.left)) {
          // Destructuring assignment (chains included) whose SOURCE is an
          // island value: the ENGINE runs the pattern (JS-exact coercions
          // — RequireObjectCoercible on object patterns, the iterator
          // protocol on array patterns) and hands the extracted values
          // back for the compiled targets. Static sources fall through to
          // the general assignment lowering below.
          const viaIsland = lowerJsvalDestructuringChain(L, expr);
          if (viaIsland) return viaIsland;
          // Destructuring ASSIGNMENT to existing bindings:
          // `({ dir, port } = await discoverState());`, `[a, b = 0, ...rest] = t` —
          // the RHS evaluates once into a hidden temp, then each target
          // assigns in source order (the assignment twin of
          // lowerDestructuringDecl); lowerDestructuringAssignParts has the
          // full supported-forms contract.
          const parts = lowerDestructuringAssignParts(L, expr.left, expr.right, locOf(expr));
          return { kind: "block", body: parts.stmts, loc: locOf(expr) };
        }
        if (!ts.isIdentifier(expr.left)) {
          L.unsupported("SC1090", expr.left, "assignment to non-variables");
        }
        const target = L.resolveWritable(expr.left);
        if (!target) L.rejectUnresolved(expr.left, `assignment to '${expr.left.text}' (not a writable local or module global)`);
        const value = L.lowerExprExpecting(expr.right, target.type);
        return { kind: "assign", localId: target.id, value, loc: locOf(expr) };
      }
      if (opKind === ts.SyntaxKind.QuestionQuestionEqualsToken) {
        // `x ??= e` on a VARIABLE, statement position: desugar to
        // `x = x ?? e` (x read once, e lazy). For a plain variable JS's
        // assign-only-when-nullish is unobservable — the value written back
        // on the non-nullish path is the same box. Property targets keep a
        // distinct fence: accessors would make the always-write observable.
        if (!ts.isIdentifier(expr.left)) {
          const viaMember = lowerMemberNullishAssign(L, expr);
          if (viaMember) return viaMember;
          L.unsupported(
            "SC1090",
            expr.left,
            "'??=' on non-variable targets (write it out: if (o.f === undefined) o.f = v)",
          );
        }
        const target = L.resolveWritable(expr.left);
        if (!target) L.rejectUnresolved(expr.left, `assignment to '${expr.left.text}' (not a writable local or module global)`);
        const loc = locOf(expr);
        const unitFree = target.type.kind !== "union" || !(L.unions.get(target.type.unionId)?.arms.some(isUnitType) ?? true);
        if (unitFree && target.type.kind !== "dyn" && target.type.kind !== "jsval") {
          // Unit U (SEMANTICS.md S119): a plain-typed variable can hold
          // undefined on the WasmGC lanes — `x ??= e` writes e then (lazily).
          const read: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) };
          const right = L.lowerExprExpecting(expr.right, target.type);
          return {
            kind: "if",
            cond: { kind: "isUndef", operand: read, type: BOOL, loc },
            then: [{ kind: "assign", localId: target.id, value: right, loc }],
            else_: null,
            loc,
          };
        }
        if (target.type.kind === "dyn" || target.type.kind === "jsval") {
          // GH #254: a dynamic slot (a JavaScript `let v;`, an `any`) can
          // hold undefined or null whatever the checker says: `x = x ?? e`
          // through the dynamic nullish test (e evaluates only when x is
          // nullish; writing x's own value back is unobservable for a
          // variable).
          const read: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) };
          const right = L.lowerExprExpecting(expr.right, target.type);
          return { kind: "assign", localId: target.id, value: { kind: "nullish", left: read, right, type: target.type, loc }, loc };
        }
        if (target.type.kind !== "union") {
          // The checker says never nullish: JS neither evaluates e nor
          // assigns — the statement is a no-op (lowerNullishCoalesce's
          // trust-the-checker fold, statement form).
          return { kind: "block", body: [], loc };
        }
        const def = L.unions.get(target.type.unionId);
        if (!def) L.badType(expr.left, L.typeOf(expr.left));
        if (!def.arms.some(isUnitType)) return { kind: "block", body: [], loc };
        const read: IrExpr = { kind: "varRef", localId: target.id, type: target.type, loc: locOf(expr.left) };
        const right = L.lowerExprExpecting(expr.right, target.type);
        const value: IrExpr = { kind: "nullish", left: read, right, type: target.type, loc };
        return { kind: "assign", localId: target.id, value, loc };
      }
      const compound = COMPOUND_ASSIGN_OPS[opKind];
      if (compound !== undefined) {
        // Desugar `x op= e` to `x = x op e` — reads x before e, like JS.
        if (ts.isElementAccessExpression(expr.left)) {
          // `this[kLimit] += v` — a declared symbol-keyed class field is
          // the dotted compound in element spelling; every other element
          // target keeps the fence.
          if (symbolFieldInfo(L, expr.left)) {
            return L.lowerFieldCompound(expr.left, compound, expr.right, locOf(expr));
          }
          L.unsupported("SC1090", expr.left, "compound array-element assignment (a[i] += v)");
        }
        if (ts.isPropertyAccessExpression(expr.left)) {
          // `N.x += v` — the namespace-qualified spelling of a module-
          // global compound assign (nsWritableTarget resolves the member's
          // global; everything else keeps the field path). Expando
          // function members (`foo.count += 1`) are module globals too.
          if (!expr.left.questionDotToken) {
            const exT = expandoWritableTarget(L, expr.left);
            if (exT) return lowerCompoundToTarget(L, expr, compound, exT);
            const nsT = nsWritableTarget(L, expr.left);
            if (nsT) return lowerCompoundToTarget(L, expr, compound, nsT);
          }
          return L.lowerFieldCompound(expr.left, compound, expr.right, locOf(expr));
        }
        if (!ts.isIdentifier(expr.left)) {
          L.unsupported("SC1090", expr.left, "assignment to non-variables");
        }
        const target = L.resolveWritable(expr.left);
        if (!target) L.rejectUnresolved(expr.left, `assignment to '${expr.left.text}' (not a writable local or module global)`);
        return lowerCompoundToTarget(L, expr, compound, target);
      }
      if (
        opKind >= ts.SyntaxKind.FirstCompoundAssignment &&
        opKind <= ts.SyntaxKind.LastCompoundAssignment
      ) {
        // Everything else is covered above; what remains is &&= and ||=.
        L.unsupported("SC1090", expr, "logical assignment (&&=, ||=) — write the if out");
      }
    }
    if (
      (ts.isPrefixUnaryExpression(expr) || ts.isPostfixUnaryExpression(expr)) &&
      (expr.operator === ts.SyntaxKind.PlusPlusToken ||
        expr.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      // Statement position only: pre/post distinction is unobservable, so
      // both desugar to `x = x ± 1`.
      if (
        ts.isPropertyAccessExpression(expr.operand) ||
        (ts.isElementAccessExpression(expr.operand) && symbolFieldInfo(L, expr.operand))
      ) {
        // `N.x++` — the namespace-qualified spelling of a module-global
        // increment (the member's global IS the variable); expando
        // function members (`foo.count++`) are module globals too.
        if (ts.isPropertyAccessExpression(expr.operand) && !expr.operand.questionDotToken) {
          // Board #301: `re.lastIndex++`.
          const li = lowerRegexLastIndexIncDec(L, expr.operand, expr.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-", locOf(expr));
          if (li) return li;
          const exT = expandoWritableTarget(L, expr.operand);
          if (exT) return lowerIncDecToTarget(L, expr, exT);
          const nsT = nsWritableTarget(L, expr.operand);
          if (nsT) return lowerIncDecToTarget(L, expr, nsT);
        }
        // `obj.f++` desugars through the compound-field path (`obj.f += 1`);
        // `this[kLimit]++` is the same desugar over the symbol-keyed slot.
        return L.lowerFieldCompound(
          expr.operand as ts.PropertyAccessExpression | ts.ElementAccessExpression,
          expr.operator === ts.SyntaxKind.PlusPlusToken ? "+" : "-",
          null,
          locOf(expr),
        );
      }
      if (!ts.isIdentifier(expr.operand)) {
        L.unsupported("SC1090", expr.operand, "increment/decrement of non-variables");
      }
      const target = L.resolveWritable(expr.operand);
      if (!target) L.unsupported("SC1090", expr.operand, "increment/decrement of this target");
      return lowerIncDecToTarget(L, expr, target);
    }
    // A DISCARDED pure read/call over the standard-library globals: Node
    // evaluates it and throws the value away with zero observable effect,
    // so the statement lowers to nothing. Value positions keep every
    // fence — only the discard makes these exact.
    if (droppedPureStdlibStatement(L, expr)) {
      return { kind: "block", body: [], loc: locOf(expr) };
    }
    const value = L.lowerExpr(expr);
    // A bare unit-literal statement (`undefined;`): a pure no-op in JS,
    // and the IR has no bare-unit VALUE outside a union wrap — drop it
    // instead of tripping the validator's bare-unitLit rule.
    if (value.kind === "unitLit") return { kind: "block", body: [], loc: locOf(expr) };
    return { kind: "exprStmt", expr: value, loc: locOf(expr) };
  }
