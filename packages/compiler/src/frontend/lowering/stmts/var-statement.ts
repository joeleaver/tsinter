/* Variable statements and declaration lists: the statement-level entry
 * (module TDZ flags, numeric-iterator and matchAll-drain declarations),
 * the declaration list, and provenance-elided constants. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { presentIterated } from "../exprs/present.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { BOOL, F64, IrStmt, STRING, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf, requireSpecOf } from "../../program.js";
import { isProvenanceSourceFile } from "../../provenance-registry.js";
import { builtinNamespaceDestructureModuleOf } from "../builtins/imports.js";
import { canonicalBuiltinModule } from "../../shared.js";
import { lowerExecCompanionDecl } from "../regex/exec-companion.js";
import { directMatchAllCallOf } from "./for-of-iterators.js";
import { withMatchExtras } from "../regex/match-extras.js";
import { keepOptions } from "../stream/option-capture.js";

/** `const X = /* @__PURE__ *\/ makeX()` at a module's top level: every
 * declarator initialized by a call (or `new`) carrying the bundler PURE
 * annotation in its leading trivia — the shape --provenance-sources may
 * elide when the whole statement fences (see the catch path below). */
function pureAnnotatedDeadConst(stmt: ts.Statement, sf: ts.SourceFile): boolean {
  if (!ts.isVariableStatement(stmt) || !ts.isSourceFile(stmt.parent)) return false;
  if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) return false;
  const decls = stmt.declarationList.declarations;
  if (decls.length === 0) return false;
  return decls.every((d) => {
    let init = d.initializer;
    if (init === undefined) return false;
    const trivia = sf.text.slice(init.pos, init.getStart(sf));
    if (!trivia.includes("@__PURE__") && !trivia.includes("#__PURE__")) return false;
    // `as` casts are type-world wrappers (`(() => {...})() as unknown as
    // { new (): any }` — cookie's NullObject shape); the runtime
    // expression under them decides.
    while (ts.isParenthesizedExpression(init) || ts.isAsExpression(init)) init = init.expression;
    return ts.isCallExpression(init) || ts.isNewExpression(init);
  });
}

/** --provenance-sources: true when `decl` is a declarator of a
 * pureAnnotatedDeadConst statement in a FETCHED SOURCE module whose
 * declared type has no static mapping — the declaration ELIDES: no
 * global registers, no code emits, no build diagnostic. The `@__PURE__`
 * annotation is the author's own declaration that dropping the unused
 * initializer is safe (the bundler contract — tree-shaken dists of these
 * packages genuinely ship without it), and a REACHED use of the binding
 * still fails the build through its per-site fence (no storage exists to
 * resolve to), so only genuinely-unused bindings ride this. Third-party
 * fetched source only: the program's own TypeScript keeps its compile
 * fences. The type probe's diagnostics roll back — elision must not leak
 * them onto the build — and the elision records ONCE (by position) into
 * provenanceElided for the coverage report's provenance section. Both
 * collectGlobals and lowerVarDecl gate on this, BEFORE the mixin/alias
 * probes that would otherwise claim (and diagnose) the call-initializer
 * shape. */
export function provenanceElidedConstDecl(L: Lowerer, decl: ts.VariableDeclaration): boolean {
  const sf = decl.getSourceFile();
  if (!isProvenanceSourceFile(sf.fileName)) return false;
  const stmt = decl.parent.parent;
  if (!ts.isVariableStatement(stmt) || !pureAnnotatedDeadConst(stmt, sf)) return false;
  const diagsBefore = L.diags.length;
  let mapped = false;
  try {
    for (const nameNode of boundIdentifiersOf(decl.name)) {
      if (L.mapTypeOf(L.typeOf(nameNode)) !== null) {
        mapped = true;
        break;
      }
    }
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
  }
  L.diags.length = diagsBefore;
  if (mapped) return false;
  const loc = locOf(decl);
  if (!L.provenanceElided.some((d) => d.loc.file === loc.file && d.loc.start === loc.start)) {
    const name = ts.isIdentifier(decl.name) ? `'${decl.name.text}'` : "a destructured";
    L.provenanceElided.push({
      code: "SC2001",
      message: `the ${name} declaration is a '@__PURE__'-annotated const whose type has no static lowering — elided (the bundler contract licenses dropping the unused initializer); any reached use fences per site`,
      loc,
    });
  }
  return true;
}

