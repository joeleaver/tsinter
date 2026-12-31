/* Generic function instances: the bounds on instantiation (MAX_GENERIC_DEPTH
 * over the chain of instances lowering now, MAX_GENERIC_FN_INSTANCES), the
 * generic function and instance records, and a generic call's instance. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrType, JSVAL } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";
import { inOwnOrder, orderKnown, keyofConstrainedTypeParams } from "./generic-bindings.js";
import { implicitCallInstance } from "./implicit-instances.js";
import { armGenericCall } from "./arm-generic-calls.js";
import type { ParamShape } from "./params.js";
import { emptyLiteralArguments } from "../exprs/empty-keys-loop.js";
import { startsGenerator } from "../exprs/surely-there.js";
import { fenceGenericSignatureResult } from "./signatures.js";

/** Instantiation cap per generic CLASS (generic functions use MAX_GENERIC_DEPTH
 * below): same-key recursion (`len<T>`
 * calling itself) converges, but POLYMORPHIC recursion (`f<T>` calling
 * `f<T[]>`) would request new instances forever — the cap turns that into a
 * diagnostic instead of a hang. */
export const MAX_GENERIC_INSTANCES = 100;

/** Generic FUNCTIONS are bounded by RECURSION through instantiation, not
 * by count: each instance records the instance whose body created it (its
 * parent), and a new instance of a function that already appears
 * MAX_GENERIC_DEPTH times among its ancestors refuses. Polymorphic
 * recursion (`f<T>` calling `f<T[]>`, or mutually through other generics)
 * repeats the same function down one ancestor chain, while a helper called
 * from many places at many types (an `ok = <T>(v: T)` Result constructor
 * used across a large program: hundreds of instances, each a child of a
 * different caller) and a long chain of DISTINCT generics never repeat. The
 * count cap stays as a backstop against runaway programs. */
export const MAX_GENERIC_DEPTH = 64;

export const MAX_GENERIC_FN_INSTANCES = 4096;

/** The instance whose body is lowering now (null: none). */
let loweringInstance: { info: GenericFnInfo; inst: GenericInstance } | null = null;

/** Runs `body` as the lowering of `inst` (instances it creates are its
 * children). */
export function withInstanceDepth<T>(info: GenericFnInfo, inst: GenericInstance, body: () => T): T {
  const prev = loweringInstance;
  loweringInstance = { info, inst };
  try {
    return body();
  } finally {
    loweringInstance = prev;
  }
}

/** The instance whose body is lowering now, or null. */
export const currentInstance = (): typeof loweringInstance => loweringInstance;

/** The parent link a new instance records (spread into the instance). */
export function instanceParent(): Pick<GenericInstance, "parent"> {
  return loweringInstance === null ? {} : { parent: loweringInstance };
}

/** The SC1090 for a new instance of `info` past either bound, or null. */
export function instanceBoundExceeded(info: GenericFnInfo, kind: string): string | null {
  let same = 0;
  for (let p = loweringInstance; p !== null; p = p.inst.parent ?? null) {
    if (p.info === info && ++same >= MAX_GENERIC_DEPTH) {
      return `unbounded ${kind} instantiation ('${info.baseName}' instantiated recursively ${MAX_GENERIC_DEPTH} levels deep at ever-new types — polymorphic recursion)`;
    }
  }
  if (info.instances.size >= MAX_GENERIC_FN_INSTANCES) {
    return `unbounded ${kind} instantiation ('${info.baseName}' exceeded ${MAX_GENERIC_FN_INSTANCES} instances)`;
  }
  return null;
}

/** A generic function-like declaration, collected instead of an FnSig —
 * top-level generic function declarations, class GENERIC METHODS (own type
 * parameters, instance and static), and object-literal generic methods.
 * The body is NOT lowered at collection: each call site's checker-resolved
 * signature (type arguments substituted) becomes an instantiation key, and
 * the body is lowered once per distinct key (monomorphization). */
