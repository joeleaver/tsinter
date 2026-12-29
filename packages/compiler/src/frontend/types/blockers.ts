/* Why a type does not map: the component and record-member blocker
 * descriptions diagnostics name, and the dyn-subsumable union arms they
 * share with mapType. */
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  canConvertToDyn,
  isSupportedMapKey,
  isSupportedMapValue,
  isSupportedSetElem,
} from "../../ir/nodes.js";
import { mapType } from "./map-type.js";
import { typedRestParamType } from "./map-type-callable.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { isMappedShape, isGenericCallableMemberType } from "./record-type.js";
import { bodyReadsArgumentsLocal, unitOnlyUnion, isUnitOnlyTsType } from "./type-queries.js";

/* ── Component-fence classification (SC2009) ───────────────────────────────
 * badType's post-hoc classifiers: given a type mapType REJECTED, decide
 * whether the failure lives in a COMPONENT of an otherwise supported shape
 * — and if so, name it. Pure description: these run only on the failure
 * path (the build already carries a diagnostic for the site), mirror
 * mapType's own rules, and never change what maps. Probing through mapType
 * here is safe for the same reason badType's dynamic probe is: anything
 * interned on the way belongs to a build that is not emitted. */

/** The recognized stdlib containers and the slot name each type-argument
 * position plays in their messages. */
const STDLIB_CONTAINERS: Record<string, { role: (i: number) => string }> = {
  Map: { role: (i) => (i === 0 ? "key" : "value") },
  ReadonlyMap: { role: (i) => (i === 0 ? "key" : "value") },
  Set: { role: () => "element" },
  ReadonlySet: { role: () => "element" },
  Promise: { role: () => "value" },
  Generator: { role: (i) => ["yield", "return", "next"][i] ?? "channel" },
  AsyncGenerator: { role: (i) => ["yield", "return", "next"][i] ?? "channel" },
};

/** The `string | object`-family collapse domain (mapUnionType's union
 * rule): arms the checked-dynamic representation holds FAITHFULLY, so a
 * union carrying a dyn arm beside only these maps to DYN wholesale.
 * Scalars and units are the checked-dynamic tree's own kinds (value-exact ===/typeof);
 * records and arrays qualify exactly when the dynFrom conversion can
 * build them (canConvertToDyn — JSON-safe data plus bytes-bearing
 * composites), entering as dyn data under the documented deep-copy
 * stance. Everything else — class instances, Maps/Sets, functions
 * (closure identity and `x === String` narrowing live in the typed union
 * machinery), promises, regexes, generators, handles, nested unions —
 * would DEGRADE (identity, methods, dispatch) riding dyn, so those arms
 * keep their existing homes and fences. */
export function dynSubsumableUnionArm(arm: IrType, ctx: TypeMapperCtx): boolean {
  switch (arm.kind) {
    case "dyn":
    case "f64":
    case "string":
    case "bool":
    case "undefinedT":
    case "nullT":
      return true;
    case "record":
    case "array":
      return canConvertToDyn(arm, (id) => ctx.shapes.settled(id), (id) => ctx.unions.get(id));
    default:
      return false;
  }
}

/** Arm kinds with no home in a compiled union (mapUnionType's union rule):
 * no runtime narrowing test exists against sibling data arms. */
/** A union part that is the stdlib interface `name` (ArrayBuffer or
 * SharedArrayBuffer). */
export function isStdlibBufferPart(p: ts.Type, name: string, ctx: TypeMapperCtx): boolean {
  const sym = p.getSymbol();
  return sym?.name === name &&
    ctx.checker.declarationsOf(sym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()));
}

function armHasUnionHome(arm: IrType, siblingCount: number): boolean {
  switch (arm.kind) {
    case "void":
    case "union":
    case "regex":
    case "generator":
    case "dyn":
      return false;
    // Promise, Map and Set arms map only beside unit siblings (the
    // value-or-absent shape); a data sibling has no narrowing test.
    case "map":
    case "set":
    case "promise":
      return siblingCount === 0;
    default:
      return true;
  }
}

/** When an unmapped type is a SUPPORTED container/composite whose failure
 * lives in a component, answer a message tail naming the component (the
 * SC2009 story); null when the shape itself is the blocker (the caller
 * falls through to the other fences). Stdlib container heads (Map, Set,
 * Promise, generators) ALWAYS answer — their shapes have lowerings, so a
 * later "no lowering" claim about them would be false. */
