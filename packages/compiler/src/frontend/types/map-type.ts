/* mapType: a checker type → its IR type. The entry, its depth and step
 * budgets and memo state, the main dispatch (mapTypeInner), and the
 * record-mapping driver with its recursive-group walk: every function
 * that assigns the module-level counters and flags declared here. */
import { foreignDtsDecl } from "./program-dts.js";
import {
  declaredClassOverDynamic,
  declaredInterfaceOverDynamic,
  declaredPickOverDynamic,
} from "../declared-dynamic.js";
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  ARRAYBUFFER_T,
  arrayOf,
  BIGINT_T,
  BOOL,
  bytesOf,
  CHILD_T,
  DYN,
  F64,
  funcOf,
  isSupportedMapKey,
  isSupportedMapValue,
  isSupportedSetElem,
  isUnitType,
  JSVAL,
  mapOf,
  NULL_T,
  PROCSTREAM_T,
  RUNTIME_EMITTER_CLASS,
  RUNTIME_ERROR_CLASSES,
  RUNTIME_STREAM_CLASSES,
  setOf,
  STRING,
  SYMBOL_T,
  typeKey,
  UNDEFINED_T,
  VOID,
} from "../../ir/nodes.js";
import { isJsSourceFile, isNodeTypesPath } from "../program.js";
import { stubDeclaredModuleOfType } from "../stub-types.js";
import { dynSubsumableUnionArm, isStdlibBufferPart } from "./blockers.js";
import { genChannels, genResultRecord } from "./generators.js";
import {
  isUninhabitedRecordArm,
  mapNarrowedTypeParam,
  mapBoundIndexedAccess,
  mapGenericAwaitedAlias,
  mapGenericIndexedAccess,
  mapGenericUtilityAlias,
  mapHybridCallableIntersection,
} from "./generic-forms.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { slotOfMember } from "./node-options.js";
import {
  ISLAND_AMBIENT_TYPES,
  isDeclaredInAmbientModule,
  isDeclaredInAmbientNamespace,
  declaredDynamicSymbol,
  classExprNeverRegisters,
} from "./provenance.js";
import {
  GroupSignal,
  groupFallback,
  hookDepth,
  frameHookDepth,
  groupPending,
  groupEligible,
  isInterfaceRecord,
  declOrderKey,
  strongComponentOf,
  DISCOVER_NODE_CAP,
  DISCOVER_STEP_CAP,
  DiscoverAbort,
} from "./record-groups.js";
import { type RecordShapeParts, mapRecordTypeWalk, mapRecordTypeInner } from "./record-type.js";
import { soleClassInterfaceType } from "./sole-class.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";
import { bodyReadsArgumentsLocal, unitOnlyUnion, isUnitOnlyTsType, withUndefinedArm } from "./type-queries.js";

/** SELF-REFERENTIAL types recurse through mapType with no structural floor:
 * `function somefn() { return somefn; }` maps the return type by mapping the
 * function's own type again (the 15-stack-overflow-self-return signature),
 * and `new.target` in a class-field function expression builds the same
 * loop through the containing class. Legitimate types bottom out fast —
 * anything this deep is cyclic (or pathological), and unmappable (null) is
 * the honest answer: every call site already owns a fence or checked-dyn
 * fallback for it. */
const MAP_TYPE_MAX_DEPTH = 64;

let mapTypeDepth = 0;

/** Bumped whenever mapType resolves a type through CONTEXT-SENSITIVE hooks
 * (a generic body's type parameter, a mixin instantiation) — mappings that
 * make the same ts.Type answer differently across instantiation contexts.
 * The recursive-shape machinery keys shape identity by checker type, which
 * is sound only for context-FREE mappings: a recursive frame that observes
 * a bump between entry and exit stays fenced (recursive generic-open types
 * stay fenced instead of interning a per-context-wrong shape). */
export let contextResolutions = 0;

/* ── the mapping step budget (rea step 11) ───────────────────────────────
 * MAP_TYPE_MAX_DEPTH bounds a mapping's depth, not its breadth: record
 * types cut a cycle only at a type ON the walk's stack (mapRecordType's
 * inProgress), so a large strongly-connected type graph — an AST's node
 * interfaces, each reaching the node union again through its fields
 * (Babel's ~250, rea's `Set<Node>`) — re-expands once per path, and the
 * paths are exponential: the compile ran for hours. One top-level mapping
 * request may take MAP_TYPE_STEP_BUDGET mapType steps; past it the request
 * throws MapTypeBudgetError (the lowerer turns it into a named SC1090 at
 * the site), and the type is remembered so every later request for it
 * refuses at once. Every mapping that finishes under the budget is
 * untouched. */
export const MAP_TYPE_STEP_BUDGET = 200_000;

let mapTypeSteps = 0;

/** Bumped at every back-reference to a record type ON the walk's stack
 * (mapRecordType's recursive knot) and at every MAP_TYPE_MAX_DEPTH cut:
 * a record mapping during which neither moved answers the same wherever
 * it is asked (see mapRecordMemo). */
let mapRecordBackRefs = 0;

let mapTypeDepthCuts = 0;

/** Within ONE top-level request: completed record mappings whose walk was
 * stack-, depth- and context-insensitive (no back-reference to an
 * in-progress type, no depth cut, no contextResolutions bump) — remapping
 * such a type walks the same members to the same answer, so a finite
 * shared sub-type (a DAG: a binary tree of interfaces 17 deep, a 10-way
 * fan 5 deep) maps once per request instead of once per path. Recursive
 * knots keep their own registry (recursiveShapeFor). */
const mapRecordMemo = new Map<ts.Type, { ctx: TypeMapperCtx; answer: IrType | null }>();

let mapTypeBudgetTripped = false;

/** The record types the walk is inside, outermost first (the path the
 * refusal names). */
export const mapRecordStack: ts.Type[] = [];

/** Top-level types whose mapping exceeded the budget → the path named. */
const mapTypeExhausted = new WeakMap<ts.Type, string>();

/** The record types a budget-exceeding walk was inside when it tripped →
 * the path named. A later mapping entering one refuses at once: the type
 * graph that re-expands is the same one (an AST's node interfaces reach
 * each other within a few steps), and a program in which one site refused
 * already fails its build — every other site naming it costs nothing. */
const mapRecordExhausted = new WeakMap<ts.Type, string>();

/** A mapping request exceeded MAP_TYPE_STEP_BUDGET; `path` names the
 * record types it was inside when it did. */
export class MapTypeBudgetError extends Error {
  constructor(readonly path: string) {
    super(`type mapping exceeded ${MAP_TYPE_STEP_BUDGET} steps (${path})`);
  }
}

function describeRecordStack(ctx: TypeMapperCtx): string {
  const names: string[] = [];
  for (const t of mapRecordStack) {
    const sym = t.getSymbol();
    const name = sym === undefined ? "{…}" : sym.name === "__type" || sym.name === "__object" ? "{…}" : sym.name;
    if (names[names.length - 1] !== name) names.push(name);
  }
  void ctx;
  const shown = names.length > 12 ? [...names.slice(0, 6), "…", ...names.slice(-5)] : names;
  return shown.length === 0 ? "no record type" : shown.join(" > ");
}

export function mapType(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  if (mapTypeDepth === 0) {
    const known = mapTypeExhausted.get(type);
    if (known !== undefined) throw new MapTypeBudgetError(known);
    mapTypeSteps = 0;
    mapRecordMemo.clear();
    recursiveGroupsOn = process.env.TSINTER_RECURSIVE_GROUPS !== "off";
    mapTypeBudgetTripped = false;
    mapRecordStack.length = 0;
    let answer: IrType | null;
    try {
      answer = mapTypeStep(type, ctx);
    } catch (e) {
      if (e instanceof MapTypeBudgetError) mapTypeExhausted.set(type, e.path);
      throw e;
    }
    // A budget error something below swallowed still refuses by name: the
    // answer it left behind is a truncated walk's.
    if (mapTypeBudgetTripped) {
      const path = "the mapping was cut short";
      mapTypeExhausted.set(type, path);
      throw new MapTypeBudgetError(path);
    }
    return answer;
  }
  return mapTypeStep(type, ctx);
}

function mapTypeStep(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  if (discoverState !== null) {
    if (++discoverState.steps > DISCOVER_STEP_CAP) throw new DiscoverAbort();
  } else if (++mapTypeSteps > MAP_TYPE_STEP_BUDGET) {
    const first = !mapTypeBudgetTripped;
    mapTypeBudgetTripped = true;
    if (!first) throw new MapTypeBudgetError("the mapping was cut short");
    const path = describeRecordStack(ctx);
    for (const t of mapRecordStack) if (!mapRecordExhausted.has(t)) mapRecordExhausted.set(t, path);
    throw new MapTypeBudgetError(path);
  }
  if (mapTypeDepth >= MAP_TYPE_MAX_DEPTH) {
    // A cycle longer than the depth allowance never re-reaches a type on
    // the stack (the back-reference trigger cannot fire): the cut starts
    // the group of the innermost interface on the stack instead.
    if (recursiveGroupsOn && discoverState === null) {
      for (let i = mapRecordStack.length - 1; i >= 0; i--) {
        const t = mapRecordStack[i]!;
        if (!ctx.shapes.inProgress.has(t) || frameHookDepth.get(t) !== hookDepth) continue;
        if (groupEligible(ctx, t)) throw new GroupSignal(t);
      }
    }
    mapTypeDepthCuts++;
    return null;
  }
  mapTypeDepth++;
  try {
    // Units U3 + U4: an ES5 function's own type and its instances (and a
    // dynamically derived class) are dynamic values.
    if (ctx.es5DynSymbol !== undefined) {
      const sym = type.getSymbol();
      if (sym !== undefined && ctx.es5DynSymbol(sym)) return ctx.sharedDynamic === true ? JSVAL : DYN;
    }
    return mapTypeInner(type, ctx);
  } finally {
    mapTypeDepth--;
  }
}

