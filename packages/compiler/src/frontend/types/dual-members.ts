/* DUAL members: an interface or type-literal member declared as DATA
 * (`readonly dt: number`, `scale: number`) that some program object literal
 * satisfies with an accessor (`get dt() { … }`, or a `get`/`set` pair).
 *
 * tsc lets a live accessor satisfy a data member, and the value keeps the
 * accessor in Node: every read calls the getter, every write the setter,
 * and a write to a getter-only member throws. One record slot cannot hold
 * that, so such a member is dual in its shape: it keeps its data field
 * (what a literal supplying a VALUE fills) and gains two closure slots,
 * `%get:x` and `%set:x` (what a literal supplying ACCESSORS fills), each
 * holding its slot's undefined when the value has no such accessor. Reads
 * and writes dispatch at run time (lowering/dual-pass.ts). Every other
 * member, and every other shape, maps as before.
 *
 * The index below is whole-program, built once before anything maps a
 * type (the way S157's sole-class index is): the object literals that spell
 * an accessor, the type each lowers against (its contextual type, or the
 * identity-call slot of fresh-literal-slot.ts), and the data members of
 * that type the accessors meet. A member is keyed by its declarations, so
 * a mapped type over the interface (`Readonly<Curve>`) is dual too.
 * Built on the WasmGC lanes only (the closure slots rely on their slot
 * undefined); elsewhere the literal keeps its refusal. */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import { funcOf, VOID, type IrType } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { freshLiteralSlotType, type IsStdlibFile } from "./fresh-literal-slot.js";
import type { SoleMembers } from "./sole-member.js";

/** Which data members are dual (see the file comment). */
export interface DualMemberIndex {
  isDual(member: ts.Symbol): boolean;
  /** Whether any member is dual (the dispatch pass's gate). */
  readonly any: boolean;
}

/** The accessor name an object-literal member spells, else null. */
function accessorName(p: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isGetAccessorDeclaration(p) && !ts.isSetAccessorDeclaration(p)) return null;
  return ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ? p.name.text : null;
}

/** The object types `t` may stand for: union and intersection parts. */
function objectParts(t: ts.Type): ts.Type[] {
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes().flatMap(objectParts);
  return (t.flags & ts.TypeFlags.Object) !== 0 ? [t] : [];
}

/** Whether `p` is a required DATA member declared by an interface or type
 * literal (every declaration a property signature). An optional member
 * stays plain: its key comes and goes, which the dual layout (the key
 * always present) does not model, so an accessor there keeps the
 * object-literal refusal. */
function declaredDataMember(checker: ts.TypeChecker, p: ts.Symbol, own: SoleMembers | null): readonly ts.Node[] | null {
  // (An overloaded member that a closed slot holds: sole-member.ts.)
  if (own?.readsGetter(p) === true) return checker.declarationsOf(p);
  if ((p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor | ts.SymbolFlags.Optional)) !== 0) return null;
  const decls = checker.declarationsOf(p);
  if (decls.length === 0 || !decls.every((d) => ts.isPropertySignature(d))) return null;
  return decls;
}

/** Builds the index over the program's source files. */
export function buildDualMemberIndex(checker: ts.TypeChecker, isStdlib: IsStdlibFile, files: readonly ts.SourceFile[], own: SoleMembers | null): DualMemberIndex {
  const dual = new Set<ts.Node>();
  for (const sf of files) {
    if (sf.isDeclarationFile || isJsSourceFile(sf)) continue;
    walkPreorder(sf, (n) => {
      if (!ts.isObjectLiteralExpression(n)) return;
      const names = n.properties.map(accessorName).filter((x): x is string => x !== null);
      if (names.length === 0) return;
      const target = freshLiteralSlotType(checker, isStdlib, n) ?? checker.getContextualType(n);
      if (target === undefined) return;
      for (const part of objectParts(target)) {
        for (const name of names) {
          const member = checker.getPropertyOfType(part, name);
          const decls = member === undefined ? null : declaredDataMember(checker, member, own);
          for (const d of decls ?? []) dual.add(d);
        }
      }
    });
  }
  return {
    any: dual.size > 0,
    isDual(member) {
      if (dual.size === 0) return false;
      return checker.declarationsOf(member).some((d) => dual.has(d));
    },
  };
}

/** Does any of `files` spell a getter: a `get x()` of a class or an object
 * literal, or a member named `get` of an object literal (a property
 * descriptor, a proxy's trap)? */
export function spellsGetter(files: readonly ts.SourceFile[]): boolean {
  return files.some((sf) => {
    // (The text test keeps the walk to the files that can answer yes.)
    if (sf.isDeclarationFile || !/\bget\b/.test(sf.text)) return false;
    let found = false;
    walkPreorder(sf, (n) => {
      if (found) return;
      if (ts.isGetAccessorDeclaration(n)) found = true;
      else if (ts.isObjectLiteralExpression(n)) {
        found = n.properties.some((p) => !ts.isSpreadAssignment(p) && p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "get");
      }
    });
    return found;
  });
}

/** The closure slots a dual member `name` of value type `t` adds to its
 * shape: `%get:name` `() => t` and `%set:name` `(t) => void`. */
export function dualSlotFields(name: string, t: IrType): { name: string; type: IrType }[] {
  return [
    { name: `%get:${name}`, type: funcOf([], t) },
    { name: `%set:${name}`, type: funcOf([t], VOID) },
  ];
}
