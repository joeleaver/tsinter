/* mapTypeInner's flag-dispatched mapper (map-type.ts): primitives, units, the
 * top types and enums. */
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  ARRAYBUFFER_T,
  BIGINT_T,
  BOOL,
  DYN,
  F64,
  funcOf,
  JSVAL,
  STRING,
  SYMBOL_T,
  typeKey,
  VOID,
} from "../../ir/nodes.js";
import { isUninhabitedRecordArm } from "./generic-forms.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { unitOnlyUnion } from "./type-queries.js";
import { mapType } from "./map-type.js";

/** The flag-dispatched kinds: uninhabited records, literal unions, the
 * primitives and the lib's boxed/primitive-constructor interfaces, symbol,
 * bigint, void/undefined/null/never/unknown/object/any, the dynamic build's
 * unions, and enums. */
export function mapPrimitiveType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  unions: TypeMapperCtx["unions"],
  widened: ts.Type,
  flags: ts.TypeFlags,
): IrType | null | undefined {
  // An uninhabited record on its own (S135): what TypeScript narrows a
  // `Result<never, E>` to in a branch that never runs (`if (r.ok)`). Its
  // union dropped the arm, so there is no representation to read through:
  // a use refuses by name instead of reading a record of the other arm.
  if (flags & ts.TypeFlags.Object && isUninhabitedRecordArm(widened, checker)) return null;
  // PromiseSettledResult<T> whose T has no record-field representation
  // (void, an unresolved parameter — the manual pMap shape): BOTH arms
  // take the honest subset { status } (SEMANTICS.md 46), so the union
  // stays the one record it always was (the full two-record mapping in mapRuntimeClassType
  // is Promise.allSettled's, for a T that maps).
  if (flags & ts.TypeFlags.Union) {
    const alias = widened.getAliasSymbol();
    if (
      alias?.name === "PromiseSettledResult" &&
      checker.declarationsOf(alias).some((d) => ctx.isStdlibFile(d.getSourceFile()))
    ) {
      const t0 = widened.getAliasTypeArguments()?.[0];
      const valueT = t0 === undefined ? null : mapType(t0, ctx);
      if (valueT === null || valueT.kind === "void") {
        return {
          kind: "record",
          shapeId: ctx.shapes.intern([{ name: "status", type: STRING }], false, undefined, ["status"]),
        };
      }
    }
  }

  if (flags & ts.TypeFlags.Number) return F64;
  if (flags & ts.TypeFlags.String) return STRING;
  if (flags & ts.TypeFlags.Boolean || flags & ts.TypeFlags.BooleanLiteral) return BOOL;
  // The lib's BOXED wrapper interfaces used as TYPES (`const n: Number =
  // 5`): every value such a slot can hold IS the primitive — `new
  // Number(...)` construction is fenced, so no box object ever exists —
  // and the interface members are exactly the primitive's lowered surface.
  // Provenance-gated: a user's own `interface Number` maps as a record.
  {
    const boxSym = widened.getSymbol();
    if (
      boxSym &&
      (boxSym.name === "Number" || boxSym.name === "String" || boxSym.name === "Boolean") &&
      checker.declarationsOf(boxSym).some((d) => ctx.isStdlibFile(d.getSourceFile()))
    ) {
      return boxSym.name === "Number" ? F64 : boxSym.name === "String" ? STRING : BOOL;
    }
  }
  // The lib's PRIMITIVE-CONSTRUCTOR interfaces as TYPES (`typeof String`,
  // a `type: StringConstructor` record field — the CLI option-table
  // idiom): the VALUE is the interned coercion closure (lowering/exprs/dispatch.ts mints
  // one per program), so the type maps to that closure's one concrete
  // signature — the string-coercion form `(value: string) => primitive`.
  // String(s) is identity on strings, Number(s) the ECMA StringToNumber,
  // Boolean(s) emptiness — the parsed-token shape every stored-constructor
  // call feeds. Calls passing other argument types fence at their site
  // (the func param coercion), exactly like any other typed closure slot.
  // Provenance-gated like the boxed wrappers above: a user's own
  // `interface StringConstructor` maps as a record.
  {
    const ctorSym = widened.getSymbol();
    if (
      ctorSym &&
      (ctorSym.name === "StringConstructor" ||
        ctorSym.name === "NumberConstructor" ||
        ctorSym.name === "BooleanConstructor") &&
      checker.declarationsOf(ctorSym).some((d) => ctx.isStdlibFile(d.getSourceFile()))
    ) {
      return funcOf(
        [STRING],
        ctorSym.name === "StringConstructor" ? STRING : ctorSym.name === "NumberConstructor" ? F64 : BOOL,
      );
    }
  }
  // `symbol` and `unique symbol` (the type of `const k = Symbol(...)` —
  // getBaseTypeOfLiteralType widens unique symbols, but check both flags)
  // map to the symbol identity kind.
  if (flags & (ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol)) return SYMBOL_T;
  // `bigint` (literal types widen in mapTypeInner): the arbitrary-precision integer
  // kind, on the WasmGC lanes (the legacy emitters refuse it by name).
  if (flags & ts.TypeFlags.BigInt) return BIGINT_T;
  // STANDALONE undefined (and void) map to VOID: return-type mapping flows
  // through here, and `(): void | undefined` functions must stay void.
  // Inside a union, undefined becomes the undefinedT unit ARM instead (see
  // mapUnionType). VALUE positions that today receive VOID
  // (record fields, tuple/array elements, variable slots) substitute the
  // unit-only union themselves (isUnitOnlyTsType + unitOnlyUnion) — the
  // position knows it wants a value; this mapping cannot.
  if (flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return VOID;
  // Standalone `null` (a `const x = null` binding, a `{ value: null }`
  // field, a `(): null` return): the unit-only union — the value is always
  // THE interned null instance, comparisons are tag tests, JSON serializes
  // null. Inside a union, null keeps becoming the nullT ARM (the union
  // branch, mapUnionType, never recurses here for null parts).
  if (flags & ts.TypeFlags.Null) return unitOnlyUnion(unions);
  // `never` VALUES are uninhabited — the checker only types dead reads
  // this way (`for (const v of [])`'s loop var, the empty literal's
  // `never[]` element) — so any representation is unobservable; f64 is the
  // cheapest slot. Return positions never reach here (declaredReturnType
  // and the signature branches map never returns to VOID first), and
  // construction sites cannot exist (nothing has type never to feed them).
  if (flags & ts.TypeFlags.Never) return ctx.neverIsAny === true ? JSVAL : F64;
  // `unknown` is a VALUE with a runtime representation (the dyn JSON dyn —
  // JSON.parse results and unknown-typed locals/params/returns).
  if (flags & ts.TypeFlags.Unknown) return ctx.sharedDynamic === true ? JSVAL : DYN;
  // `object` (the NonPrimitive intrinsic) is a TOP type over non-primitive
  // values — tsc admits every record, array, function, or class instance
  // into an `object` slot, so no exact record shape can hold it. It lowers
  // like `unknown` (the dyn): assignments convert at the site (sources
  // outside the checked-dynamic tree fence there, same as unknown), reads narrow back out
  // through the same checked casts. Member accesses tsc allows on `object`
  // (the Object.prototype surface) fence at their use sites.
  if (flags & ts.TypeFlags.NonPrimitive) return ctx.sharedDynamic === true ? JSVAL : DYN;
  // `any` is the island handle type under --dynamic (the type-hole becomes
  // dynamically-executed code); without the flag it stays unmapped and the
  // per-site diagnostic tells the user about --dynamic and the static
  // alternative (`unknown` + a checked cast).
  if (flags & ts.TypeFlags.Any) return ctx.dynamic ? JSVAL : null;
  // Enum types and enum member literal types: an enum VALUE at runtime IS
  // its underlying primitive (tsc's own emit stores plain numbers/strings
  // on the enum object; const enums inline them), so the enum type maps to
  // number/string — comparisons, switch dispatch, arithmetic, and template
  // formatting all take their ordinary primitive lowerings. A member
  // literal type (`E.A` in type position) widens to the whole enum first
  // (getBaseTypeOfLiteralType), so both spellings land here. Heterogeneous
  // enums map to the number|string union (each member READ produces one
  // exact arm; the slot re-tags like any literal-into-union assignment).
  // A union MIXING enum literals with non-enum arms (`E | undefined`)
  // falls through to the general union branch (mapUnionType), whose per-part
  // recursion re-enters here with the pure enum parts.
  // ArrayBufferLike (ArrayBuffer | SharedArrayBuffer, a view's default
  // buffer type — Buffer's `.buffer`): the ArrayBuffer value. No
  // SharedArrayBuffer value ever exists here (the Atomics idiom erases it
  // into its view), so every runtime value of the union is an ArrayBuffer.
  if (ctx.sharedDynamic === true && widened.isUnionType()) {
    const bufferPart = (p: ts.Type): string | null => {
      const sym = p.getSymbol();
      if (sym?.name !== "ArrayBuffer" && sym?.name !== "SharedArrayBuffer") return null;
      return checker.declarationsOf(sym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile())) ? sym.name : null;
    };
    const names = widened.getTypes().map(bufferPart);
    if (names.length > 0 && names.every((n) => n !== null) && names.includes("ArrayBuffer")) return ARRAYBUFFER_T;
  }
  if (flags & ts.TypeFlags.EnumLike) {
    const parts = widened.isUnionType() ? widened.getTypes() : [widened];
    if (parts.every((p) => p.flags & ts.TypeFlags.EnumLike)) {
      let hasNum = false;
      let hasStr = false;
      for (const p of parts) {
        if (p.flags & ts.TypeFlags.StringLiteral) hasStr = true;
        // NumberLiteral members, and the non-literal `Enum` flavor (an
        // enum with computed members is a NUMERIC enum type — string
        // members would make it a literal enum by definition).
        else hasNum = true;
      }
      if (hasNum && hasStr) {
        const arms = [F64, STRING];
        arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
        return { kind: "union", unionId: unions.intern(arms) };
      }
      return hasStr ? STRING : F64;
    }
  }
  return undefined;
}
