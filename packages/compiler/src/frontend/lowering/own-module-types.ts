/* Which lowering takes the types of the program's own `declare module` blocks
 * (types/own-modules.ts) as the program's (GH #1106).
 *
 * A program that builds without them keeps that build: code over a type with
 * no static form can still build, and may do something else once the type has
 * one. So only a program refused without them is lowered with them. There are
 * two ways to know that it is:
 *
 *  1. FROM THE SOURCE, before any lowering (refusedWithout). A library has
 *     constants typed by its block:
 *
 *       import type * as M from "@x/math";
 *       export const vec3: typeof M.vec3 = { … };
 *
 *     Every lowering of such a program is refused, whatever else is on in it:
 *      - The top level of every module of the program registers its constants
 *        before any body is lowered (modules/globals.ts), reached or not. The
 *        final pass of each lowering does so too, and reports what it finds.
 *      - An exported constant with a literal for its value always gets
 *        storage. The declarations that get none (globals-storageless.ts)
 *        hold a function, a call, a name or `null`, or are not exported.
 *      - Its storage has its type's static form. A dynamic one is given
 *        without --dynamic only to a cast, to a value that is dynamic itself,
 *        to a literal that spreads one (dyn-arm.ts dynArmGlobalDecl), and in
 *        JavaScript files.
 *      - The type has no form. It is a type literal of the block, a symbol
 *        of its own with that one declaration, and the declaration-file rule
 *        (map-type-structural.ts) refuses it before any rule a setting has a
 *        say in: those choose among unions, tuples and `??` defaults, and
 *        narrowing changes reads, not declarations. An empty literal `{}` is
 *        the checker's shared type, with no declaration, and does map.
 *      - In a TypeScript file such a refusal refuses the build
 *        (var-globals.ts deferJsCollectionDiags). A program with JavaScript
 *        in it is left to way 2 all the same.
 *     So the types are the program's from the first lowering on. The test
 *     reads the source alone. It asks the checker nothing: a program that
 *     builds must meet a checker nobody has asked, as the order of questions
 *     can show in its unions.
 *  2. BY LOWERING IT. Any other program that asks about such a type (`found`)
 *     is lowered without them first, and again with them if it was refused. */
import * as ts from "../ts7/adapter.js";
import { lowerAgain } from "../lib-host.js";
import { ambientDtsPath, fallbackDtsPath, fetchInitDtsPath, overridesDtsPath } from "../program.js";
import { blocksOf, OwnModules } from "../types/own-modules.js";
import { isProgramOwnedDtsFile } from "../types/program-dts.js";
import { stdlibFilesOf } from "./stdlib-files.js";

/** `lower` lowers the program afresh. `refusalsStand`: is a refusal in its
 * code one of the build (no --dynamic, no JavaScript)? */
export function lowerWithOwnModules<R extends { module: unknown }>(
  program: ts.Program,
  moduleOrder: readonly ts.SourceFile[],
  refusalsStand: () => boolean,
  lower: (ownModules: OwnModules) => R,
): R {
  const noted = new OwnModules(program, false);
  /** With the types; null where that throws: the refusal without them is
   * this program's answer then. */
  const withThem = (): R | null => lowerAgain(() => {
    try {
      return lower(noted.turnedOn());
    } catch {
      return null;
    }
  });
  if (refusedWithout(program, moduleOrder, noted) && refusalsStand()) return withThem() ?? lower(noted);
  const without = lower(noted);
  if (without.module !== null || !noted.found) return without;
  return withThem() ?? without;
}

/** Is every lowering without the types refused, by the source alone (way 1)?
 * One statement that certainly is refused is enough. */
function refusedWithout(program: ts.Program, moduleOrder: readonly ts.SourceFile[], modules: OwnModules): boolean {
  const shipped = new Set([ambientDtsPath(), overridesDtsPath(), fallbackDtsPath(), fetchInitDtsPath()]);
  const isStdlibFile = stdlibFilesOf((name) => shipped.has(name), (sf) => program.isSourceFileDefaultLibrary(sf));
  const isOwn = (name: string): boolean => modules.implemented(name, (sf) => isProgramOwnedDtsFile(sf, isStdlibFile));
  return moduleOrder.some((sf) => {
    if (sf.isDeclarationFile) return false;
    const namespaces = typeNamespacesOf(sf);
    return namespaces.size > 0 && sf.statements.some((stmt) => holdsBlockConstant(program, stmt, namespaces, isOwn));
  });
}

/** `import type * as M from "x"` of `sf`: M → x. */
function typeNamespacesOf(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) continue;
    const named = clause.namedBindings;
    if (named !== undefined && ts.isNamespaceImport(named)) out.set(named.name.text, s.moduleSpecifier.text);
  }
  return out;
}

/** `export const v: typeof M.w = { … }`, where `w` is a constant of an own
 * module's block with a type literal for its type. */
function holdsBlockConstant(program: ts.Program, stmt: ts.Statement, namespaces: Map<string, string>, isOwn: (name: string) => boolean): boolean {
  if (!isExportedConst(stmt)) return false;
  return stmt.declarationList.declarations.some((d) => {
    const init = d.initializer;
    if (!ts.isIdentifier(d.name) || d.type === undefined || !ts.isTypeQueryNode(d.type) || (d.type.typeArguments?.length ?? 0) > 0) return false;
    if (init === undefined || !ts.isObjectLiteralExpression(init) || init.properties.some((p) => ts.isSpreadAssignment(p))) return false;
    const of = d.type.exprName;
    if (!ts.isQualifiedName(of) || !ts.isIdentifier(of.left)) return false;
    const name = namespaces.get(of.left.text);
    return name !== undefined && typeLiteralConstant(program, name, of.right.text) && isOwn(name);
  });
}

/** Does a block for module `name` declare `export const w: { … }`, the
 * literal not empty? */
function typeLiteralConstant(program: ts.Program, name: string, w: string): boolean {
  return program.getSourceFiles().some((sf) => sf.isDeclarationFile && blocksOf(sf, name).some((block) =>
    block.body !== undefined && ts.isModuleBlock(block.body) && block.body.statements.some((s) =>
      isExportedConst(s) && s.declarationList.declarations.some((d) =>
        ts.isIdentifier(d.name) && d.name.text === w && d.type !== undefined && ts.isTypeLiteralNode(d.type) && d.type.members.length > 0))));
}

const isExportedConst = (s: ts.Statement): s is ts.VariableStatement =>
  ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
  (s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false) &&
  !s.modifiers!.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