export function describeComponentBlocker(widened: ts.Type, ctx: TypeMapperCtx): string | null {
  const { checker } = ctx;
  const text = (t: ts.Type): string => checker.typeToString(t);

  // Stdlib container references (provenance, not the name — a user's own
  // `interface Map` is a record shape and keeps the record stories).
  const psym = widened.getSymbol();
  const container =
    psym !== undefined &&
    Object.prototype.hasOwnProperty.call(STDLIB_CONTAINERS, psym.name) &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    )
      ? psym.name
      : undefined;
  if (container !== undefined) {
    const spec = STDLIB_CONTAINERS[container]!;
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      const role = spec.role(i);
      const mapped = mapType(arg, ctx);
      if (!mapped) {
        return `the ${container} shape is supported, but its ${role} type '${text(arg)}' does not compile`;
      }
      if ((container === "Map" || container === "ReadonlyMap") && i === 0 && !isSupportedMapKey(mapped)) {
        return `the ${container} shape is supported, but '${text(arg)}' keys have no Map key representation`;
      }
      if ((container === "Map" || container === "ReadonlyMap") && i === 1 && !isSupportedMapValue(mapped)) {
        return `the ${container} shape is supported, but '${text(arg)}' values have no Map slot yet`;
      }
      if ((container === "Set" || container === "ReadonlySet") && !isSupportedSetElem(mapped)) {
        return `the ${container} shape is supported, but '${text(arg)}' elements have no Set representation`;
      }
    }
    // Every argument passed the per-slot checks and the type still failed:
    // a composition rule the slots alone don't show (a generator's channel
    // interplay, a promise wrapper rule). Still the container's story.
    return `the ${container} shape is supported, but this instantiation's type arguments are outside the supported set`;
  }

  // Arrays: the element is the failure by construction (a mappable element
  // makes the array map).
  if (checker.isArrayType(widened)) {
    const elemTs = checker.getTypeArguments(widened as ts.TypeReference)[0];
    if (elemTs === undefined) return null;
    const elem = mapType(elemTs, ctx);
    if (!elem) {
      return `the array shape is supported, but its element type '${text(elemTs)}' does not compile`;
    }
    return `the array shape is supported, but '${text(elemTs)}' elements have no array representation yet`;
  }

  // Tuples: name the first element whose type does not map. Optional/rest
  // tuples in static builds are dynamic-representable and never get here
  // (badType's dynamic probe speaks first).
  if (checker.isTupleType(widened)) {
    for (const arg of checker.getTypeArguments(widened as ts.TypeReference)) {
      const et = mapType(arg, ctx);
      if (et?.kind === "void" && isUnitOnlyTsType(arg)) continue;
      if (!et || et.kind === "void") {
        return `the tuple shape is supported, but its element type '${text(arg)}' does not compile`;
      }
    }
    return null;
  }

  // Unions: name the first arm that does not compile, or the first mapped
  // arm kind with no union home. Unions have no symbol, so a null answer
  // falls through to the residual fence, never to a false lib claim.
  if (widened.isUnionType()) {
    const parts = widened.getTypes();
    const UNIT = ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Null;
    const dataArms = parts.filter((p) => (p.flags & UNIT) === 0);
    // A union carrying an 'object'/'unknown'-flavored arm rides the
    // checked-dynamic representation WHOLESALE when every sibling is
    // dyn-subsumable (mapUnionType's collapse) — so when such a union
    // still failed, the story is the sibling that CANNOT ride the
    // collapse, never the dyn arm itself.
    const mappedArms = dataArms.map((p) => ({ p, mapped: mapType(p, ctx) }));
    if (mappedArms.some(({ mapped }) => mapped?.kind === "dyn")) {
      const blocker = mappedArms.find(
        ({ mapped }) => mapped !== null && !dynSubsumableUnionArm(mapped, ctx),
      );
      if (blocker) {
        return `the union shape is supported, and unions in the 'string | object' family ride the checked-dynamic representation wholesale, but '${text(blocker.p)}' arms have a typed representation whose semantics (identity, methods, dispatch) do not survive that collapse`;
      }
      // Every sibling subsumable and the union STILL failed: the
      // recursive-placeholder fence (a degenerate spelling) — no per-arm
      // story is true, so the residual fence speaks.
      return null;
    }
    for (const { p: part, mapped } of mappedArms) {
      if (!mapped) {
        return `the union shape is supported, but its arm '${text(part)}' does not compile`;
      }
      // An ArrayBufferView part flattens into the union (the view kinds).
      if (mapped.kind === "union" && part.getSymbol()?.name === "ArrayBufferView") continue;
      if (!armHasUnionHome(mapped, dataArms.length - 1)) {
        return `the union shape is supported, but '${text(part)}' arms have no home in a compiled union yet (no runtime narrowing test exists against sibling arms)`;
      }
    }
    return null;
  }

  // Single-signature, non-generic function types: rest parameters, a
  // parameter type, or the return type carries the failure. (Generic and
  // overloaded signatures have their own fences — SC2005/SC2007 — and
  // badType runs those first.)
  const callSigs = checker.getCallSignatures(widened);
  if (callSigs.length === 1) return describeSignatureBlocker(callSigs[0]!, ctx);

  return null;
}

