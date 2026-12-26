/* Lowerer part: function adapters: return-width and coercion adapters for function
 * values, rest-parameter adapters, and the spawn result callback adapters.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import {
  type IrExpr,
  type IrParam,
  type IrStmt,
  type IrType,
  type SrcLoc,
  canAdaptDynFuncTo,
  canBoxFuncIntoDyn,
  canMarshalTypedFuncIntoIsland,
  DYN,
  F64,
  isUnitType,
  JSVAL,
  STRING,
  typeEquals,
  UNDEFINED_T,
  typeKey,
  hidesRest,
} from "../../../ir/nodes.js";
import { adapterFactory } from "../fn-adapter-factory.js";
import { restPackAdapter } from "../rest-pack-adapter.js";
import { absentArg, cleanFuncAdaptable, surplusParamsAbsent } from "../fn-value-arity.js";
import { dynUndefinedExpr, isPrimitiveArgType } from "../binding-types.js";
import type { Lowerer } from "../lowerer.js";
import { AdapterCopier, adapterPieces, planAdapter } from "../adapter-copies.js";
import { noteDropped } from "../thenables/dropped-arguments.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwFnAdaptersPart = {
  /** Interned `%fn.width.<n>(f)` — the function-RETURN width adapter: a
   * zero-param `() => Wide[]` value flowing into a `() => Narrow[]` slot
   * (the createProxyServer getRoutes shape) wraps in a fresh closure that
   * calls the original and maps the result through the per-element record
   * width copy (%arr.width). The adapter is a factory lifted function
   * whose param the returned closure captures; each invocation of the
   * adapted value builds a FRESH array of narrowed records (the width
   * machinery's copy stance — callers see the values, not the identity).
   * Null when the return shapes aren't width-coercible; bounded to
   * zero-param signatures (the one observed site — widening needs a
   * param-forwarding story nothing drives yet). */
  funcReturnWidthAdapter(fromT: IrType & { kind: "func" }, toT: IrType & { kind: "func" }, loc: SrcLoc,): string | null {
    if (fromT.params.length !== 0 || toT.params.length !== 0) return null;
    if (fromT.ret.kind !== "array" || toT.ret.kind !== "array") return null;
    const mapper = this.arrayWidthHelper(fromT.ret, toT.ret, loc);
    if (!mapper) return null;
    const key = `fn:${typeKey(fromT.ret.elem)}:${typeKey(toT.ret.elem)}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%fn.width.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const impl = `${name}.impl`;
    // The returned closure's body: call the captured original, width-map.
    this.liftedFns.push({
      name: impl,
      params: [],
      returnType: toT.ret,
      captures: [{ localId: "f.0", name: "f", type: fromT }],
      locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
      body: [
        {
          kind: "return",
          value: {
            kind: "call",
            callee: mapper,
            args: [
              {
                kind: "callValue",
                callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
                args: [],
                type: fromT.ret,
                loc,
              },
            ],
            type: toT.ret,
            loc,
          },
          loc,
        },
      ],
      loc,
    });
    this.liftedFns.push(adapterFactory(name, impl, fromT, toT, loc));
    return name;
  },

  /** Whether a `src`-typed VALUE converts into a `dst` slot through the
   * coercions coerceToExpected applies mechanically — the PURE probe
   * behind funcCoerceAdapter (nothing interns): exact types, arm wraps
   * into unions, whole-union re-tags (unionRetagMappable), checked
   * single-arm narrows, void into an undefined-armed union, and the dyn
   * boundary in both directions (dynFrom / dynCheck's JSON-safe domain).
   * Deliberately EXCLUDES the trap-only stranded conversions — an adapter
   * that could only ever throw is a fence, not a bridge. */
  coercibleValue(src: IrType, dst: IrType): boolean {
    if (typeEquals(src, dst)) return true;
    // The island boundary joins the mechanical set: values that MARSHAL
    // in (units, the checked-dynamic deep copy, JSON-safe data, liftable
    // composites, marshalable closures — coerceToExpected's jsval-IN
    // block) and island handles whose exits VALIDATE (boundaryExitSafe) —
    // the `defaultFallback(cfg) { return { login, id, scopes } }` shape,
    // whose slot returns a package ('any') type.
    if (dst.kind === "jsval") {
      return (
        src.kind !== "jsval" &&
        (isUnitType(src) ||
          src.kind === "dyn" ||
          this.boundarySafe(src) ||
          this.jsvalLiftable(src) ||
          (src.kind === "func" &&
            canMarshalTypedFuncIntoIsland(src, (id) => this.shapes.get(id), (id) => this.unions.get(id))))
      );
    }
    // An island value into a checked-dynamic slot: the wrap coerceToExpected
    // makes (dynFromJsval — the one world's same value under the dyn type;
    // picocolors' `replace = open` formatter through an `any`-param slot).
    if (src.kind === "jsval" && dst.kind === "dyn") return true;
    if (src.kind === "jsval") return this.boundaryExitSafe(dst);
    if (dst.kind === "dyn") return src.kind !== "dyn" && this.dynConvertible(src);
    if (src.kind === "dyn") {
      // The checked-dynamic function boundary's OUT direction joins the
      // mechanical set: a dyn result landing in an adaptable func slot
      // takes dynCheck's per-target shim (coerceToExpected's funcOk rule
      // — the production/development function-choice ternary shape).
      return (
        this.jsonSafe(dst) ||
        (dst.kind === "func" && canAdaptDynFuncTo(dst, (id) => this.shapes.get(id), (id) => this.unions.get(id), this.sharedDynamic))
      );
    }
    // Derived-into-base widening, coerceToExpected's `upcast` (a pointer
    // reinterpret): a `() => TypeError` function invoked through a
    // `() => Error` slot converts its result, as JS hands it over.
    if (src.kind === "object" && dst.kind === "object" && this.isSubclassOf(src.className, dst.className)) return true;
    if (dst.kind === "union") {
      if (src.kind === "union") return this.unionRetagMappable(src.unionId, dst.unionId);
      if (src.kind === "void") return this.armTag(dst.unionId, UNDEFINED_T) >= 0;
      return !isUnitType(src) && this.armTag(dst.unionId, src) >= 0;
    }
    if (src.kind === "union") {
      return !isUnitType(dst) && dst.kind !== "void" && this.armTag(src.unionId, dst) >= 0;
    }
    return false;
  },

  /** fn-value-arity.ts's cleanFuncAdaptable: the width family's func gate. */
  cleanFuncAdaptable(src: IrType & { kind: "func" }, dst: IrType & { kind: "func" }): boolean {
    return cleanFuncAdaptable(this, src, dst);
  },

  /** Interned `%fn.adapt.<n>(f)` — the GENERAL function-value adapter: a
   * `fromT` function value flowing into a `toT` slot whose pieces differ
   * only by coercibleValue conversions. The slot's callers pass toT's
   * parameters: the wrapper takes them, converts the first
   * fromT.params.length into the wrapped function's own types (surplus
   * slot parameters are DROPPED — JS's extra-argument rule — and surplus
   * omittable FUNCTION parameters get undefined, JS's missing-argument
   * rule, fn-value-arity.ts), calls it,
   * and converts the result back (a void slot drops the result; a void
   * result wraps as the slot union's undefined arm). Rest signatures on
   * either side decline (the pack shapes don't line up mechanically).
   * A piece outside coercibleValue stops the program by name where the slot
   * is called, unless every such piece converts by a copy nothing in the
   * program could tell from the original (planned here, decided and built
   * once the program is lowered: adapter-copies.ts, S125).
   *
   * BOARD #85 (landed): this always mints a new closure value (but for
   * undefined, fn-adapter-factory.ts) — sound
   * for every shape it still handles (real param/return coercibleValue
   * conversion, or a STRANDED trap-only disposition the checker's loose
   * function compatibility admitted), since those genuinely change what
   * a call does and have no JS-level counterpart to preserve identity
   * against. It no longer handles the PURE arity-drop subset (fewer
   * params, every shared param/return type EXACT — pureArityDrop in
   * ir/nodes.ts): both producers (this function's own callers in
   * coerceToExpected and widthLiftPlan's funcAdapt arm) check that
   * predicate FIRST and emit the identity-preserving `arityWiden` node
   * instead, per Joe's ruling that a pure arity-drop is an invocation
   * rule in JS — Node mints no new value for it, so this compiler must
   * not either.
   *
   * BOARD #89 (landed): the mint above still happens on every call — a
   * NEW closure value is unavoidable here, since these dispositions
   * genuinely change what a call does. What changed is what that new
   * value ANSWERS AT IDENTITY SITES: the adapter function carries
   * `adapterOf: "f.0"` (ir/nodes/module.ts), so every identity question
   * (===, refEqFn, deepStrictEqual, EventEmitter's off() family) answers
   * for the wrapped function, without altering calling behavior. */
  funcCoerceAdapter(fromT: IrType & { kind: "func" }, toT: IrType & { kind: "func" }, loc: SrcLoc): string | null {
    // A TYPED rest (restAbi "array", GH #725) packs the slot's surplus
    // parameters into its own rest array: no dynamic crossing.
    if (fromT.restAbi === "array" && toT.rest !== true) return restPackAdapter(this, fromT, toT, loc, false);
    if (hidesRest(fromT) && toT.rest !== true) {
      // Only all-primitive slots adapt here: a composite argument crosses
      // into the rest array as a COPY (S014), and with no view of the
      // callback's body nothing proves the copy is never observed
      // (adaptVariadicCallback vets the body and calls the adapter itself).
      if (toT.params.some((t) => !isPrimitiveArgType(this, t))) return null;
      return this.restFuncAdapter(fromT, toT, loc);
    }
    if (fromT.rest === true || toT.rest === true) return null;
    if (!surplusParamsAbsent(this, fromT, toT)) return null;
    // Piece dispositions beyond coercibleValue, all CHECKER-APPROVED
    // function compatibilities (bivariant method params under the suite's
    // non-strict settings, `() => never` throwers displayed as void by
    // the type mapping, void functions into unknown/any-returning slots):
    // - strandParams: some parameter cannot convert — the assignment
    //   compiles, INVOKING the slot throws the stranded TypeError (a
    //   never-called mismatched callback is exact; divergence 38's stance
    //   extended to calls).
    // - voidRet "dyn"/"jsval": calling yields JS's undefined — the exact
    //   undefined dyn/engine value after the call's effects.
    // - voidRet "strand": a void result where the slot promises a typed
    //   value — the call runs (a `never` thrower never comes back, so the
    //   trap is unreachable there), then the stranded TypeError.
    let strandParams = false;
    for (let i = 0; i < fromT.params.length && i < toT.params.length; i++) {
      if (!this.coercibleValue(toT.params[i]!, fromT.params[i]!)) strandParams = true;
    }
    let voidRet: "dyn" | "jsval" | "strand" | null = null;
    let strandRet = false;
    if (toT.ret.kind !== "void" && !this.coercibleValue(fromT.ret, toT.ret)) {
      if (fromT.ret.kind !== "void") {
        // A RESULT that cannot convert — the strandParams stance, result
        // side (the production/development function-choice ternary: the
        // untaken arm's result shape never lands in the slot's): the
        // assignment compiles, INVOKING the slot runs the function and
        // throws the stranded TypeError where its result would convert.
        strandRet = true;
      } else {
        voidRet = toT.ret.kind === "dyn" ? "dyn" : toT.ret.kind === "jsval" ? "jsval" : "strand";
      }
    }
    if (toT.ret.kind === "void" && fromT.ret.kind === "jsval") return null;
    const key = `fnadapt:${typeKey(fromT)}:${typeKey(toT)}`;
    const existing = this.retagHelpers.get(key);
    if (existing) return existing;
    const name = `%fn.adapt.${this.retagHelpers.size}`;
    this.retagHelpers.set(key, name);
    const impl = `${name}.impl`;
    const params: IrParam[] = toT.params.map((t, i) => ({ localId: `a.${i}`, name: `a${i}`, type: t }));
    // GH #86 review (SEMANTICS.md S122): a call the checker admitted but
    // this build cannot lower is a tsinter limit — it ENDS the program.
    // The adapter serves every call through the slot, so no single line.
    const strandThrow = (why: string): IrStmt => ({
      kind: "runtimeFence",
      code: "SC1090",
      message: `${why} [SC1090 at a call through a function-typed slot]`,
      loc,
    });
    const aRef = (i: number): IrExpr => ({ kind: "varRef", localId: `a.${i}`, type: toT.params[i]!, loc });
    // A transparent adapter: the wrapped function runs with the
    // adapter's own receiver (a dynamic method call through the box binds
    // it), never the plain-call bracket's undefined.
    const callWith = (args: IrExpr[]): IrExpr => noteDropped({
      kind: "callValue",
      callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
      args,
      type: fromT.ret,
      keepThis: true,
      loc,
    }, toT.params.length === 0 ? undefined : aRef(0));
    // JS: a missing argument is undefined.
    const missing = (i: number): IrExpr | null => (i >= toT.params.length ? absentArg(this, fromT.params[i]!, loc) : null);
    const slot = `a '${this.fmt(fromT)}' function invoked through a '${this.fmt(toT)}' slot`;
    const noLowering = "the assignment type-checks, but the call has no exact lowering";
    const pieces = strandParams || strandRet ? adapterPieces(this, fromT, toT) : null;
    // Every stranded piece converts by a copy: the program stops only if it
    // could tell one from the object JavaScript shares.
    const copies = pieces !== null && pieces.stuck.length === 0 && pieces.ret !== "stuck";
    const byCopy = `only by a copy the program could tell from the object JavaScript shares, SEMANTICS.md S125 — ${noLowering}`;
    // What a void function's result is in a dynamic slot.
    const undef: IrExpr | null = voidRet === "dyn" ? dynUndefinedExpr(loc)
      : voidRet === "jsval" ? { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }
      : null;
    let body: IrStmt[];
    if (strandParams) {
      const { stuck, copied } = pieces!;
      const why = copies ? `the parameter types convert ${byCopy}`
        : stuck.length === 0 ? `the result cannot convert to '${this.fmt(toT.ret)}' — ${noLowering}`
        : copied ? `parameter ${stuck[0]! + 1} cannot convert from '${this.fmt(toT.params[stuck[0]!]!)}' to '${this.fmt(fromT.params[stuck[0]!]!)}' — ${noLowering}`
        : `the parameter types cannot convert — ${noLowering}`;
      body = [strandThrow(`${slot} (${why})`)];
    } else {
      const call = callWith(fromT.params.map((pt, i) => {
        const absent = missing(i);
        if (absent !== null) return absent;
        const converted = this.coerceToExpected(aRef(i), pt);
        if (!typeEquals(converted.type, pt)) throw new Error("lowerer bug: probed fn-adapter param stopped coercing");
        return converted;
      }));
      if (toT.ret.kind === "void") {
        body = [
          { kind: "exprStmt", expr: call, gives: true, loc },
          { kind: "return", value: null, loc },
        ];
      } else if (undef !== null) {
        body = [
          { kind: "exprStmt", expr: call, gives: true, loc },
          { kind: "return", value: undef, loc },
        ];
      } else if (voidRet === "strand") {
        body = [
          { kind: "exprStmt", expr: call, loc },
          strandThrow(
            `a void result where the '${this.fmt(toT)}' slot promises '${this.fmt(toT.ret)}' (a thrower typed 'never' never reaches this; a genuinely void function has no result to hand over)`,
          ),
        ];
      } else if (strandRet) {
        body = [
          { kind: "exprStmt", expr: call, loc },
          strandThrow(
            `${slot} (the result ${copies ? `converts to '${this.fmt(toT.ret)}' ${byCopy}` : `cannot convert to '${this.fmt(toT.ret)}' — ${noLowering}`})`,
          ),
        ];
      } else {
        const result = this.coerceToExpected(call, toT.ret);
        if (!typeEquals(result.type, toT.ret)) throw new Error("lowerer bug: probed fn-adapter return stopped coercing");
        body = [{ kind: "return", value: result, loc }];
      }
    }
    if (copies) {
      planAdapter(this, {
        impl,
        factory: name,
        fromT,
        toT,
        build: () => {
          const copier = new AdapterCopier(this, name, loc);
          const wide = callWith(fromT.params.map((pt, i) => missing(i) ?? copier.convert(aRef(i), pt)));
          return toT.ret.kind === "void" || undef !== null
            ? [{ kind: "exprStmt", expr: wide, gives: true, loc }, { kind: "return", value: undef, loc }]
            : [{ kind: "return", value: copier.convert(wide, toT.ret), loc }];
        },
      });
    }
    this.liftedFns.push({
      name: impl,
      params,
      returnType: toT.ret,
      captures: [{ localId: "f.0", name: "f", type: fromT }],
      adapterOf: "f.0",
      locals: [
        { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
        ...toT.params.map((t, i) => ({ id: `a.${i}`, name: `a${i}`, type: t, mutable: false })),
      ],
      body,
      loc,
    });
    this.liftedFns.push(adapterFactory(name, impl, fromT, toT, loc));
    return name;
  },

  /** A VARIADIC JS function (a `(...args)` rest parameter, or a body
   * reading `arguments` — the dyn-rest ABI) into a fixed-arity slot: a
   * builtin callback slot (`[1, 2].map(function () { return
   * arguments.length; })` — Node passes element, index and array), a
   * stream write option, any typed callback parameter (GH #22). The
   * adapter takes the slot's parameters and calls the function exactly
   * the way an over-arity JS call does — box it (dynFrom) and dynCall with
   * every argument converted to dyn — so the boxed thunk delivers JS arity:
   * leading parameters bind positionally, the rest/`arguments` array holds
   * the surplus (composite arguments cross by S014's copy, `arguments` is
   * S081's real array; a composite argument is a copy (S014), so callers
   * admit one only where the callback provably never observes it —
   * adaptVariadicCallback's body vetting). The dyn result checks back into the slot's return
   * type (a mismatch is the catchable TypeError every dyn check throws).
   * Null — the caller's fence stands — when the function cannot box or an
   * argument/result has no dyn crossing. */
  restFuncAdapter(fromT: IrType & { kind: "func" }, toT: IrType & { kind: "func" }, loc: SrcLoc): string | null {
    if (!canBoxFuncIntoDyn(fromT, (id) => this.shapes.get(id), (id) => this.unions.get(id))) return null;
    if (fromT.params.length > toT.params.length) return null;
    const key = `fnrest:${typeKey(fromT)}:${typeKey(toT)}`;
    const existing = this.retagHelpers.get(key);
    if (existing) return existing;
    const args: IrExpr[] = [];
    for (let i = 0; i < toT.params.length; i++) {
      const aRef: IrExpr = { kind: "varRef", localId: `a.${i}`, type: toT.params[i]!, loc };
      const converted = this.coerceToExpected(aRef, DYN);
      if (converted.type.kind !== "dyn") return null;
      args.push(converted);
    }
    const call: IrExpr = {
      kind: "dynCall",
      callee: { kind: "dynFrom", value: { kind: "varRef", localId: "f.0", type: fromT, loc }, type: DYN, loc },
      calleeName: "callback",
      args,
      type: DYN,
      loc,
    };
    let body: IrStmt[];
    if (toT.ret.kind === "void") {
      body = [
        { kind: "exprStmt", expr: call, gives: true, loc },
        { kind: "return", value: null, loc },
      ];
    } else {
      const result = this.coerceToExpected(call, toT.ret);
      if (!typeEquals(result.type, toT.ret)) return null;
      body = [{ kind: "return", value: result, loc }];
    }
    const name = `%fn.adapt.${this.retagHelpers.size}`;
    this.retagHelpers.set(key, name);
    const impl = `${name}.impl`;
    this.liftedFns.push({
      name: impl,
      params: toT.params.map((t, i) => ({ localId: `a.${i}`, name: `a${i}`, type: t })),
      returnType: toT.ret,
      captures: [{ localId: "f.0", name: "f", type: fromT }],
      adapterOf: "f.0",
      locals: [
        { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
        ...toT.params.map((t, i) => ({ id: `a.${i}`, name: `a${i}`, type: t, mutable: false })),
      ],
      body,
      loc,
    });
    this.liftedFns.push(adapterFactory(name, impl, fromT, toT, loc));
    return name;
  },

  /** The spawnSync-runner VALUE adapter's plan — a function returning the
   * opaque spawnRes flowing into a slot whose signature returns the
   * STRUCTURAL result record tsc accepted (`defaultRunner` into a
   * `CommandRunner` param: `{ status: number | null; stdout?: string;
   * stderr?: string; error?: Error }`). Parameters must agree pairwise;
   * each target field must be one of the spawnRes reads (status, stdout,
   * stderr, error) at its exact lowered type — string fields optionally
   * undefined-armed. Null when the pair isn't this shape. Pure: callers
   * probe before interning. */
  spawnResFnAdapterPlan(fromT: IrType & { kind: "func" }, toT: IrType & { kind: "func" },): { field: string; build: (r: IrExpr, loc: SrcLoc) => IrExpr }[] | null {
    if (!Array.isArray(fromT.params) || !Array.isArray(toT.params)) return null; // defensive: degenerate func types
    if (fromT.params.length !== toT.params.length) return null;
    if (!fromT.params.every((p, i) => typeEquals(p, toT.params[i]!))) return null;
    if (fromT.ret.kind !== "spawnRes" || toT.ret.kind !== "record") return null;
    const shape = this.shapes.get(toT.ret.shapeId);
    if (!shape || shape.tuple || shape.indexValue) return null;
    const statusT: IrType = { kind: "union", unionId: this.unions.intern([F64, { kind: "nullT" }]) };
    const errorT: IrType = { kind: "union", unionId: this.unions.intern([{ kind: "object", className: "%Error" }, UNDEFINED_T]) };
    const strOptT: IrType = { kind: "union", unionId: this.unions.intern([STRING, UNDEFINED_T]) };
    const plan: { field: string; build: (r: IrExpr, loc: SrcLoc) => IrExpr }[] = [];
    for (const f of shape.fields) {
      if (f.name === "status" && typeEquals(f.type, statusT)) {
        plan.push({ field: f.name, build: (r, loc) => ({ kind: "libCall", fn: "spawnRes.status", args: [r], type: statusT, loc }) });
        continue;
      }
      if ((f.name === "stdout" || f.name === "stderr") && (typeEquals(f.type, strOptT) || f.type.kind === "string")) {
        const fn = f.name === "stdout" ? ("spawnRes.stdout" as const) : ("spawnRes.stderr" as const);
        const strTag = this.armTag(strOptT.kind === "union" ? strOptT.unionId : "", STRING);
        plan.push({
          field: f.name,
          build: (r, loc) => {
            const read: IrExpr = { kind: "libCall", fn, args: [r], type: STRING, loc };
            return f.type.kind === "string"
              ? read
              : { kind: "unionWrap", unionId: (f.type as IrType & { kind: "union" }).unionId, tag: strTag, value: read, type: f.type, loc };
          },
        });
        continue;
      }
      if (f.name === "error" && typeEquals(f.type, errorT)) {
        plan.push({ field: f.name, build: (r, loc) => ({ kind: "libCall", fn: "spawnRes.error", args: [r], type: errorT, loc }) });
        continue;
      }
      return null;
    }
    return plan;
  },

  /** Interned `%fnval.spawnres.<n>(f)` — the runner-value adapter: a
   * fresh closure of the TARGET signature forwarding its arguments to the
   * captured function and converting the opaque spawnRes result into the
   * target's structural record (one eager read per declared field —
   * spawnResFnAdapterPlan's set). Divergence caveat: stdout/stderr read
   * as the captured text ("" when nothing was captured, e.g. stdio
   * "inherit") where Node stores null. */
  spawnResFnAdapter(fromT: IrType & { kind: "func" }, toT: IrType & { kind: "func" }, loc: SrcLoc,): string | null {
    const plan = this.spawnResFnAdapterPlan(fromT, toT);
    if (!plan) return null;
    if (toT.ret.kind !== "record") return null;
    const key = `fnspawn:${typeKey(fromT)}:${typeKey(toT)}`;
    const existing = this.widthHelpers.get(key);
    if (existing) return existing;
    const name = `%fnval.spawnres.${this.widthHelpers.size}`;
    this.widthHelpers.set(key, name);
    const impl = `${name}.impl`;
    const params: IrParam[] = toT.params.map((p, i) => ({ localId: `p${i}.0`, name: `p${i}`, type: p }));
    const rRef: IrExpr = { kind: "varRef", localId: "r.0", type: fromT.ret, loc };
    this.liftedFns.push({
      name: impl,
      params,
      returnType: toT.ret,
      captures: [{ localId: "f.0", name: "f", type: fromT }],
      locals: [
        { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
        ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
        { id: "r.0", name: "r", type: fromT.ret, mutable: false },
      ],
      body: [
        {
          kind: "varDecl",
          localId: "r.0",
          init: {
            kind: "callValue",
            callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
            args: params.map((p): IrExpr => ({ kind: "varRef", localId: p.localId, type: p.type, loc })),
            type: fromT.ret,
            loc,
          },
          loc,
        },
        {
          kind: "return",
          value: {
            kind: "recordLit",
            fields: plan.map((entry) => ({ name: entry.field, value: entry.build(rRef, loc) })),
            type: toT.ret,
            loc,
          },
          loc,
        },
      ],
      loc,
    });
    this.liftedFns.push(adapterFactory(name, impl, fromT, toT, loc));
    return name;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    funcReturnWidthAdapter: (typeof lwFnAdaptersPart)["funcReturnWidthAdapter"];
    coercibleValue: (typeof lwFnAdaptersPart)["coercibleValue"];
    cleanFuncAdaptable: (typeof lwFnAdaptersPart)["cleanFuncAdaptable"];
    funcCoerceAdapter: (typeof lwFnAdaptersPart)["funcCoerceAdapter"];
    restFuncAdapter: (typeof lwFnAdaptersPart)["restFuncAdapter"];
    spawnResFnAdapterPlan: (typeof lwFnAdaptersPart)["spawnResFnAdapterPlan"];
    spawnResFnAdapter: (typeof lwFnAdaptersPart)["spawnResFnAdapter"];
  }
}