/** A variable statement may carry several declarators (`let a = 1,
   * b = a + 1;`): each lowers to its own varDecl IN ORDER, so later
   * initializers see earlier bindings (JS-exact). `var` declarators ride
   * the same path — their "declaration" is an assignment into the
   * function-scoped hoisted slot (hoistVarBinding), so the mutability flag
   * passed down covers let AND var. */
  export function lowerVarStatement(L: Lowerer, stmt: ts.VariableStatement): IrStmt[] {
    const list = stmt.declarationList;
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0 || (list.flags & ts.NodeFlags.BlockScoped) === 0;
    return list.declarations.flatMap((decl) => withModuleTdzFlags(L, stmt, decl, ((): IrStmt[] => {
      // CommonJS require declarations (JS files): at the module's top
      // level the BINDINGS are alias plumbing (no storage;
      // resolveValueSymbol routes the reads), but the require itself is
      // Node's inline module evaluation — a relative require lowers to the
      // required module's guarded %init call at exactly this position
      // (first require runs the body, later ones are cache hits; builtins
      // load nothing). Binding requires anywhere else would need lazily-
      // initialized alias storage this model doesn't represent; named
      // fence.
      if (
        decl.initializer !== undefined &&
        requireSpecOf(decl.initializer) !== null &&
        isJsSourceFile(decl.getSourceFile())
      ) {
        if (ts.isSourceFile(stmt.parent)) {
          const init = L.requireInitStmt(requireSpecOf(decl.initializer)!, decl);
          return init ? [init] : [];
        }
        // A nested BUILTIN require (`get inFreeBSDJail() { const { execSync }
        // = require('child_process'); ... }` — test/common's lazy-getter
        // idiom): builtins load nothing, so the statement is PURE alias
        // plumbing wherever it sits — the bindings resolve through the
        // same routing top-level requires use, and no statement remains.
        // Relative requires keep the fence: their module-init-at-position
        // semantics needs storage this model doesn't represent.
        if (canonicalBuiltinModule(requireSpecOf(decl.initializer)!) !== null) {
          return [];
        }
        L.unsupported(
          "SC1090",
          decl,
          "require() with bindings outside the module's top level (move it to the top of the file)",
        );
      }
      // `const seal = Object.preventExtensions`, `const { freeze } = Object`:
      // no storage, no code (calls/static-alias.ts; collectGlobals skipped
      // the globals by the same test).
      if (L.staticAliases.isAliasDecl(decl)) return [];
      // `const { NGHTTP2_CANCEL } = http2.constants` — a destructure over
      // the baked constants table: alias plumbing, no storage (uses read
      // their literals via builtinConstantBindingOf; collectGlobals skipped
      // the globals by the same test).
      if (L.builtinConstantsDestructureDecl(decl.name, decl.initializer)) return [];
      if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
        // `const { createSign } = crypto` over a builtin NAMESPACE binding:
        // alias plumbing (builtinImportOf routes the reads) — no statement.
        if (builtinNamespaceDestructureModuleOf(L, decl) !== null) return [];
        return L.lowerDestructuringDecl(decl, isLet);
      }
      // STORED protocol values with statically closed representations:
      // numeric value iterators retain source/cursor/done hidden locals; a
      // matchAll drain retains its companion index array so a later
      // for-of can serve `m.index`. Both are const-only interceptions.
      const numericIterator = lowerNumericIteratorDecl(L, decl, isConst);
      if (numericIterator) return numericIterator;
      const drained = lowerMatchAllDrainDecl(L, decl, isConst);
      if (drained) return drained;
      // Board #301: an exec/match result binding reading `.index` /
      // `.input` / `.groups` gets its hidden companions first.
      const companion = lowerExecCompanionDecl(L, decl) ?? [];
      // A stream options literal keeps the options its constructions read.
      return keepOptions(L, decl, () => {
        const lowered = L.lowerVarDecl(decl, isLet);
        return lowered ? [...companion, lowered] : companion;
      });
    })()));
  }

