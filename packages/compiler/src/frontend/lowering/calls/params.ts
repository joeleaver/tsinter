/* Parameter shapes and call-site completion: how each parameter takes part
 * in a call (required, omittable, rest), and completing every call to the
 * one full signature (explicit undefined ≡ omission). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrType, JSVAL, SrcLoc, UNDEFINED_T, arrayOf, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { dynArmParam } from "../dyn-arm.js";
import { undefCallSpreadGuard } from "../exprs/undef-guards.js";

/** How a parameter participates in CALL-SITE COMPLETION (the frontend
 * completes every call to the one full signature, so the IR and backends
 * stay count-exact — see docs/ir.md). `required` params must be passed;
 * `omittable` params (declared `x?: T` or `x: T = e`) may be omitted by a
 * trailing-suffix call, and the frontend appends the interned undefined arm;
 * `rest` (always last) receives the surplus arguments packed into one array
 * literal at each call site. */
export type ParamMode = "required" | "omittable" | "rest" | "dynRest" | "islandRest";

/** One parameter of a signature, as call sites and callee prologues see it.
 * `type` is the ABI type — what the emitted C parameter carries: the
 * checker's `T | undefined` union for `x?: T`, a synthesized `T | undefined`
 * union for `x: T = e`, `T[]` for `...xs: T[]`, the plain declared type
 * otherwise. `bodyType` is present exactly for DEFAULTED params: the plain T
 * the body sees after the prologue applies the default (see declareParams). */
export interface ParamShape {
  type: IrType;
  mode: ParamMode;
  bodyType?: IrType;
}

export interface FnSig {
  name: string;
  params: ParamShape[];
  /** Call-site result type — Promise<inner> for async functions, the
   * generator type for generator functions. */
  returnType: IrType;
  /** Async: the IrFunction's returnType is the promise's INNER type. */
  isAsync?: boolean;
  /** Generator: the IrFunction's returnType is the TReturn channel; the
   * yield/next channels ride here (IrFunction.generator's exact shape). */
  generator?: { yieldT: IrType; nextT: IrType };
}

/** The func type of a function VALUE with these parameter shapes — the
 * one spelling every value site uses (lambdas, declared functions, object-
 * literal methods, generic instances, static methods). `params` is the
 * completed ABI list: a dynRest slot stays out of it (the boxed thunk fills
 * the hidden trailing dyn array — `rest`), an island rest's engine array
 * and a typed rest's array or tuple stay IN it as the last parameter, the
 * spelled forms (restAbi "jsval" / "array", GH #725) whose every call packs
 * the surplus into that slot. `variadic` marks a zero-param function body
 * reading `arguments`, which takes the dynRest ABI. */
export function funcTypeOfShapes(
  shapes: readonly ParamShape[],
  ret: IrType,
  variadic = false,
): IrType & { kind: "func" } {
  const dynRest = variadic || shapes.some((s) => s.mode === "dynRest");
  const islandRest = shapes.some((s) => s.mode === "islandRest");
  const typedRest = shapes.some((s) => s.mode === "rest");
  return {
    kind: "func",
    params: shapes.filter((s) => s.mode !== "dynRest").map((s) => s.type),
    ret,
    ...(dynRest || islandRest || typedRest ? { rest: true as const } : {}),
    ...(islandRest ? { restAbi: "jsval" as const } : typedRest ? { restAbi: "array" as const } : {}),
  };
}

