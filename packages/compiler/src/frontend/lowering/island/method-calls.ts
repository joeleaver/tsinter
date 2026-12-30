/* The island method-call surface: `Math.<fn>(...)` and the number/string
 * methods the static runtime does not implement, `Math.PI` and the other
 * value properties, and a Math member's ToNumber'd arguments. */
import { boolToNumber, toNumberCanon } from "../exprs/undef-values.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrLibFn, IrStmt, JSVAL, STRING, SrcLoc } from "../../../ir/nodes.js";
import { ISLAND_SURFACE, IslandFnEntry } from "../surfaces/island.js";
import { MATH_CONSTANTS, STATIC_MATH_FNS } from "../surfaces/math-number.js";
import { lowerMathSpread, type MathSpreadName } from "./math-spread.js";
import { locOf } from "../../program.js";
import { own } from "../own.js";
import { mathValueBlame } from "../builtins/math-consts.js";
import { mathFnValue, mathMethodOf } from "../builtins/math-values.js";
import { afterArgs } from "../exprs/operands.js";
import { holdLengths, isLengthConstant } from "../tuple-length.js";
import { carriesTests, runTests, testedNow, untested, withTestBehind } from "../exprs/carried-tests.js";

/** Method calls on the island-backed ambient surface: `Math.<fn>(...)`
   * (the engine's own Math object executes) and the number/string methods
   * the static runtime doesn't implement (`x.toPrecision(2)`,
   * `s.replace("a", "b")`, ...). Each site is self-contained — the receiver
   * and arguments marshal in, the engine executes with JS-exact semantics,
   * and the result exits (validated) to the DECLARED static return type,
   * so no jsval leaks into the program's types. tsc has already checked
   * receiver, arity, and argument types against ambient/scriptc.d.ts; an
   * ambient member missing from ISLAND_SURFACE returns null into the
   * existing generic rejections. */
  export function lowerIslandMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    const finish = (receiver: IrExpr, entry: IslandFnEntry): IrExpr => {
      const args = call.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
      const result: IrExpr = {
        kind: "jsOp", op: "callMethod", name, args: [receiver, ...args], type: JSVAL, loc,
      };
      return { kind: "jsExit", value: result, type: entry.ret, loc };
    };
    // `AbortSignal.timeout(ms)` / `.abort(reason?)` / `.any(signals)` —
    // the fetch-cancellation ambient: the engine's own AbortSignal mints
    // the signal, which stays a HANDLE (its checker type, AbortSignal,
    // maps to jsval — see ISLAND_AMBIENT_TYPES) so it can ride a
    // RequestInit literal into fetch without a JSON detour. The prelude
    // implements all three statics.
    {
      const sigMember = L.stdlibGlobalMember(access, "AbortSignal");
      if (
        (sigMember === "timeout" || sigMember === "abort" || sigMember === "any") &&
        call.arguments.length <= 1 &&
        (sigMember === "abort" || call.arguments.length === 1)
      ) {
        const args = call.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const signalGlobal: IrExpr = {
          kind: "jsOp", op: "globalGet", name: "AbortSignal", args: [], type: JSVAL, loc,
        };
        return {
          kind: "jsOp", op: "callMethod", name: sigMember,
          args: [signalGlobal, ...args], type: JSVAL, loc,
        };
      }
    }
    const isMath = L.stdlibGlobalMember(access, "Math") !== null;
    // Math is STATIC on every lane (SEMANTICS.md S100): each member is one
    // libCall that IS the JS operation -- no island, no --dynamic. The
    // tabled arity (any plain arity for the variadic min/max/hypot) with
    // plain (non-spread) arguments takes this path; the variadic three take
    // spreads below, and other forms fall through to the lib fence.
    const staticMath = isMath ? own(STATIC_MATH_FNS, name) : undefined;
    if (
      staticMath &&
      call.arguments.every((a) => !ts.isSpreadElement(a)) &&
      (staticMath.variadic === true || call.arguments.length === staticMath.arity)
    ) {
      // (Math.max/Math.min fold at any plain arity: staticMathOf.)
      return staticMathOf(L, name, staticMath.fn, lowerMathArgs(L, name, call), loc);
    }
    // Math.max / Math.min / Math.hypot with a spread among the arguments.
    if (staticMath?.variadic === true) return lowerMathSpread(L, call, name as MathSpreadName, loc);
    const kind = L.mapTypeOf(L.typeOf(access.expression))?.kind;
    const entry =
      kind === "f64"
        ? own(ISLAND_SURFACE.number, name)
        : kind === "string"
          ? own(ISLAND_SURFACE.string, name)
          : undefined;
    if (!entry || call.arguments.length !== entry.args.length) return null;
    if (!L.isStdlibMember(access)) return null;
    L.requireDynamicApi(
      `'.${name}()' on ${kind === "f64" ? "numbers" : "strings"}`,
      call,
    );
    return finish(L.jsvalIn(L.lowerExpr(access.expression), access.expression), entry);
  }