export interface GenericFnInfo {
  decl: ts.FunctionDeclaration | ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction;
  /** Unqualified source name, for diagnostics. */
  baseName: string;
  /** Program-wide qualified name; instance `n` is named `<qualified>%<n>`
   * ('%' cannot appear in a TS identifier, so instance names can never
   * collide with user functions). */
  qualifiedName: string;
  /** Declaration-order type parameter symbols. */
  typeParams: ts.Symbol[];
  /** Lazily computed (keyofConstrainedTypeParams): the type parameters
   * declared `K extends keyof …`. Their bound LITERAL keys are semantic —
   * the body's `o[k]` reads the named field — so instances key on the
   * literal (no cross-literal sharing) and keep the checker types
   * (tsBindings) the body resolves through. */
  keyofTps?: Set<ts.Symbol>;
  /** Instantiation key (comma-joined typeKeys of the mapped param types +
   * `=>` + return typeKey) → instance. Key identity IS signature identity:
   * two call sites whose inferred types map to the same IR types share one
   * native function. */
  instances: Map<string, GenericInstance>;
  /** CLASS-member generic methods: the declaring ClassInfo and flavor.
   * Instance methods take `this` (object:<declarer>) as param 0 and lower
   * under the declarer's instantiation bindings (generic-class receivers)
   * MERGED with the method instantiation's own; statics lower as plain
   * module functions with the static-method this/super fence. Absent for
   * top-level functions and object-literal methods. */
  member?: { cls: ClassInfo; kind: "method" | "static" };
  /** Object-literal generic methods (`{ m<T>(x: T) {...} }` and generic
   * arrow/function-expression properties): lowered as plain module
   * functions — `this` inside is fenced (rejectThisInObjectMethod) and the
   * defining literal must sit at module scope (no enclosing frame to
   * capture). */
  objectLiteral?: true;
  /** IMPLICIT-ANY monomorphization (npm-static JS): parallel to
   * decl.parameters — the param's own symbol when the slot is a BINDABLE
   * implicit-any parameter (untyped, identifier-named, never written in
   * the body), null for typed or unbindable slots. Present ⇔ this info
   * monomorphizes over its implicit-any params instead of declared type
   * parameters (typeParams stays empty): each call site's WIDENED argument
   * checker types key an instantiation, exactly the generic machinery —
   * the untyped params ARE the type parameters (see implicitCallInstance). */
  implicitParams?: (ts.Symbol | null)[];
  /** The implicit slots are TypeScript parameters typed `Iterable<T>`
   * (iterable-params.ts), not implicit-any ones: an argument binds its own
   * static type or refuses by name, and no all-dyn default instance exists. */
  iterableParams?: true;
}

export interface GenericInstance {
  name: string;
  /** The parameters every call of it writes a literal `{}` for (exprs/empty-keys-loop.ts). */
  emptyLiterals?: readonly number[];
  /** 0 for the first instance of a base function — the only one whose
   * statements count toward coverage stats (re-instantiations re-visit the
   * same source lines). */
  ordinal: number;
  /** The instance whose body created this one (MAX_GENERIC_DEPTH counts a
   * function's repeats along this chain); absent for one a non-instance
   * body creates. */
  parent?: { info: GenericFnInfo; inst: GenericInstance };
  params: ParamShape[];
  returnType: IrType;
  /** Type-parameter symbol → concrete IR type, consulted by mapType (via
   * typeParamResolver) while the instance body lowers. */
  bindings: Map<ts.Symbol, IrType>;
  /** Call-keyed instances: type-parameter symbol → the bound CHECKER type
   * (pre-widening), consulted while the body lowers where the IrType
   * binding has already lost what the body needs — `T[K]` and `o[k]` reads
   * whose K is bound to one literal key (typeParamTsBindings). */
  tsBindings?: Map<ts.Symbol, ts.Type>;
  /** Its key, or the part of it that leaves out its bindings (internGenericInstance). */
  signature?: string;
  /** Rendered type arguments ("<number, string>") for diagnostics. */
  typeArgsText: string;
  /** Implicit instances only: param symbol → the call site's (widened)
   * checker type, consulted by the Lowerer's typeOf while this instance's
   * body lowers (the implicit twin of `bindings`). */
  implicitArgTypes?: Map<ts.Symbol, ts.Type>;
  /** Implicit instances only: eager-lowering lifecycle. "lowering" while
   * the body builds (a re-demand is same-key recursion: the caller uses
   * the PINNED fallback returnType and returnPinned locks it); "done" once
   * returnType holds the inferred (or pinned) truth; "failed" when the body
   * poisoned — the instance has no function, so every later demand fences
   * (GH #107: a second call site reused the key and called a function the
   * module never got). */
  implicitState?: "lowering" | "done" | "failed";
  /** GH #109: a per-call-site instance of a plain function over a class or
   * wider-record argument (widthSpecializedCall) — the source body also
   * lowers as itself, so coverage never counts the instance. */
  widthInstance?: true;
  /** GH #870 (generic-any-value.ts): the instance this one calls, converting the dynamic values an
   * `any` caller passes and takes. */
  adapts?: GenericInstance;
  /** Same-key recursion observed the fallback return type mid-lowering, so
   * the ABI is locked to it — the return post-pass coerces every return
   * value to the pinned type instead of adopting the inferred one. */
  returnPinned?: boolean;
  /** Implicit instances only: the declared return did not map (the
   * any-params poisoned it) — the body lowers in return-INFERENCE mode
   * (returnType holds the DYN recursion pin until the post-pass settles). */
  implicitInferReturn?: true;
}