/** What of a function's one signature does not compile, or null. */
function describeSignatureBlocker(sig: ts.Signature, ctx: TypeMapperCtx): string | null {
  const { checker } = ctx;
  const text = (t: ts.Type): string => checker.typeToString(t);
  if (sig.getTypeParameters().length > 0) return null;
  const sigDecl = checker.signatureDeclaration(sig);
  if (
    sigDecl !== undefined &&
    ts.isFunctionLike(sigDecl) &&
    (sigDecl.parameters.length !== sig.getParameters().length ||
      bodyReadsArgumentsLocal(sigDecl as { body?: ts.Node }))
  ) {
    return `the function shape is supported, but its signature is variadic ('arguments'-reading), and a compiled signature is fixed-arity`;
  }
  for (const p of sig.getParameters()) {
    const decl = checker.valueDeclarationOf(p);
    if (decl !== undefined && ts.isParameter(decl) && decl.dotDotDotToken !== undefined) {
      const restTs = checker.getTypeOfSymbol(p);
      if (typedRestParamType(restTs, ctx, decl) !== null) continue;
      return `the function shape is supported, but its rest parameter '${p.name}' has type '${text(restTs)}', which has no compiled calling convention (a rest parameter compiles as an array or a tuple of compilable elements)`;
    }
    const pTs = checker.getTypeOfSymbol(p);
    if (!mapType(pTs, ctx)) {
      return `the function shape is supported, but its parameter '${p.name}' has type '${text(pTs)}', which does not compile`;
    }
  }
  const retTs = checker.getReturnTypeOfSignature(sig);
  if ((retTs.flags & ts.TypeFlags.Never) === 0 && !mapType(retTs, ctx)) {
    return `the function shape is supported, but its return type '${text(retTs)}' does not compile`;
  }
  return null;
}

/** Why the overloaded function `fn` has no closed slot (SEMANTICS.md S173), or
 * null where it has one. */
export function describeOverloadedBlocker(fn: ts.FunctionDeclaration, ctx: TypeMapperCtx): string | null {
  const sig = ctx.checker.getSignatureFromDeclaration(fn);
  if (sig === undefined || mapType(ctx.checker.getTypeAtLocation(fn.name!), ctx) !== null) return null;
  return describeSignatureBlocker(sig, ctx) ?? (fn.parameters.some((p) => p.dotDotDotToken !== undefined) ? "it has a rest parameter" : "its type has no compiled form");
}

/** The record-member arm of the component fence: a USER record shape
 * blocked by ONE member's type. Runs AFTER badType's stdlib/npm/index-
 * signature routing, so what reaches it is a plain data shape; a null
 * answer (no member pinpointed — provenance fences, accessor rules, shape
 * knots) keeps the residual SC2001 story. */
export function describeRecordMemberBlocker(widened: ts.Type, ctx: TypeMapperCtx): string | null {
  const { checker } = ctx;
  if ((widened.flags & ts.TypeFlags.Object) === 0) return null;
  if (checker.getCallSignatures(widened).length > 0) return null;
  if (checker.getConstructSignatures(widened).length > 0) return null;
  if (checker.isTupleType(widened) || checker.isArrayLikeType(widened)) return null;
  if (checker.getIndexInfosOfType(widened).length > 0) return null;
  const widenedSym = widened.getSymbol();
  if (widenedSym !== undefined && (widenedSym.flags & ts.SymbolFlags.Enum) !== 0) return null;
  const computed = isMappedShape(widened);
  for (const p of checker.getPropertiesOfType(widened)) {
    // Accessor members and symbol-keyed members have their own multi-shaped
    // rules (mapRecordTypeInner) — no single-member claim is honest there.
    if ((p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) !== 0) continue;
    if (p.name.startsWith("__@")) continue;
    // Computed shapes over LIBRARY members (`Readonly<Date>`): the record
    // fence there is per-member PROVENANCE (mapRecordTypeInner's rule), not
    // any one member's type — that story stays with the residual fence.
    if (computed && checker.declarationsOf(p).some((d) => d.getSourceFile().isDeclarationFile)) {
      return null;
    }
    const fieldTs = checker.getTypeOfSymbol(p);
    if (isGenericCallableMemberType(fieldTs, checker)) continue;
    let pt = mapType(fieldTs, ctx);
    if (pt?.kind === "void" && isUnitOnlyTsType(fieldTs)) pt = unitOnlyUnion(ctx.unions);
    if (!pt || pt.kind === "void") {
      return `the record shape is supported, but its member '${p.name}' has type '${checker.typeToString(fieldTs)}', which does not compile`;
    }
  }
  return null;
}