function mapTypeInner(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { checker, unions, classNamer, resolveTypeParam } = ctx;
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
      contextResolutions++;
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
      contextResolutions++;
      return viaNarrowedParam;
    }
    // `Awaited<T>` over a bound type parameter (an async generic body's
    // `await fn()` result): a CONDITIONAL type the checker keeps symbolic
    // inside the body — the object-gated utility-alias hook below never
    // sees it, so it resolves here, before the flag dispatch.
    const viaAwaited = mapGenericAwaitedAlias(type, ctx);
    if (viaAwaited !== null) {
      contextResolutions++;
      return viaAwaited;
    }
    // `T[K]` over a bound parameter: like Awaited, a form the checker
    // keeps symbolic inside the body. Two resolvers, tried in order: the
    // structural read against the record binding, then the bound-checker
    // route for a K naming one concrete key (mapBoundIndexedAccess).
    const viaIndexed = mapGenericIndexedAccess(type, ctx) ?? mapBoundIndexedAccess(type, ctx) ?? mapGenericIndexedAccess(type, ctx, true);
    if (viaIndexed !== null) {
      contextResolutions++;
      return viaIndexed;
    }
  }
  const widened = checker.getBaseTypeOfLiteralType(type);
  const flags = widened.flags;
  // An uninhabited record on its own (S135): what TypeScript narrows a
  // `Result<never, E>` to in a branch that never runs (`if (r.ok)`). Its
  // union dropped the arm, so there is no representation to read through:
  // a use refuses by name instead of reading a record of the other arm.
  if (flags & ts.TypeFlags.Object && isUninhabitedRecordArm(widened, checker)) return null;
  // PromiseSettledResult<T> whose T has no record-field representation
  // (void, an unresolved parameter — the manual pMap shape): BOTH arms
  // take the honest subset { status } (SEMANTICS.md 46), so the union
  // stays the one record it always was (the full two-record mapping below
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
  // `bigint` (literal types widen above): the arbitrary-precision integer
  // kind, on the WasmGC lanes (the legacy emitters refuse it by name).
  if (flags & ts.TypeFlags.BigInt) return BIGINT_T;
  // STANDALONE undefined (and void) map to VOID: return-type mapping flows
  // through here, and `(): void | undefined` functions must stay void.
  // Inside a union, undefined becomes the undefinedT unit ARM instead (see
  // the union branch below). VALUE positions that today receive VOID
  // (record fields, tuple/array elements, variable slots) substitute the
  // unit-only union themselves (isUnitOnlyTsType + unitOnlyUnion) — the
  // position knows it wants a value; this mapping cannot.
  if (flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) return VOID;
  // Standalone `null` (a `const x = null` binding, a `{ value: null }`
  // field, a `(): null` return): the unit-only union — the value is always
  // THE interned null instance, comparisons are tag tests, JSON serializes
  // null. Inside a union, null keeps becoming the nullT ARM (the union
  // branch below never recurses here for null parts).
  if (flags & ts.TypeFlags.Null) return unitOnlyUnion(unions);
  // `never` VALUES are uninhabited — the checker only types dead reads
  // this way (`for (const v of [])`'s loop var, the empty literal's
  // `never[]` element) — so any representation is unobservable; f64 is the
  // cheapest slot. Return positions never reach here (declaredReturnType
  // and the signature branches map never returns to VOID first), and
  // construction sites cannot exist (nothing has type never to feed them).
  if (flags & ts.TypeFlags.Never) return F64;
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
  // falls through to the general union branch below, whose per-part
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
  // Types DECLARED by a shipped .d.ts — an npm package's, or a LOCAL
  // declaration file describing sibling JS the program loads dynamically
  // (an Emscripten factory's .d.mts): the .d.ts is trusted as the type
  // surface, but the values behind it live in the embedded engine — under
  // --dynamic they are island handles (jsval), and every operation on them
  // rides the engine ops with validated exits at typed boundaries.
  // Primitives/arrays/etc. REACHED THROUGH such types keep their
  // structural mapping (they were handled above or recurse normally); this
  // rule fires only when the type's own identity is declaration-file-
  // declared — interfaces, classes, type literals, and aliases from the
  // .d.ts. The standard library's declaration files are carved out (their
  // surfaces have static lowerings), and so is a declaration file the
  // program owns (no JS beside it, not a package's: program-dts.ts), whose
  // values the program makes in TypeScript. Without --dynamic it stays
  // unmapped; badType reports the per-package requires-dynamic diagnostic
  // for node_modules types and the generic story otherwise.
  const npmSym = widened.getAliasSymbol() ?? widened.getSymbol();
  const npmDecls = npmSym ? checker.declarationsOf(npmSym) : undefined;
  if (
    npmDecls &&
    npmDecls.length > 0 &&
    npmDecls.every((d) => {
      const sf = d.getSourceFile();
      // (SEMANTICS.md S133: a compiled package's declared surface is the
      // program's vocabulary, mapped like the program's own types.)
      return !ctx.isStdlibFile(sf) && foreignDtsDecl(d, ctx.isStdlibFile);
    })
  ) {
    return (ctx.engine ?? ctx.dynamic) ? JSVAL : null;
  }
  // NOTE on module NAMESPACE types (`typeof import("./x.mjs")` — what a
  // dynamic import resolves to): non-stdlib ones fall under the rule
  // above (their declarations are the .d.ts SourceFiles themselves).
  // Stdlib `declare module` namespaces ("fs", "path") deliberately stay
  // unmapped: their members have STATIC lowerings keyed off import
  // bindings (builtinImportOf), and a handle mapping would reroute
  // `import * as path` member calls into the engine — dynamic imports of
  // builtins get their handles from the import lowering's IR type
  // instead.
  // T[]: monomorphic arrays, recursively (number[][] works). An element type
  // that doesn't map (never from a context-free `[]`) makes the whole array
  // unsupported — null propagates. Record/object/union elements ride the
  // runtime's REF element kind (per-array RC entry points, the map-value
  // technique), and PROMISE elements ride it too (Promise<T>[] is
  // Promise.all's food: promises are refcounted, cycle-headered values
  // with `_v` adapters like any other ref element — they just never
  // JSON-serialize or cross the island boundary, which the safety
  // predicates already refuse). FUNCTION elements ride REF too (closure
  // `_v` adapters + scr_closure_trace_v — closures are cycle-headered):
  // `f === f` identity through indexOf/includes is sound because a
  // function VALUE is one ScrClosure for its whole life — top-level
  // declarations intern one immortal closure, and inner closures are
  // allocated once at their definition's evaluation and flow by
  // reference, exactly JS's function identity. map/set/regex/url/dyn and
  // the other opaque handles stay unsupported.
  if (checker.isArrayType(widened)) {
    const elemTs = checker.getTypeArguments(widened as ts.TypeReference)[0];
    if (!elemTs) return null;
    let elem = mapType(elemTs, ctx);
    // `undefined[]` (sparse literals — `[,]` — and explicit annotations):
    // the element rides the unit-only union like a record field would; the
    // VOID mapping is a return-position artifact, not a value.
    if (elem?.kind === "void" && isUnitOnlyTsType(elemTs)) elem = unitOnlyUnion(unions);
    // A jsval element ABSORBS the array: `any[]` (and every array whose
    // element is an island value — `GeneratedFile[]`, `ModelMessage[]`,
    // `any[][]`) IS the island array, one engine value, every operation on
    // it an engine op. Unit H (board #259, Joe's ruling D2) retired the old
    // literal-`any[]` carve-out — a static array of handles — because that
    // representation made every crossing between `any[]` and `any` a COPY
    // (a push through one side was lost, `===` was false) on every lane;
    // with no second representation there is nothing to copy
    // (SEMANTICS.md S014's unit-H amendment).
    if (elem?.kind === "jsval") return JSVAL;
    // RegExp elements ride REF (scr_regex_retain_v/release_v, no trace —
    // a regex holds only its bytecode and source): the derived-pattern
    // idiom `[bases].map(ps => new RegExp(...))` builds real regex
    // arrays, elements flow into the regex intrinsics unchanged, and
    // indexOf/includes/=== are the REF kind's pointer identity — exactly
    // JS object identity for RegExp values.
    if (
      !elem ||
      elem.kind === "void" ||
      elem.kind === "map" ||
      elem.kind === "set" ||
      elem.kind === "url" ||
      elem.kind === "searchParams" ||
      elem.kind === "stats" ||
      elem.kind === "spawnRes" ||
      elem.kind === "netSocket" ||
      elem.kind === "dgramSocket" ||
      elem.kind === "testCtx" ||
      elem.kind === "httpReq" ||
      elem.kind === "httpRes" ||
      elem.kind === "httpClientReq" ||
      elem.kind === "secureCtx" ||
      elem.kind === "fsWatcher" || elem.kind === "fileHandle" ||
      elem.kind === "childStream" ||
      elem.kind === "procStream" ||
      elem.kind === "generator"
    ) {
      return null; // ScrArr has no closure/map/regex/url element kinds yet
    }
    // A dyn ELEMENT makes the WHOLE array the checked-dynamic value:
    // `unknown[]`, `object[]`, and the collapsed `(string | object)[]`
    // (the plugins-slot shape) — the checked-dynamic tree has real arrays, so length/
    // index/push/iteration ride the keyed-dyn paths, while a dyn-element
    // STATIC array has no backend representation (ScrArr has no dyn
    // element kind). This is dynFallbackType's JS stance promoted into
    // the mapping itself; construction sites build dynArrLit (the checked-dynamic tree
    // array literal) and typed sources convert per element at the slot.
    if (elem.kind === "dyn") return DYN;
    // ChildProcess[] (the running-apps list) and Server[] (the [...set]
    // drain of the auxiliary-server registries): handles are ordinary
    // refcounted REF elements (their `_v` adapters, no trace — both drop
    // their closures at their terminal event).
    return arrayOf(elem);
  }
  // Tuples: `[string, string]` maps to an interned RECORD shape flagged
  // `tuple`, with one field per position named by its index ("0", "1", ...)
  // — fixed shape, literal-index access, length = the arity constant
  // (SEMANTICS.md). The flag keeps tuple shapes distinct from numeric-keyed
  // object records (JSON must serialize a tuple as an ARRAY) and is why
  // interning happens through the tuple-aware path. Optional/rest elements
  // have no fixed shape and stay unmapped; element types follow record-field
  // rules (no void/dyn).
  if (checker.isTupleType(widened)) {
    const ref = widened as ts.TupleTypeReference;
    // elementFlags live on the tuple SHAPE: a direct tuple type carries
    // them itself; a REFERENCE to one (isTupleType still answers true —
    // the facade's 5.9.3 contract) reads them off its target.
    const tupleShape = (ref.elementFlags as ts.ElementFlags[] | undefined) !== undefined
      ? ref
      : (ref.getTarget() as ts.TupleType | undefined);
    // The empty tuple `[]` — a declared annotation, or the facade edge
    // where isTupleType answers true with NO element flags on the shape or
    // its target (the empty-array arm of `''.match(/x/) || []`; the
    // declared `[]` reads the same way, 0 type arguments and no flags). A
    // zero-field tuple SHAPE would violate the IR's tuple invariant
    // (positional fields "0".."n-1", n >= 1), but the type needs no shape
    // at all — its only inhabitant is the empty array. It rides the ARRAY
    // representation over the unit-only element (the `undefined[]` rule):
    // length reads the runtime 0 and no element is ever written (push
    // takes `never`; indexed reads are out of range for tsc). Element-
    // FACING surfaces (JSON.stringify, spread, for-of) keep their
    // unit-element fences: no element exists, but the type-directed checks
    // see the unit arm.
    const args = checker.getTypeArguments(ref);
    if (args.length === 0) return arrayOf(unitOnlyUnion(unions));
    if (tupleShape?.elementFlags === undefined) return null;
    // Optional/rest elements (`[string?, number?]`, `[string, ...number[]]`)
    // have no fixed shape — the ARITY is a runtime fact. Under --dynamic
    // the value lives in the engine, a real JS array carrying its true
    // length (reads, destructuring, JSON, .length all exact); static
    // builds stay unmapped and badType tells the dynamic-tier story.
    if (tupleShape.elementFlags.some((f) => !(f & ts.ElementFlags.Required))) {
      return ctx.dynamic ? JSVAL : null;
    }
    const fields: { name: string; type: IrType }[] = [];
    for (let i = 0; i < args.length; i++) {
      let et = slotOfMember(args[i]!, mapType(args[i]!, ctx), ctx);
      // A unit-only element (`[number, undefined]`) rides the unit-only
      // union, the record-field rule.
      if (et?.kind === "void" && isUnitOnlyTsType(args[i]!)) et = unitOnlyUnion(unions);
      // dyn ELEMENTS map now — `[string, unknown]`, the Object.entries
      // tuple over an `unknown`-valued index signature (the pricing-table
      // normalizer shape): the slot has the overflow map's RC/JSON/dyn
      // plumbing, values arrive dyn or convert via dynFrom.
      if (!et || et.kind === "void") return null;
      // A jsval MEMBER absorbs the tuple (bare jsval fields have no shape
      // slot — the record-field rule), exactly like record fields below.
      if (et.kind === "jsval") return JSVAL;
      fields.push({ name: String(i), type: et });
    }
    fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { kind: "record", shapeId: ctx.shapes.intern(fields, true) };
  }
  // The "any string, with these suggestions" idiom (`"a" | "b" | (string &
  // {})`, paperclip's AgentAdapterType): `string & {}` (likewise
  // `number & {}`) holds exactly the primitive's values — the empty object
  // type only stops the checker from collapsing the literal arms — so it
  // is the primitive.
  if (widened.isIntersectionType()) {
    const parts = widened.getTypes();
    if (parts.length === 2) {
      const prim = parts.find((p) => (p.flags & (ts.TypeFlags.String | ts.TypeFlags.Number)) !== 0);
      const rest = parts.find((p) => p !== prim);
      if (
        prim !== undefined && rest !== undefined &&
        (rest.flags & ts.TypeFlags.Object) !== 0 &&
        checker.getPropertiesOfType(rest).length === 0 &&
        checker.getCallSignatures(rest).length === 0 &&
        checker.getConstructSignatures(rest).length === 0 &&
        checker.getIndexInfosOfType(rest).length === 0
      ) {
        return (prim.flags & ts.TypeFlags.String) !== 0 ? STRING : F64;
      }
    }
  }
  // Class instances: the type's symbol is a class declared in the user's
  // file. The class NAME as a value has the *constructor* type — same
  // REFINED handle intersections — @types/node's idioms: `ServerResponse<
  // IncomingMessage> & { req: IncomingMessage }` (RequestListener's
  // inferred res param — every unannotated http.createServer handler) and
  // the cast shape `Socket & { encrypted?: boolean }`. The VALUE is the
  // handle; the refinement's extra members are type-level decoration whose
  // uses fence per site (they are not stdlib members). Exactly one
  // constituent must map to an opaque builtin-handle kind; every other
  // part must be a plain object refinement — no call/construct signatures,
  // no class identity of its own.
  if (widened.isIntersectionType()) {
    const HANDLE_KINDS = new Set([
      "netServer", "netSocket", "httpReq", "httpRes", "httpClientReq", "dgramSocket",
      // process.stdout's own type IS the refined intersection
      // `WriteStream & { fd: 1 }` — the scalar stream kind rides the same
      // refinement rule.
      "procStream",
    ]);
    let handle: IrType | null = null;
    let refined = true;
    // S133 (l): a declared class over a dynamic implementation refined by
    // plain members (drizzle's `PgTableWithColumns<T> = PgTable<T> & { [K
    // in keyof T['columns']]: … }`, Object.assign'd in its JavaScript) is
    // the implementation's dynamic value; the refinement's members read
    // dynamically.
    let dynPart = false;
    for (const part of widened.getTypes()) {
      // (Classes only: a declared INTERFACE refined by members keeps the
      // record mapping S133's declared-values amendment gives picocolors'
      // `Colors & { createColors }`.)
      if (ctx.sharedDynamic === true && declaredClassOverDynamic(part, ctx)) {
        dynPart = true;
        continue;
      }
      const mapped = mapType(part, ctx);
      if (mapped && HANDLE_KINDS.has(mapped.kind)) {
        if (handle !== null && handle.kind !== mapped.kind) {
          refined = false;
          break;
        }
        handle = mapped;
        continue;
      }
      const partSym = part.getSymbol();
      if (
        (part.flags & ts.TypeFlags.Object) === 0 ||
        checker.getCallSignatures(part).length > 0 ||
        checker.getConstructSignatures(part).length > 0 ||
        (partSym !== undefined && (partSym.flags & ts.SymbolFlags.Class) !== 0)
      ) {
        refined = false;
        break;
      }
    }
    if (refined && handle !== null) return handle;
    if (refined && dynPart && handle === null) return JSVAL;
    // MIXIN instance intersections (`Tagged.C & Derived` — values built
    // through a mixin result): the chain structure names the unique
    // pinned instantiation; ambiguity stays unmapped (the hook's rules).
    {
      const viaMixin = ctx.mixinIntersectionInstance?.(widened);
      if (viaMixin) {
        contextResolutions++;
        return viaMixin;
      }
    }
  }
  // symbol, but with construct signatures — that is the STATIC side, and
  // it maps to classval below.
  // Declared-dynamic types (docs/design/vue-object-model.md (A), Joe's
  // 2026-11-15 ruling): a body-less `declare class` written in the
  // program's own sources, and a program-declared callable interface with
  // members (a plain function given properties: Vue's GlobalAPI), describe
  // a value only the dynamic world holds -- the instance type, the class's
  // `typeof`, and the interface map to the dynamic value.
  {
    const ds = widened.getSymbol();
    if (ds !== undefined && declaredDynamicSymbol(ds, widened, checker, ctx)) return ctx.sharedDynamic === true ? JSVAL : DYN;
  }
  if (declaredClassOverDynamic(widened, ctx)) return JSVAL;
  const widenedSym = widened.getSymbol();
  const classDecl = widenedSym ? checker.valueDeclarationOf(widenedSym) : undefined;
  if (
    classDecl &&
    (ts.isClassDeclaration(classDecl) || ts.isClassExpression(classDecl)) &&
    // Nameless class DECLARATIONS are legal only as `export default class
    // {}` — classNamer spells them "%anon" (unique per file), the same
    // name their collection registered.
    !classDecl.getSourceFile().isDeclarationFile &&
    checker.getConstructSignatures(widened).length === 0
  ) {
    // Declared OUTSIDE the lowered program (reached through the type world
    // alone — jsdoc `typeof import()` over a never-required module): the
    // class will never register, so the instance type is unmappable, not
    // an object type naming a struct that cannot exist.
    if (!ctx.isProgramFile(classDecl.getSourceFile())) return null;
    // The class inside a MIXIN function: per-call-site instantiations
    // share this one node — the CURRENT instantiation (collecting or
    // lowering) is the answer; outside any mixin context the node's type
    // stays unmapped (nothing names a call site).
    {
      const viaMixin = ctx.mixinClassInstance?.(classDecl);
      if (viaMixin) {
        contextResolutions++;
        return viaMixin;
      }
    }
    // A class expression inside a function/static block never registers
    // (a distinct class per evaluation): unmappable for the same reason.
    if (classExprNeverRegisters(classDecl)) return null;
    // A GENERIC class's instance type (`Box<number>`) maps to the concrete
    // INSTANTIATION's class (`Box%0`), registered on demand — the Lowerer
    // hook owns the instance table (monomorphization by flow).
    if (classDecl.typeParameters) {
      return ctx.genericClassInstance ? ctx.genericClassInstance(classDecl, widened) : null;
    }
    return { kind: "object", className: classNamer(classDecl) };
  }
  // The class STATIC side (`typeof C` — the class name as a value): the
  // same symbol WITH its construct signatures. Program classes only; lib
  // and package statics keep their fences.
  if (
    classDecl &&
    (ts.isClassDeclaration(classDecl) || ts.isClassExpression(classDecl)) &&
    !classDecl.getSourceFile().isDeclarationFile &&
    checker.getConstructSignatures(widened).length > 0
  ) {
    if (!ctx.isProgramFile(classDecl.getSourceFile())) return null;
    // The MIXIN class node's static side (`typeof C` inside the mixin):
    // the current instantiation's classval, like the instance type above.
    {
      const viaMixin = ctx.mixinClassInstance?.(classDecl);
      if (viaMixin?.kind === "object") {
        contextResolutions++;
        return { kind: "classval", className: viaMixin.className };
      }
    }
    if (classExprNeverRegisters(classDecl)) return null;
    // A GENERIC class's static side: only an INSTANTIATED one maps — an
    // instantiation expression's type (`Box<number>` as a value) carries a
    // construct signature returning the concrete instance, which maps to
    // the instantiation's classval. Uninstantiated `typeof Box` keeps the
    // type parameter in the construct signature's return — unmapped (the
    // family has no thunk and no single constructor ABI).
    if (classDecl.typeParameters) {
      const ctorSigs = checker.getConstructSignatures(widened);
      if (ctorSigs.length !== 1) return null;
      const inst = mapType(checker.getReturnTypeOfSignature(ctorSigs[0]!), ctx);
      return inst?.kind === "object" ? { kind: "classval", className: inst.className } : null;
    }
    return { kind: "classval", className: classNamer(classDecl) };
  }
  // Constructor-signature TYPES (`new (…) => T`, an interface with one
  // construct signature): slots typed as constructables hold class
  // values whose instance type is T — classval of T's class. The spelled
  // signature is not part of the IR type: every value legally in the slot
  // shares the class's own completed constructor ABI (the upcast rule),
  // which is what newValue completes against. Only single-signature
  // constructables over PROGRAM class instances map; overload sets and
  // lib/package constructables stay unmapped (their fences name them).
  {
    const ctorSigs = checker.getConstructSignatures(widened);
    if (ctorSigs.length === 1 && checker.getCallSignatures(widened).length === 0) {
      const inst = mapType(checker.getReturnTypeOfSignature(ctorSigs[0]!), ctx);
      if (
        inst?.kind === "object" &&
        !RUNTIME_ERROR_CLASSES.has(inst.className) &&
        inst.className !== RUNTIME_EMITTER_CLASS &&
        !RUNTIME_STREAM_CLASSES.has(inst.className)
      ) {
        return { kind: "classval", className: inst.className };
      }
    }
  }
  // Map<K, V>: a reference to the standard library's Map interface —
  // provenance, not the name (a user's own `interface Map` maps as a record
  // like any other). Keys are fenced to f64/string (SameValueZero hashing),
  // values to the supported kinds (see isSupportedMapValue); anything
  // outside stays unmapped — callers report the component fence (SC2009)
  // naming the offending half, as does the `new Map` lowering per site.
  const psym = widened.getSymbol();
  const isStdlibInterface = (name: string): boolean =>
    psym?.name === name &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    );
  // The builtin Error classes: references to the LIB's Error/TypeError/
  // RangeError/SyntaxError interfaces map to the runtime-provided class
  // hierarchy (provenance, not the name — a user's own `class Error`
  // resolved through the class-instance branch above, and a user
  // `interface Error` maps as a record). The '%'-prefixed IR names are the
  // RUNTIME_ERROR_CLASSES table's; the Lowerer registers the matching
  // ClassInfos eagerly, so every consumer of the class name finds them.
  for (const [irName, rec] of RUNTIME_ERROR_CLASSES) {
    if (isStdlibInterface(rec.lib)) return { kind: "object", className: irName };
  }
  // SEMANTICS.md S132: the `Function` constructor as a value (`const F =
  // Function`) is a dynamic FUNC whose call and construct throw Node's
  // --disallow-code-generation-from-strings EvalError.
  if (ctx.sharedDynamic === true && isStdlibInterface("FunctionConstructor")) return JSVAL;
  // Units U3 + U4: the Error constructor as a value (`const E = Error`) is
  // its dynamic value (lowering/objmodel/builtin-box.ts builtinBoxPosition). (Object's
  // stays unmapped: `Object.keys(...)` and kin lower statically.)
  if (ctx.sharedDynamic === true && isStdlibInterface("ErrorConstructor")) return JSVAL;
  // The lib's `Object` interface is a TOP type: tsc admits every
  // non-nullish value into an `Object` slot (`const x: Object = "s"`), so
  // it lowers like `unknown` (the dyn) — the same rule as `object` and
  // the empty object type, provenance-checked so a user's own `interface
  // Object` still maps as a record. Its Object.prototype member surface
  // (`x.toString()`) fences at each use site, never silently.
  if (isStdlibInterface("Object")) return DYN;
  // The lib's `Function` interface: tsc admits every callable, of any
  // signature, into a `Function` slot and gives back only `any` from a
  // call, so no static signature exists to keep. It is the dynamic value,
  // as `Object` is (provenance-checked; a user's own `interface Function`
  // maps as itself): typed functions entering box (one box per closure),
  // and calls, `.call`/`.apply`/`.bind`/`.name`/`.length` are the dynamic
  // function's own (docs/design/function-type.md).
  if (isStdlibInterface("Function")) return ctx.sharedDynamic === true ? JSVAL : DYN;
  // events.EventEmitter: the runtime-provided emitter base class (the
  // Error-hierarchy precedent — user subclasses resolved through the
  // class-instance branch above). Both type layers declare it in the
  // "events" ambient module — the fallback as a class, @types/node as a
  // (generic) class plus a same-named interface — and @types/node's
  // NodeJS.EventEmitter interface (the structural surface net.Socket
  // et al. extend) is the same runtime value. Provenance-checked.
  if (
    psym?.name === "EventEmitter" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isClassDeclaration(d) || ts.isInterfaceDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "events") || isDeclaredInAmbientNamespace(d, "NodeJS")),
    )
  ) {
    return { kind: "object", className: RUNTIME_EMITTER_CLASS };
  }
  // readline.Interface: the interface value is an f64 handle into the
  // runtime's registry (the Timeout-id precedent). The NAME is generic,
  // so the provenance check adds the enclosing ambient module, like
  // net.Server (@types/node also declares Interface in
  // readline/promises — that one stays unmapped and fences).
  if (
    psym?.name === "Interface" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "readline"),
    )
  ) {
    return F64;
  }
  // diagnostics_channel.Channel: the channel value is an f64 handle into
  // the runtime's channel registry (the readline.Interface precedent —
  // Node's channels are process-lived too, its WeakRef machinery aside).
  // Provenance: the name is specific enough that stdlib-file provenance
  // plus the ambient module suffices for both the fallback declarations
  // and @types/node's class Channel<StoreType, ContextType>.
  if (
    psym?.name === "Channel" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "diagnostics_channel"),
    )
  ) {
    return F64;
  }
  // async_hooks.AsyncLocalStorage: the store value is an f64 handle into
  // the runtime's store id space (the Channel story — stores are
  // process-lived; contexts ride the fiber machinery).
  if (
    psym?.name === "AsyncLocalStorage" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "async_hooks"),
    )
  ) {
    return F64;
  }
  // diagnostics_channel.TracingChannel: the same f64-handle story over the
  // runtime's tracing registry (five event channels per entry).
  if (
    psym?.name === "TracingChannel" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "diagnostics_channel"),
    )
  ) {
    return F64;
  }
  // string_decoder.StringDecoder: the decoder value is a two-field record
  // — the CANONICAL encoding name (construction normalizes aliases; the
  // `.encoding` property reads it) and the f64 packing the pending
  // partial sequence (the %strdec helpers' state cell). Provenance-
  // checked like Stats; construction and the write/end methods are
  // special-cased in lowerNew / lowerStringDecoderMethodCall, so the
  // record shape never surfaces.
  if (
    psym?.name === "StringDecoder" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern([
        { name: "%enc", type: STRING, internal: true },
        { name: "%pending", type: F64, internal: true },
      ]),
    };
  }
  // WeakRef<T> and FinalizationRegistry<T> (paperclip's client registry,
  // SEMANTICS.md S151): a WeakRef is a one-field record holding its
  // target STRONGLY (deref() always answers it: the WasmGC heap reports no
  // collection to the program, which the spec allows), a registry a
  // one-field record whose cleanup callbacks are never called (the
  // spec's own "may never be called").
  if (
    (psym?.name === "WeakRef" || psym?.name === "FinalizationRegistry") &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 1) return null;
    if (psym.name === "FinalizationRegistry") {
      return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%finreg", type: F64, internal: true }]) };
    }
    let inner = mapType(args[0]!, ctx);
    // an `object`-typed target is the shared dynamic value: the field holds it as dyn
    if (inner?.kind === "jsval") inner = DYN;
    if (inner === null || (inner.kind !== "dyn" && !isSupportedSetElem(inner))) return null;
    return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%weakref", type: inner, internal: true }]) };
  }
  // Intl.DateTimeFormat: a one-field record naming the formatter's
  // (locale, options) form. Construction admits only the forms with a
  // built-in formatting (lower-intl-dtf.ts); `format` is the one member.
  if (
    psym?.name === "DateTimeFormat" &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    return { kind: "record", shapeId: ctx.shapes.intern([{ name: "%dtf", type: STRING, internal: true }]) };
  }
  // TextEncoder / TextDecoder (the WHATWG utf-8 codecs @types/node
  // declares): a one-field record holding the encoding name ("utf-8", the
  // `.encoding` property). Construction admits only the default utf-8
  // codec (lowerNew), so the record needs no other state; encode/decode
  // calls are special-cased in lowerTextCodecCall.
  if (
    (psym?.name === "TextEncoder" || psym?.name === "TextDecoder") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    // A decoder also carries its options (%opts: 0 the defaults, 3 for
    // `{ fatal: true, ignoreBOM: true }` — the one other combination
    // construction admits, checkTextCodecCtor).
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        psym.name === "TextDecoder"
          ? [{ name: "%enc", type: STRING, internal: true }, { name: "%opts", type: F64, internal: true }]
          : [{ name: "%enc", type: STRING, internal: true }],
      ),
    };
  }
  // Promise.allSettled's elements (lib.es2020.promise): PromiseFulfilledResult<T>
  // is `{ status: "fulfilled", value: T }` and PromiseRejectedResult
  // `{ status: "rejected", reason: any }` — plain data records the
  // combinator builds fresh (Node's own objects carry exactly these two
  // keys, in this order). Their declarations live in the lib, which
  // recordProvenanceOk refuses, so they map here; the PromiseSettledResult
  // union of the two then maps as an ordinary union of records.
  if (
    (psym?.name === "PromiseFulfilledResult" || psym?.name === "PromiseRejectedResult") &&
    checker.declarationsOf(psym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()))
  ) {
    const fulfilled = psym.name === "PromiseFulfilledResult";
    const prop = checker.getPropertiesOfType(widened).find((p) => p.name === (fulfilled ? "value" : "reason"));
    if (prop === undefined) return null;
    const mappedPt = mapType(checker.getTypeOfSymbol(prop), ctx);
    // `reason: any` holds the rejection reason as the checked-dynamic
    // value (records store dyn, never the island handle).
    const pt = !fulfilled && mappedPt?.kind === "jsval" ? DYN : mappedPt;
    // A value with no record-field representation (`void`, an unresolved
    // type parameter — the manual pMap shape's PromiseSettledResult<R>)
    // falls through to the HONEST SUBSET record { status } below
    // (SEMANTICS.md 46).
    if (pt !== null && pt.kind !== "void") {
      const fields = fulfilled
        ? [{ name: "status", type: STRING }, { name: "value", type: pt }]
        : [{ name: "reason", type: pt }, { name: "status", type: STRING }];
      return {
        kind: "record",
        shapeId: ctx.shapes.intern(fields, false, undefined, fulfilled ? ["status", "value"] : ["status", "reason"]),
      };
    }
  }
  // Promise.withResolvers's return type — `{ promise, resolve, reject }`
  // from the overrides declaration (or es2024's PromiseWithResolvers,
  // the same shape): a real data record, but its anonymous literal lives
  // in a declaration file, which recordProvenanceOk rightly refuses for
  // lib type worlds. Map it manually with the executor's own scriptc
  // field shapes (plain-value resolve — () => void for Promise<void> —
  // and the Error-pinned reject), so both the destructured and the
  // record-holding binding forms compile. User-declared literals with
  // these member names keep the ordinary record path (their declarations
  // are not in declaration files).
  if (
    flags & ts.TypeFlags.Object &&
    (psym ? checker.declarationsOf(psym).length : 0) > 0 &&
    (psym ? checker.declarationsOf(psym) : []).every((d) => d.getSourceFile().isDeclarationFile)
  ) {
    const props = checker.getPropertiesOfType(widened);
    if (
      props.length === 3 &&
      ["promise", "resolve", "reject"].every((n) => props.some((p) => p.name === n))
    ) {
      const promProp = props.find((p) => p.name === "promise")!;
      const promT = mapType(checker.getTypeOfSymbol(promProp), ctx);
      if (promT?.kind === "promise") {
        const inner = promT.inner;
        return {
          kind: "record",
          shapeId: ctx.shapes.intern(
            [
              { name: "promise", type: promT },
              {
                name: "reject",
                type: { kind: "func", params: [{ kind: "object", className: "%Error" }], ret: VOID },
              },
              {
                name: "resolve",
                type: { kind: "func", params: inner.kind === "void" ? [] : [inner], ret: VOID },
              },
            ],
            false,
            undefined,
            ["promise", "resolve", "reject"],
          ),
        };
      }
    }
  }
  // NodeJS.ErrnoException (@types/node): an Error with optional
  // code/errno/syscall/path members. The VALUE is a plain runtime error
  // (fs/exec throw sites stamp `code`), so the type maps to the %Error
  // root — `err as NodeJS.ErrnoException` from an Error-typed value is a
  // no-op cast, error-typed listener params accept it, and the `.code`
  // read has its own lowering (errno/syscall/path stay per-member fences).
  if (isStdlibInterface("ErrnoException")) return { kind: "object", className: "%Error" };
  // child_process.ExecException and its ExecFileException alias (the exec
  // family's rejections): the %Error root, like ErrnoException. Their own
  // members (cmd, killed, code, signal, stdout, stderr) read off the
  // error's dynamic value (lowering/child-options/exec-error.ts,
  // lowerExecErrorMember).
  {
    const execSym = widened.getAliasSymbol() ?? psym;
    if (
      (execSym?.name === "ExecException" || execSym?.name === "ExecFileException") &&
      checker.declarationsOf(execSym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "child_process"),
      )
    ) {
      return { kind: "object", className: "%Error" };
    }
  }
  // The fetch ambient slice (Response, RequestInit, AbortSignal): island-
  // backed ambient TYPES — the values behind them live in the embedded
  // engine (fetch's Response, AbortSignal.timeout's signal), so under
  // --dynamic they map to island handles exactly like npm-declared types,
  // and every operation on them rides the engine ops with validated exits
  // at typed boundaries. Provenance, not names: a user's own `interface
  // Response` maps as a record like any other. Without the flag they stay
  // unmapped; the use sites report the per-site requires-dynamic story
  // (the fetch/AbortSignal.timeout lowerings' SC2012, badType's naming
  // for a bare value of the type).
  // Interface OR class declarations (the shipped fallback declares
  // interfaces; @types/node's undici-types declares Response as a class).
  if (
    psym &&
    (ISLAND_AMBIENT_TYPES as readonly string[]).includes(psym.name) &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return ctx.dynamic || ctx.hostFetch === true ? JSVAL : null;
  }
  // ReadonlyMap/ReadonlySet are the SAME runtime values as Map/Set — the
  // readonly-ness is a checker-only view (no mutating members on the
  // interface), so both map to the identical IR kinds and the read-side
  // method lowerings (.has/.get/.size/iteration) dispatch unchanged.
  const weakMap = isStdlibInterface("WeakMap");
  if (isStdlibInterface("Map") || isStdlibInterface("ReadonlyMap") || weakMap) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 2) return null;
    // An `any`- or default-(`WeakKey`-)keyed weak table is an untyped `new
    // WeakMap()` (JavaScript's, or TypeScript's without type arguments) — the
    // opaque stand-in (classes/new.ts), not a typed table.
    if (weakMap && ((args[0]!.flags & ts.TypeFlags.Any) !== 0 || checker.typeToString(args[0]!) === "WeakKey")) return null;
    const key = mapType(args[0]!, ctx);
    if (!key || !isSupportedMapKey(key)) return null;
    let value = mapType(args[1]!, ctx);
    // A value shared with dynamic code (the one-world jsval, WasmGC lanes):
    // the slot holds it as the dyn value — the same representation.
    const oneWorld = ctx.sharedDynamic === true && ctx.engine !== true;
    // (Not an `any`/`unknown` value type: an untyped Map keeps the
    // dynamic Map object, GH #183.)
    if (value?.kind === "jsval" && oneWorld && (args[1]!.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0) value = DYN;
    if (!value || !isSupportedMapValue(value, oneWorld)) return null;
    // WeakMap (docs/design/object-keys.md): the same storage, a strong
    // table — nothing observes the difference but the printer.
    return weakMap ? { kind: "map", key, value, weak: true } : mapOf(key, value);
  }
  // Set<T>: Map's sibling — same provenance rule, elements fenced to Map's
  // KEY kinds (any value but a generator, SameValueZero). Anything else stays unmapped;
  // the `new Set` lowering names the offending element type specifically.
  const weakSet = isStdlibInterface("WeakSet");
  if (isStdlibInterface("Set") || isStdlibInterface("ReadonlySet") || weakSet) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length !== 1) return null;
    if (weakSet && ((args[0]!.flags & ts.TypeFlags.Any) !== 0 || checker.typeToString(args[0]!) === "WeakKey")) return null;
    const elem = mapType(args[0]!, ctx);
    if (!elem || !isSupportedSetElem(elem)) return null;
    return weakSet ? { kind: "set", elem, weak: true } : setOf(elem);
  }
  // RegExp: a reference to the lib RegExp interface — provenance, not the
  // name (a user's own `interface RegExp` maps as a record). Regex values
  // are literals interned as immortal statics; the kind is fenced out of
  // array elements, union arms, and Map keys/values above/below.
  if (isStdlibInterface("RegExp")) {
    return { kind: "regex" };
  }
  // Typed arrays: references to the lib's Uint8Array/Uint32Array/
  // Float32Array interfaces (provenance, not names). The es2022+ lib
  // declares them generic over the backing buffer (`Uint8Array<ArrayBuffer>`
  // in error text) — the type argument is irrelevant here: no views exist,
  // every value owns its storage. The other TypedArray flavors stay
  // unmapped (the record path's index-signature check rejects them).
  // RegExpMatchArray (s.match's result) IS a string[] here — the honest
  // slice: [whole match, ...captures] (a nonparticipating capture reads
  // "" — SEMANTICS.md). The `.index`/`.input`/`.groups` extras fence per
  // member like any other unlowered array property.
  if (isStdlibInterface("RegExpMatchArray")) return arrayOf(STRING);
  // TemplateStringsArray (a tag function's first parameter): a string[] —
  // the cooked spans the templateStrings site value carries. The `.raw`
  // extra fences per member like RegExpMatchArray's `.index`/`.input`.
  if (isStdlibInterface("TemplateStringsArray")) return arrayOf(STRING);
  // RegExpExecArray (matchAll's row type): the same honest slice.
  if (isStdlibInterface("RegExpExecArray")) return arrayOf(STRING);
  // RegExpStringIterator<RegExpExecArray> (matchAll's checker result): the
  // VALUE-position spelling of the eager drain — the intrinsic already
  // materializes string[][] (lazy vs eager is unobservable: strings are
  // immutable and the spec clones the regex at the call), so a stored
  // `const urlMatches = output.matchAll(re)` types as exactly that array.
  if (isStdlibInterface("RegExpStringIterator")) return arrayOf(arrayOf(STRING));
  // NodeJS.Timeout / the fallback `Timeout` interface (setTimeout's return)
  // maps to F64 — the numeric timer handle. The `.ref`/`.unref`/`.hasRef`
  // methods lower over that handle (loop-liveness bookkeeping); `Timeout |
  // null` becomes `number | null`, and clearTimeout/clearInterval take the
  // handle. Provenance-checked like the other named interfaces.
  if (isStdlibInterface("Timeout")) return F64;
  // NodeJS.Immediate / the fallback `Immediate` (setImmediate's return):
  // the same numeric-handle story over the check-phase queue — its own id
  // space, so clearTimeout of an Immediate no-ops like Node.
  if (isStdlibInterface("Immediate")) return F64;
  // ArrayBuffer (docs/design/arraybuffer.md): a value on the WasmGC lanes
  // (the one shared dynamic world's lanes); the C lanes keep the fence.
  if (isStdlibInterface("ArrayBuffer") && ctx.sharedDynamic === true) return ARRAYBUFFER_T;
  if (isStdlibInterface("Uint8Array")) return bytesOf("u8");
  if (isStdlibInterface("Uint32Array")) return bytesOf("u32");
  // Int32Array: the signed 32-bit kind (element reads sign-extend, writes
  // ToInt32-wrap) — the Atomics.wait sleep idiom constructs one over a
  // SharedArrayBuffer, and the i32 semantics hold for every other use.
  if (isStdlibInterface("Int32Array")) return bytesOf("i32");
  if (isStdlibInterface("Float32Array")) return bytesOf("f32");
  // Float64Array (census item 11): the WasmGC lanes only — the legacy C
  // runtime has no 8-byte element kind, so the C lanes keep the fence.
  if (isStdlibInterface("Float64Array") && ctx.sharedDynamic === true) return bytesOf("f64");
  // ArrayBufferView (WasmGC lanes; docs/design/arraybuffer.md): any view —
  // the union of the typed-array kinds (a DataView or Buffer rides the u8
  // arm). Reads through it are the members every view shares.
  if (isStdlibInterface("ArrayBufferView") && ctx.sharedDynamic === true) {
    const arms = [bytesOf("u8"), bytesOf("u32"), bytesOf("i32"), bytesOf("f32"), bytesOf("f64")];
    const sorted = arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    return { kind: "union", unionId: ctx.unions.intern(sorted) };
  }
  // DataView: the ONE view kind — a u8 bytes value whose runtime
  // representation borrows (aliases) its owner's storage, so reads through
  // it see writes to the source exactly like JS. The checker keeps the
  // DataView and typed-array member surfaces apart; at the IR level both
  // are bytes<u8>.
  if (isStdlibInterface("DataView")) return bytesOf("u8");
  // Node's Buffer IS a Uint8Array subclass — ONE runtime representation
  // (the u8 bytes kind). Declared `interface Buffer` by the shipped
  // fallback and by @types/node (whose NonSharedBuffer alias resolves to
  // the same symbol); provenance-checked like URL.
  if (
    psym?.name === "Buffer" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return bytesOf("u8");
  }
  // URL: the WHATWG URL instance type — declared as a global `interface
  // URL` (the shipped fallback, and @types/node's globals) AND as `class
  // URL` in @types/node's "url" module (`new URL(x)` types as the class's
  // instance type). Provenance, not the name: a user's own URL maps as a
  // record/class like any other.
  if (
    psym?.name === "URL" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "url" };
  }
  // URLSearchParams: the WHATWG live query view — declared as a global
  // interface by the shipped fallback and by @types/node (plus `class
  // URLSearchParams` in the "url" module). Provenance-checked like URL.
  if (
    psym?.name === "URLSearchParams" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "searchParams" };
  }
  // fs.Stats: @types/node's `class Stats` (module "fs") or the fallback
  // declarations' interface. Provenance-checked like URL.
  if (
    (psym?.name === "Stats" || psym?.name === "BigIntStats") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "stats" };
  }
  // child_process.SpawnSyncReturns: @types/node's generic interface (the
  // Buffer/string split is re-checked at the stdout/stderr READ — status
  // reads work either way) or the fallback declarations' plain interface.
  // Provenance-checked like Stats.
  if (
    psym?.name === "SpawnSyncReturns" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "spawnRes" };
  }
  // child_process.ChildProcess: @types/node's class or the fallback
  // declarations' interface. Provenance-checked like Stats.
  if (
    psym?.name === "ChildProcess" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "child" };
  }
  // net.Server / net.Socket: @types/node's classes or the fallback
  // declarations' interfaces. The NAME is ambiguous across builtin
  // modules (http.Server, tls.Socket share it), so the provenance check
  // adds the ENCLOSING AMBIENT MODULE: both @types/node and the fallback
  // declare these inside `declare module "net"` — a declaration outside
  // that module (http's Server) stays unmapped and fences at its use
  // site.
  if (
    (psym?.name === "Server" || psym?.name === "Socket" || psym?.name === "TLSSocket") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "net") ||
          // http.Server extends net.Server in @types/node — and tls.Server
          // / https.Server extend it transitively: same lowered surface
          // (listen/close/address/'error'), same handle kind. tls.TLSSocket
          // extends net.Socket the same way: post-handshake it IS a net
          // socket to every lowered member.
          (psym.name === "Server" &&
            (isDeclaredInAmbientModule(d, "http") ||
              isDeclaredInAmbientModule(d, "tls") ||
              isDeclaredInAmbientModule(d, "https"))) ||
          (psym.name === "TLSSocket" && isDeclaredInAmbientModule(d, "tls"))),
    )
  ) {
    return psym.name === "Server" ? { kind: "netServer" } : { kind: "netSocket" };
  }
  // tls.SecureContext: the opaque parsed-cert/key handle SNI callbacks
  // answer with (tls.createSecureContext({ cert, key }) mints it; the TLS
  // server's handshake consumes it). Module-checked like net.Server —
  // @types/node declares `interface SecureContext` inside `declare module
  // "tls"`, and the shipped fallback mirrors it.
  if (
    psym?.name === "SecureContext" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "tls"),
    )
  ) {
    return { kind: "secureCtx" };
  }
  // fs.FSWatcher: the fs.watch handle (scr_watch.c). Module-checked like
  // net.Server — @types/node declares `interface FSWatcher extends
  // EventEmitter` inside `declare module "fs"`, and the shipped fallback
  // mirrors it.
  if (
    psym?.name === "FSWatcher" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "fs"),
    )
  ) {
    return { kind: "fsWatcher" };
  }
  // fs/promises FileHandle: @types/node's interface (module "fs/promises")
  // or the fallback declarations'. Provenance-checked like Stats.
  if (
    psym?.name === "FileHandle" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "fileHandle" };
  }
  // The piped child-output stream, under BOTH spellings @types/node uses
  // for it: stream.Readable (ChildProcess.stdout's declared type — the
  // class inside `declare module "stream"`) and NodeJS.ReadableStream
  // (the global-namespace interface real code writes in its own
  // signatures — the portless prefixStream/NgrokChildProcess idiom). In
  // a static program every value of either type ARISES from
  // child.stdout/stderr — anything else producing one fences at its
  // producing site. The NodeJS namespace check keeps the web
  // ReadableStream (undici-types' whatwg stream, generic, no ambient
  // namespace) unmapped.
  // The process output streams as first-class VALUES, under the two
  // spellings @types/node uses: tty.WriteStream (process.stdout's own
  // intersection base — `WriteStream & { fd: 1 }` resolves through the
  // handle-refinement path below) and NodeJS.WritableStream (the
  // global-namespace interface real code writes in its own signatures —
  // prefixStream's `output` param). The representation is the raw fd
  // scalar; the lowered surface is write(string).
  if (
    (psym?.name === "WriteStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "tty"),
      )) ||
    (psym?.name === "WritableStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isInterfaceDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientNamespace(d, "NodeJS"),
      ))
  ) {
    return PROCSTREAM_T;
  }
  // The static node:stream classes (the shipped fallback declarations —
  // NOT @types/node, whose stream.Readable also types child stdio; under
  // @types/node the childStream mapping below keeps priority and the
  // static stream classes stand down). Checked BEFORE the childStream
  // branch: the fallback's Readable must map to the runtime class, and
  // under the fallback child.stdout is NodeJS.ReadableStream (its own
  // branch below), so the two never collide.
  for (const [irName, rec] of RUNTIME_STREAM_CLASSES) {
    if (
      psym?.name === rec.lib &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isClassDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          !isNodeTypesPath(d.getSourceFile().fileName) &&
          isDeclaredInAmbientModule(d, "stream"),
      )
    ) {
      return { kind: "object", className: irName };
    }
  }
  if (
    (psym?.name === "Readable" &&
      checker.declarationsOf(psym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientModule(d, "stream"),
      )) ||
    (psym?.name === "ReadableStream" &&
      checker.declarationsOf(psym).some(
        (d) =>
          ts.isInterfaceDeclaration(d) &&
          ctx.isStdlibFile(d.getSourceFile()) &&
          isDeclaredInAmbientNamespace(d, "NodeJS"),
      ))
  ) {
    return { kind: "childStream" };
  }
  // dgram.Socket: the same ambiguous "Socket" name disambiguated by its
  // enclosing ambient module — @types/node's `class Socket extends
  // EventEmitter` and the fallback declarations' interface both live
  // inside `declare module "dgram"`.
  if (
    psym?.name === "Socket" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "dgram"),
    )
  ) {
    return { kind: "dgramSocket" };
  }
  // node:test's TestContext — the test-body parameter (`test('x', (t) =>
  // ...)`). @types/node's `class TestContext` and the fallback
  // declarations' interface both live inside `declare module "node:test"`
  // (isDeclaredInAmbientModule answers for both spellings).
  if (
    psym?.name === "TestContext" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "test"),
    )
  ) {
    return { kind: "testCtx" };
  }
  // NodeJS.ErrnoException: @types/node's `interface ErrnoException extends
  // Error` (dns/fs callback error types). It IS an Error at runtime — map
  // it to the runtime %Error hierarchy like the lib Error interfaces
  // above; the optional errno/code/path/syscall extras fence per member
  // (the .stack stance). Provenance-checked like the rest.
  if (
    psym?.name === "ErrnoException" &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    return { kind: "object", className: "%Error" };
  }
  // http.Agent / https.Agent — the Agent VALUE is a checked-dynamic
  // handle (new http.Agent lowers to the dyn handle whose members
  // dispatch through the handle ops), so the TYPE maps to dyn: a typed
  // binding, parameter, or field carrying an Agent stays usable instead
  // of fencing at the declaration. Module-checked like the rest (https'
  // Agent extends http's; both live in their ambient modules).
  if (
    psym?.name === "Agent" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        (isDeclaredInAmbientModule(d, "http") || isDeclaredInAmbientModule(d, "https")),
    )
  ) {
    return { kind: "dyn" };
  }
  // http.IncomingMessage / http.ServerResponse — module-checked like
  // net.Server (the names repeat nowhere today, but provenance stays the
  // rule).
  if (
    (psym?.name === "IncomingMessage" || psym?.name === "ServerResponse") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http"),
    )
  ) {
    return psym.name === "IncomingMessage" ? { kind: "httpReq" } : { kind: "httpRes" };
  }
  // http2's compatibility surface (the allowHTTP1 lowering): the secure
  // server IS a net server (listen/close/address/emit ride the same
  // handle), and Http2ServerRequest/Response ARE the http req/res kinds —
  // every connection the lowering accepts is HTTP/1.1, exactly the case
  // where Node hands the compatibility objects the http.IncomingMessage /
  // ServerResponse surface. h2-only members (stream, session) fence per
  // member at their use sites (lowering/server/property.ts). Module-checked like the
  // rest.
  if (
    (psym?.name === "Http2SecureServer" ||
      psym?.name === "Http2ServerRequest" ||
      psym?.name === "Http2ServerResponse") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http2"),
    )
  ) {
    return psym.name === "Http2SecureServer"
      ? { kind: "netServer" }
      : psym.name === "Http2ServerRequest"
        ? { kind: "httpReq" }
        : { kind: "httpRes" };
  }
  // The REAL h2 surface (scr_http2.c): the h2c server is a net server
  // like the secure one; sessions and streams are first-class handle
  // kinds (client and server flavors share a kind — the runtime handle
  // carries the role). Module-checked like the rest.
  if (
    (psym?.name === "Http2Server" || psym?.name === "Http2Session" ||
      psym?.name === "ClientHttp2Session" || psym?.name === "ServerHttp2Session" ||
      psym?.name === "ClientHttp2Stream" || psym?.name === "ServerHttp2Stream") &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http2"),
    )
  ) {
    return psym.name === "Http2Server"
      ? { kind: "netServer" }
      : psym.name === "ClientHttp2Stream" || psym.name === "ServerHttp2Stream"
        ? { kind: "http2Stream" }
        : { kind: "http2Session" };
  }
  // http.ClientRequest (http.request/http.get results) — module-checked
  // like IncomingMessage.
  if (
    psym?.name === "ClientRequest" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "http"),
    )
  ) {
    return { kind: "httpClientReq" };
  }
  // NodeJS.ProcessEnv: @types/node's interface (Dict<string> plus a TZ?
  // member) maps to the PURE index-signature shape it structurally is —
  // `{ [k: string]: string | undefined }` (TZ is just another
  // string-or-undefined key and reads through the overflow like the rest).
  // What makes `process.env` as a VALUE representable (the snapshot
  // record) and ProcessEnv-typed parameters mappable. The fallback
  // declarations' anonymous env type takes the pureIndexShape path below
  // and interns the SAME shape.
  if (
    psym?.name === "ProcessEnv" &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    const value = withUndefinedArm(STRING, ctx.unions);
    if (!value) return null;
    return { kind: "record", shapeId: ctx.shapes.intern([], false, value, []) };
  }
  // Promise<T>: a reference to the lib Promise interface. The inner type
  // maps recursively; promise-of-unmappable stays unmappable.
  // child_process.PromiseWithChild<T> (the promisified exec family's
  // result) is the same promise: its extra `child` member has no lowering
  // and fences where it is read.
  if (
    isStdlibInterface("Promise") ||
    (psym?.name === "PromiseWithChild" &&
      checker.declarationsOf(psym).some(
        (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()) && isDeclaredInAmbientModule(d, "child_process"),
      ))
  ) {
    const arg = checker.getTypeArguments(widened as ts.TypeReference)[0];
    if (!arg) return null;
    // Promise<never> — a throw-only async function's inference. Like sync
    // `never` in return position (declaredReturnType), the honest reading
    // is "void with a stronger guarantee": the promise only ever rejects,
    // so no await can observe a fulfillment value. `never` VALUES outside
    // a promise stay unmapped.
    if (arg.flags & ts.TypeFlags.Never) return { kind: "promise", inner: VOID };
    // Promise<any> in a STATIC build (untyped JS entries: `new
    // Promise((resolve) => ...)` infers any): the settled value rides the
    // dyn arm exactly like Promise<unknown> — every use of the awaited
    // value is checked-dynamic, the same honesty `unknown` gets. Dynamic
    // builds keep the jsval mapping below (an engine promise is one
    // handle).
    if (arg.flags & ts.TypeFlags.Any && !ctx.dynamic) return { kind: "promise", inner: DYN };
    const inner = mapType(arg, ctx);
    if (!inner) return null;
    return { kind: "promise", inner };
  }
  // Generator<T, TReturn, TNext> (and the lib's IterableIterator<T, ...>,
  // the older annotation spelling — Generator extends it): the sync
  // generator kind. Channel normalization keeps the runtime honest:
  //   yield channel  — T must be a real value type (a generator that could
  //                    only yield undefined has no C value form); `never`
  //                    (a generator that never yields) rides the VOID
  //                    sentinel — the suspended branch is unreachable.
  //   return channel — void/undefined/never carry no value (VOID: the
  //                    done-value is the undefined arm); any/unknown ride
  //                    dyn; else the mapped type.
  //   next channel   — void/undefined/never mean valueless resumes (the
  //                    undefined UNIT: `.next()` sends nothing, yields are
  //                    statement-position); any/unknown ride dyn (`.next(v)`
  //                    boxes; the yield expression reads checked-dynamic);
  //                    else the mapped type (`.next(v)` requires its
  //                    argument — fenced at the call).
  // Mixed dyn/concrete channels stay unmapped: the shared result record's
  // value slot would need a dyn union arm, which does not exist.
  if (isStdlibInterface("Generator") || isStdlibInterface("IterableIterator")) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    const channels = genChannels(args[0], args[1], args[2], ctx);
    if (!channels) return null;
    // The result record must exist too (its union must be legal), or
    // `.next()` could never answer — mapped generators always resume.
    if (!genResultRecord(channels.yieldT, channels.retT, ctx.shapes, unions)) return null;
    return { kind: "generator", ...channels };
  }
  // IteratorResult<T, TReturn> — the checker's type of `g.next()` (an
  // alias for IteratorYieldResult<T> | IteratorReturnResult<TReturn>):
  // maps to the SAME interned record genResume answers, so `const r =
  // g.next()` binds without an annotation and reads flow.
  {
    const alias = widened.getAliasSymbol();
    if (
      alias?.name === "IteratorResult" &&
      checker.declarationsOf(alias).some(
        (d) => ts.isTypeAliasDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
      )
    ) {
      const targs = widened.getAliasTypeArguments() ?? [];
      const channels = genChannels(targs[0], targs[1], undefined, ctx);
      if (!channels) return null;
      return genResultRecord(channels.yieldT, channels.retT, ctx.shapes, unions);
    }
  }
  // PromiseSettledResult<T>'s parts: the lib's PromiseFulfilledResult<T> /
  // PromiseRejectedResult interfaces map to the documented HONEST SUBSET
  // record { status: string } — `value` (T) and `reason` (any) have no
  // record-field representation here (void fields don't exist; a jsval
  // field would absorb the record), and the manual-allSettled pattern this
  // mapping exists for (pMap) discards them. Construction literals still
  // EVALUATE a dropped initializer for its effects — the awaited mapper —
  // via the object-literal lowering's drop path. Both interfaces intern
  // the SAME shape, so the settled union collapses to one record arm and
  // status keeps its string reads/comparisons. SEMANTICS.md 46.
  // net/dgram AddressInfo and dgram RemoteInfo: stdlib interfaces over
  // data properties, interned EXPLICITLY (the record path's provenance
  // fence keeps .d.ts shapes out of the structural walk — the
  // PromiseFulfilledResult precedent). RemoteInfo's 'IPv4' | 'IPv6'
  // family widens to string here; the runtime only ever answers "IPv4"
  // (udp4 is the one lowered socket type).
  // child_process.ExecFileSyncOptionsWithStringEncoding: the exec-options
  // interface interned explicitly on the AddressInfo pattern, so a TYPED
  // options value (`const commandOptions: ExecFileSyncOptions... = {...}`,
  // a runner function's options parameter) flows to execFileSync/execSync
  // as a runtime record — the windows-ca command-runner idiom. The fields
  // are the members the exec lowering honestly implements: encoding
  // (required — the "WithStringEncoding" refinement), cwd/input/timeout,
  // stdio (the "pipe"/"ignore" string or 3-tuple forms — a runtime array
  // is string[]; unsupported runtime modes throw at the call), and the
  // accepted-but-inert maxBuffer/windowsHide. Members outside this set
  // (env, killSignal, shell, uid, ...) keep the shape unmatched — their
  // literals fence at the shape check instead of silently dropping.
  // (The WasmGC lanes map it as a Node option record instead —
  // NODE_OPTION_RECORDS — read member by member at run time.)
  if (isStdlibInterface("ExecFileSyncOptionsWithStringEncoding") && ctx.sharedDynamic !== true) {
    const optStr = withUndefinedArm(STRING, ctx.unions);
    const optNum = withUndefinedArm(F64, ctx.unions);
    const optBool = withUndefinedArm(BOOL, ctx.unions);
    const stdioArms = [arrayOf(STRING), STRING, UNDEFINED_T].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    const stdio: IrType = { kind: "union", unionId: ctx.unions.intern(stdioArms) };
    if (!optStr || !optNum || !optBool) return null;
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "cwd", type: optStr, optional: true },
          { name: "encoding", type: STRING },
          { name: "input", type: optStr, optional: true },
          { name: "maxBuffer", type: optNum, optional: true },
          { name: "stdio", type: stdio, optional: true },
          { name: "timeout", type: optNum, optional: true },
          { name: "windowsHide", type: optBool, optional: true },
        ],
        false,
        undefined,
        ["encoding", "cwd", "input", "timeout", "stdio", "maxBuffer", "windowsHide"],
      ),
    };
  }
  if (isStdlibInterface("AddressInfo")) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "address", type: STRING },
          { name: "family", type: STRING },
          { name: "port", type: F64 },
        ],
        false,
        undefined,
        ["address", "family", "port"],
      ),
    };
  }
  // fs.Dirent (readdirSync's withFileTypes rows): interned explicitly on
  // the AddressInfo pattern. The VISIBLE fields are Node's own keys (name,
  // parentPath — Object.keys order matches Node via declaredOrder); the
  // hidden %dtype field carries the entry kind (libuv's UV_DIRENT
  // encoding) that the isFile/isDirectory/isSymbolicLink call lowerings
  // read (lowerDirentMethodCall — the StringDecoder pattern, so the
  // %-field never surfaces through the lowered Dirent surface itself;
  // JSON.stringify of a Dirent would show it — the documented
  // internal-shape edge). @types/node declares Dirent<Name> generic over
  // the name's encoding — only the string instantiation maps (the
  // encoding:'buffer' readdir form has no lowering); the shipped fallback
  // declares it concrete (an interface; @types/node uses a class — both
  // provenance-checked, the Buffer/URL pattern).
  if (
    psym?.name === "Dirent" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length > 1) return null;
    if (args.length === 1) {
      const t = args[0] && mapType(args[0], ctx);
      if (!t || t.kind !== "string") return null;
    }
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "%dtype", type: F64, internal: true },
          { name: "name", type: STRING },
          { name: "parentPath", type: STRING },
        ],
        false,
        undefined,
        ["name", "parentPath"],
      ),
    };
  }
  // os.UserInfo (os.userInfo()'s result): a stdlib data interface interned
  // explicitly, the AddressInfo pattern. The shipped fallback declares it
  // concrete; @types/node declares UserInfo<T>, where only the string
  // instantiation maps (UserInfo<Buffer> — the encoding:'buffer' option —
  // stays unmapped; the call-site lowering fences the option form anyway).
  // shell is the declared `string | null` union; POSIX always answers the
  // string arm. Key order is Node's runtime insertion order (node_os.cc
  // builds uid, gid, username, homedir, shell), so Object.keys over the
  // record answers exactly Node.
  if (isStdlibInterface("UserInfo")) {
    const args = checker.getTypeArguments(widened as ts.TypeReference);
    if (args.length > 1) return null;
    if (args.length === 1) {
      const t = args[0] && mapType(args[0], ctx);
      if (!t || t.kind !== "string") return null;
    }
    const shellArms = [NULL_T, STRING].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    const shell: IrType = { kind: "union", unionId: ctx.unions.intern(shellArms) };
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "gid", type: F64 },
          { name: "homedir", type: STRING },
          { name: "shell", type: shell },
          { name: "uid", type: F64 },
          { name: "username", type: STRING },
        ],
        false,
        undefined,
        ["uid", "gid", "username", "homedir", "shell"],
      ),
    };
  }
  // crypto.X509Certificate — the Dirent-style data record: THREE visible
  // fields (fingerprint and the validFrom/validTo validity window, all
  // computed at construction by the new-expression lowering). Module-
  // checked like SecureContext; @types/node declares the class inside
  // `declare module "crypto"`, the shipped fallback mirrors it.
  // JSON.stringify of one shows the three fields where Node's
  // internal-slot object shows {} — the Dirent %dtype edge's cousin.
  if (
    psym?.name === "X509Certificate" &&
    checker.declarationsOf(psym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        ctx.isStdlibFile(d.getSourceFile()) &&
        isDeclaredInAmbientModule(d, "crypto"),
    )
  ) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "fingerprint", type: STRING },
          { name: "validFrom", type: STRING },
          { name: "validTo", type: STRING },
        ],
        false,
        undefined,
        ["fingerprint", "validFrom", "validTo"],
      ),
    };
  }
  // process.cpuUsage()/threadCpuUsage()'s {user, system} microsecond
  // record and resourceUsage()'s getrusage record — stdlib data
  // interfaces interned explicitly (the RemoteInfo pattern; declared
  // order is Node's own construction order, so Object.keys agrees).
  if (isStdlibInterface("CpuUsage")) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "system", type: F64 },
          { name: "user", type: F64 },
        ],
        false,
        undefined,
        ["user", "system"],
      ),
    };
  }
  if (isStdlibInterface("ResourceUsage")) {
    const names = [
      "userCPUTime", "systemCPUTime", "maxRSS", "sharedMemorySize",
      "unsharedDataSize", "unsharedStackSize", "minorPageFault",
      "majorPageFault", "swappedOut", "fsRead", "fsWrite", "ipcSent",
      "ipcReceived", "signalsCount", "voluntaryContextSwitches",
      "involuntaryContextSwitches",
    ];
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [...names].sort().map((name) => ({ name, type: F64 })),
        false,
        undefined,
        names,
      ),
    };
  }
  if (isStdlibInterface("RemoteInfo")) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(
        [
          { name: "address", type: STRING },
          { name: "family", type: STRING },
          { name: "port", type: F64 },
          { name: "size", type: F64 },
        ],
        false,
        undefined,
        ["address", "family", "port", "size"],
      ),
    };
  }
  // os.NetworkInterfaceInfoIPv4/IPv6 (the arms of networkInterfaces()'s
  // NetworkInterfaceInfo union): stdlib data interfaces interned explicitly,
  // the AddressInfo pattern. The family literal types widen to string
  // (RemoteInfo's rule); IPv4's optional scopeid is the undefined-armed
  // union (holding undefined at runtime — Node omits the key), IPv6's is a
  // plain number. Declared order is Node's runtime insertion order
  // (lib/os.js builds address..cidr then appends scopeid), so Object.keys
  // over a row answers exactly Node.
  if (isStdlibInterface("NetworkInterfaceInfoIPv4") || isStdlibInterface("NetworkInterfaceInfoIPv6")) {
    const v6 = psym!.name === "NetworkInterfaceInfoIPv6";
    const cidrArms = [NULL_T, STRING].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    const cidr: IrType = { kind: "union", unionId: ctx.unions.intern(cidrArms) };
    const scopeid = v6 ? F64 : withUndefinedArm(F64, ctx.unions);
    if (!scopeid) return null;
    const fields = [
      { name: "address", type: STRING },
      { name: "cidr", type: cidr },
      { name: "family", type: STRING },
      { name: "internal", type: BOOL },
      { name: "mac", type: STRING },
      { name: "netmask", type: STRING },
      // IPv4's `scopeid?` is optional (board #178: absent, not a key).
      { name: "scopeid", type: scopeid, ...(v6 ? {} : { optional: true as const }) },
    ];
    return {
      kind: "record",
      shapeId: ctx.shapes.intern(fields, false, undefined, [
        "address", "netmask", "family", "mac", "internal", "cidr", "scopeid",
      ]),
    };
  }
  if (
    isStdlibInterface("PromiseFulfilledResult") ||
    isStdlibInterface("PromiseRejectedResult")
  ) {
    return {
      kind: "record",
      shapeId: ctx.shapes.intern([{ name: "status", type: STRING }], false, undefined, ["status"]),
    };
  }
  // Function types: exactly one call signature, no generics, and every
  // parameter positional — the supported closure surface. OPTIONAL
  // parameters (`ctx?: T` — no initializer, no rest) map as their
  // checker-given `T | undefined` union: optionality lives entirely in the
  // parameter TYPE, exactly the optional-record-field rule, and a call
  // that omits the argument completes it with the undefined arm (the
  // lowerer's trailing completion). DEFAULTED parameters (`x: T = e`) map
  // the same way — the completed-signature contract: the TYPE spells
  // `T | undefined`, the default's VALUE lives in the closure body's own
  // prologue (declareParams), and the undefined arm is what triggers it.
  // Rest parameters keep the fence (a rest signature is never spellable
  // as one completed arity).
  // The chalk-style FUNCTION-WITH-PROPERTIES hybrid: an intersection of
  // exactly one callable part with plain data-property parts (`F & { bold:
  // F }` — Object.assign(fn, {...})'s type) maps to a RECORD carrying the
  // callable in a reserved `%call` field ('%' cannot appear in a TS
  // property name, so no user field collides). Calls through the value
  // read the slot (lowerRecordFieldCall / the call-value path), extraction
  // into a plain F slot reads it too (coerceToExpected), and Object.assign
  // constructs the record. Intersections that don't fit fall through to
  // the plain-func mapping below (historic behavior: the properties drop
  // from the type).
  if (widened.isIntersectionType() && checker.getConstructSignatures(widened).length === 0) {
    const hybrid = mapHybridCallableIntersection(widened, ctx);
    if (hybrid) return hybrid;
  }
  const callSigs = checker.getCallSignatures(widened);
  // SEMANTICS.md S133 (k), callable: a viewed package's declared CALLABLE
  // interface with function members (postgres's `Sql<T>`, a JS function
  // carrying properties) is the implementation's dynamic value, as a
  // non-callable one is below; its calls and tagged templates call it.
  if (callSigs.length > 0 && declaredInterfaceOverDynamic(widened, ctx)) return JSVAL;
  if (callSigs.length === 1) {
    const sig = callSigs[0]!;
    if (sig.getTypeParameters().length) return null;
    // A SYNTHESIZED rest param (tsc's JS inference for a function body
    // reading `arguments` — `(...args: any[]) => any` whose args symbol
    // has no declaration): the dotDotDot check below can't see it, and a
    // fixed-arity func mapping would LIE about the value's calling
    // convention. Detected by the param-count mismatch against the
    // signature's own declaration; unmappable like spelled rest.
    {
      const sigDecl = checker.signatureDeclaration(sig);
      const declParams = sigDecl !== undefined && ts.isFunctionLike(sigDecl) ? sigDecl.parameters : undefined;
      if (declParams !== undefined && declParams.length !== sig.getParameters().length) {
        return null;
      }
      // tsgo never SYNTHESIZES that rest param into the inferred signature
      // (5.9.3 did — the count mismatch above was the whole detector
      // there), so the declaration's own body answers directly.
      if (sigDecl !== undefined && ts.isFunctionLike(sigDecl) && bodyReadsArgumentsLocal(sigDecl as { body?: ts.Node })) {
        return null;
      }
    }
    const params: IrType[] = [];
    for (const p of sig.getParameters()) {
      const decl = checker.valueDeclarationOf(p);
      if (decl && ts.isParameter(decl) && decl.dotDotDotToken) {
        return null;
      }
      const optional =
        decl !== undefined &&
        ts.isParameter(decl) &&
        (decl.questionToken !== undefined || decl.initializer !== undefined);
      let pt = mapType(checker.getTypeOfSymbol(p), ctx);
      // A DESTRUCTURED options parameter of an npm package's own JavaScript
      // whose inferred object type does not map (@clack/prompts' spinner:
      // `{ output: n = process.stdout, …, ...I } = {}` infers its `output`
      // as NodeJS.WriteStream): the parameter is the dynamic value the
      // caller passes, destructured by the per-site dynamic reads (and
      // their defaults) inside the body, as an implicit-any parameter is.
      if (
        pt === null && ctx.sharedDynamic === true && decl !== undefined && ts.isParameter(decl) &&
        ts.isObjectBindingPattern(decl.name) && isJsSourceFile(decl.getSourceFile()) &&
        decl.getSourceFile().fileName.includes("/node_modules/")
      ) {
        pt = DYN;
      }
      // Belt and braces for non-strict type worlds: an optional param's
      // ABI slot is always the undefined-armed union (strictNullChecks
      // already spells it that way; arm it here if the world didn't).
      if (optional && pt && pt.kind !== "void" && pt.kind !== "jsval" && pt.kind !== "dyn") {
        const armed = withUndefinedArm(pt, ctx.unions);
        if (!armed) return null;
        pt = armed;
      }
      if (!pt) return null;
      // `(value: void) => void` (Promise<void>'s resolve) is callable with
      // no arguments — a void param is dropped, not a mapping failure.
      if (pt.kind === "void") continue;
      params.push(pt);
    }
    const retT = checker.getReturnTypeOfSignature(sig);
    // `() => never` (a throw-only lambda's inferred type) is assignable to
    // `() => void` and its calls never produce a value — map the return
    // like declaredReturnType does for declarations.
    let ret = retT.flags & ts.TypeFlags.Never ? VOID : mapType(retT, ctx);
    if (!ret) return null;
    const armDecl = ctx.dynArmResultType !== undefined ? checker.signatureDeclaration(sig) : undefined;
    const armRet = armDecl !== undefined && ret.kind !== "void" ? ctx.dynArmResultType!(armDecl) : null;
    if (armRet !== null) ret = armRet;
    return funcOf(params, ret);
  }
  // Records: object types whose members are all data properties (shorthand
  // methods in type position count — they're func-typed fields) with
  // mappable types; no call/construct signatures, no index signatures, not
  // a tuple, and declared in USER code (lib interfaces like
  // Function/Object/Iterable stay unmapped — the standard-library types are
  // a type world, not data shapes). Optional properties (`a?: T`) need no special handling: under
  // strictNullChecks the checker types them `T | undefined`, so the field
  // maps to an undefined-armed union — optionality lives entirely in the
  // field TYPE, which is also what keeps `{a: string}` and `{a?: string}`
  // distinct interned shapes (and makes `{a?: string}` and
  // `{a: string | undefined}` deliberately the SAME shape, matching tsc's
  // mutual assignability without exactOptionalPropertyTypes). Two
  // structurally identical types intern to one shapeId.
  //
  // Mapped-type results (`Partial<Config>`, `Record<"a" | "b", number>`,
  // Pick/Omit spellings) and intersections of object types resolve through
  // the SAME path: the member walk below asks the checker for the resolved
  // property list, so a utility type interns the identical shape its
  // longhand spelling would. Intersections are a distinct TypeFlag, hence
  // the widened condition.
  // A USER-declared child-process-shaped interface (the ngrok
  // NgrokChildProcess idiom — `spawn(...) as NgrokChildProcess`, declared
  // so tests can hand in mocks): every member is named on the lowered
  // ChildProcess surface AND at least two are the handle-defining ones
  // (kill/on/stdout/stderr/unref/exitCode — a data record like
  // `{ pid: number }` never qualifies). The TYPE maps to the child
  // handle: in a compiled program the only VALUE producer is spawn
  // itself (a mock object literal in this slot fences at its
  // construction site), and every member the interface may declare is
  // exactly a lowered child member, so uses typecheck against the
  // interface and lower against the handle.
  if (
    flags & ts.TypeFlags.Object &&
    callSigs.length === 0 &&
    psym !== undefined &&
    checker.declarationsOf(psym).length > 0 &&
    checker.declarationsOf(psym).every(
      (d) => ts.isInterfaceDeclaration(d) && !ctx.isStdlibFile(d.getSourceFile()),
    )
  ) {
    const CHILD_SURFACE = new Set([
      "pid", "exitCode", "killed", "kill", "on", "once", "off",
      "removeListener", "unref", "ref", "stdout", "stderr",
    ]);
    const CHILD_CORE = new Set(["kill", "on", "stdout", "stderr", "unref", "exitCode"]);
    const props = checker.getPropertiesOfType(widened);
    let core = 0;
    const childShaped =
      props.length > 0 &&
      props.every((p) => {
        if (!CHILD_SURFACE.has(p.name)) return false;
        if (CHILD_CORE.has(p.name)) core++;
        return true;
      });
    if (childShaped && core >= 2) return CHILD_T;
  }
  if (flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection) && callSigs.length === 0) {
    if (declaredInterfaceOverDynamic(widened, ctx) || declaredPickOverDynamic(widened, ctx)) return JSVAL;
    // An interface implemented by one program class is that class (sole-class.ts, S157).
    const sole = soleClassInterfaceType(widened, ctx, (t) => mapRecordType(t, ctx), (t) => mapTypeStep(t, ctx));
    if (sole !== undefined) return sole;
    const viaAlias = mapGenericUtilityAlias(widened, ctx);
    if (viaAlias) return viaAlias;
    const record = mapRecordType(widened, ctx);
    if (record) return record;
  }
  // Unions. `boolean` is internally `true | false`, and narrowing produces
  // literal unions like `"a" | "b"` — parts that map to the SAME IR type
  // collapse (deduplicated by typeKey), so a single surviving arm is just
  // that type. Two or more distinct arms become a TAGGED union: the
  // typeKey-sorted arm list is interned (its identity), and an arm's index
  // in that list is its runtime tag. `undefined` and `null` PARTS become
  // the unit arms undefinedT/nullT — strictNullChecks spells optionality
  // as exactly these unions (`string | undefined`, `number | null`), and
  // union membership is the only position where the units are
  // representable. Deliberately unmapped: any other unmappable part
  // (poisons the union), void parts, func arms (closure identity vs tag
  // interplay, later). RECURSIVE unions (`type Tree = Leaf | { children:
  // Tree[] }`, the optional-field spelling `a?: A` of a mutually recursive
  // pair) map as NAMED RECURSIVE UNIONS: a back-reference to an in-progress
  // union answers a placeholder id whose arms fill in when this frame
  // completes — the ShapeRegistry knot, mirrored (identity per checker
  // type; context-sensitive frames stay fenced).
  if (widened.isUnionType()) {
    const knownRecursive = unions.recursiveUnionFor(widened);
    if (knownRecursive !== undefined) return { kind: "union", unionId: knownRecursive };
    if (unions.inProgress.has(widened)) {
      // A back-reference (see mapRecordMemo): the answer of every record
      // walk around it depends on the stack.
      mapRecordBackRefs++;
      return { kind: "union", unionId: unions.recursiveRef(widened) };
    }
    unions.inProgress.add(widened);
    const sensitivityAtEntry = contextResolutions;
    try {
      const byKey = new Map<string, IrType>();
      for (const part of widened.getTypes()) {
        // A `void` PART is inhabited only by undefined (`Promise<void> |
        // void` return types, `string | void`): it becomes the undefinedT
        // unit arm, exactly like an undefined part — the value either
        // exists or is undefined, and the union tag is the test. Standalone
        // void stays VOID (the return-position mapping above).
        if (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) {
          byKey.set(typeKey(UNDEFINED_T), UNDEFINED_T);
          continue;
        }
        if (part.flags & ts.TypeFlags.Null) {
          byKey.set(typeKey(NULL_T), NULL_T);
          continue;
        }
        // An UNINHABITED record arm — a required field of type `never`,
        // the `Result<never, E>` spelling of the ok/err helper idiom
        // (`ok = <T>(v: T): Result<T, never>`) — holds no value, so it
        // gets no arm: the union is its inhabited arms (SEMANTICS.md S135).
        // Mapping it would give the field the dead-read placeholder (f64),
        // and the helper's result would no longer re-tag into the
        // caller's `Result<T, E>`.
        if (isUninhabitedRecordArm(part, ctx.checker)) continue;
        // A SharedArrayBuffer PART beside an ArrayBuffer one (cosmokit's
        // `Source<ArrayBufferLike>` = ArrayBuffer | SharedArrayBuffer |
        // ArrayBufferView, flattened by the checker) is the ArrayBuffer arm:
        // no SharedArrayBuffer value ever exists here (the ArrayBufferLike
        // rule above).
        if (ctx.sharedDynamic === true && isStdlibBufferPart(part, "SharedArrayBuffer", ctx) &&
            widened.getTypes().some((q) => isStdlibBufferPart(q, "ArrayBuffer", ctx))) {
          byKey.set(typeKey(ARRAYBUFFER_T), ARRAYBUFFER_T);
          continue;
        }
        const mapped = mapType(part, ctx);
        // A jsval PART absorbs the union: `GeneratedFile | undefined` (a
        // package-declared arm) is one island handle — the engine's
        // undefined/null ARE handle values, and any data sibling is
        // representable in the engine too, so the handle is the one
        // runtime representation. Exactly tsc's own collapse for `any | T`
        // (which never even reaches here as a union). Sibling arms that
        // already mapped don't matter — and ones that would NOT map on
        // their own don't block the absorb either: a STATIC value of such
        // an arm flowing in still fences per-site at the marshal
        // (jsvalIn's boundary message).
        if (mapped?.kind === "jsval") return JSVAL;
        if (!mapped) {
          // Before failing the whole union, let a LATER jsval part absorb.
          for (const rest of widened.getTypes()) {
            if (mapType(rest, ctx)?.kind === "jsval") return JSVAL;
          }
          return null;
        }
        // An ArrayBufferView PART maps to the union of the view kinds
        // (`ArrayBuffer | ArrayBufferView`, cosmokit's Source): its arms
        // join this union's directly.
        if (mapped.kind === "union" && part.getSymbol()?.name === "ArrayBufferView") {
          for (const arm of unions.get(mapped.unionId)?.arms ?? []) byKey.set(typeKey(arm), arm);
          continue;
        }
        byKey.set(typeKey(mapped), mapped);
      }
      const arms = [...byKey.values()];
      // A single surviving UNIT arm cannot stand alone (degenerate — the
      // checker collapsed everything else away); anything else single is
      // just that type. A single arm UNDER A MINTED PLACEHOLDER cannot
      // stand either: back-references already handed out the union id, and
      // a one-armed union has no representation — fence the degenerate
      // recursive spelling honestly.
      if (arms.length === 1 && isUnitType(arms[0]!)) return null;
      if (arms.length === 1) {
        if (unions.recursivePending(widened)) return null;
        return arms[0]!;
      }
      // The `string | object`-family COLLAPSE (world unification lane 3):
      // a union with an 'object'/'unknown'/`{}`-flavored arm (dyn) beside
      // arms the checked-dynamic representation FAITHFULLY holds maps to
      // DYN WHOLESALE — the checked-dynamic tree's scalar kinds ARE the scalar arms (===,
      // typeof, switch dispatch all exact), typeof/Array.isArray/unit
      // narrowing on dyn already dispatches natively (dynTest +
      // maybeNarrow's validated scalar extraction), and engine-valued
      // arms ride the island kind (SCR_DYN_JSVAL), so no per-arm runtime
      // tag is ever needed and the component fence retires at these
      // sites. The domain is dynSubsumableUnionArm's: scalars, units, dyn
      // itself, and records/arrays inside the dynFrom conversion domain
      // (those enter as dyn data — the deep-copy stance, so identity and
      // mutation coupling with the source value end at the slot;
      // SEMANTICS.md). Arms with real typed representations whose
      // semantics would DEGRADE under the collapse — class instances,
      // Maps/Sets, functions (closure identity, `x === String`
      // narrowing), promises, regexes, generators, handles — keep their
      // existing union homes and fences below. A pending recursive
      // placeholder cannot collapse (back-references already hold the
      // union id); the degenerate recursive spelling keeps its fence.
      if (
        arms.some((a) => a.kind === "dyn") &&
        arms.every((a) => dynSubsumableUnionArm(a, ctx)) &&
        !unions.recursivePending(widened)
      ) {
        return DYN;
      }
      if (
        arms.some(
          (a) =>
            a.kind === "void" || a.kind === "union" ||
            // Map/Set arms stay out (like func against data arms: no
            // narrowing test — no discriminant fields on them). REGEX
            // arms map: `x instanceof RegExp` is their narrowing test
            // (the skip-utility `string | RegExp` shape), and the arm
            // rides the ref machinery like array regex elements.
            // Object keys unit: a Map/Set arm maps beside unit arms only
            // (`Set<T> | undefined` — the tag is the narrowing test),
            // the promise rule below.
            a.kind === "dyn" ||
            ((a.kind === "map" || a.kind === "set") && !arms.every((b) => b === a || isUnitType(b))) ||
            // Generator arms follow the map/set rule: no narrowing test.
            a.kind === "generator" ||
            // Func arms map beside ANY sibling: `typeof x === "function"`
            // is the narrowing against data arms (typeofAnswer knows every
            // arm kind), unit TAG tests cover the nullable-callback shape
            // (cb !== null, cb ?? f, cb?.()), and against FUNC siblings
            // (`StringConstructor | NumberConstructor` — the option-table
            // field) closures compare by pointer identity per tag
            // (unionEq), so `x === String` narrows. No restriction left.
            // Promise arms follow the func rule (typeof gives no test
            // against sibling data arms): only the promise-or-absent shape
            // maps — `Promise<T> | undefined`, and `Promise<T> | void`
            // return types whose void part became the undefined arm above.
            (a.kind === "promise" && !arms.every((b) => b === a || isUnitType(b))),
        )
      ) {
        return null;
      }
      arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
      if (unions.recursivePending(widened)) {
        // The knot closed through this union. A frame that resolved
        // through context-sensitive hooks (generic type parameters, mixin
        // instantiations) cannot intern by checker-type identity — the
        // same ts.Type answers differently per instantiation — so
        // recursive generic-open unions stay fenced.
        if (contextResolutions !== sensitivityAtEntry) return null;
        return { kind: "union", unionId: unions.finalizeRecursive(widened, arms) };
      }
      return { kind: "union", unionId: unions.intern(arms) };
    } finally {
      unions.inProgress.delete(widened);
    }
  }
  return null;
}

