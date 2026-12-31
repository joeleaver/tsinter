/* mapTypeInner's structural mappers (map-type.ts): declaration-file types,
 * arrays and tuples, then classes and their static sides. */
import { foreignDtsDecl } from "./program-dts.js";
import { declaredClassOverDynamic } from "../declared-dynamic.js";
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  arrayOf,
  DYN,
  F64,
  JSVAL,
  RUNTIME_EMITTER_CLASS,
  RUNTIME_ERROR_CLASSES,
  RUNTIME_STREAM_CLASSES,
  STRING,
} from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { arrayCoreOf, arrayIfaceCoreOf, tupleCoreOf } from "./array-core.js";
import { declaredDynamicSymbol, classExprNeverRegisters } from "./provenance.js";
import { unitOnlyUnion } from "./type-queries.js";
import { bumpContextResolutions, mapType } from "./map-type.js";

/** Types a shipped declaration file declares (the declaration-file fence),
 * arrays, tuples, array-like interfaces and intersections, and the
 * `string & {}` suggestion idiom. */
export function mapForeignOrArrayType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  unions: TypeMapperCtx["unions"],
  widened: ts.Type,
): IrType | null | undefined {
  // Types DECLARED by a shipped .d.ts — an npm package's, or a LOCAL
  // declaration file describing sibling JS the program loads dynamically
  // (an Emscripten factory's .d.mts): the .d.ts is trusted as the type
  // surface, but the values behind it live in the embedded engine — under
  // --dynamic they are island handles (jsval), and every operation on them
  // rides the engine ops with validated exits at typed boundaries.
  // Primitives/arrays/etc. REACHED THROUGH such types keep their
  // structural mapping (they were handled earlier in mapTypeInner or recurse normally); this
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
      return !ctx.isStdlibFile(sf) && foreignDtsDecl(d, ctx);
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
  // reference, exactly JS's function identity. Sets and Maps are
  // elements behind a refusal lift (GH #1176); url and the other opaque
  // handles stay unsupported.
  if (checker.isArrayType(widened)) {
    const elemTs = checker.getTypeArguments(widened as ts.TypeReference)[0];
    if (!elemTs) return null;
    return arrayCoreOf(elemTs, ctx);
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
    return tupleCoreOf(args, ctx);
  }
  // An interface extending Array/ReadonlyArray with named members, or an
  // array or tuple intersected with object members: its core
  // (array-core.ts; the members live in the value's extras table).
  const arrayIface = arrayIfaceCoreOf(widened, ctx);
  if (arrayIface !== undefined) return arrayIface;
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
  return undefined;
}

/** Class instances (and refined handle intersections, mixin instances),
 * declared-dynamic types, the class static side, and constructor-signature
 * types. */
export function mapClassType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  classNamer: TypeMapperCtx["classNamer"],
  widened: ts.Type,
): IrType | null | undefined {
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
        bumpContextResolutions();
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
        bumpContextResolutions();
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
        bumpContextResolutions();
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
      const instTs = checker.getReturnTypeOfSignature(ctorSigs[0]!);
      const inst = mapType(instTs, ctx);
      if (
        inst?.kind === "object" &&
        !RUNTIME_ERROR_CLASSES.has(inst.className) &&
        inst.className !== RUNTIME_EMITTER_CLASS &&
        !RUNTIME_STREAM_CLASSES.has(inst.className)
      ) {
        return { kind: "classval", className: inst.className };
      }
      // A constructor type building a typed array (`Kind: new (list:
      // ArrayLike<number>) => A` with A a Float32Array, Playweft's mesh.ts)
      // holds the typed-array constructor's box (typed-ctor-value.ts):
      // the dynamic value, so `new Kind(list)` is the dynamic construct
      // (backend/wasm/dyn-typed-ctor.ts), exiting into the bytes type.
      // Only the five typed-array kinds have such a box: a DataView or a
      // Buffer is a bytes type too, but `DataView` itself (its lib
      // constructor interface has one construct signature) is not a box.
      if (inst?.kind === "bytes" && ctx.sharedDynamic === true && isLibTypedArrayType(instTs, ctx)) return JSVAL;
    }
  }
  return undefined;
}

/** The typed-array kinds whose constructors are values on the one-world
 * lanes (S043's item-10 PR 2 clause): the lib's own interfaces only. */
const TYPED_ARRAY_CTOR_NAMES: ReadonlySet<string> = new Set([
  "Uint8Array", "Uint32Array", "Int32Array", "Float32Array", "Float64Array",
]);

function isLibTypedArrayType(t: ts.Type, ctx: TypeMapperCtx): boolean {
  const sym = t.getSymbol();
  if (sym === undefined || !TYPED_ARRAY_CTOR_NAMES.has(sym.name)) return false;
  return ctx.checker.declarationsOf(sym).some((d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()));
}
