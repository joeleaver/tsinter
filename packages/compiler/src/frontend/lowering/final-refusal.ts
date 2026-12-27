/* Where one refused lowering of a program settles that the others are refused
 * too, so that they need not be made before the step after the last round
 * (last-step.ts) has been tried. lowering-rounds.ts puts the rounds off by it.
 *
 * FINAL is a refusal at the registration of a module constant
 *
 *   export const v: I = { … };
 *
 * where I is a plain interface of the program, and its first member without a
 * compiled form is an overloaded method, with no `any` member before it. No
 * lowering without closed slots (S173) builds the program:
 *  - Every pass of every lowering registers the constants of the whole program
 *    before it lowers a body (own-module-types.ts, whose early stop rests on
 *    the same), and an exported constant with a type always asks for storage.
 *    So the refusal is always met, and always one of the build: not so in a
 *    program with JavaScript or with --dynamic, where nothing is final
 *    (lowerInRounds).
 *  - A member with several signatures has a form only in a closed slot
 *    (types/map-type-callable.ts), which that decides by the number of
 *    signatures, before it looks at any type.
 *  - Then the interface has none, unless an `any` member before the method
 *    makes the whole of it dynamic. A generic member takes no field. A
 *    prototype literal's interface (S161) has no field for its methods either,
 *    so there the method is not why it is refused.
 *  - Shared tuples, the crossing and generic values change the types of
 *    variables, parameters and results in bodies, not the declared type of a
 *    module constant. Which lifts leave it alone is said beside their names
 *    (refusal-lifts.ts LIFTS). The types of own modules can make a member
 *    before the method `any`; lowering-rounds.ts minds that.
 *
 * NOT ENOUGH is that the plain lowering is refused at a member a closed slot
 * could cover: a shared tuple can make the receiver of such a use `any`, and
 * the program then builds without closed slots. */
import * as ts from "../ts7/adapter.js";
import { isGenericCallableMemberType } from "../types/record-type.js";
import { inPlainInterface } from "../types/sole-member.js";
import type { Lowerer } from "./lowerer.js";

/** What is done with the lowerings a final refusal says are refused: put off
 * ("on"), made as if there were no such rule ("off"), or made and held to it
 * ("check": NotFinal is thrown where one gives a module). */
export type SkipRefused = "on" | "off" | "check";

/** The setting of this process. For tests and measurements: a program comes out
 * the same with each. */
export function skipRefusedSetting(): SkipRefused {
  const v = process.env.TSINTER_SKIP_REFUSED;
  return v === "off" || v === "check" ? v : "on";
}

/** A lowering that a final refusal says is refused gave a module: the rule
 * above is wrong. */
export class NotFinal extends Error {
  constructor(what: string) {
    super(`internal error: ${what} gives a module after a refusal called final (lowering/final-refusal.ts)`);
  }
}

/** Registering `decl` has just failed, and reported from `diagsBefore` on.
 * Notes where that is final (RefusalLifts.final). */
export function noteFinalRefusal(L: Lowerer, decl: ts.VariableDeclaration, diagsBefore: number): void {
  if (L.typeCtx.soleLiterals !== undefined) return;
  // Deferred to run time, or put aside: no refusal of the build.
  if (L.diagSink !== null || L.diags.length <= diagsBefore) return;
  if (isTypedLiteral(decl) && overloadedFirst(L, L.checker.getTypeAtLocation(decl.name))) L.refusalLifts.final = true;
}

/** `export const v: I = { … }` at the top of a module, without a spread. */
function isTypedLiteral(decl: ts.VariableDeclaration): boolean {
  const stmt = decl.parent.parent;
  if (!ts.isVariableStatement(stmt) || !ts.isSourceFile(stmt.parent)) return false;
  if ((stmt.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  if (stmt.modifiers?.length !== 1 || stmt.modifiers[0]!.kind !== ts.SyntaxKind.ExportKeyword) return false;
  const { name, type, initializer: init } = decl;
  return ts.isIdentifier(name) && type !== undefined && ts.isTypeReferenceNode(type)
    && init !== undefined && ts.isObjectLiteralExpression(init) && !init.properties.some((p) => ts.isSpreadAssignment(p));
}

/** Is `type` an interface whose first member without a form is an overloaded
 * method, with no `any` before it? Asks for the types the registration asked
 * for, in its order (types/record-type.ts). */
export function overloadedFirst(L: Pick<Lowerer, "checker" | "typeCtx" | "mapTypeOf">, type: ts.Type): boolean {
  const { checker, typeCtx } = L;
  const symbol = type.getSymbol();
  const decls = symbol === undefined ? [] : checker.declarationsOf(symbol);
  if (symbol === undefined || decls.length === 0 || !decls.every((d) => ts.isInterfaceDeclaration(d))) return false;
  if (typeCtx.protoLiterals?.ofIface(symbol) !== undefined) return false;
  if (checker.getCallSignatures(type).length > 0 || checker.getIndexInfosOfType(type).length > 0) return false;
  for (const p of checker.getPropertiesOfType(type)) {
    // Accessors and symbol keys have rules of their own.
    if ((p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) !== 0 || p.name.startsWith("__@")) return false;
    const t = checker.getTypeOfSymbol(p);
    if (isGenericCallableMemberType(t, checker)) continue;
    const mapped = L.mapTypeOf(t);
    if (mapped === null) {
      const of = checker.declarationsOf(p);
      return of.length > 1 && of.every((d) => d.kind === ts.SyntaxKind.MethodSignature && inPlainInterface(d, typeCtx))
        && checker.getCallSignatures(t).length === of.length;
    }
    if (mapped.kind === "jsval") return false;
  }
  return false;
}