/** One parameter's ParamShape — the shared signature-shaped collection
   * point for function declarations, methods, constructors, and lambdas
   * (generic declarations defer to their call sites, where the resolved
   * types exist; see lowerGenericCall).
   *
   * - `x?: T`: the checker already types the param `T | undefined` under
   *   strictNullChecks, so the ABI type IS that union and the body narrows
   *   with `!== undefined` like any union local.
   * - `x: T = e`: the ABI type is a synthesized `T | undefined` union (the
   *   caller may omit the arg or pass undefined — both trigger the default,
   *   JS-exact); the body sees plain T through the two-local prologue
   *   (declareParams). A single-arm T narrows in the prologue; a UNION T
   *   re-tags through the interned retag helper (the undefined arm is the
   *   one stranded case, unreachable from the else-branch by construction).
   * - `...xs: T[]`: the ABI type is the array; call sites pack the surplus.
   */
  export function paramShape(L: Lowerer, param: ts.ParameterDeclaration): ParamShape {
    // Island-handle params (a then-handler receiving a dynamic import's
    // namespace handle — markJsvalHandlerParams): jsval, whatever the
    // contextual type spelled.
    if (ts.isIdentifier(param.name) && L.jsvalParamOverrides.has(param)) {
      return { type: JSVAL, mode: param.questionToken ? "omittable" : "required" };
    }
    // Unit U2a (dyn-arm.ts): a function literal's parameter on the dynamic
    // arm holds the dynamic argument itself.
    if (ts.isIdentifier(param.name) && !param.dotDotDotToken && dynArmParam(L, param)) {
      // (A JavaScript source's in checked-dynamic storage: S014's U1b amendment.)
      const t = isJsSourceFile(param.getSourceFile()) ? DYN : JSVAL;
      // A defaulted one (S125 A4 extension: deepseek's `previous = []`) picks
      // its default on the dynamic tier's undefined (declareParams).
      if (param.initializer) return { type: t, mode: "omittable", bodyType: t };
      return { type: t, mode: param.questionToken ? "omittable" : "required" };
    }
    if (L.dynParamOverrides.has(param) && (ts.isIdentifier(param.name) || (!param.initializer && !param.dotDotDotToken && !param.questionToken))) {
      // (an ARRAY pattern too — `([, value]) =>` over a dynamic array's
      // elements: the slot holds the dynamic element, the prologue
      // destructures it through the dynamic iteration pack)
      return { type: DYN, mode: param.questionToken ? "omittable" : "required" };
    }
    if (!ts.isIdentifier(param.name)) {
      // A destructuring pattern parameter — `([label, value]) => ...`,
      // `({ x }) => ...`. The ABI slot carries the SOURCE value (the
      // tuple/array/record itself); the callee prologue desugars the reads
      // through the declaration-destructuring machinery (declareParams →
      // lowerBindingPattern), so the fences inside patterns (computed
      // keys, class-instance sources, union sources) are the declaration
      // fences verbatim. A rest parameter bound to a pattern would need
      // the packing machinery on top — fenced.
      if (param.questionToken) {
        L.unsupported("SC1031", param, "optional destructuring pattern parameters");
      }
      if (param.dotDotDotToken) {
        // A REST parameter bound to a pattern (`(...[[k1, v1]]: [string,
        // number][])`): the ABI packs the surplus arguments into one
        // array exactly like an identifier rest param; the prologue then
        // destructures the packed array through the declaration
        // machinery (declareParams → lowerBindingPattern).
        const type = L.irTypeOf(param.name);
        const tupleRest = type.kind === "record" && L.shapes.get(type.shapeId)?.tuple === true;
        if (type.kind !== "array" && !tupleRest) L.badType(param.name, L.typeOf(param.name));
        return { type, mode: "rest" };
      }
      if (param.initializer) {
        // A WHOLE-PATTERN default (`({ x } = { x: 1 }) => ...`): the ABI
        // slot arms the pattern's type with undefined, exactly the
        // identifier-param default below; the callee prologue picks the
        // default when the argument was omitted or undefined, then the
        // pattern destructures the picked value (declareParams).
        const raw = L.irTypeOf(param.name);
        // A DYNAMIC-TIER pattern source (`function f({} = a)` with
        // `a: any` — jsval for island values, dyn for the checked-dynamic
        // dyn): the slot holds its tier's undefined DIRECTLY, so the ABI
        // is the slot itself — no synthesized union; the prologue tests
        // undefined at runtime (declareParams).
        if (raw.kind === "dyn" || raw.kind === "jsval") {
          return { type: raw, mode: "omittable", bodyType: raw };
        }
        const bodyType = L.stripUndefinedArm(raw);
        L.checkDefaultParamBodyType(param, bodyType);
        const abi = bodyType.kind === "union" ? L.withUndefinedArmOf(bodyType) : L.withUndefinedArm(bodyType);
        if (!abi) {
          L.badType(param.name, L.typeOf(param.name)); // defensive: unknown union id
        }
        return { type: abi, mode: "omittable", bodyType };
      }
      return { type: L.irTypeOf(param.name), mode: "required" };
    }
    if (param.dotDotDotToken) {
      // A JS rest param with no static element type (`(...args)` — any[]):
      // the VARIADIC dyn form. The lifted function takes one trailing dyn
      // ARRAY param the dyn call thunk fills with the call's surplus
      // arguments; the binding is that array (dynRest — funcType marks
      // `rest`, and the value only ever calls through the boxed thunk).
      if (isJsSourceFile(param.getSourceFile())) {
        const restMapped = L.mapTypeOf(L.typeOf(param.name));
        // `any[]` under --dynamic maps to an island-element array — that
        // is inference residue, not element information; the binding is
        // the ENGINE's own arguments array (an island handle) and the
        // value crosses as a REST host function (the withPlugins
        // `async (...args) =>` shape). Static builds keep the variadic
        // dyn form for every unmappable JS rest.
        // (The engine's own arguments array: only with the engine — a JS
        // source on the one-world lanes keeps the variadic dyn form, U1b.)
        if (restMapped?.kind === "jsval" && L.engine) {
          return { type: JSVAL, mode: "islandRest" };
        }
        if (restMapped?.kind !== "array") {
          return { type: DYN, mode: "dynRest" };
        }
      }
      const type = L.irTypeOf(param.name);
      // An `any[]` rest (`...args: any[]`) IS the island array itself
      // (SEMANTICS.md S014's unit-H amendment): the binding is a fresh
      // engine array per call, exactly the JS `(...args)` island form.
      if (type.kind === "jsval" && (L.engine || (L.dynamic && !isJsSourceFile(param.getSourceFile())))) return { type: JSVAL, mode: "islandRest" };
      // A TUPLE-typed rest (`...args: [number, string]`) is the tuple's
      // record, packed positionally like the pattern form above (tsc pins
      // every call to the tuple's arity); generic rest is the generic
      // path's business. Anything else here is unmappable.
      const tupleRest = type.kind === "record" && L.shapes.get(type.shapeId)?.tuple === true;
      if (type.kind !== "array" && !tupleRest) L.badType(param.name, L.typeOf(param.name));
      return { type, mode: "rest" };
    }
    if (param.initializer) {
      const raw = L.irTypeOf(param.name);
      // A DYNAMIC-TIER defaulted param (`function f(x = a)` with `a: any`
      // — tsc types x any; jsval for island values, dyn for the checked-
      // dynamic dyn): the slot holds its tier's undefined directly, so
      // the ABI is the slot itself and the prologue's default test is the
      // runtime undefined test (declareParams).
      if (raw.kind === "dyn" || raw.kind === "jsval") {
        return { type: raw, mode: "omittable", bodyType: raw };
      }
      // A default that may ITSELF be undefined (`x = process.env.FOO`):
      // tsc keeps undefined in the body's type, so there is nothing to
      // narrow — the ABI union IS the body type and the prologue passes a
      // present argument through unchanged (declareParams's pass-through
      // branch). The generic strip-and-narrow below would demand a
      // `string`-typed default and fence on the union re-tag.
      if (L.bareUndefinedArmedUnion(raw)) {
        const initT = L.mapTypeOf(L.typeOf(param.initializer));
        if (initT && (initT.kind === "undefinedT" || L.bareUndefinedArmedUnion(initT))) {
          return { type: raw, mode: "omittable", bodyType: raw };
        }
      }
      const bodyType = L.stripUndefinedArm(raw);
      L.checkDefaultParamBodyType(param, bodyType);
      // A UNION body type (`tlds: string | string[] = "localhost"`) arms
      // the ABI with undefined ON TOP of the body's arms; the prologue
      // re-tags a present argument back into the body union (undefined
      // sorts last among arm typeKeys in practice, so the mapping is
      // usually the identity prefix — the interned retag helper handles
      // any order).
      const abi = bodyType.kind === "union" ? L.withUndefinedArmOf(bodyType) : L.withUndefinedArm(bodyType);
      if (!abi) {
        L.badType(param.name, L.typeOf(param.name)); // defensive: unknown union id
      }
      return { type: abi, mode: "omittable", bodyType };
    }
    const type = L.irTypeOf(param.name);
    if (param.questionToken && !L.bareUndefinedArmedUnion(type) && type.kind !== "dyn" && type.kind !== "jsval") {
      // `x?: unknown` where unknown came from an annotation: undefined is
      // absorbed into the hole type, so no undefined ARM exists — but a
      // checked-dynamic slot holds the dyn undefined directly (`bar?: any`
      // — an omitted call passes it, undefinedArgFor), and an island slot
      // the engine's own undefined likewise (`options?: [string?]` — an
      // optional-tuple param, jsval-mapped), so dyn and jsval params stay
      // omittable.
      L.unsupported("SC1090", param, `optional parameters of type '${L.fmt(type)}'`);
    }
    // `return(v: undefined)`: the close of an iterator passes nothing
    // (classes/iterator-close.ts), and a type that is only undefined has no
    // slot, so the parameter holds the dynamic world's.
    if (L.sharedDynamic && (type.kind === "void" || isUnitType(type)) && ts.isMethodDeclaration(param.parent) && (ts.isClassDeclaration(param.parent.parent) || ts.isClassExpression(param.parent.parent)) &&
      ts.isIdentifier(param.parent.name) && param.parent.name.text === "return") {
      return { type: JSVAL, mode: param.questionToken ? "omittable" : "required" };
    }
    return { type, mode: param.questionToken ? "omittable" : "required" };
  }

