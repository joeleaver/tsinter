/* SOLE LITERALS (SEMANTICS.md S173): a generic member that a program
 * interface declares (`choice<N extends string>(name: string): Pick<N>`)
 * and exactly one object literal of the program implements, with a function
 * that is not generic itself.
 *
 * A record shape leaves a generic member out, because no closure slot can
 * hold every instance of a generic function (isGenericCallableMemberType).
 * Here there is one function, so the shape gets a slot for it: a CLOSED one,
 * whose type names the literal's property (`sole` of the func type,
 * ir/nodes/types.ts). No other function has that type.
 *
 * The index only PROPOSES the one literal. What it misses (a class that
 * never says `implements`, a value from a cast or from dynamic code) meets
 * the slot's type and is refused, or stops by name.
 *
 * Built only for the lowering that runs after a refusal
 * (lowering/sole-literal-gate.ts), once, before anything maps a type. A
 * member is keyed by its declaration, so a mapped type over the interface
 * (`Readonly<Api>`) has the slot too.
 *
 * There are four levels (SlotLevel). "generic" covers the generic members
 * alone, "member" also the overloaded and the given ones, "kept" the kept
 * ones too, "forwarded" all (sole-member.ts). "member" or "kept" is tried
 * after "generic", so a program that "generic" builds keeps its code; "kept"
 * only where the program needs it, so one that "member" builds keeps its code
 * as well. "forwarded" is tried last, where all of them refuse.
 *
 * `literals`: each level but "generic" also covers an overloaded member of a
 * literal that is built for no declared type (`const lib = { f }`). */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import { DYN, JSVAL, type IrType } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { ReturnedLiterals, slotPartType } from "./closed-result.js";
import { freshLiteralSlotType } from "./fresh-literal-slot.js";
import { genericFunction, namedValue } from "./forwarded-member.js";
import { keepsTypes } from "./kept-member.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { isGenericCallableMemberType } from "./record-type.js";
import type { OwnershipCtx } from "./program-dts.js";
import { buildStaticAliasIndex } from "./static-alias.js";
import { inPlainInterface, literalMember, memberDeclaration, memberOf, readsItsCall, type SoleMember, SoleMembers, soleName } from "./sole-member.js";

/** Which interface members have a closed slot (see the file comment). */
export type SlotLevel = "none" | "generic" | "member" | "kept" | "forwarded";
export type ClosedLevel = Exclude<SlotLevel, "none">;

/** An object literal's property whose value is a function written there. */
export type SoleFn = ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export interface SoleLiteralIndex {
  /** Each covered interface member's declaration, and the one function. */
  readonly members: ReadonlyMap<ts.Node, SoleFn>;
  /** The function that implements `member`, or null: not covered. */
  implementationOf(member: ts.Symbol): SoleFn | null;
  /** The members of the other forms, as far as the level covers them. */
  readonly own: SoleMembers;
}

/** The object types `t` may stand for: union and intersection parts. */
function objectParts(t: ts.Type): ts.Type[] {
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes().flatMap(objectParts);
  return (t.flags & ts.TypeFlags.Object) !== 0 ? [t] : [];
}

/** The declaration of `member` if the rule can cover it: required, generic,
 * with one signature, declared once, by a program interface that is not
 * generic. */
function coverable(checker: ts.TypeChecker, owns: OwnershipCtx, member: ts.Symbol): ts.Node | null {
  const decls = checker.declarationsOf(member);
  const d = decls[0];
  if (d === undefined || decls.length !== 1 || (d.kind !== ts.SyntaxKind.MethodSignature && !ts.isPropertySignature(d))) return null;
  if (!inPlainInterface(d, owns)) return null;
  const t = checker.getTypeOfSymbol(member);
  // (An optional member's type has undefined in it, and so no signature.)
  return checker.getCallSignatures(t).length === 1 && isGenericCallableMemberType(t, checker) ? d : null;
}

/** Is `n` compiled more than once, or for several types: inside a generic
 * function, a generic class or a class expression? */
function inGenericCode(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n.parent; p !== undefined; p = p.parent) {
    if (ts.isClassExpression(p)) return true;
    if ((ts.isFunctionLike(p) || ts.isClassDeclaration(p)) && ((p as ts.SignatureDeclaration).typeParameters?.length ?? 0) > 0) return true;
  }
  return false;
}

