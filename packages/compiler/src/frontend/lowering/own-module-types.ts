/* Which lowering takes the types of the program's own `declare module` blocks
 * (types/own-modules.ts) as the program's (GH #1106).
 *
 * A program that builds without them keeps that build: code over a type with
 * no static form can still build, and may do something else once the type has
 * one. So every program is lowered without them first, and with them only
 * where that is refused.
 *
 * A library has constants typed by its block, and is large:
 *
 *   import type * as M from "@x/math";
 *   export const vec3: typeof M.vec3 = { … };
 *
 * The first lowering is refused at such a constant before it lowers any body,
 * and need not go on (stopIfRefused): it leaves by RefusedWithoutThem. Nothing
 * is guessed: the refusal has been reported and the checker has said what the
 * type is. The signal is taken where no later attempt of the same build can
 * do without that refusal:
 *  - Every pass of every lowering registers the constants of the whole
 *    program first (modules/collect-program.ts), and a refusal there is one
 *    of the build (var-globals.ts deferJsCollectionDiags; not in a program
 *    with JavaScript, nor with --dynamic). So it is enough that this constant
 *    is refused whatever is on.
 *  - The type has no form under any setting. It is a type literal in the
 *    block, foreign without these types, and the declaration-file rule
 *    (map-type-structural.ts) refuses such a type before any rule a setting
 *    has a say in: those choose among unions, tuples and `??` defaults.
 *  - No setting gives the constant another type or a dynamic value. That
 *    takes a cast, a spread, a call or a value that is dynamic itself
 *    (dyn-arm.ts dynArmGlobalDecl), and here the value is an object literal
 *    without a spread. The narrowing overlay answers for reads that a check
 *    narrows, `M.w` in `typeof M.w` too: so M may be in no expression of the
 *    file, whatever it means there.
 *  - The constant always asks for storage: the declarations that get none
 *    (globals-storageless.ts) hold a function, a call, a name or `null`, or
 *    are not exported.
 *  - Only the first pass can stop, and at its registration of constants. No
 *    layer has a result yet that it could fall back on, and none catches the
 *    exception.
 * Where one of these is not certain, the first lowering goes on to its end.
 * The test asks the checker only what this declaration's registration has
 * asked already, as the order of questions can show in a program's unions.
 *
 * A module the program implements in a file of its own (GH #1107,
 * implemented-modules.ts) counts as its own here though it is imported. The
 * points above hold for it: they are about the constant and its type, and the
 * first lowering has neither the block's types nor a link to the file. The
 * links are installed for the second lowering alone, so a program that imports
 * such a module and builds without them keeps its build too.
 *
 * What a stopped lowering leaves behind is what a refused one does: its host
 * imports are dropped (lowerAgain), and its types, unions and shapes are its
 * own. The modules only an `import()` reaches join the shared order with
 * --dynamic alone. */
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { iceDiag } from "../../diagnostics/registry/process.js";
import * as ts from "../ts7/adapter.js";
import { lowerAgain } from "../lib-host.js";
import { OwnModules } from "../types/own-modules.js";
import { inOwnModuleBlock, isProgramOwnedDtsFile } from "../types/program-dts.js";
import { withExportLinks } from "../dts-bridge.js";
import { judgeImplementedExports } from "./implemented-exports.js";
import type { Lowerer } from "./lowerer.js";

/** The first lowering, left at a refusal that stands without the types. */
class RefusedWithoutThem extends Error {}

/** `lower` lowers the program afresh. `refusalsStand`: is a refusal in its
 * code one of the build (no --dynamic, no JavaScript)? */
export function lowerWithOwnModules<R extends { module: unknown; diagnostics: ScrDiagnostic[] }>(
  program: ts.Program,
  refusalsStand: () => boolean,
  lower: (ownModules: OwnModules) => R,
): R {
  const noted = new OwnModules(program, false);
  /** With the types; null where that throws: the refusal without them is
   * this program's answer then, with the fault named beside it (`refused`). */
  let fault: string | null = null;
  const withThem = (): R | null => lowerAgain(() => {
    try {
      const on = noted.turnedOn();
      return withExportLinks(program, on.implementingFiles(), () => lower(on));
    } catch (e) {
      fault = e instanceof Error ? e.message : String(e);
      return null;
    }
  });
  const refused = (result: R): R => {
    const at = result.diagnostics.at(-1);
    if (fault === null || at === undefined) return result;
    return { ...result, diagnostics: [...result.diagnostics, iceDiag(`lowering with the types of the program's own modules failed: ${fault}`, at.loc)] };
  };
  const first = untilRefused(noted, refusalsStand, lower);
  // Lowered to its end where the types are no help, for its diagnostics.
  if (first === null) return withThem() ?? refused(lowerAgain(() => lower(noted))!);
  if (first.module !== null) return first;
  if (!noted.found && (noted.ownsFile === null || noted.implementingFiles().size === 0)) return first;
  return withThem() ?? refused(first);
}