export function genericFnOf(L: Lowerer, ident: ts.Identifier): GenericFnInfo | null {
    const symbol = L.resolveValueSymbol(ident);
    return symbol ? (L.genericFnsBySymbol.get(symbol) ?? null) : null;
  }

/** Call of a generic top-level function. The checker already inferred (or
   * was told, via explicit type arguments) the concrete signature —
   * getResolvedSignature returns it with type arguments substituted. The
   * mapped param+return IR types form the INSTANTIATION KEY; the first call
   * with a new key queues the body for monomorphic lowering as
   * `<qualifiedName>%<n>`, and every call lowers to a direct `call` of that
   * instance. */
  export function lowerGenericCall(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo): IrExpr {
    // U2a: an argument on the dynamic arm at a `T`-typed parameter binds T
    // to the dynamic value (arm-generic-calls.ts).
    const armed = armGenericCall(L, expr, info);
    if (armed !== null) return armed;
    const loc = locOf(expr);
    const instance = info.implicitParams
      ? implicitCallInstance(L, expr, info)
      : genericCallInstance(L, expr, info, true);
    const args = L.completeArgs(expr.arguments, instance.params, loc, expr);
    return { kind: "call", callee: instance.name, args, type: instance.returnType, ...(startsGenerator(info.decl) ? { known: true as const } : {}), loc };
  }

/** The instance a CALL of a generic function-like names: resolved
   * signature → mapped param shapes/return → interned instance. Shared by
   * top-level generic calls, class generic-method calls (the caller
   * prepends the receiver), and object-literal generic-method calls.
   * `direct`: the caller emits the call of the answered instance with the
   * arguments `expr` writes, so a literal `{}` among them may choose it. */
  export function genericCallInstance(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, direct = false): GenericInstance {
    const rsig = L.checker.getResolvedSignature(expr);
    // A GENERIC function with overload signatures: the call resolved to a
    // signature that is not the implementation's, so the per-instantiation
    // body lowering would type the body against parameter/return types it
    // was never checked under. Named fence until generic overloads get an
    // honest story (monomorphize per implementation signature with the
    // reconcile bridge, like the non-generic path).
    {
      const rdecl = rsig ? L.checker.signatureDeclaration(rsig) : undefined;
      if (rdecl && (ts.isFunctionDeclaration(rdecl) || ts.isMethodDeclaration(rdecl)) && !rdecl.body) {
        L.unsupported("SC1090", expr, `calls selecting an overload signature of a generic ${ts.isMethodDeclaration(rdecl) ? "method" : "function"} (only the implementation signature monomorphizes)`);
      }
    }
    if (!rsig || rsig.getParameters().length !== info.decl.parameters.length) {
      L.unsupported("SC1090", expr, "this call form");
    }
    const params = instanceParamShapes(L, expr, info, rsig.getParameters().map((p) => L.checker.getTypeOfSymbol(p)));
    const retTs = L.checker.getReturnTypeOfSignature(rsig);
    const returnType = L.mapTypeOf(retTs);
    if (!returnType) {
      fenceGenericSignatureResult(L, expr, retTs);
      L.badType(expr, retTs);
    }

    // keyof-constrained type parameters (`K extends keyof T`): the bound
    // LITERAL is semantic — the instance body reads the named field — so
    // the bindings compute EAGERLY (the key needs them) and each literal
    // keys its own instance (`pick(o, "a")` and `pick(o, "b")` map to the
    // same IR signature when the fields agree, but their bodies read
    // different fields). Non-literal bindings (a key union, plain string)
    // share one runtime-keyed instance per IR signature, exactly the
    // widened discipline.
    const keyofTps = keyofConstrainedTypeParams(info);
    if (keyofTps.size > 0) {
      const tsBindings = new Map<ts.Symbol, ts.Type>();
      const bindings = L.inferTypeParamBindings(expr, info, rsig, tsBindings);
      const litKey = info.typeParams
        .filter((tp) => keyofTps.has(tp))
        .map((tp) => {
          const bound = tsBindings.get(tp);
          return bound?.isStringLiteralType() ? JSON.stringify(bound.value)
            : bound?.isNumberLiteralType() ? String(bound.value)
            : "*";
        })
        .join(",");
      return internGenericInstance(L, expr, info, params, returnType, () => bindings, {
        extraKey: `@${litKey}`,
        tsBindings,
        known: () => orderKnown(L, expr, info, rsig),
      });
    }
    return internGenericInstance(L, expr, info, params, returnType, (tsBindings) =>
      L.inferTypeParamBindings(expr, info, rsig, tsBindings),
      { ...(direct ? emptyLiteralArguments(L, expr, info, params) : {}), moved: inOwnOrder(L, expr, info, rsig), known: () => orderKnown(L, expr, info, rsig) },
    );
  }