/** The function `prop` writes, if the rules can use it: not async, not a
 * generator, with one signature. */
function writtenFunction(checker: ts.TypeChecker, prop: ts.ObjectLiteralElementLike): SoleFn | null {
  let fn: ts.Node = prop;
  if (ts.isPropertyAssignment(prop)) {
    fn = prop.initializer;
    while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
  }
  if (!ts.isMethodDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return null;
  if (fn.asteriskToken !== undefined) return null;
  if ((fn.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  return checker.getCallSignatures(checker.getTypeAtLocation(fn)).length !== 1 || inGenericCode(fn) ? null : fn;
}

/** `writtenFunction`, where it is not generic: by its own type parameters or
 * the interface's. */
function plainFunction(checker: ts.TypeChecker, prop: ts.ObjectLiteralElementLike): SoleFn | null {
  const fn = writtenFunction(checker, prop);
  return fn === null || checker.getCallSignatures(checker.getTypeAtLocation(fn))[0]!.getTypeParameters().length > 0 ? null : fn;
}

/** The kept member (kept-member.ts) that `prop` makes of the generic one
 * declared at `d`, or null. */
function keptMember(checker: ts.TypeChecker, d: ts.Node, prop: ts.ObjectLiteralElementLike): SoleMember | null {
  const fn = writtenFunction(checker, prop);
  return fn !== null && keepsTypes(checker, d, fn) ? { form: "kept", fn } : null;
}

/** The forwarded member (forwarded-member.ts) that `prop` makes, or null. */
function forwardedMember(checker: ts.TypeChecker, prop: ts.ObjectLiteralElementLike): SoleMember | null {
  const named = inGenericCode(prop) ? null : namedValue(prop);
  const fn = named === null ? null : genericFunction(checker, named.name);
  return fn === null || readsItsCall(fn) ? null : { form: "forwarded", fn, getter: named!.getter, prop };
}

/** The name a literal's member spells; null for a spread, undefined for a
 * computed name, which may be any. */
function spelledName(p: ts.ObjectLiteralElementLike): string | null | undefined {
  if (ts.isSpreadAssignment(p)) return null;
  const n = p.name;
  return n !== undefined && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) ? n.text : undefined;
}

export function buildSoleLiteralIndex(checker: ts.TypeChecker, owns: OwnershipCtx, files: readonly ts.SourceFile[], level: ClosedLevel, literals = false): SoleLiteralIndex {
  const aliases = buildStaticAliasIndex(checker, owns.isStdlibFile, files);
  // Each coverable member something implements: its one function, or null
  // when the rule cannot use what implements it, or two things do.
  const found = new Map<ts.Node, SoleFn | null>();
  const foundOwn = new Map<ts.Node, SoleMember | null>();
  const note = <T>(into: Map<ts.Node, T | null>, d: ts.Node, given: T | null): void => {
    into.set(d, into.has(d) ? null : given);
  };
  /** No form can cover the member declared at `d`. */
  const unusable = (d: ts.Node): void => {
    found.set(d, null);
    foundOwn.set(d, null);
  };
  /** The members of `t` that a form may cover, by their declarations. */
  const candidates = (t: ts.Type): { d: ts.Node; name: string; own: boolean }[] =>
    checker.getPropertiesOfType(t).flatMap((m) => {
      const generic = coverable(checker, owns, m);
      const d = generic ?? (level !== "generic" ? memberDeclaration(checker, owns, m) : null);
      return d === null ? [] : [{ d, name: m.name, own: generic === null }];
    });
  for (const sf of files) {
    if (sf.isDeclarationFile || isJsSourceFile(sf)) continue;
    walkPreorder(sf, (n) => {
      if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
        for (const clause of n.heritageClauses ?? []) {
          for (const base of clause.types) {
            for (const { d } of candidates(checker.getTypeAtLocation(base))) unusable(d);
          }
        }
        return;
      }
      if (!ts.isObjectLiteralExpression(n)) return;
      const target = freshLiteralSlotType(checker, owns.isStdlibFile, aliases, n) ?? checker.getContextualType(n);
      if (target === undefined) {
        for (const p of literals && level !== "generic" ? n.properties : []) {
          const member = literalMember(checker, p);
          if (member !== null) foundOwn.set(p, member);
        }
        return;
      }
      const members = new Map(objectParts(target).flatMap(candidates).map((c) => [c.d, c]));
      if (members.size === 0) return;
      for (const p of n.properties) {
        const name = spelledName(p);
        for (const { d, name: member, own } of members.values()) {
          if (name === undefined) unusable(d);
          else if (name !== member) continue;
          else if (own) note(foundOwn, d, memberOf(checker, d, p, plainFunction(checker, p)));
          else {
            note(found, d, plainFunction(checker, p));
            if (level === "kept" || level === "forwarded") note(foundOwn, d, keptMember(checker, d, p) ?? (level === "forwarded" ? forwardedMember(checker, p) : null));
          }
        }
      }
    });
  }
  const members = new Map<ts.Node, SoleFn>();
  for (const [d, fn] of found) if (fn !== null) members.set(d, fn);
  // (A literal of two interfaces: the generic member's slot is the one.)
  const generic = new Set<ts.Node>(members.values());
  const own = new Map<ts.Node, SoleMember>();
  for (const [d, m] of foundOwn) if (m !== null && !generic.has(m.fn)) own.set(d, m);
  return {
    members,
    own: new SoleMembers(checker, own),
    implementationOf(member) {
      const decls = members.size === 0 ? [] : checker.declarationsOf(member);
      // The literal's own type declares the member at the property itself:
      // it is a plain function there, and has no closed slot.
      return decls.length === 1 ? (members.get(decls[0]!) ?? null) : null;
    },
  };
}

/** The closed slot's type for the interface member `member`, or null when it
 * is not covered or has no typed form. The parameters are the function's own.
 *
 * The result is one type for every call: what the function itself gives, or,
 * where that and the interface's result with each type parameter at its
 * constraint both take all of the literals it returns (closed-result.ts), the
 * latter. Then `{ name }` is built at once as the wider record a caller
 * expects, and not copied into one (S125). What a call may read of it is
 * closedCallResult's question. */
export function closedSlotType(member: ts.Symbol, ctx: TypeMapperCtx): (IrType & { kind: "func" }) | null {
  const fn = ctx.soleLiterals?.implementationOf(member) ?? null;
  if (fn === null) return null;
  const own = slotPartType(ctx.checker.getTypeAtLocation(fn), ctx);
  if (own?.kind !== "func" || own.rest === true) return null;
  const literals = ReturnedLiterals.of(fn, ctx);
  const declared = literals === null ? null : declaredResult(member, ctx);
  const wider = declared !== null && literals!.fit(own.ret) && literals!.fit(declared);
  return { kind: "func", params: own.params, ret: wider ? declared : own.ret, sole: soleName(fn) };
}

/** The result type `fn` has in the program, or null. Its compiled form may
 * give an `any` for it (dyn-arm.ts). */
export function writtenResult(fn: SoleFn, ctx: TypeMapperCtx): IrType | null {
  const { checker } = ctx;
  const plain: TypeMapperCtx = { ...ctx };
  delete plain.dynArmResultType;
  return mapType(checker.getReturnTypeOfSignature(checker.getCallSignatures(checker.getTypeAtLocation(fn))[0]!), plain);
}

/** The result type the interface declares for `member`, each of its type
 * parameters at its constraint, dynamic where it has none; null where that
 * has no typed form. */
function declaredResult(member: ts.Symbol, ctx: TypeMapperCtx): IrType | null {
  const { checker } = ctx;
  const sig = checker.getCallSignatures(checker.getTypeOfSymbol(member))[0]!;
  const params = new Set(sig.getTypeParameters().map((t) => t.getSymbol()));
  const outer = ctx.resolveTypeParam;
  const at: TypeMapperCtx = {
    ...ctx,
    resolveTypeParam: (t) => {
      const s = t.getSymbol();
      if (s === undefined || !params.has(s)) return outer?.(t) ?? null;
      const constraint = checker.declarationsOf(s).find((d) => ts.isTypeParameterDeclaration(d))?.constraint;
      return constraint === undefined ? (ctx.sharedDynamic === true ? JSVAL : DYN) : slotPartType(checker.getTypeAtLocation(constraint), at);
    },
  };
  return slotPartType(checker.getReturnTypeOfSignature(sig), at);
}