/** `sqrt(x)` through a const that is `Math.sqrt` for good (mathMethodOf):
   * the operation itself, as the direct call. Null for any other callee, and
   * for a fixed-arity method called with a spread or another argument count
   * than its own (those go through the value). */
  export function lowerKnownMathCall(L: Lowerer, call: ts.CallExpression, loc: SrcLoc): IrExpr | null {
    if (call.questionDotToken) return null;
    const method = mathMethodOf(L, call.expression, loc);
    const entry = method === null ? undefined : own(STATIC_MATH_FNS, method.name);
    if (method === null || entry === undefined) return null;
    const { name, check } = method;
    const spread = call.arguments.some((a) => ts.isSpreadElement(a));
    if (entry.variadic !== true && (spread || call.arguments.length !== entry.arity)) return null;
    const result = spread
      ? lowerMathSpread(L, call, name as MathSpreadName, loc)
      : staticMathOf(L, name, entry.fn, lowerMathArgs(L, name, call), loc);
    return check.length === 0 ? result : { kind: "seqExpr", stmts: check, result, type: result.type, loc };
  }

/** `Math.PI` / `Math.E` and the other value properties: each folds to its
   * number (MATH_CONSTANTS -- the same bits on every engine), on every lane.
   * A method read without a call is its function value
   * (builtins/math-values.ts); the variadic ones refuse by name, at the use
   * that needs the value (builtins/math-consts.ts). Null for non-Math
   * receivers (the property chain keeps trying). */
  export function lowerMathProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    const member = L.stdlibGlobalMember(expr, "Math");
    if (member === null) return null;
    const loc = locOf(expr);
    const value = own(MATH_CONSTANTS, member);
    if (value !== undefined) return { kind: "numLit", value, type: F64, loc };
    if (own(STATIC_MATH_FNS, member) !== undefined) {
      const fn = mathFnValue(L, member, loc);
      if (fn !== null) return fn;
      L.unsupported("SC1090", mathValueBlame(L, expr), `Math methods as values (call '${member}' directly)`);
    }
    return null; // declared-but-untabled members fall through generically
  }