/** ParamShapes for a whole parameter list. */
/** A `this` PARAMETER declaration (`function f(this: void, x: {}) ...`)
   * — type-world only: tsc types the receiver with it, callers never pass
   * it, and signature.getParameters() excludes it. The syntactic walks
   * (paramShapes, declareParams) skip it with this predicate so ABI slots
   * and call completion stay aligned with what JS actually passes. */
  export function isThisParameter(param: ts.ParameterDeclaration): boolean {
    return ts.isIdentifier(param.name) && param.name.text === "this";
  }

  export function paramShapes(L: Lowerer, params: readonly ts.ParameterDeclaration[]): ParamShape[] {
    return params.filter((p) => !isThisParameter(p)).map((param) => L.paramShape(param));
  }

/** The fences on a defaulted parameter's body type: it becomes the value
   * arm of the synthesized `T | undefined` ABI union, so it must be a valid
   * single arm. func and Set ARE valid here: the ABI union's only test is
   * the prologue's own undefined-tag check (never a user narrowing, which
   * is what keeps map/set out of general unions), so `runner: Runner =
   * defaultRunner` and `skip: Set<string> = new Set()` arm like any ref
   * kind — the nullable-callback union shape, built by the compiler. */
  export function checkDefaultParamBodyType(L: Lowerer, param: ts.ParameterDeclaration, bodyType: IrType): void {
    if (
      bodyType.kind === "void" ||
      bodyType.kind === "map" ||
      bodyType.kind === "regex" ||
      bodyType.kind === "dyn" ||
      bodyType.kind === "jsval" ||
      isUnitType(bodyType)
    ) {
      L.unsupported(
        "SC1090",
        param,
        `parameter default values on '${L.fmt(bodyType)}'-typed parameters`,
      );
    }
  }

