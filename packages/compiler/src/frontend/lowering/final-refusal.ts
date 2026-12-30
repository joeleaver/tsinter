/* Where a round of lowerings (lowering-rounds.ts) can stop: at a module
 * constant that no lowering without closed slots (S173) compiles.
 *
 *   export const v: I = { … };
 *
 * I is a plain interface of the program with an overloaded method, and nothing
 * before that method can make the interface dynamic. A round that comes to such
 * a constant is refused, whatever else its lowerings have on:
 *  - Every pass of every lowering registers the constants of the whole program
 *    before it lowers a body, and a refusal there is one of the build (not in a
 *    program with JavaScript, nor with --dynamic: lowerInRounds).
 *  - The members of an interface are mapped in their order, up to the first that
 *    has no form (the interface then has none) or is `any` (the whole of it is
 *    then dynamic, and compiles; types/record-type.ts).
 *  - A method with several signatures has a form only in a closed slot, and that
 *    is decided by their number, before any type is looked at
 *    (types/map-type-callable.ts).
 *
 * `neverStored` ANSWERS FROM THE SOURCE ALONE. It reads declarations and what
 * names mean, and maps no type: so it reports nothing, throws nothing, leaves no
 * type or union behind, and says the same in every pass of every lowering. That
 * is what makes the first registration of the constant in a round its last one:
 * a later pass or lowering of the round can store it differently only by a type
 * the answer does not rest on. The choices they differ in are the fields of
 * LowererMode, and LOWERED_AGAIN_WITH says of each why it does not matter. The
 * one that did, for an answer taken from mapped types: an interface that a class
 * implements is stored as the class or as its record (S157), which a statement
 * in a body decides, and one of the two can be `any`.
 *
 * FROM ROUND TO ROUND the answer is the same too, but for the links of a module
 * that a file implements (../implemented-modules.ts, on in the rounds with that
 * lift). They lead no type elsewhere, so the constant and its members read the
 * same. Which class implements an interface is read off names, though, and a
 * name that is a type and a value leads to the file's: `class C implements J`,
 * where the block's J extends I and the file's does not. Each round is still
 * right about itself. lowering-rounds.ts expects one answer of all rounds, and
 * where they differ has the program built with nothing put off.
 *
 * So the members before the method are held to a list of what is never `any`,
 * and whatever is not on it says no: a refusal seen too late costs time, one
 * claimed wrongly costs a program. */
import * as ts from "../ts7/adapter.js";
import { foreignDtsDecl, stringNamedAmbientModuleOf } from "../types/program-dts.js";
import type { LowererMode } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";

/** What is done with a round that comes to such a constant: it is left there and
 * put off ("on"), lowered to its end as if there were no such rule ("off"), or
 * lowered to its end and held to the rule ("check": NotFinal is thrown where one
 * of its lowerings gives a module, or where the rounds differ). */
export type SkipRefused = "on" | "off" | "check";

/** The setting of this process. For tests and measurements: a program comes out
 * the same with each. */
export function skipRefusedSetting(): SkipRefused {
  const v = process.env.TSINTER_SKIP_REFUSED;
  return v === "off" || v === "check" ? v : "on";
}

/** The rule above is wrong. */
export class NotFinal extends Error {
  constructor(what: string) {
    super(`internal error: ${what} goes on after a refusal called final (lowering/final-refusal.ts)`);
  }
}

/** A round, left at a constant that none of its lowerings compiles. */
export class RefusedForSure extends Error {}

/** Why each thing that the lowerings of one program differ in leaves a constant
 * refused that `neverStored` names. The type check fails until a new one has its
 * reason here: it may neither give such a constant another type or a dynamic
 * value, nor take its storage away, nor give an overloaded method a form, nor
 * make a member on the list of `neverAny` dynamic. */
export const LOWERED_AGAIN_WITH: Readonly<Record<keyof LowererMode, string>> = {
  reachable: "which bodies are lowered; constants are registered before",
  remainder: "coverage's own pass, after the lowering has ended",
  alreadyFlushed: "which deferred diagnostics are said again",
  sharedDynamic: "off only with --dynamic, where no refusal is final",
  startupCrash: "a throw at the start of %main",
  dynArmSites: "a constant is dynamic by a cast, a spread, a call or a dynamic value (dyn-arm.ts dynArmGlobalDecl), not by a plain object literal",
  noSpec: "as dynArmSites: a speculative constant has a dynamic value (dyn-arm-spec.ts specGlobalTarget)",
  exactSites: "how a value crosses into a slot that has a type",
  armFailures: "a record of failed crossings",
  emitterStatic: "event emitters are classes, and no class is on the list",
  generics: "the generic functions given to `any` slots",
  ambientUnions: "unions, and none is on the list",
  tupleArms: "tuples in unions and `??`, and neither is on the list",
  recordFamilies: "only in the step after the last round; joins records that have a form",
  closedSlots: "only in the step after the last round, which never stops",
  keptDefaults: "`??` in bodies and initializers",
  ownModules: "types of `declare module` blocks, and none is on the list",
  refusalLifts: "reads, calls, spreads and `in`, in bodies and initializers; slots beside those of a method that has a form (types/dual-members.ts); the links of one round are the same in all its lowerings (the header)",
  externalFns: "which functions are called from outside",
  classUnionChecks: "checks of narrowed reads",
  uncheckedMissing: "tests around values that expressions give (exprs/present.ts), in bodies and initializers; only a program that gives a module starts again without them",
  missingTests: "a record of whether there were such tests",
  subclassChecks: "checks of narrowed reads",
  testedInterfaces: "S157: class or record, of an interface that a class implements, and none is on the list",
  extrasLive: "slots beside those of array types",
  matchRows: "the type of a match result",
  keyedLive: "the layout of records with an index signature, and none is on the list",
  indexTargets: "the layout of records whose members all have a form, and none becomes dynamic (types/record-type.ts asks after the members)",
  orderLive: "the key order of records that have a form",
  optionalLive: "which fields of a record are optional; no optional member is on the list",
  restKeys: "slots for the keys of a subclass",
  narrowingFacts: "narrowed reads; a declared name with one type is none",
  narrowingMarks: "as narrowingFacts",
  narrowingOwed: "as narrowingFacts",
};