/** Per-param shapes of an instance whose parameters have the (substituted)
   * types `types`, plus the declaration's modes: rest stays the resolved
   * array, a default's ABI union is synthesized over the resolved body type
   * — exactly the paramShape rules, applied to post-substitution types. */
  export function instanceParamShapes(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, types: readonly ts.Type[]): ParamShape[] {
    const params: ParamShape[] = [];
    types.forEach((pt, i) => {
      const declParam = info.decl.parameters[i]!;
      const mapped = L.mapTypeOf(pt);
      if (!mapped || mapped.kind === "void") L.badType(expr.arguments[i] ?? expr, pt);
      if (declParam.dotDotDotToken) {
        // The rest forms paramShape gives a TS-source declaration: an
        // `any[]`/`unknown[]` rest is the island rest on a dynamic world,
        // a tuple rest packs positionally, an array rest packs its surplus.
        if (mapped.kind === "jsval" && (L.engine || (L.dynamic && !isJsSourceFile(declParam.getSourceFile())))) {
          params.push({ type: JSVAL, mode: "islandRest" });
          return;
        }
        const tupleRest = mapped.kind === "record" && L.shapes.get(mapped.shapeId)?.tuple === true;
        if (mapped.kind !== "array" && !tupleRest) L.badType(expr.arguments[i] ?? expr, pt);
        params.push({ type: mapped, mode: "rest" });
      } else if (declParam.initializer) {
        if (mapped.kind === "dyn" || mapped.kind === "jsval") {
          // Dynamic-tier default: the slot holds its tier's undefined
          // directly (paramShape's rule — declareParams tests at runtime).
          params.push({ type: mapped, mode: "omittable", bodyType: mapped });
        } else {
          const bodyType = L.stripUndefinedArm(mapped);
          L.checkDefaultParamBodyType(declParam, bodyType);
          params.push({ type: L.withUndefinedArm(bodyType), mode: "omittable", bodyType });
        }
      } else {
        if (declParam.questionToken && !L.bareUndefinedArmedUnion(mapped)) {
          L.unsupported("SC1090", declParam, `optional parameters of type '${L.fmt(mapped)}'`);
        }
        params.push({ type: mapped, mode: declParam.questionToken ? "omittable" : "required" });
      }
    });
    return params;
  }

