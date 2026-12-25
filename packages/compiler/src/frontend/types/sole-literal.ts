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
 * (`Readonly<Api>`) has the slot too. */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import { DYN, JSVAL, type IrType } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { freshLiteralSlotType, type IsStdlibFile } from "./fresh-literal-slot.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { foreignDtsDecl } from "./program-dts.js";
import { isGenericCallableMemberType } from "./record-type.js";
import { isOpen, meets, within } from "../lowering/void-loss/void-types.js";

/** An object literal's property whose value is a function written there. */
export type SoleFn = ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export interface SoleLiteralIndex {
  /** Each covered interface member's declaration, and the one function. */
  readonly members: ReadonlyMap<ts.Node, SoleFn>;
  /** The function that implements `member`, or null: not covered. */
  implementationOf(member: ts.Symbol): SoleFn | null;
}

/** The object types `t` may stand for: union and intersection parts. */
function objectParts(t: ts.Type): ts.Type[] {
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes().flatMap(objectParts);
  return (t.flags & ts.TypeFlags.Object) !== 0 ? [t] : [];
}

/** The declaration of `member` if the rule can cover it: required, generic,
 * with one signature, declared once, by a program interface that is not
 * generic. */
function coverable(checker: ts.TypeChecker, isStdlib: IsStdlibFile, member: ts.Symbol): ts.Node | null {
  const decls = checker.declarationsOf(member);
  const d = decls[0];
  if (d === undefined || decls.length !== 1 || (d.kind !== ts.SyntaxKind.MethodSignature && !ts.isPropertySignature(d))) return null;
  const owner = d.parent;
  if (owner === undefined || !ts.isInterfaceDeclaration(owner) || (owner.typeParameters?.length ?? 0) > 0) return null;
  if (foreignDtsDecl(d, isStdlib)) return null;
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

/** The function `prop` writes, if the rule can use it: not generic (by its
 * own type parameters or the interface's), not async, not a generator. */
function plainFunction(checker: ts.TypeChecker, prop: ts.ObjectLiteralElementLike): SoleFn | null {
  let fn: ts.Node = prop;
  if (ts.isPropertyAssignment(prop)) {
    fn = prop.initializer;
    while (ts.isParenthesizedExpression(fn)) fn = fn.expression;
  }
  if (!ts.isMethodDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return null;
  if (fn.asteriskToken !== undefined) return null;
  if ((fn.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  const sigs = checker.getCallSignatures(checker.getTypeAtLocation(fn));
  if (sigs.length !== 1 || sigs[0]!.getTypeParameters().length > 0) return null;
  return inGenericCode(fn) ? null : fn;
}

/** The name a literal's member spells; null for a spread, undefined for a
 * computed name, which may be any. */
function spelledName(p: ts.ObjectLiteralElementLike): string | null | undefined {
  if (ts.isSpreadAssignment(p)) return null;
  const n = p.name;
  return n !== undefined && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) ? n.text : undefined;
}

export function buildSoleLiteralIndex(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[]): SoleLiteralIndex {
  // Each coverable member something implements: its one function, or null
  // when the rule cannot use what implements it, or two things do.
  const found = new Map<ts.Node, SoleFn | null>();
  const note = (d: ts.Node, fn: SoleFn | null): void => {
    found.set(d, found.has(d) ? null : fn);
  };
  for (const sf of files) {
    if (sf.isDeclarationFile || isJsSourceFile(sf)) continue;
    walkPreorder(sf, (n) => {
      if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
        for (const clause of n.heritageClauses ?? []) {
          for (const base of clause.types) {
            for (const m of checker.getPropertiesOfType(checker.getTypeAtLocation(base))) {
              const d = coverable(checker, isStdlib, m);
              if (d !== null) found.set(d, null);
            }
          }
        }
        return;
      }
      if (!ts.isObjectLiteralExpression(n)) return;
      const target = freshLiteralSlotType(checker, isStdlib, n) ?? checker.getContextualType(n);
      if (target === undefined) return;
      const members = new Map<ts.Node, string>();
      for (const part of objectParts(target)) {
        for (const m of checker.getPropertiesOfType(part)) {
          const d = coverable(checker, isStdlib, m);
          if (d !== null) members.set(d, m.name);
        }
      }
      if (members.size === 0) return;
      for (const p of n.properties) {
        const name = spelledName(p);
        for (const [d, member] of members) {
          if (name === undefined) found.set(d, null);
          else if (name === member) note(d, plainFunction(checker, p));
        }
      }
    });
  }
  const members = new Map<ts.Node, SoleFn>();
  for (const [d, fn] of found) if (fn !== null) members.set(d, fn);
  return {
    members,
    implementationOf(member) {
      const decls = members.size === 0 ? [] : checker.declarationsOf(member);
      // The literal's own type declares the member at the property itself:
      // it is a plain function there, and has no closed slot.
      return decls.length === 1 ? (members.get(decls[0]!) ?? null) : null;
    },
  };
}

const partsOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() || t.isIntersectionType() ? t.getTypes() : [t]);
const HOLDS_FIELDS = ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter;
const mayHoldFields = (t: ts.Type): boolean => partsOf(t).some((p) => (p.flags & HOLDS_FIELDS) !== 0);
const isAny = (t: ts.Type): boolean => (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;

/** Is `t` open with a record in it at the constraint? (A type parameter with
 * no constraint is dynamic there, and loses nothing.) */
function hasNarrowConstraint(checker: ts.TypeChecker, t: ts.Type): boolean {
  if (!isOpen(t)) return false;
  const symbol = (t.flags & ts.TypeFlags.TypeParameter) !== 0 ? t.getSymbol() : undefined;
  if (symbol === undefined) return true;
  const decl = checker.declarationsOf(symbol).find((d) => ts.isTypeParameterDeclaration(d));
  return decl?.constraint !== undefined && mayHoldFields(checker.getTypeAtLocation(decl.constraint));
}

/** The result types of `fn` and of the interface member it implements. */
function resultsOf(checker: ts.TypeChecker, member: ts.Symbol, fn: SoleFn): [own: ts.Type, declared: ts.Type] {
  const [own, declared] = [checker.getTypeAtLocation(fn), checker.getTypeOfSymbol(member)].map((t) => checker.getReturnTypeOfSignature(checker.getCallSignatures(t)[0]!));
  return [own!, declared!];
}

/** Does `fn` give an `any` where the interface has a type parameter whose
 * constraint is a record? The value may hold more than that record. */
function givesAnyForRecord(checker: ts.TypeChecker, member: ts.Symbol, fn: SoleFn): boolean {
  return meets(checker, ...resultsOf(checker, member, fn), (own, declared) => isAny(own) && within(checker, declared, (t) => hasNarrowConstraint(checker, t)));
}

/** Does `fn` give no object where the interface has a type parameter: only a
 * primitive, null, or nothing at all (`throw`, an optional field it leaves
 * out)? Then no call reads a field there. */
export function givesNoObject(checker: ts.TypeChecker, member: ts.Symbol, fn: SoleFn): boolean {
  return !meets(checker, ...resultsOf(checker, member, fn), (own, declared) => mayHoldFields(own) && (isAny(own) ? within(checker, declared, isOpen) : isOpen(declared)));
}

/** The name of the one function `fn`, as a func type's `sole`. */
export function soleName(fn: SoleFn): string {
  return `${fn.getSourceFile().fileName}:${fn.pos}`;
}

/** The closed slot's type for the interface member `member`, or null when it
 * is not covered or has no typed form. The parameters are the function's
 * own. So is the result, if it is annotated or gives an `any` where a type
 * parameter's constraint is a record: the value may hold more than that, and
 * only the call knows what it reads of it. Else the result is what the interface says, each type
 * parameter at its constraint, so that `{ name }` is built as the wider
 * record a caller expects and not copied into one (S125); a call that reads
 * a wider one than that is refused (closedCallResult). */
export function closedSlotType(member: ts.Symbol, ctx: TypeMapperCtx): (IrType & { kind: "func" }) | null {
  const fn = ctx.soleLiterals?.implementationOf(member) ?? null;
  if (fn === null) return null;
  const { checker } = ctx;
  const own = mapType(checker.getTypeAtLocation(fn), ctx);
  if (own?.kind !== "func" || own.rest === true) return null;
  let ret = own.ret;
  if (fn.type === undefined && !givesAnyForRecord(checker, member, fn)) {
    const sig = checker.getCallSignatures(checker.getTypeOfSymbol(member))[0]!;
    const own = new Set(sig.getTypeParameters().map((t) => t.getSymbol()));
    const outer = ctx.resolveTypeParam;
    const at: TypeMapperCtx = Object.create(ctx, {
      resolveTypeParam: {
        value: (t: ts.Type): IrType | null => {
          const s = t.getSymbol();
          if (s === undefined || !own.has(s)) return outer?.(t) ?? null;
          const decl = checker.declarationsOf(s).find((d) => ts.isTypeParameterDeclaration(d));
          // (none written is `unknown`)
          if (decl?.constraint === undefined) return ctx.sharedDynamic === true ? JSVAL : DYN;
          return mapType(checker.getTypeAtLocation(decl.constraint), at);
        },
      },
    }) as TypeMapperCtx;
    const declared = mapType(checker.getReturnTypeOfSignature(sig), at);
    if (declared === null) return null;
    ret = declared;
  }
  return { kind: "func", params: own.params, ret, sole: soleName(fn) };
}