/** The lowering without the types, or null where it stopped at a refusal. */
function untilRefused<R>(noted: OwnModules, refusalsStand: () => boolean, lower: (ownModules: OwnModules) => R): R | null {
  noted.mayStop = refusalsStand;
  try {
    return lower(noted);
  } catch (e) {
    if (e instanceof RefusedWithoutThem) return null;
    throw e;
  } finally {
    noted.mayStop = null;
  }
}

/** The constants of the program are registered: no lowering stops later, and
 * the exports of implemented modules can be compared with their blocks. */
export function constantsRegistered(L: Lowerer): void {
  const modules = L.typeCtx.ownModules;
  if (modules === undefined) return;
  modules.mayStop = null;
  // With the embedded engine every block stays the engine's.
  if (!L.engine) modules.ownsFile ??= (sf) => isProgramOwnedDtsFile(sf, L.isStdlibFile);
  if (modules.on && !L.remainder) judgeImplementedExports(L);
}

/** Registering `decl` has just failed, and reported from `diagsBefore` on.
 * Leaves the lowering where that refuses every lowering without the types
 * (the header). */
export function stopIfRefused(L: Lowerer, decl: ts.VariableDeclaration, diagsBefore: number): void {
  const modules = L.typeCtx.ownModules;
  if (modules === undefined || modules.on || modules.mayStop === null) return;
  // Deferred to run time, or put aside: no refusal of the build.
  if (L.diagSink !== null || L.diags.length <= diagsBefore) return;
  const ns = blockConstantNamespace(decl);
  if (ns === null || !onlyNamesTypes(decl.getSourceFile(), ns)) return;
  const type = L.checker.getTypeAtLocation(decl.name);
  const literal = type.getAliasSymbol() === undefined ? type.getSymbol() : undefined;
  if (literal === undefined) return;
  const decls = L.checker.declarationsOf(literal);
  if (decls.length === 0 || !decls.every((d) => ts.isTypeLiteralNode(d) && inOwnModuleBlock(d, L.typeCtx))) return;
  if (modules.mayStop()) throw new RefusedWithoutThem();
}

/** M of a module's `export const v: typeof M.w = { … }`, or null where
 * `decl` is written another way. */
function blockConstantNamespace(decl: ts.VariableDeclaration): string | null {
  const stmt = decl.parent.parent;
  if (!ts.isVariableStatement(stmt) || !ts.isSourceFile(stmt.parent)) return null;
  if ((stmt.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return null;
  if (stmt.modifiers?.length !== 1 || stmt.modifiers[0]!.kind !== ts.SyntaxKind.ExportKeyword) return null;
  const { type, initializer: init } = decl;
  if (!ts.isIdentifier(decl.name) || type === undefined || !ts.isTypeQueryNode(type) || (type.typeArguments?.length ?? 0) > 0) return null;
  if (init === undefined || !ts.isObjectLiteralExpression(init) || init.properties.some((p) => ts.isSpreadAssignment(p))) return null;
  const of = type.exprName;
  return ts.isQualifiedName(of) && ts.isIdentifier(of.left) ? of.left.text : null;
}

/** Does `sf` write the name `ns` only as the name of `import * as ns` and in
 * front of a dot in a type? */
function onlyNamesTypes(sf: ts.SourceFile, ns: string): boolean {
  let only = true;
  ts.walkPreorder(sf, (n) => {
    if (!ts.isIdentifier(n) || n.text !== ns) return;
    const p = n.parent;
    if (!(ts.isQualifiedName(p) && p.left === n) && !ts.isNamespaceImport(p)) only = false;
  });
  return only;
}
