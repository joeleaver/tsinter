/* Module-scope `var` globals (their entry-init notes and the nested `var`s
 * hoisted out of top-level blocks), and JavaScript collection failures
 * deferred to runtime fences. */
import * as ts from "../../ts7/adapter.js";
import { voidVarType } from "../thenables/void-vars.js";
import type { Lowerer } from "../lowerer.js";
import { onlyStubTouches } from "../stub-builtins.js";
import { isJsSourceFile } from "../../program.js";
import { DYN, IrGlobal } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { untypedContainerNew } from "./global-initializers.js";

/** Registers every DIRECT top-level `const`/`let` of a file as a module
   * global (stable storage: cross-module live bindings, and functions can
   * reference them without capture). Block-scoped vars inside nested
   * statements keep their different symbols and stay locals. */
  /** JS collection failures defer to runtime fences: the registration's
 * diagnostics move off the build (into L.runtimeFences) — the declaring
 * statement re-fails during init lowering and compiles to the
 * runtimeFence trap there, and every use site cascades to its own trap.
 * TypeScript files keep eager collection reports. */
export function deferJsCollectionDiags(L: Lowerer, sf: ts.SourceFile, diagsBefore: number): void {
  if (!isJsSourceFile(sf)) {
    // R2 (SEMANTICS.md S129): a TypeScript collection failure made only
    // of stub-builtin touches (a module-level `const s =
    // getHeapStatistics()` whose global's type a stub declares) defers
    // like a JS one — the statement re-fails at init into its fence.
    if (onlyStubTouches(L, L.diags.slice(diagsBefore))) L.runtimeFences.record("collection", ...L.diags.splice(diagsBefore));
    return;
  }
  const captured = L.diags.splice(diagsBefore);
  const ice = captured.filter((d) => d.code === "SC9001");
  if (ice.length > 0) L.diags.push(...ice);
  L.runtimeFences.record("collection", ...captured.filter((d) => d.code !== "SC9001"));
}

/** Registers the entry-init note for a `var` module global (and for a
   * namespace's `export let x: T;`, isExportedNsVariable): JS hoists
   * module vars to `undefined` at module entry, so an undefined-armed slot
   * must hold the interned undefined arm BEFORE the body runs (a function
   * called above the declaration statement may read it — lowerFileInit
   * emits the assigns right after the run-once guard). Checked-dynamic
   * slots hold the dyn undefined the same way (a NULL dyn is a trap, not
   * a value). On the WasmGC lanes a number or boolean slot holds its
   * undefined the same way (GH #255: a closure may read it first); a
   * union slot holds the unions' undefined (S119), and every other ref-typed
   * slot starts null, its undefined already. */
  export function noteVarGlobalEntryInit(L: Lowerer, sf: ts.SourceFile, g: IrGlobal): void {
    // 'any' globals need the entry init exactly like undefined-armed
    // unions: tsc never guards `any` reads, so `var x: any;` is readable
    // before any assignment and its slot must hold its world's undefined
    // — the ENGINE's for jsval (--dynamic), the checked-dynamic tree's for dyn (static) —
    // rather than a C-level NULL (an op or validated exit on NULL is
    // memory-unsafe, not a TypeError).
    // GH #255: on the WasmGC lanes a number or boolean var holds its slot's
    // undefined from entry too (a closure may read it before the write).
    const slotUndef = g.type.kind === "f64" || g.type.kind === "bool";
    if (g.type.kind !== "union" && g.type.kind !== "jsval" && g.type.kind !== "dyn" && !slotUndef) return;
    const inits = L.varGlobalEntryInits.get(sf) ?? [];
    inits.push(g);
    L.varGlobalEntryInits.set(sf, inits);
  }

/** The nested half of module-scope `var` hoisting: a `var` inside a
   * top-level BLOCK (an if arm, a loop body, a try) is module-scoped in
   * JS — other functions in the file read the same binding — so it must
   * be a module global like its top-level siblings. Walks a top-level
   * statement's insides for var-flagged declaration lists (statement and
   * for/for-in/for-of initializer positions), never descending into
   * function-likes, classes, or static blocks (each hoists to its own
   * scope). Registration mirrors the main path's identifier story:
   * JS-unmappable types register nothing (per-site fences own the
   * references), everything else gets a mutable global. */
  export function collectNestedVarGlobals(L: Lowerer, sf: ts.SourceFile, stmt: ts.Statement, tag: string): void {
    const lists: ts.VariableDeclarationList[] = [];
    // Iterative walk (walkPreorder): this sweep sees every non-var top-level
    // statement whole — the binderBinaryExpressionStress bare ~6500-term
    // chain sat within ~50 terms of overflowing the recursive form.
    ts.walkPreorder(stmt, (node) => {
      if (
        ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
        ts.isClassStaticBlockDeclaration(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node) ||
        ts.isModuleDeclaration(node)
      ) {
        return "skip";
      }
      if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.BlockScoped) === 0) {
        lists.push(node);
        return "skip"; // initializer expressions hold no further statements outside function bodies
      }
      return undefined;
    });
    for (const list of lists) {
      for (const decl of list.declarations) {
        for (const nameNode of boundIdentifiersOf(decl.name)) {
          const diagsBefore = L.diags.length;
          try {
            // GH #183/#185: an untyped container's var is a dynamic global.
            const container = isJsSourceFile(sf) && ts.isIdentifier(decl.name) && nameNode === decl.name && untypedContainerNew(L, decl.initializer);
            if (!container && isJsSourceFile(sf) && L.jsUnmapped(L.typeOf(nameNode))) continue;
            let type = container ? DYN : L.irTypeOf(nameNode);
            // Nested-var unit-only bindings take the unit-only union too
            // (the top-level registration's rule).
            type = voidVarType(L, nameNode, type);
            if (type.kind === "void") L.badType(nameNode, L.typeOf(nameNode));
            if (type.kind === "record" && isJsSourceFile(sf)) {
              const shape = L.shapes.get(type.shapeId);
              if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
            }
            const symbol = L.checker.getSymbolAtLocation(nameNode);
            if (!symbol || L.globalsBySymbol.has(symbol)) continue;
            const g: IrGlobal = { id: `%g.${tag}${nameNode.text}`, name: nameNode.text, type, mutable: true };
            L.globalsBySymbol.set(symbol, g);
            L.globalsList.push(g);
            noteVarGlobalEntryInit(L, sf, g);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
            deferJsCollectionDiags(L, sf, diagsBefore);
          }
        }
      }
    }
  }
