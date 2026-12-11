/* mapTypeInner's first mapper (map-type.ts): the rules that run on the type
 * as asked, before literal widening. */
import * as ts from "../ts7/adapter.js";
import { type IrType, DYN, JSVAL } from "../../ir/nodes.js";
import { isNodeTypesPath } from "../program.js";
import { stubDeclaredModuleOfType } from "../stub-types.js";
import {
  mapNarrowedTypeParam,
  mapBoundIndexedAccess,
  mapGenericAwaitedAlias,
  mapGenericIndexedAccess,
} from "./generic-forms.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { bumpContextResolutions } from "./map-type.js";

/** The rules that read the type before literal widening: stub-declared types,
 * Date/FormData/Blob values, and type parameters and the generic forms the
 * caller's context hooks resolve (each such resolution bumps contextResolutions). */
export function mapUnwidenedType(
  type: ts.Type,
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  resolveTypeParam: TypeMapperCtx["resolveTypeParam"],
): IrType | null | undefined {
  // R2 (SEMANTICS.md S129): a type a STUB builtin declares (HeapInfo,
  // DatabaseSync, the module namespace) has no compiled representation —
  // its values only come out of a stub touch, which ends the program — so
  // its slots are dynamic, like `unknown`'s: a declaration, field or
  // parameter of it compiles, and nothing ever stores a stub value there.
  if (type.flags & ts.TypeFlags.Object && stubDeclaredModuleOfType(checker, type) !== null) {
    return ctx.sharedDynamic === true ? JSVAL : DYN;
  }
  // A Date, FormData or Blob VALUE (paperclip's `date: Date` parameters,
  // `Date | null` returns, `createdAt: Date` record members, its multipart
  // upload forms): the dynamic value, so the slot holds whatever reaches it
  // as Node's would (a JSON string where the declaration claims a Date
  // included). No such object is ever built here: `new Date(...)`,
  // `new FormData()` and `new Blob(...)` as values are reach-only named
  // stops (SEMANTICS.md S149), and member calls on the value dispatch
  // dynamically. Provenance-checked (class or interface, standard library
  // or @types/node): a user's own `Date`/`FormData`/`Blob` maps as itself.
  const osym = type.flags & ts.TypeFlags.Object ? type.getSymbol() : undefined;
  if (
    ctx.sharedDynamic === true &&
    (osym?.name === "Date" || osym?.name === "FormData" || osym?.name === "Blob") &&
    // the instance type, never the class's own constructor (`typeof Blob`)
    checker.getConstructSignatures(type).length === 0 &&
    checker.declarationsOf(osym).some(
      (d) => (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        (ctx.isStdlibFile(d.getSourceFile()) || isNodeTypesPath(d.getSourceFile().fileName)),
    )
  ) {
    return JSVAL;
  }
  if (resolveTypeParam && type.flags & ts.TypeFlags.TypeParameter) {
    const bound = resolveTypeParam(type);
    if (bound) {
      bumpContextResolutions();
      return bound;
    }
  }
  // Narrowed type parameters: `!== undefined` / `!== null` / truthiness on
  // a `T | undefined`-flavored value inside a generic body leaves the
  // SYMBOLIC forms `T & {}`, `T & ({} | null)`, `(T & {}) | (T & null)`
  // (concrete types compute the intersection away; only generic bodies see
  // them). Each companion is an ALLOWANCE over the binding's arms — `{}`
  // admits every non-unit arm, a null/undefined companion its unit — and
  // the mapping is the binding filtered to what the narrowing kept.
  if (resolveTypeParam) {
    const viaNarrowedParam = mapNarrowedTypeParam(type, ctx);
    if (viaNarrowedParam !== undefined) {
      bumpContextResolutions();
      return viaNarrowedParam;
    }
    // `Awaited<T>` over a bound type parameter (an async generic body's
    // `await fn()` result): a CONDITIONAL type the checker keeps symbolic
    // inside the body — the object-gated utility-alias hook (mapCallableOrRecordType) never
    // sees it, so it resolves here, before the flag dispatch.
    const viaAwaited = mapGenericAwaitedAlias(type, ctx);
    if (viaAwaited !== null) {
      bumpContextResolutions();
      return viaAwaited;
    }
    // `T[K]` over a bound parameter: like Awaited, a form the checker
    // keeps symbolic inside the body. Two resolvers, tried in order: the
    // structural read against the record binding, then the bound-checker
    // route for a K naming one concrete key (mapBoundIndexedAccess).
    const viaIndexed = mapGenericIndexedAccess(type, ctx) ?? mapBoundIndexedAccess(type, ctx) ?? mapGenericIndexedAccess(type, ctx, true);
    if (viaIndexed !== null) {
      bumpContextResolutions();
      return viaIndexed;
    }
  }
  return undefined;
}