function mapRecordType(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { shapes } = ctx;
  // Discovering a recursive group's edges (discoverRecordGraph): every
  // record type the expansion reaches is an edge, answered by a stand-in.
  if (discoverState !== null) {
    discoverState.out.push(widened);
    return discoverState.standIn;
  }
  // A type whose recursive shape already finalized answers its id straight
  // off the registry (identity is per checker type; remapping would walk
  // the same members to the same answer).
  const knownRecursive = shapes.recursiveShapeFor(widened);
  if (knownRecursive !== undefined) return { kind: "record", shapeId: knownRecursive };
  // A member of the recursive group being mapped (mapRecursiveGroup): its
  // placeholder, whatever the stack.
  if (groupPending.has(widened)) {
    mapRecordBackRefs++;
    return { kind: "record", shapeId: shapes.recursiveRef(widened) };
  }
  // A BACK-REFERENCE to a shape currently being mapped (`interface
  // TreeNode { label: string; children: TreeNode[] }` reaching TreeNode
  // through its own field walk — directly or through arrays, unions,
  // optionals, Maps): the recursive knot. Answer a NAMED RECURSIVE SHAPE —
  // a placeholder shape-table entry whose fields fill in when the outer
  // frame completes (finalizeRecursive below). Backends represent records
  // as heap references, so the self-reference is an ordinary pointer.
  if (shapes.inProgress.has(widened)) {
    mapRecordBackRefs++;
    // The first back-reference to an INTERFACE on the stack: its frame
    // maps the type's whole strongly-connected group at once instead
    // (mapRecursiveGroup) — each member once, whatever the path.
    if (recursiveGroupsOn && frameHookDepth.get(widened) === hookDepth && groupEligible(ctx, widened)) {
      throw new GroupSignal(widened);
    }
    return { kind: "record", shapeId: shapes.recursiveRef(widened) };
  }
  {
    const exhausted = mapRecordExhausted.get(widened);
    if (exhausted !== undefined) {
      mapTypeBudgetTripped = true;
      throw new MapTypeBudgetError(exhausted);
    }
  }
  const memo = mapRecordMemo.get(widened);
  if (memo !== undefined && memo.ctx === ctx) return memo.answer;
  const backRefsAtEntry = mapRecordBackRefs;
  const depthCutsAtEntry = mapTypeDepthCuts;
  const sensitivityAtEntry = contextResolutions;
  let answer: IrType | null;
  try {
    answer = mapRecordTypeWalk(widened, ctx, sensitivityAtEntry);
  } catch (e) {
    if (!(e instanceof GroupSignal) || e.target !== widened) throw e;
    // The walk unwound to this frame (every frame between restored its
    // stack sets). Map the group; when it cannot be (see
    // mapRecursiveGroup), walk this type the per-path way.
    if (mapRecursiveGroup(widened, ctx)) {
      return { kind: "record", shapeId: shapes.recursiveShapeFor(widened)! };
    }
    groupFallback.add(widened);
    answer = mapRecordTypeWalk(widened, ctx, contextResolutions);
    mapRecordBackRefs++; // never memoized: the answer depends on the stack
  }
  if (mapRecordBackRefs === backRefsAtEntry && mapTypeDepthCuts === depthCutsAtEntry && contextResolutions === sensitivityAtEntry) {
    mapRecordMemo.set(widened, { ctx, answer });
  }
  return answer;
}

