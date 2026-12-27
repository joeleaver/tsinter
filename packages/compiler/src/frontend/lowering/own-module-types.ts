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
 *     Names are matched here, not asked about, and an error that would say
 *     a name means something else may be suppressed (@ts-ignore,
 *     @ts-nocheck, skipLibCheck, which @types/node forces). So both names
 *     must be able to mean one thing only:
 *      - M: apart from that import, the file writes it only as the first
 *        name of a qualified one (`M.x`), which declares nothing
 *        (typeNamespacesOf). The file's own names come before the global
 *        ones, so no other file has a say.
 *      - w: every block for the module, over all files of the program, is
 *        at its file's top level, has a body, and holds only variables,
 *        functions, classes, interfaces, type aliases and enums with plain
 *        names. Among them w is declared once (literalConstantsOf). `export
 *        =`, export lists, imports, `export default`, `declare module "x";`
 *        and blocks inside `declare global` or a statement are none of it.
 *     `v` needs no such rule: the declaration is asked about by its node,
 *     and a second `const v`, or a `v` of another kind, does not change the
 *     type this one is written with.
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
  const constants = new Map<string, ReadonlySet<string>>();
  const isConstant = (name: string, w: string): boolean => {
    let of = constants.get(name);
    if (of === undefined) constants.set(name, of = literalConstantsOf(program, name));
    return of.has(w) && isOwn(name);
  };
  return moduleOrder.some((sf) => {
    if (sf.isDeclarationFile) return false;
    const namespaces = typeNamespacesOf(sf);
    return namespaces.size > 0 && sf.statements.some((stmt) => holdsBlockConstant(stmt, namespaces, isConstant));
  });
}

/** `import type * as M from "x"` of `sf`: M → x, for each M that `sf`
 * writes nowhere else but in front of a dot in a type. */
function typeNamespacesOf(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  const imported = new Set<ts.Node>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const clause = s.importClause;
    if (clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) continue;
    const named = clause.namedBindings;
    if (named !== undefined && ts.isNamespaceImport(named)) {
      if (!out.has(named.name.text)) imported.add(named.name);
      out.set(named.name.text, s.moduleSpecifier.text);
    }
  }
  if (out.size === 0) return out;
  ts.walkPreorder(sf, (n) => {
    if (!ts.isIdentifier(n) || !out.has(n.text) || imported.has(n)) return;
    if (!(ts.isQualifiedName(n.parent) && n.parent.left === n)) out.delete(n.text);
  });
  return out;
}

/** `export const v: typeof M.w = { … }`, where `w` is a constant of an own
 * module's block with a type literal for its type (`isConstant`). */
function holdsBlockConstant(stmt: ts.Statement, namespaces: Map<string, string>, isConstant: (name: string, w: string) => boolean): boolean {
  if (!isExportedConst(stmt)) return false;
  return stmt.declarationList.declarations.some((d) => {
    const init = d.initializer;
    if (!ts.isIdentifier(d.name) || d.type === undefined || !ts.isTypeQueryNode(d.type) || (d.type.typeArguments?.length ?? 0) > 0) return false;
    if (init === undefined || !ts.isObjectLiteralExpression(init) || init.properties.some((p) => ts.isSpreadAssignment(p))) return false;
    const of = d.type.exprName;
    if (!ts.isQualifiedName(of) || !ts.isIdentifier(of.left)) return false;
    const name = namespaces.get(of.left.text);
    return name !== undefined && isConstant(name, of.right.text);
  });
}

/** Each `w` that the blocks for module `name` declare once, as
 * `export const w: { … }` in a declaration file, the literal not empty.
 * None if a block is not a plain one (the header). */
function literalConstantsOf(program: ts.Program, name: string): ReadonlySet<string> {
  const literals = new Set<string>();
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const sf of program.getSourceFiles()) {
    const blocks = blocksOf(sf, name);
    if (blocks.length !== blocksAnywhere(sf, name)) return new Set();
    for (const { body } of blocks) {
      if (body === undefined || !ts.isModuleBlock(body)) return new Set();
      for (const s of body.statements) {
        const names = plainNamesOf(s);
        if (names === null) return new Set();
        for (const n of names) (seen.has(n) ? twice : seen).add(n);
        if (!sf.isDeclarationFile || !isExportedConst(s)) continue;
        for (const d of s.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.type !== undefined && ts.isTypeLiteralNode(d.type) && d.type.members.length > 0) literals.add(d.name.text);
        }
      }
    }
  }
  for (const n of twice) literals.delete(n);
  return literals;
}

/** How many `declare module "name"` `sf` holds, those inside other blocks
 * and statements included. Function and class bodies keep theirs. */
function blocksAnywhere(sf: ts.SourceFile, name: string): number {
  let count = 0;
  ts.walkPreorder(sf, (n) => {
    if (ts.isModuleDeclaration(n) && ts.isStringLiteral(n.name) && n.name.text === name) count++;
    const holdsNone = isNamedDeclaration(n) || ts.isVariableStatement(n) || ts.isExpressionStatement(n) ||
      ts.isImportDeclaration(n) || ts.isExportDeclaration(n);
    return holdsNone ? "skip" : undefined;
  });
  return count;
}

const isNamedDeclaration = (n: ts.Node): n is ts.FunctionDeclaration | ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration =>
  ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n);

/** The names a statement of a block declares, one entry for each
 * declaration, or null where it is not a plain declaration (the header). */
function plainNamesOf(s: ts.Statement): string[] | null {
  if (!ts.isVariableStatement(s) && !isNamedDeclaration(s)) return null;
  if (s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) === true) return null;
  const names = ts.isVariableStatement(s) ? s.declarationList.declarations.map((d) => d.name) : [s.name];
  return names.every((n) => n !== undefined && ts.isIdentifier(n)) ? names.map((n) => (n as ts.Identifier).text) : null;
}

/** `export const …`, with no other modifier and no `using`. */
const isExportedConst = (s: ts.Statement): s is ts.VariableStatement =>
  ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const &&
  s.modifiers?.length === 1 && s.modifiers[0]!.kind === ts.SyntaxKind.ExportKeyword;