/** The one instance table both instantiation routes share: key identity IS
   * signature identity, so a call (`identity(1)`) and a pinned VALUE
   * (`const f: (x: number) => number = identity`) reuse one compiled
   * instance. `makeBindings` runs only for a NEW key (binding inference
   * costs checker walks), but first where the bindings are part of the key: in
   * a lowering that puts type arguments right (type-argument-order.ts).
   * A call whose own bindings may be wrong takes the first instance of its
   * signature there too, as it does elsewhere: that one may be right.
   * `moved`: inOwnOrder of a call; `known`: orderKnown of it; `value`: the
   * instance is made a value. */
  export function internGenericInstance(L: Lowerer, blame: ts.Node,
    info: GenericFnInfo,
    params: ParamShape[],
    returnType: IrType,
    makeBindings: (tsBindings: Map<ts.Symbol, ts.Type>) => Map<ts.Symbol, IrType>,
    opts?: { extraKey?: string; tsBindings?: Map<ts.Symbol, ts.Type>; emptyLiterals?: readonly number[]; moved?: readonly ts.Type[] | null; known?: () => boolean; value?: true },): GenericInstance {
    // keyof-constrained instantiations append their literal keys
    // (extraKey): the IR signature alone under-discriminates there — two
    // literals can map to one IR signature while their bodies read
    // different fields.
    const signature = `${params.map((s) => typeKey(s.type)).join(",")}=>${typeKey(returnType)}${opts?.extraKey ?? ""}`;
    const order = L.typeArguments;
    const moved = opts?.moved ?? null;
    const tsBindings = opts?.tsBindings ?? new Map<ts.Symbol, ts.Type>();
    const early = opts?.tsBindings !== undefined || order.bindsFirst(info, moved !== null) ? makeBindings(tsBindings) : null;
    const apart = early !== null && order.tellsApart(info);
    const key = apart ? `${signature}|${bindingsKey(info, early, tsBindings)}` : signature;
    const sure = !apart || (!order.isWrong(early) && info.typeParams.every((tp) => early.has(tp)) && (opts?.known?.() ?? true));
    let inst = (sure ? undefined : [...info.instances.values()].find((i) => i.signature === signature)) ?? info.instances.get(key);
    if (!inst) {
      const bound = instanceBoundExceeded(info, "generic") ?? (apart ? growsUnseen(info, signature) : null);
      if (bound !== null) {
        if (apart) order.lost = true;
        L.unsupported("SC1090", blame, bound);
      }
      const bindings = early ?? makeBindings(tsBindings);
      const rendered = info.typeParams
        .map((tp) => {
          // A literal-bound keyof parameter renders its literal — the
          // instance is per-literal, and '<…, string>' would misname it.
          const tsBound = tsBindings.get(tp);
          if (info.keyofTps?.has(tp) && tsBound?.isStringLiteralType()) {
            return JSON.stringify(tsBound.value);
          }
          const bound = bindings.get(tp);
          return bound ? L.fmt(bound) : tp.name;
        })
        .join(", ");
      // Deep polymorphic recursion renders unbounded types — keep messages sane.
      const typeArgsText = `<${rendered.length > 80 ? rendered.slice(0, 77) + "..." : rendered}>`;
      inst = {
        name: `${info.qualifiedName}%${info.instances.size}`,
        ordinal: info.instances.size,
        ...instanceParent(),
        params,
        returnType,
        bindings,
        tsBindings,
        typeArgsText,
        ...(opts?.emptyLiterals ? { emptyLiterals: opts.emptyLiterals } : {}),
        signature,
      };
      info.instances.set(key, inst);
      L.instantiationQueue.push({ info, inst });
    } else if (early === null && moved !== null) order.shares(info, inst, moved, blame);
    if (early !== null) order.calls(inst, early);
    if (opts?.value) order.value(info, inst);
    if (loweringInstance !== null) order.usedBy(info, loweringInstance.info);
    return inst;
  }

/** What the body of an instance sees of its bindings: the IR types, and the
   * literal where the checker's type is one. */
  function bindingsKey(info: GenericFnInfo, bindings: Map<ts.Symbol, IrType>, tsBindings: Map<ts.Symbol, ts.Type>): string {
    return info.typeParams
      .map((tp) => {
        const bound = bindings.get(tp);
        const literal = tsBindings.get(tp);
        const text = literal?.isStringLiteralType() || literal?.isNumberLiteralType() ? JSON.stringify(literal.value) : "";
        return (bound === undefined ? "?" : typeKey(bound)) + text;
      })
      .join(";");
  }

/** The refusal of one more instance of `info` in a recursion that changes the
   * bindings and not the signature: one instance served all of it before. A few
   * levels are enough to tell, and types that double at each stay small. */
  function growsUnseen(info: GenericFnInfo, signature: string): string | null {
    let same = 0;
    for (let p = loweringInstance; p !== null; p = p.inst.parent ?? null) {
      if (p.info === info && p.inst.signature === signature) same++;
    }
    return same < 6 ? null : `unbounded generic instantiation ('${info.baseName}' instantiated recursively at ever-new types that its signature does not show)`;
  }