/* ── recursive groups (rea step 11 (B)) ──────────────────────────────────
 * The per-path walk cuts a cycle only where it re-reaches a record type ON
 * its stack, so which members of a mutually recursive group become knots
 * (recursive shapes) and which structural interns depends on the path,
 * and a large group (an AST's node interfaces) re-expands once per path.
 * Instead, the first back-reference to an interface on the stack hands
 * the whole group to its frame: discover the record-type graph reachable
 * from it (the mapper's own descent, side-effect-free —
 * discoverRecordGraph), take its strongly-connected component, mint a
 * placeholder for every interface member (in declaration order), map each
 * member's fields ONCE with every member answering its placeholder, and
 * finalize them all. Every later reference, in any request, answers the
 * finalized shape. Anonymous members (type literals) map structurally
 * through the knots, as before. A group that cannot map as one (a member
 * unmappable or answering a whole-type stand-in, a context-sensitive
 * mapping, a discovery past its caps) abandons its placeholders and maps
 * per path, exactly as before. TSINTER_RECURSIVE_GROUPS=off restores the
 * per-path walk everywhere (the verify harness compares the two). */
let recursiveGroupsOn = true;

function mapRecursiveGroup(root: ts.Type, ctx: TypeMapperCtx): boolean {
  const { shapes } = ctx;
  const graph = discoverRecordGraph(root, ctx);
  if (graph === null) return false;
  const group = strongComponentOf(root, graph);
  if (group.length === 1 && !(graph.get(root) ?? []).includes(root)) return false;
  const knots = group.filter(
    (t) =>
      isInterfaceRecord(ctx, t) &&
      shapes.recursiveShapeFor(t) === undefined &&
      !shapes.recursivePending(t) &&
      !shapes.inProgress.has(t) &&
      !groupPending.has(t) &&
      !groupFallback.has(t),
  );
  if (!knots.includes(root)) return false;
  knots.sort((a, b) => {
    const [fa, pa] = declOrderKey(ctx, a);
    const [fb, pb] = declOrderKey(ctx, b);
    return fa < fb ? -1 : fa > fb ? 1 : pa - pb;
  });
  for (const k of knots) {
    shapes.recursiveRef(k);
    groupPending.add(k);
  }
  const resolutionsAtEntry = contextResolutions;
  const depthAtEntry = mapTypeDepth;
  // Each member maps with the full depth allowance (members never recurse
  // into each other: they answer placeholders).
  mapTypeDepth = 1;
  let done = false;
  try {
    const parts: [ts.Type, RecordShapeParts][] = [];
    for (const k of knots) {
      shapes.inProgress.add(k);
      mapRecordStack.push(k);
      let inner: IrType | RecordShapeParts | null;
      try {
        inner = mapRecordTypeInner(k, ctx);
      } finally {
        shapes.inProgress.delete(k);
        mapRecordStack.pop();
      }
      if (inner === null || !("fields" in inner)) return false;
      parts.push([k, inner]);
    }
    if (contextResolutions !== resolutionsAtEntry) return false;
    for (const [k, inner] of parts) shapes.finalizeRecursive(k, inner.fields, inner.indexValue, inner.declaredOrder, undefined, inner.literalKeys);
    done = true;
    return true;
  } finally {
    mapTypeDepth = depthAtEntry;
    for (const k of knots) {
      groupPending.delete(k);
      if (!done) shapes.abandonRecursive(k);
    }
  }
}