/** A file-scope declarator's module-TDZ init flags (module-tdz.ts). A
   * binding initializes the moment it is bound: an identifier declarator
   * after its own statements; a destructuring PATTERN binding right after
   * its own assign (the desugar binds element by element, and a later
   * element's default — or a getter the pattern reads — may call a
   * function reading an earlier element). */
  function withModuleTdzFlags(L: Lowerer, stmt: ts.VariableStatement, decl: ts.VariableDeclaration, out: IrStmt[]): IrStmt[] {
    const tdz = L.moduleTdz;
    if (tdz === null || tdz.bySymbol.size === 0 || !ts.isSourceFile(stmt.parent)) return out;
    const flagged = boundIdentifiersOf(decl.name).flatMap((nameNode) => {
      const sym = L.checker.getSymbolAtLocation(nameNode);
      const b = sym !== undefined ? tdz.bySymbol.get(sym) : undefined;
      return b !== undefined ? [{ b, global: sym !== undefined ? L.globalsBySymbol.get(sym) : undefined }] : [];
    });
    if (flagged.length === 0) return out;
    if (ts.isIdentifier(decl.name) || L.staticAliases.isAliasDecl(decl)) return [...out, ...flagged.map(({ b }) => tdz.flagSet(b, locOf(decl)))];
    const result = [...out];
    for (const { b, global } of flagged) {
      const at = global === undefined ? -1 : result.findIndex((st) => st.kind === "assign" && st.localId === global.id);
      if (at < 0) {
        L.unsupported(
          "SC1090",
          decl,
          `a file-scope destructuring declaration binding '${b.name}', which a function may read before the declaration finished (its binding step could not be located)`,
        );
      }
      result.splice(at + 1, 0, tdz.flagSet(b, locOf(decl)));
    }
    return result;
  }

/** The numeric indexed source of a built-in value-iterator expression:
   * `numbers.values()` or the equivalent
   * `numbers[Symbol.iterator]()`, where numbers is number[] or one of the
   * represented typed arrays (including Uint8Array). This is deliberately
   * a syntax + provenance test rather than a mapping for the iterator
   * object: it has observable mutable protocol state, represented by
   * hidden locals only while a stored binding stays in one function. */
  export function numericIteratorSourceOf(L: Lowerer, expr: ts.Expression | undefined): ts.Expression | null {
    if (expr === undefined) return null;
    let init = expr;
    while (ts.isParenthesizedExpression(init)) init = init.expression;
    if (!ts.isCallExpression(init) || init.questionDotToken || init.arguments.length !== 0) return null;

    let receiver: ts.Expression | null = null;
    if (
      ts.isPropertyAccessExpression(init.expression) &&
      !init.expression.questionDotToken &&
      init.expression.name.text === "values" &&
      L.isStdlibMember(init.expression)
    ) {
      receiver = init.expression.expression;
    } else if (
      ts.isElementAccessExpression(init.expression) &&
      !init.expression.questionDotToken &&
      init.expression.argumentExpression !== undefined
    ) {
      let key = init.expression.argumentExpression;
      while (ts.isParenthesizedExpression(key)) key = key.expression;
      if (
        ts.isPropertyAccessExpression(key) &&
        L.stdlibGlobalMember(key, "Symbol") === "iterator"
      ) {
        receiver = init.expression.expression;
      }
    }
    if (receiver === null) return null;
    const sourceT = L.mapTypeOf(L.typeOf(receiver));
    return (
      (sourceT?.kind === "array" && sourceT.elem.kind === "f64") ||
      sourceT?.kind === "bytes"
    ) ? receiver : null;
  }

