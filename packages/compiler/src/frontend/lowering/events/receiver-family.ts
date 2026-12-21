/* Which emitter class family an emitter-API use's receiver belongs to
 * (S162 item 8): ONE answer, from checker types alone, for the family
 * rule that decides each family's mode before lowering (dyn-family.ts)
 * and for the lowering that checks each site it lowers against that
 * decision (methods.ts, dyn-family.ts checkLoweredSite).
 *
 * Checker types alone, never the lowering's own typing (L.typeOf): that
 * answers by where the lowering is — inside an optional chain's guard
 * the receiver is typed by its non-nullish arm (chainNarrowedType),
 * inside a generic instantiation a type parameter by its binding — and
 * the family rule runs once, at whichever site the lowering asks first,
 * so a rule typed that way saw `r?.on(...)` in one lowering pass and not
 * in the next. Here a receiver is typed as the program text types it:
 * null and undefined stripped (`?.`, `!`, a `T | undefined`), aliases
 * resolved, a type parameter by its declared constraint, a class's
 * `this` type by its class, a union by its arms. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { EMITTER_API_MEMBERS } from "../classes/builtin-bases.js";
import { emitterRooted } from "./shared.js";

/** A receiver's family: `family` holds a user family's class, or the
 * runtime root (a receiver typed `EventEmitter`, which may hold an object
 * of any family, as may a union across families); `none` never holds a
 * family's object (another type, a stream, the class value); `unknown`
 * may hold one the types do not say (`any`, `unknown`, an unconstrained
 * type parameter, a class not collected). */
export type ReceiverFamily = { kind: "family"; info: ClassInfo } | { kind: "none" } | { kind: "unknown" };

const NONE: ReceiverFamily = { kind: "none" };
const UNKNOWN: ReceiverFamily = { kind: "unknown" };

/** The topmost class below the runtime root on `info`'s chain (the root
 * itself for the root). */
function emitterFamilyOf(info: ClassInfo): ClassInfo {
  let c = info;
  while (c.base !== null && !c.base.builtinEmitter) c = c.base;
  return c;
}

/** A family's key: the same across a build's passes. */
export const familyKey = (info: ClassInfo): string => emitterFamilyOf(info).def.name;

export function streamRootedInfo(info: ClassInfo): boolean {
  for (let c: ClassInfo | null = info; c; c = c.base) if (c.builtinStream !== undefined) return true;
  return false;
}

/** The family of the receiver `recv` (an expression, or an object binding
 * pattern destructuring one). */
export function emitterReceiverFamily(L: Lowerer, recv: ts.Node): ReceiverFamily {
  try {
    return familyOfType(L, L.checker.getTypeAtLocation(recv), 0);
  } catch {
    return UNKNOWN; // checker trouble: no proof which family it holds
  }
}

function familyOfType(L: Lowerer, t: ts.Type, depth: number): ReceiverFamily {
  if (depth > 8) return UNKNOWN;
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return UNKNOWN;
  // null and undefined hold no emitter: a `?.` or `!` receiver, and a
  // `T | undefined` one, are their other arms.
  if ((t.flags & (ts.TypeFlags.Never | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0) return NONE;
  if ((t.flags & ts.TypeFlags.TypeParameter) !== 0) {
    const sym = t.getSymbol();
    const decl = (sym ? L.checker.declarationsOf(sym) : []).find((d) => d.kind === ts.SyntaxKind.TypeParameter) as
      | (ts.Node & { constraint?: ts.TypeNode })
      | undefined;
    // A declared type parameter by its constraint; a class's `this` type
    // (no such declaration) maps to its class below.
    if (decl !== undefined) {
      if (decl.constraint === undefined) return UNKNOWN;
      return familyOfType(L, L.checker.getTypeFromTypeNode(decl.constraint), depth + 1);
    }
  }
  if (t.isUnionType() || t.isIntersectionType()) {
    const parts = t.getTypes().map((p) => familyOfType(L, p, depth + 1));
    if (parts.some((p) => p.kind === "unknown")) return UNKNOWN;
    const infos = parts.flatMap((p) => (p.kind === "family" ? [p.info] : []));
    if (infos.length === 0) return NONE;
    // An intersection with a family's class is no shape the rule knows.
    if (t.isIntersectionType()) return UNKNOWN;
    const first = infos[0]!;
    if (infos.every((i) => i === first)) return { kind: "family", info: first };
    // Arms of several classes: a family's classes judged as the root
    // (which judges every family's), several families as the root type.
    return { kind: "family", info: rootInfo(L, first) };
  }
  // The class VALUE's statics are not instance uses.
  if (L.checker.getConstructSignatures(t).length > 0) return NONE;
  const m = L.mapTypeOf(t);
  if (m === null) return NONE;
  if (m.kind === "dyn" || m.kind === "jsval") return UNKNOWN;
  if (m.kind !== "object") return NONE;
  const info = L.classes.get(m.className);
  if (info === undefined) return UNKNOWN;
  if (!emitterRooted(L, info) || streamRootedInfo(info)) return NONE;
  return { kind: "family", info };
}

/** The runtime root's class, above `info`. */
function rootInfo(L: Lowerer, info: ClassInfo): ClassInfo {
  let c = info;
  while (!c.builtinEmitter && c.base !== null) c = c.base;
  return c;
}

/** The emitter-API member `node` names, if it is a member access naming
 * one (`e.on`, `e?.on`, `e["on"]`), with its receiver. */
export function emitterMemberAccess(node: ts.Node): { recv: ts.Expression; member: string } | null {
  if (ts.isPropertyAccessExpression(node) && EMITTER_API_MEMBERS.has(node.name.text)) {
    return { recv: node.expression, member: node.name.text };
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) &&
    EMITTER_API_MEMBERS.has(node.argumentExpression.text)) {
    return { recv: node.expression, member: node.argumentExpression.text };
  }
  return null;
}