let discoverState: { out: ts.Type[]; standIn: IrType; steps: number } | null = null;

function discoverRecordGraph(root: ts.Type, ctx: TypeMapperCtx): Map<ts.Type, ts.Type[]> | null {
  let sensitive = false;
  const shapes = new ShapeRegistry();
  const dctx: TypeMapperCtx = {
    ...ctx,
    shapes,
    unions: new UnionRegistry(),
    classNamer: () => "%discover",
    genericClassInstance: () => ({ kind: "object", className: "%discover" }),
    mixinClassInstance: () => null,
    mixinIntersectionInstance: () => null,
    ...(ctx.resolveTypeParam ? { resolveTypeParam: () => ((sensitive = true), null) } : {}),
    ...(ctx.resolveTypeParamTs ? { resolveTypeParamTs: () => ((sensitive = true), null) } : {}),
    ...(ctx.dynArmResultType ? { dynArmResultType: () => ((sensitive = true), null) } : {}),
  };
  const standIn: IrType = { kind: "record", shapeId: shapes.intern([], false) };
  const saved = {
    depth: mapTypeDepth,
    steps: mapTypeSteps,
    backRefs: mapRecordBackRefs,
    cuts: mapTypeDepthCuts,
    resolutions: contextResolutions,
    tripped: mapTypeBudgetTripped,
    stack: mapRecordStack.length,
    memo: mapRecordMemo.size,
    realShapes: ctx.shapes.shapes.length,
  };
  const edges = new Map<ts.Type, ts.Type[]>();
  const queue: ts.Type[] = [root];
  const seen = new Set<ts.Type>([root]);
  let steps = 0;
  // Each expansion starts with the full depth allowance, wherever the
  // group was triggered (a deep trigger must not starve the edges).
  mapTypeDepth = 1;
  try {
    while (queue.length > 0) {
      if (edges.size >= DISCOVER_NODE_CAP) return null;
      const t = queue.shift()!;
      discoverState = { out: [], standIn, steps };
      try {
        mapRecordTypeInner(t, dctx);
      } catch (e) {
        if (e instanceof DiscoverAbort) return null;
        throw e;
      } finally {
        steps = discoverState.steps;
        const out = discoverState.out;
        discoverState = null;
        edges.set(t, out);
        for (const o of out) {
          if (!seen.has(o)) {
            seen.add(o);
            queue.push(o);
          }
        }
      }
    }
    if (sensitive || contextResolutions !== saved.resolutions) return null;
    return edges;
  } finally {
    const leaked =
      mapTypeDepth !== 1 || mapTypeSteps !== saved.steps || mapRecordStack.length !== saved.stack ||
      mapRecordMemo.size !== saved.memo || ctx.shapes.shapes.length !== saved.realShapes;
    mapTypeDepth = saved.depth;
    mapRecordBackRefs = saved.backRefs;
    mapTypeDepthCuts = saved.cuts;
    contextResolutions = saved.resolutions;
    mapTypeBudgetTripped = saved.tripped;
    // The verify harness (TSINTER_RECURSIVE_GROUPS_VERIFY) asserts the
    // discovery left nothing behind in the real mapper's state.
    if (leaked && process.env.TSINTER_RECURSIVE_GROUPS_VERIFY) {
      throw new Error("tsinter internal: recursive-group discovery changed the type mapper's state");
    }
  }
}