/** CALL-SITE COMPLETION — the frontend half of the one-signature contract
   * (docs/ir.md): every call lowers to exactly the callee's full ABI
   * parameter list, so backends and the validator stay count-exact and no
   * runtime arity machinery exists. Omitted trailing args for omittable
   * params become the interned undefined arm (which is also what an
   * explicitly-passed `undefined` wraps to — both trigger a default, JS-
   * exact); a rest param packs the surplus args (possibly zero) into one
   * array literal, evaluated in source order at the call site. */
  export function completeArgs(L: Lowerer, argNodes: readonly ts.Expression[],
    shapes: readonly ParamShape[],
    loc: SrcLoc,
    blame: ts.Node,
    /** Pre-lowered values virtually PREPENDED to the argument list — the
     * tagged-template strings object, which has no ts.Expression to lower
     * (lowerTaggedTemplate builds it). Each rides the same slot-directed
     * coercion an ordinary argument gets (coerceInto against its shape,
     * DYN conversion in a dyn rest, element coercion in a typed rest). */
    leading?: readonly IrExpr[],): IrExpr[] {
    type ArgSource = ts.Expression | { ir: IrExpr };
    const isIr = (s: ArgSource | undefined): s is { ir: IrExpr } =>
      s !== undefined && !("kind" in s);
    const sources: readonly ArgSource[] =
      leading && leading.length > 0 ? [...leading.map((ir) => ({ ir })), ...argNodes] : argNodes;
    const restAt = shapes.findIndex((s) => s.mode === "rest" || s.mode === "dynRest" || s.mode === "islandRest");
    const positional = restAt >= 0 ? shapes.slice(0, restAt) : [...shapes];
    const out: IrExpr[] = positional.map((shape, i) => {
      const src = sources[i];
      if (isIr(src)) return L.coerceInto(blame, src.ir, shape.type);
      const arg = src;
      if (arg && ts.isSpreadElement(arg)) {
        // A spread landing on FIXED parameter positions would need the
        // array's length to decide arity at runtime — the compile-time
        // completion has no home for that. Spreads fill REST slots only.
        L.unsupported(
          "SC1090",
          arg,
          "spread arguments into fixed parameter positions (a spread can only fill a rest parameter)",
        );
      }
      if (arg) return L.lowerExprExpecting(arg, shape.type);
      if (shape.mode !== "omittable") {
        // A missing argument for a CHECKED-DYNAMIC param (an implicit-any
        // JS signature called short — `mustCall(fn)` with `expected`
        // omitted): JS fills undefined, and the dyn slot holds exactly
        // that — the undefined dyn value. tsc's arity families don't gate
        // .js builds (SEMANTICS.md 116), so the completion lands here.
        if (shape.type.kind === "dyn") {
          return { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc };
        }
        // One world (U1b): an island-typed param takes the island's undefined.
        if (L.sharedDynamic && shape.type.kind === "jsval") {
          return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
        }
        // tsc's arity checking admits omitting only the omittable suffix;
        // reaching here means a call form we don't model — defensive.
        L.unsupported("SC1090", blame, "this call form");
      }
      return L.undefinedArgFor(shape.type, loc, blame);
    });
    if (restAt >= 0 && shapes[restAt]!.mode === "islandRest") {
      // The ISLAND variadic pack: surplus arguments marshal into one
      // fresh ENGINE array — exactly what the REST host-call adapter
      // hands the closure for indirect calls.
      const elems = sources.slice(restAt).map((a): IrExpr => {
        if (isIr(a)) return L.coerceInto(blame, a.ir, JSVAL);
        if (ts.isSpreadElement(a)) {
          L.unsupported("SC1090", a, "spread arguments into an island rest parameter");
        }
        return L.lowerExprExpecting(a, JSVAL);
      });
      out.push({ kind: "jsOp", op: "arrLit", args: elems, type: JSVAL, loc });
    } else if (restAt >= 0 && shapes[restAt]!.mode === "dynRest") {
      // The VARIADIC dyn pack (a JS `...args` with no static element
      // type, or the synthetic `arguments` slot): surplus arguments
      // convert through the dyn boundary into one fresh dyn array —
      // exactly what the boxed call thunk builds for indirect calls.
      const elems = sources.slice(restAt).map((a): IrExpr => {
        if (isIr(a)) return L.coerceInto(blame, a.ir, DYN);
        if (ts.isSpreadElement(a)) {
          L.unsupported("SC1090", a, "spread arguments into a dynamic rest parameter");
        }
        return L.lowerExprExpecting(a, DYN);
      });
      out.push({ kind: "dynArrLit", elems, type: DYN, loc });
    } else if (restAt >= 0) {
      const restType = shapes[restAt]!.type;
      // A TUPLE-typed rest (`(...[x, y]: [number, number])` — the pattern
      // rest form): tsc pins the call to exactly the tuple's arity, so
      // the pack is a positional record literal. Spreads stay fenced —
      // their length is a runtime fact the fixed shape cannot take.
      if (restType.kind === "record") {
        const tupleShape = L.shapes.get(restType.shapeId);
        if (tupleShape?.tuple) {
          const rest = sources.slice(restAt);
          if (rest.some((a) => !isIr(a) && ts.isSpreadElement(a)) || rest.length !== tupleShape.fields.length) {
            L.unsupported("SC1090", blame, "spread or arity-mismatched arguments into a tuple-typed rest parameter");
          }
          out.push({
            kind: "recordLit",
            fields: rest.map((a, i) => {
              const f = tupleShape.fields.find((x) => x.name === String(i))!;
              return { name: f.name, value: isIr(a) ? L.coerceInto(blame, a.ir, f.type) : L.lowerExprExpecting(a, f.type) };
            }),
            type: restType,
            loc,
          });
          return out;
        }
      }
      if (restType.kind !== "array") L.unsupported("SC1090", blame, "this call form");
      // The rest pack is a fresh array per call; surplus SPREADS copy
      // their elements in (JS-exact — `f(a, ...xs, b, ...ys)` packs in
      // order, sources untouched).
      const spreads: number[] = [];
      const elems = sources.slice(restAt).map((a, i) => {
        if (isIr(a)) return L.coerceInto(blame, a.ir, restType.elem);
        if (ts.isSpreadElement(a)) {
          // GH #104 (SEMANTICS.md S119): V8's call-spread TypeError over a
          // slot holding undefined.
          let src = undefCallSpreadGuard(L, L.lowerExpr(a.expression), a.expression, locOf(a));
          // A same-element Set spread drains first (setIntrinsic toArray).
          if (src.type.kind === "set" && typeEquals(src.type.elem, restType.elem)) {
            src = { kind: "setIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(src.type.elem), loc: locOf(a) };
          }
          // A CLASS ITERABLE spread (`foo(...new SymbolIterator)`) drains
          // through its protocol into a fresh array (classIteratorDrainCall).
          if (src.type.kind === "object") {
            const drained = L.classIteratorDrainCall(src, locOf(a), restType.elem);
            if (drained) src = drained;
          }
          // Same-family arrays whose element lifts reshape through the
          // interned width helper (the array-literal spread rule).
          if (src.type.kind === "array" && !typeEquals(src.type, restType)) {
            const w = L.widthCoerce(src, restType);
            if (w) src = w;
          }
          if (!typeEquals(src.type, restType)) {
            L.unsupported(
              "SC1090",
              a,
              `spreading '${L.fmt(src.type)}' into a '${L.fmt(restType)}' rest parameter (only a same-element-type array spreads)`,
            );
          }
          spreads.push(i);
          return src;
        }
        return L.lowerExprExpecting(a, restType.elem);
      });
      out.push({ kind: "arrayLit", elems, ...(spreads.length > 0 ? { spreads } : {}), type: restType, loc });
    } else {
      // Surplus args without a rest param: JS evaluates them in order and
      // DROPS them (tsc's arity families don't gate .js builds —
      // SEMANTICS.md 116, so `f(a, b, c, d)` against `function f(a, b, c)`
      // reaches here). The completed call has no slot for them — pushing
      // them through would break the one-signature contract (the validator
      // catches exactly that). Effect-free lowerings (literals, plain
      // reads, closures — the recordLit drop-field list) drop at compile
      // time, JS-exact; an EFFECTFUL surplus (a call, an await, an
      // assignment) has no evaluation slot in an expression-position
      // completion, so it fences by name rather than silently not running.
      for (let i = positional.length; i < sources.length; i++) {
        const a = sources[i]!;
        if (isIr(a)) continue; // pre-lowered leading values are effect-free
        if (ts.isSpreadElement(a)) {
          L.unsupported(
            "SC1090",
            a,
            "spread arguments into fixed parameter positions (a spread can only fill a rest parameter)",
          );
        }
        const v = L.lowerExpr(a);
        if (
          v.kind !== "unitLit" && v.kind !== "numLit" && v.kind !== "strLit" &&
          v.kind !== "boolLit" && v.kind !== "varRef" && v.kind !== "closure"
        ) {
          L.unsupported(
            "SC1090",
            a,
            "surplus arguments with side effects (JS evaluates surplus arguments to a function without a rest parameter, then drops them; only effect-free surplus arguments compile)",
          );
        }
      }
    }
    return out;
  }

/** The undefined arm of an undefined-armed union `type`, wrapped (a
   * unitLit under a unionWrap) — the value every "absent" slot holds: an
   * omitted optional argument, an omitted optional record field. Null when
   * `type` has no undefined arm to wrap into. */
  export function wrappedUndefined(L: Lowerer, type: IrType, loc: SrcLoc): IrExpr | null {
    const unit: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
    const wrapped = L.coerceToExpected(unit, type);
    return wrapped.kind === "unionWrap" ? wrapped : null;
  }

/** The synthesized argument for an omitted omittable param: the interned
   * undefined arm of the param's `T | undefined` ABI union, or the checked-dynamic tree
   * undefined for a checked-dynamic param (`bar?: any`). */
/** The "absent argument" value for a param SLOT type, or null when the
   * slot cannot hold one: the interned undefined arm for undefined-armed
   * unions, the dyn undefined for checked-dynamic slots, the engine's own
   * undefined for island slots. Shared by every call-completion loop
   * (direct calls and calls through func-typed values). */
  export function omittedArgFor(L: Lowerer, type: IrType, loc: SrcLoc): IrExpr | null {
    if (type.kind === "dyn") return dynUndefinedExpr(loc);
    if (type.kind === "jsval") return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
    return L.wrappedUndefined(type, loc);
  }

  export function undefinedArgFor(L: Lowerer, type: IrType, loc: SrcLoc, blame: ts.Node): IrExpr {
    if (type.kind === "dyn") return dynUndefinedExpr(loc);
    // An omitted argument for an ISLAND-typed omittable param (`f()` where
    // f's `x = a` default is jsval-shaped): the engine's own undefined.
    if (type.kind === "jsval") return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
    const wrapped = L.wrappedUndefined(type, loc);
    if (!wrapped) {
      // Omittable params always carry an undefined-armed union (paramShape
      // guarantees it) — defensive.
      L.unsupported("SC1090", blame, "this call form");
    }
    return wrapped;
  }