/** A Math member's arguments, each converted with ECMA-262 ToNumber (the
   * spec's first step in every Math function -- board #263, SEMANTICS.md
   * S104): a number is itself; a string converts by StringToNumber and a
   * boolean to 0/1; an `undefined` / `null` literal is NaN / 0; a
   * checked-dynamic `any` value goes through dyn.toNumber and an island
   * value through the engine's own unary plus -- both call an object's
   * valueOf/toString -- and any other JSON-safe type (a union with unit
   * arms, a unit-typed expression) crosses into a dyn value first. Node
   * evaluates EVERY argument before converting any, and a conversion that
   * can run user code (a dynamic argument's valueOf) can change what a
   * later argument reads, so when a dynamic argument precedes a
   * non-literal one each non-literal argument is first evaluated, left to
   * right, into a hidden local, and only then converted (sequenced through
   * the first argument's position: an always-true condition that performs
   * the stores). A tuple's length is a literal here but for being read in
   * its turn, ahead of the conversions (holdLengths). */
  function lowerMathArgs(L: Lowerer, _name: string, call: ts.CallExpression): IrExpr[] {
    const isLiteral = (e: IrExpr): boolean => e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit";
    const raw = call.arguments.map((a, i): IrExpr => mathOperand(L, L.lowerExpr(a), call.arguments[i]!));
    const convert = (e: IrExpr): IrExpr => mathConvert(L, e);
    const firstDynamic = raw.findIndex((e) => e.type.kind === "dyn" || e.type.kind === "jsval");
    if (firstDynamic < 0 || !raw.some((e, j) => j > firstDynamic && !isLiteral(e))) return testedFirst(L, raw, firstDynamic).map(convert);
    if (!raw.some((e, j) => j > firstDynamic && !isLiteral(e) && !isLengthConstant(e))) return lengthsBeforeConversion(L, raw, firstDynamic).map(convert);
    // Evaluate first, convert after: every non-literal argument into a hidden local.
    const stores: IrExpr[] = [];
    let lengths: IrStmt[] = [];
    const reads = raw.map((arg): IrExpr => {
      if (isLiteral(arg)) return testedNow(arg, lengths);
      if (isLengthConstant(arg)) return holdLengths(L, arg, lengths, arg.loc);
      const e = afterArgs(lengths, arg, arg.loc);
      lengths = [];
      const loc = e.loc;
      const t = L.declareHiddenMutableLocal("%mathArg", e.type);
      const store: IrExpr = { kind: "assignExpr", localId: t.id, value: e, type: e.type, loc };
      // A side-effect-free boolean over the stored value, so the store runs exactly once.
      const test: IrExpr =
        e.type.kind === "f64"
          ? { kind: "bin", op: "<", left: store, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc }
          : e.type.kind === "string"
            ? { kind: "strEq", negated: false, left: store, right: { kind: "strLit", value: "", type: STRING, loc }, type: BOOL, loc }
            : e.type.kind === "bool"
              ? store
              : e.type.kind === "dyn"
                ? { kind: "dynTest", test: "null", value: store, type: BOOL, loc }
                : { kind: "jsOp", op: "truthy", args: [store], type: BOOL, loc };
      stores.push({ kind: "logical", op: "||", left: test, right: { kind: "boolLit", value: true, type: BOOL, loc }, type: BOOL, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    });
    const out = reads.map(convert);
    const loc = out[0]!.loc;
    let cond = stores[0]!;
    for (let i = 1; i < stores.length; i++) cond = { kind: "logical", op: "&&", left: cond, right: stores[i]!, type: BOOL, loc };
    out[0] = { kind: "ternary", cond, then: afterArgs(lengths, out[0]!, loc), else_: { kind: "numLit", value: NaN, type: F64, loc }, type: F64, loc };
    return out;
  }

/** lowerMathArgs where only literals follow the dynamic argument at `at`:
   * the tests they carry run before it is converted. */
  function testedFirst(L: Lowerer, raw: IrExpr[], at: number): IrExpr[] {
    const later = raw.slice(at + 1);
    if (at < 0 || !later.some(carriesTests)) return raw;
    return [...raw.slice(0, at), withTestBehind(L, raw[at]!, () => later.flatMap(runTests)), ...later.map(untested)];
  }

/** lowerMathArgs where only tuples' lengths follow the dynamic argument
   * at `at`: it is evaluated, then they are read, and only then is it
   * converted. */
  function lengthsBeforeConversion(L: Lowerer, raw: IrExpr[], at: number): IrExpr[] {
    const dynamic = raw[at]!;
    const loc = dynamic.loc;
    const t = L.declareHiddenLocal("%mathArg", dynamic.type);
    const stmts: IrStmt[] = [{ kind: "varDecl", localId: t.id, init: dynamic, loc }];
    const out = raw.map((e, j) => (j > at ? holdLengths(L, e, stmts, e.loc) : e));
    out[at] = { kind: "seqExpr", stmts, result: { kind: "varRef", localId: t.id, type: dynamic.type, loc }, beforeLengths: true, type: dynamic.type, loc };
    return out;
  }

/** A Math argument's first step: the value as one of the kinds ToNumber
   * converts (number, string, boolean, dyn, island) — a unit literal folds
   * to its number, another JSON-safe type crosses into a dyn value, and
   * anything else coerces to number. `node` names it in refusals. */
  export function mathOperand(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
    switch (e.type.kind) {
      case "f64": case "string": case "bool": case "dyn": case "jsval":
        return e;
      default:
        if (e.kind === "unitLit") {
          return { kind: "numLit", value: e.unit === "null" ? 0 : NaN, type: F64, loc: e.loc };
        }
        if (L.dynConvertible(e.type)) return { kind: "dynFrom", value: e, type: DYN, loc: e.loc };
        return L.coerceInto(node, e, F64);
    }
  }

/** ECMA-262 ToNumber of a mathOperand value. */
  export function mathConvert(L: Lowerer, e: IrExpr): IrExpr {
    const loc = e.loc;
    switch (e.type.kind) {
      case "string":
        return { kind: "libCall", fn: "num.fromString", args: [e], type: F64, loc };
      case "bool":
        return boolToNumber(L, e, loc);
      case "f64":
        // Unit U (SEMANTICS.md S119): ToNumber of an undefined number.
        return toNumberCanon(L, e);
      case "dyn":
        return { kind: "libCall", fn: "dyn.toNumber", args: [e], type: F64, loc };
      case "jsval":
        return {
          kind: "jsExit",
          value: { kind: "jsOp", op: "plus", args: [e], type: JSVAL, loc },
          type: F64,
          loc,
        };
      default:
        return e;
    }
  }

/** ToNumber of one already-evaluated Math argument (the array-method
   * callback wrapper's parameters, builtin-callbacks.ts: reads with no
   * effects, so converting each in order is Node's order). */
  export function mathToNumber(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
    return mathConvert(L, mathOperand(L, e, node));
  }

/** A STATIC_MATH_FNS member over its converted arguments. Math.max/Math.min
   * take ANY plain arity — Node's are variadic. The spec's reduction is a
   * left fold of the same NaN-poisoning ±0-ordered scalar compare the
   * two-arg form lowers to, so n arguments nest n-1 scalar calls (arguments
   * still evaluate left to right, before any compare that involves them).
   * One argument is compared with the fold's seed, and zero arguments are
   * the seed itself: -Infinity for max, +Infinity for min, exactly Node. */
  export function staticMathOf(L: Lowerer, name: string, fn: IrLibFn, args: IrExpr[], loc: SrcLoc): IrExpr {
    if (name === "max" || name === "min") {
      if (args.length === 0) {
        return { kind: "numLit", value: name === "max" ? -Infinity : Infinity, type: F64, loc };
      }
      // One argument folds against the seed too (V8 does: a NaN answer is
      // then the compare's NaN -- 0xfff8000000000000 on x86-64 -- not
      // the argument's own bits).
      let acc: IrExpr =
        args.length === 1
          ? {
              kind: "libCall",
              fn,
              args: [{ kind: "numLit", value: name === "max" ? -Infinity : Infinity, type: F64, loc }, args[0]!],
              type: F64,
              loc,
            }
          : args[0]!;
      for (let i = 1; i < args.length; i++) {
        acc = { kind: "libCall", fn, args: [acc, args[i]!], type: F64, loc };
      }
      return acc;
    }
    return { kind: "libCall", fn, args, type: F64, loc };
  }
