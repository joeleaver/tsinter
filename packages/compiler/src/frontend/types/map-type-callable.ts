/* mapTypeInner's callable and record mapper (map-type.ts). */
import { declaredInterfaceOverDynamic, declaredPickOverDynamic } from "../declared-dynamic.js";
import * as ts from "../ts7/adapter.js";
import { type IrType, CHILD_T, DYN, funcOf, JSVAL, VOID } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { mapGenericUtilityAlias, mapHybridCallableIntersection } from "./generic-forms.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { soleClassInterfaceType } from "./sole-class.js";
import { soleName } from "./sole-member.js";
import { bodyReadsArgumentsLocal, withUndefinedArm } from "./type-queries.js";
import { isMappingRoot, mapType, mapTypeStep, mapRecordType } from "./map-type.js";

/** Function types and callable intersections, declared callables, and
 * records (the sole-class interface rule, utility aliases, mapRecordType). */
export function mapCallableOrRecordType(
  ctx: TypeMapperCtx,
  checker: ts.TypeChecker,
  widened: ts.Type,
  flags: ts.TypeFlags,
  psym: ts.Symbol | undefined,
): IrType | null | undefined {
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
  // An overloaded function that a closed slot holds is its body
  // (sole-member.ts).
  const body = callSigs.length > 1 ? (ctx.soleLiterals?.own.bodyOf(callSigs) ?? null) : null;
  const sig = body !== null ? checker.getSignatureFromDeclaration(body) : callSigs.length === 1 ? callSigs[0]! : undefined;
  if (sig !== undefined) {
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
    let restAbi: "array" | "jsval" | undefined;
    const sigParams = sig.getParameters();
    for (const p of sigParams) {
      const decl = checker.valueDeclarationOf(p);
      if (decl && ts.isParameter(decl) && decl.dotDotDotToken) {
        // GH #725: a TYPED rest (`...xs: T[]`, or a tuple) is the spelled
        // rest ABI — the last parameter is the rest array itself, packed
        // by every call through the value (restAbi "array", types.ts).
        // An `unknown[]`/`any[]` rest is the dynamic value itself on the
        // one-world lanes — the ISLAND rest (restAbi "jsval"), exactly the
        // parameter shape a lambda spelling it takes (calls/params.ts).
        const restMapped = typedRestParamType(checker.getTypeOfSymbol(p), ctx, decl);
        if (restMapped === null || p !== sigParams[sigParams.length - 1]) return null;
        params.push(restMapped.type);
        restAbi = restMapped.abi;
        continue;
      }
      const optional =
        decl !== undefined &&
        ts.isParameter(decl) &&
        (decl.questionToken !== undefined || decl.initializer !== undefined);
      let pt = mapParameterType(p, ctx);
      const armP = decl !== undefined && ts.isParameter(decl) && ctx.dynArmParamType !== undefined ? ctx.dynArmParamType(decl) : null;
      if (armP !== null && pt !== null) pt = armP;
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
      if (pt.kind === "void") {
        ctx.droppedVoid?.(p, widened, mappingParameter, isMappingRoot(widened));
        continue;
      }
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
    if (restAbi !== undefined) return body !== null ? null : { kind: "func", params, ret, rest: true, restAbi };
    return body !== null ? { kind: "func", params, ret, sole: soleName(body) } : funcOf(params, ret);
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
  return undefined;
}

/** The parameter whose type is being mapped, the innermost one. */
let mappingParameter: ts.Symbol | undefined;

function mapParameterType(p: ts.Symbol, ctx: TypeMapperCtx): IrType | null {
  const outer = mappingParameter;
  mappingParameter = p;
  try {
    return mapType(ctx.checker.getTypeOfSymbol(p), ctx);
  } finally {
    mappingParameter = outer;
  }
}

/** The ABI type of a rest parameter in a function type, and its spelled
 * rest ABI (types.ts): a typed rest's array, or its tuple's record — what
 * a direct call's completeArgs packs ("array") — or, on a dynamic world,
 * the island rest's engine array for a rest whose whole type maps to the
 * dynamic value (`unknown[]`, `any[]` — "jsval", the islandRest shape
 * calls/params.ts gives a TS-source parameter). Null for any other
 * mapping (an unmappable element, a JS-source dynamic rest): those keep
 * the fence. */
export function typedRestParamType(
  t: ts.Type,
  ctx: TypeMapperCtx,
  decl: ts.ParameterDeclaration,
): { type: IrType; abi: "array" | "jsval" } | null {
  const mapped = mapType(t, ctx);
  if (mapped === null) return null;
  if (mapped.kind === "array") return { type: mapped, abi: "array" };
  if (mapped.kind === "record" && ctx.checker.isTupleType(t)) return { type: mapped, abi: "array" };
  if (mapped.kind === "jsval" && ctx.dynamic && !isJsSourceFile(decl.getSourceFile())) return { type: JSVAL, abi: "jsval" };
  return null;
}
