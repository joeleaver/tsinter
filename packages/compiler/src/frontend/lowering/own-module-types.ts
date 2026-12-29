/* Where the first lowering of a program that needs the types of its own
 * `declare module` blocks (types/own-modules.ts, GH #1106) stops early.
 *
 * A program that builds without those types keeps that build: code over a type
 * with no static form can still build, and may do something else once the type
 * has one. So it is lowered without them first, and with them only in a later
 * round (lowering-rounds.ts).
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
 *    is refused whatever else is on, in this round or another without the types.
 *  - The type has no form under any setting. It is a type literal in the
 *    block, foreign without these types, and the declaration-file rule
 *    (map-type-structural.ts) refuses such a type before any rule a setting
 *    has a say in: those choose among unions, tuples and `??` defaults, and a
 *    lift (refusal-lifts.ts) compiles a use in a body, or gives the record of
 *    a type that has a form more slots or the layout of an index record
 *    (types/record-type.ts). A getter in the constant's literal for a method of
 *    that type does not get so far, nor does a cast in the body of one of its
 *    members (types/index-target-shape.ts): only the lowering of the literal
 *    looks at them, after the registration. Nor do the two refusals of "spread
 *    of a converted list": the push of a spread of a list of another element
 *    type is in a body (containers/array-method.ts), and S125's refusal of a
 *    width copy, where the program spreads a list, is judged after all bodies
 *    (width-copies.ts). "class instance as its structure" gives no type a form
 *    or another one: it is asked at a call, for a parameter whose type has a
 *    form already, and this constant's value is no call. A call in a member's
 *    body, or in the value of one, is again of the literal's lowering.
 *    Nor does "read of a tested list" give a type a form: it lowers a read in
 *    a body, or in the literal's own members, off the list a name already
 *    holds (isarray-static-read.ts), and maps no type but the index's and the
 *    slot's. "phantom field" gives a field of a record another slot, inside the
 *    walk over the record's members (types/record-type.ts): the refusal of a
 *    foreign type literal is made before that walk. It is on only in the new
 *    forms' pair, so the lowering that stops never has it; and nothing has asked
 *    for it then, so a later round with the types on does that itself.
 *    Closed slots and record families (last-step.ts) have none either: a slot
 *    is for a member of an interface the program owns (types/sole-member.ts),
 *    a family joins records that have a form, and both leave the form of any
 *    other type alone.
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
 * A module that a file of the program implements (GH #1107,
 * implemented-modules.ts) never makes the first lowering stop by being so: there
 * it is no module of the program's, and a constant typed by its block is just
 * refused. Nor can the links to such files, in the round of the new forms
 * without the types, build a program that did stop. They give a value another
 * declaration, that of the file, and no type: the constant has the type the
 * checker gives it, a type literal, which is no export a link could lead from.
 * Its block may be one that the links make the program's as well (where the
 * folder of the declaration file has no such path, but the importer's has):
 * without the types a block's types are foreign either way (OwnModules.holds).
 * And exports are compared with their block after the registration.
 *
 * What a stopped lowering leaves behind is what a refused one does: its types,
 * unions and shapes are its own, and its host imports are dropped. The modules
 * only an `import()` reaches join the shared order with --dynamic alone. */
import * as ts from "../ts7/adapter.js";
import { inOwnModuleBlock } from "../types/program-dts.js";
import { judgeImplementedExports } from "./implemented-exports.js";
import type { Lowerer } from "./lowerer.js";

/** The first lowering, left at a refusal that stands without the types. */
export class RefusedWithoutThem extends Error {}

/** The constants of the program are registered: no lowering stops later, and
 * the exports of implemented modules can be compared with their blocks. */
export function constantsRegistered(L: Lowerer): void {
  const modules = L.typeCtx.ownModules;
  if (modules === undefined) return;
  modules.mayStop = null;
  if (modules.links.size > 0 && !L.remainder) judgeImplementedExports(L);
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