/** A stored numeric value iterator does not become a first-class IR
   * value. Its standard-library provenance proves the built-in iterator
   * shape, so the declaration snapshots the indexed source and initializes
   * the exact mutable protocol state:
   *
   *   const %source = numbers; let %index = 0; let %done = false;
   *
   * A same-function for-of resolves the binding symbol through
   * numericIterators and drives these locals. Other value uses retain the
   * iterator-object fence. */
  function lowerNumericIteratorDecl(
    L: Lowerer,
    decl: ts.VariableDeclaration,
    isConst: boolean,
  ): IrStmt[] | null {
    if (!isConst || !ts.isIdentifier(decl.name)) return null;
    const sourceNode = numericIteratorSourceOf(L, decl.initializer);
    if (sourceNode === null) return null;
    const sym = L.checker.getSymbolAtLocation(decl.name);
    if (!sym || L.tdzPredeclared.has(sym)) return null;
    const source = presentIterated(L, sourceNode, L.lowerExpr(sourceNode));
    if (
      !(
        (source.type.kind === "array" && source.type.elem.kind === "f64") ||
        source.type.kind === "bytes"
      )
    ) {
      L.badType(sourceNode, L.typeOf(sourceNode));
    }
    const loc = locOf(decl);
    const indexedSource = L.declareHiddenLocal("%numiterSource", source.type);
    const index = L.declareHiddenLocal("%numiterIndex", F64);
    const done = L.declareHiddenLocal("%numiterDone", BOOL);
    index.mutable = true;
    done.mutable = true;
    L.numericIterators.set(sym, {
      sourceLocalId: indexedSource.id,
      sourceType: source.type,
      indexLocalId: index.id,
      doneLocalId: done.id,
      ctx: L.ctx,
    });
    return [
      { kind: "varDecl", localId: indexedSource.id, init: source, loc },
      { kind: "varDecl", localId: index.id, init: { kind: "numLit", value: 0, type: F64, loc }, loc },
      { kind: "varDecl", localId: done.id, init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
    ];
  }

/** The stored-drain interception behind lowerVarStatement: lowers
   * `const rows = s.matchAll(re)` (a direct stdlib matchAll initializer on
   * a plain const identifier local) as the companion-index drain and
   * registers the binding symbol in matchAllDrainIndexes. Null when the
   * shape doesn't apply — the ordinary declaration path owns it. */
  function lowerMatchAllDrainDecl(L: Lowerer, decl: ts.VariableDeclaration, isConst: boolean): IrStmt[] | null {
    if (!isConst || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return null;
    const call = directMatchAllCallOf(L, decl.initializer);
    if (!call) return null;
    const sym = L.checker.getSymbolAtLocation(decl.name);
    if (!sym || L.globalsBySymbol.has(sym) || L.tdzPredeclared.has(sym)) return null;
    const rowsT = arrayOf(arrayOf(STRING));
    const declared = L.mapTypeOf(L.typeOf(decl.name));
    if (!declared || !typeEquals(declared, rowsT)) return null;
    const loc = locOf(decl);
    const access = call.expression as ts.PropertyAccessExpression;
    const receiver = L.lowerExpr(access.expression);
    const re = L.lowerExpr(call.arguments[0]!);
    const idxsT = arrayOf(F64);
    const idxs = L.declareHiddenLocal("%midxs", idxsT);
    const local = L.declareLocal(decl.name, decl.name.text, rowsT, false);
    L.matchAllDrainIndexes.set(sym, { idxsLocalId: idxs.id, ctx: L.ctx });
    return [
      { kind: "varDecl", localId: idxs.id, init: { kind: "arrayLit", elems: [], type: idxsT, loc }, loc },
      {
        kind: "varDecl",
        localId: local.id,
        init: withMatchExtras(L, {
          kind: "regexIntrinsic",
          method: "matchAllInto",
          receiver,
          args: [re, { kind: "varRef", localId: idxs.id, type: idxsT, loc }],
          type: rowsT,
          loc,
        }),
        loc,
      },
    ];
  }

/** For-loop initializers. let/const stay restricted to ONE declarator (JS
   * per-iteration binding copies for several captured loop variables are
   * not modeled yet); `var` initializers take any number — a `var` is ONE
   * function-scoped binding with no per-iteration copies to model, so
   * `for (var i = 0, n = xs.length; ...)` is just two hoisted-slot
   * assignments (wrapped in a block when several). Statement position goes
   * through lowerVarStatement. */
  export function lowerVarDeclList(L: Lowerer, list: ts.VariableDeclarationList): IrStmt | null {
    if ((list.flags & ts.NodeFlags.Using) !== 0) {
      L.unsupported("SC1090", list, "'using' declarations (dispose-at-scope-exit semantics)");
    }
    const isConst = (list.flags & ts.NodeFlags.Const) !== 0;
    const isLet = (list.flags & ts.NodeFlags.Let) !== 0;
    if (!isConst && !isLet) {
      const out = list.declarations.flatMap((decl) => {
        // `for (var {} = {}, [a] = xs; ...)`: pattern declarators ride the
        // declaration desugar (var names assign their hoisted slots).
        if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
          return L.lowerDestructuringDecl(decl, true);
        }
        const lowered = L.lowerVarDecl(decl, true);
        return lowered ? [lowered] : [];
      });
      if (out.length === 0) return null; // `for (var x; ...)` — the hoisted binding needs no init statement
      if (out.length === 1) return out[0]!;
      return { kind: "block", body: out, loc: locOf(list) };
    }
    if (list.declarations.length !== 1) {
      // Several let/const declarators no closure captures
      // (`for (let i = 0, l = xs.length; i < l; i++)`): each iteration's
      // fresh copy of the bindings is unobservable without a capture, so
      // they are plain locals declared in order — what the single
      // declarator lowers to when uncaptured. A captured one (a closure
      // anywhere in the loop naming it) keeps the fence: the per-iteration
      // copies would be observable.
      if (!forInitCaptured(L, list)) {
        const out: IrStmt[] = [];
        for (const decl of list.declarations) {
          if (!ts.isIdentifier(decl.name)) {
            L.unsupported("SC1031", decl.name, "let/const destructuring in for-loop initializers (declare the pattern before the loop, or use var)");
          }
          const lowered = L.lowerVarDecl(decl, isLet);
          if (!lowered) throw new Error("lowerer bug: for-init declarator resolved to a global");
          out.push(lowered);
        }
        return { kind: "block", body: out, loc: locOf(list) };
      }
      L.unsupported("SC1090", list, "multi-declaration for-loop initializers whose bindings a closure captures");
    }
    const decl = list.declarations[0]!;
    if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
      // `for (let [x] = init; ...)`: the desugar is a multi-statement
      // block, and the backend's per-iteration fresh-binding copy (what
      // makes closures in iteration k see iteration k's let) keys off a
      // single varDecl init — a captured destructured head would silently
      // share one binding. `var` heads above have no per-iteration story
      // and lower; let/const keep an honest fence.
      L.unsupported(
        "SC1031",
        decl.name,
        "let/const destructuring in for-loop initializers (declare the pattern before the loop, or use var)",
      );
    }
    const lowered = L.lowerVarDecl(decl, isLet);
    if (!lowered) throw new Error("lowerer bug: for-init declarator resolved to a global");
    return lowered;
  }

/** Does a function, class or other closure anywhere in the for statement
 * owning `list` (its initializers, condition, update and body) name one
 * of the bindings `list` declares? */
function forInitCaptured(L: Lowerer, list: ts.VariableDeclarationList): boolean {
  const syms = new Set<ts.Symbol>();
  for (const decl of list.declarations) {
    for (const id of boundIdentifiersOf(decl.name)) {
      const s = L.checker.getSymbolAtLocation(id);
      if (s) syms.add(s);
    }
  }
  const loop: ts.Node = list.parent ?? list;
  let captured = false;
  const visit = (n: ts.Node, inClosure: boolean): void => {
    if (captured) return;
    const closure = inClosure || ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n);
    if (closure && (ts.isIdentifier(n) || ts.isShorthandPropertyAssignment(n))) {
      const s = ts.isShorthandPropertyAssignment(n) ? L.checker.getShorthandAssignmentValueSymbol(n) : L.checker.getSymbolAtLocation(n);
      if (s && syms.has(s)) {
        captured = true;
        return;
      }
    }
    ts.forEachChild(n, (c) => visit(c, closure));
  };
  visit(loop, false);
  return captured;
}