/** Registering `decl` has just failed. Notes where no lowering of the round can
 * compile it, and leaves the round if it may stop (RefusalLifts.mayStop). */
export function stopIfNeverStored(L: Lowerer, decl: ts.VariableDeclaration): void {
  const round = L.refusalLifts;
  if (round.final || !neverStored(L, decl) || !round.refusalsStand()) return;
  round.final = true;
  if (round.mayStop) throw new RefusedForSure();
}

/** Is `decl`, which asks for storage, refused in every lowering without closed
 * slots (the header)? */
export function neverStored(L: Pick<Lowerer, "checker" | "typeCtx">, decl: ts.VariableDeclaration): boolean {
  const init = decl.initializer;
  // Any other value can be dynamic, and the constant with it.
  if (init === undefined || !ts.isObjectLiteralExpression(init) || init.properties.some((p) => ts.isSpreadAssignment(p))) return false;
  // (The registration has asked for this type.)
  const symbol = L.checker.getTypeAtLocation(decl.name).getSymbol();
  const members = symbol === undefined ? null : plainMembers(L, symbol);
  if (members === null) return false;
  for (const m of members) {
    if (isOverloaded(m)) return true;
    if (!neverAny(L, m, new Set([symbol!]))) return false;
  }
  return false;
}

/** One declaration of a member. */
type Member = ts.PropertySignatureDeclaration | ts.MethodSignature;

/** The members, in their order and by their declarations, of an interface that
 * is stored as a record of them all if at all; null for any other type. */
function plainMembers(L: Pick<Lowerer, "checker" | "typeCtx">, symbol: ts.Symbol): (readonly Member[])[] | null {
  const { checker, typeCtx } = L;
  // A class that implements it can be its form (S157), and a prototype literal's
  // methods are no members of it (S161).
  if (typeCtx.soleClass?.of(symbol) !== undefined || typeCtx.protoLiterals?.ofIface(symbol) !== undefined) return null;
  const decls = checker.declarationsOf(symbol);
  const d = decls[0];
  // Of several declarations the order of the members is not written here, nor
  // are the members of a base.
  if (d === undefined || decls.length !== 1 || !ts.isInterfaceDeclaration(d) || d.heritageClauses !== undefined) return null;
  // An own module's types are not the program's in every round. (Asked first:
  // the other question notes that a type of one was met.)
  if (stringNamedAmbientModuleOf(d) !== null || foreignDtsDecl(d, typeCtx)) return null;
  const members = new Map<string, Member[]>();
  for (const m of d.members) {
    // (Neither an accessor, nor a call or index signature.)
    if ((!ts.isPropertySignature(m) && !ts.isMethodSignatureDeclaration(m)) || !ts.isIdentifier(m.name)) return null;
    const same = members.get(m.name.text);
    if (same === undefined) members.set(m.name.text, [m]);
    else same.push(m);
  }
  // One without members holds any value.
  return members.size === 0 ? null : [...members.values()];
}

const isMethod = (member: readonly Member[]): member is readonly ts.MethodSignature[] =>
  member.every((d) => ts.isMethodSignatureDeclaration(d) && d.postfixToken === undefined);

/** A method with several signatures. Generic ones take no field if all are. */
function isOverloaded(member: readonly Member[]): boolean {
  return member.length > 1 && isMethod(member) && member.some((d) => d.typeParameters === undefined);
}

/** The list: does the member have a static form or none, whatever the lowering?
 * `within`: the interfaces being asked about. */
function neverAny(L: Pick<Lowerer, "checker" | "typeCtx">, member: readonly Member[], within: ReadonlySet<ts.Symbol>): boolean {
  if (isMethod(member)) return true;
  const d = member[0]!;
  if (member.length !== 1 || !ts.isPropertySignature(d) || d.postfixToken !== undefined || (d.type as ts.TypeNode | undefined) === undefined) return false;
  const kind = d.type.kind;
  if (kind === ts.SyntaxKind.NumberKeyword || kind === ts.SyntaxKind.StringKeyword || kind === ts.SyntaxKind.BooleanKeyword) return true;
  if (!ts.isTypeReferenceNode(d.type)) return false;
  let of = L.checker.getSymbolAtLocation(d.type.typeName);
  if (of !== undefined && (of.flags & ts.SymbolFlags.Alias) !== 0) of = L.checker.getAliasedSymbol(of);
  if (of === undefined) return false;
  if (within.has(of)) return true;
  return plainMembers(L, of)?.every((m) => neverAny(L, m, new Set([...within, of]))) ?? false;
}
