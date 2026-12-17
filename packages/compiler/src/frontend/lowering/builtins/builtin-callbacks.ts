/* Built-in static functions passed as array-method callbacks:
 * `[a, b, c].every(Number.isFinite)`, `rect.map(Math.fround)`,
 * `strs.map(parseInt)`.
 *
 * The built-in has no function value of its own here. At a callback
 * argument of a stdlib array iteration method, the read lowers to a
 * generated wrapper whose parameters are the callback slot's own
 * (value, index, array — accumulator first for reduce), cut to the
 * parameters the built-in reads: Number.isFinite reads one, parseInt two
 * (the index is its radix, so `["10","10","10"].map(parseInt)` is
 * `[10, NaN, 2]` as in Node), Math.pow two, and the variadic Math.max/
 * min/hypot all of them (the array argument's ToNumber included). The body
 * is the same IR the direct call lowers to, so each wrapper is exactly
 * the call `builtin(v, i, a)` Node makes.
 *
 * Only that position: the callee is the stdlib, which never observes the
 * function's identity, `.name` or `.length`, so the wrapper being a fresh
 * function per signature cannot be seen. Every other value use (stored,
 * compared, passed to user code) keeps its existing named refusal, and so
 * do JavaScript sources (their stdlib globals are identity tokens). One
 * wrapper per (built-in, signature) per program. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf, isJsSourceFile } from "../../program.js";
import { own } from "../own.js";
import { newFnCtx } from "../fn-ctx.js";
import { BOOL, F64, IrExpr, IrFunction, IrParam, IrType, JSVAL, SrcLoc, funcOf } from "../../../ir/nodes.js";
import { typeKey } from "../../../ir/nodes/type-rules.js";
import { STATIC_MATH_FNS } from "../surfaces/math-number.js";
import { mathToNumber, staticMathOf } from "../island/method-calls.js";
import { NUMBER_STATIC_PREDICATES, numberPredicateOf } from "./number-date.js";
import { numberOfValue } from "../calls/call-globals.js";
import { boolCanon, undefinedAsText } from "../exprs/undef-values.js";
import { asDynOperand } from "../exprs/unary.js";
import { isArrayNarrowed } from "../isarray-narrowing.js";
import { ensureStringCall } from "../exprs/to-string.js";

/** The stdlib array methods whose first argument is an iteration callback. */
const CALLBACK_METHODS = new Set([
  "every", "some", "map", "filter", "forEach", "find", "findIndex", "findLast", "findLastIndex",
  "flatMap", "reduce", "reduceRight",
]);

/** The ones that use only the callback result's ToBoolean: their wrapper
 * returns that boolean (the value itself is never observable), so
 * `nums.filter(Math.sign)` is a predicate like any other. */
const PREDICATE_METHODS = new Set(["every", "some", "filter", "find", "findIndex", "findLast", "findLastIndex"]);

/** A built-in the wrapper can call: how many leading callback parameters
 * it reads (`"all"` for the variadic Math members) and its body over
 * those parameters' reads. `node` is the built-in's own expression, named
 * in any refusal the body raises. */
interface BuiltinCallee {
  surface: string;
  reads: number | "all";
  build: (L: Lowerer, args: IrExpr[], node: ts.Expression, loc: SrcLoc) => IrExpr;
}

/** ToString for the parsers' argument: a string is itself (an undefined
 * slot is the text "undefined", S119), anything else takes the template
 * literal's ToString. */
function parseText(L: Lowerer, v: IrExpr, node: ts.Expression, loc: SrcLoc): IrExpr {
  return undefinedAsText(v.type.kind === "string" ? v : L.ensureString(v, node), loc);
}

function parseIntCallee(surface: string): BuiltinCallee {
  return {
    surface,
    reads: 2,
    build: (L, [v, radix], node, loc) => ({
      kind: "libCall",
      fn: "num.parseInt",
      args: [parseText(L, v!, node, loc), mathToNumber(L, radix!, node)],
      type: F64,
      loc,
    }),
  };
}

function parseFloatCallee(surface: string): BuiltinCallee {
  return {
    surface,
    reads: 1,
    build: (L, [v], node, loc) => ({ kind: "libCall", fn: "num.parseFloat", args: [parseText(L, v!, node, loc)], type: F64, loc }),
  };
}

/** The built-in a callback argument names, or null when it is none of the
 * covered ones. */
function builtinCalleeOf(L: Lowerer, expr: ts.Expression): BuiltinCallee | null {
  if (ts.isPropertyAccessExpression(expr)) {
    if (expr.questionDotToken) return null;
    const num = L.stdlibGlobalMember(expr, "Number");
    if (num !== null) {
      const fn = own(NUMBER_STATIC_PREDICATES, num);
      if (fn !== undefined) {
        return {
          surface: `Number.${num}`,
          reads: 1,
          build: (L2, [v], node, loc) => numberPredicateOf(L2, num, fn, v!, node, node, loc),
        };
      }
      // Number.parseInt / Number.parseFloat ARE the global functions.
      if (num === "parseInt") return parseIntCallee("Number.parseInt");
      if (num === "parseFloat") return parseFloatCallee("Number.parseFloat");
      return null;
    }
    const math = L.stdlibGlobalMember(expr, "Math");
    if (math !== null) {
      const entry = own(STATIC_MATH_FNS, math);
      if (entry === undefined) return null;
      return {
        surface: `Math.${math}`,
        reads: entry.variadic === true ? "all" : entry.arity,
        build: (L2, args, node, loc) => staticMathOf(L2, math, entry.fn, args.map((a) => mathToNumber(L2, a, node)), loc),
      };
    }
    return null;
  }
  if (!ts.isIdentifier(expr)) return null;
  const name = expr.text;
  if (!["parseInt", "parseFloat", "isNaN", "isFinite", "String", "Number", "Boolean"].includes(name)) return null;
  if (!L.isStdlibSymbol(L.resolveValueSymbol(expr) ?? undefined)) return null;
  switch (name) {
    case "parseInt":
      return parseIntCallee(name);
    case "parseFloat":
      return parseFloatCallee(name);
    case "isNaN":
    case "isFinite":
      // The globals ToNumber first; then they are the Number predicates.
      return {
        surface: name,
        reads: 1,
        build: (L2, [v], node, loc) => ({
          kind: "libCall",
          fn: name === "isNaN" ? "num.isNaN" : "number.isFinite",
          args: [mathToNumber(L2, v!, node)],
          type: BOOL,
          loc,
        }),
      };
    case "String":
      return { surface: name, reads: 1, build: (L2, [v], node, loc) => undefinedAsText(ensureStringCall(L2, v!, node), loc) };
    case "Number":
      // One world (U1a), as the call form: an island value's ToNumber is the dyn one.
      return {
        surface: name,
        reads: 1,
        build: (L2, [v], node, loc) => numberOfValue(L2, L2.sharedDynamic ? asDynOperand(v!) : v!, node, loc),
      };
    default:
      return { surface: name, reads: 1, build: (L2, [v], node) => boolCanon(L2.ensureBool(v!, node)) };
  }
}

/** The parameter types of the callback slot `expr` fills, when it is the
 * first argument of a stdlib array iteration method (the contextual
 * signature's own parameters; its `this` is not one, and its result is
 * the wrapper's, not the slot's). Null anywhere else. */
function callbackSlotOf(L: Lowerer, expr0: ts.Expression): { params: IrType[]; predicate: boolean } | null {
  // Parentheses and type assertions change nothing at run time: the
  // argument is still the built-in. The variadic members need a double
  // assertion (`xs.map(Math.max as unknown as Cb)`): tsc refuses a single
  // `as`, since their rest parameter cannot take the array.
  let expr = expr0;
  while (expr.parent !== undefined && (ts.isParenthesizedExpression(expr.parent) || ts.isAsExpression(expr.parent) ||
    ts.isSatisfiesExpression(expr.parent))) expr = expr.parent;
  const call = expr.parent;
  if (call === undefined || !ts.isCallExpression(call) || call.arguments[0] !== expr) return null;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || !CALLBACK_METHODS.has(callee.name.text)) return null;
  if (!L.isStdlibMember(callee) || !isArrayMethod(L, callee)) return null;
  const ctx = L.checker.getContextualType(expr);
  const sigs = ctx ? L.checker.getCallSignatures(ctx) : [];
  if (sigs.length !== 1) return null;
  // An island array (an `any[]` receiver): the engine's own method runs
  // and hands the callback engine values, so every parameter is one (the
  // rule markIslandArrayCallbackParams applies to unannotated arrows).
  const recvT = L.mapTypeOf(L.typeOf(callee.expression));
  const island = recvT?.kind === "jsval";
  const params: IrType[] = [];
  const slots = sigs[0]!.getParameters();
  // A receiver an array predicate narrowed (`Array.isArray(p) &&
  // p.every(Number.isFinite)`, `p: readonly number[]`): the checker's
  // signature says `any`, the loop passes the receiver's own elements.
  const narrowed = recvT?.kind === "array" && isArrayNarrowed(L, callee.expression) ? recvT : null;
  for (const [i, p] of slots.entries()) {
    const own = narrowed === null ? null : i === slots.length - 1 ? narrowed : i === slots.length - 3 ? narrowed.elem : null;
    const t = island ? JSVAL : own ?? L.mapTypeOf(L.checker.getTypeOfSymbol(p));
    if (t === null) return null;
    params.push(t);
  }
  return { params, predicate: PREDICATE_METHODS.has(callee.name.text) };
}

/** The interfaces whose iteration methods take the wrapper: arrays and
 * read-only arrays (tuples' methods are Array's). The typed arrays' are
 * not lowered at all yet; they join when they are. */
const ARRAY_OWNERS = new Set(["Array", "ReadonlyArray"]);

/** Is the called member declared by one of ARRAY_OWNERS (every declaration
 * of it, so a user augmentation of another interface never counts)? */
function isArrayMethod(L: Lowerer, callee: ts.PropertyAccessExpression): boolean {
  const sym = L.checker.getSymbolAtLocation(callee.name);
  const decls = sym === undefined ? [] : L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => {
    const owner = d.parent;
    return owner !== undefined && ts.isInterfaceDeclaration(owner) && ARRAY_OWNERS.has(owner.name.text);
  });
}

const wrappersOf = new WeakMap<Lowerer, Map<string, IrExpr & { kind: "closure" }>>();

/** A covered built-in read as a value at an array-method callback
 * argument: the closure over its generated wrapper. Null for every other
 * read (the caller's existing lowering or fence goes on). */
export function lowerBuiltinCallbackValue(L: Lowerer, expr: ts.Expression): IrExpr | null {
  if (isJsSourceFile(expr.getSourceFile())) return null;
  const builtin = builtinCalleeOf(L, expr);
  if (builtin === null) return null;
  const slot = callbackSlotOf(L, expr);
  if (slot === null) return null;
  const count = builtin.reads === "all" ? slot.params.length : builtin.reads;
  // Every covered slot passes at least (value, index, array); a built-in
  // reading more than the slot passes has no wrapper here.
  if (count > slot.params.length) return null;
  const params = slot.params.slice(0, count);
  const loc = locOf(expr);
  let wrappers = wrappersOf.get(L);
  if (wrappers === undefined) wrappersOf.set(L, (wrappers = new Map()));
  const key = `${builtin.surface}(${params.map(typeKey).join(",")})${slot.predicate ? "?" : ""}`;
  const known = wrappers.get(key);
  if (known !== undefined) return { ...known, loc };
  const fn = buildWrapper(L, `%builtin.cb.${builtin.surface}.${wrappers.size}`, builtin, params, slot.predicate, expr, loc);
  const closure: IrExpr & { kind: "closure" } = { kind: "closure", fnName: fn.name, captures: [], type: funcOf(params, fn.returnType), loc };
  wrappers.set(key, closure);
  return closure;
}

/** The wrapper function, built in its own pushed context (the body's
 * conversions declare their hidden locals there). */
function buildWrapper(L: Lowerer, name: string, builtin: BuiltinCallee, params: IrType[], predicate: boolean,
  node: ts.Expression, loc: SrcLoc): IrFunction {
  L.fnStack.push(newFnCtx(false, null, null, F64));
  try {
    const irParams: IrParam[] = params.map((t, i) => {
      const local = L.declareHiddenLocal(`%arg${i}`, t);
      return { localId: local.id, name: `arg${i}`, type: t };
    });
    const reads: IrExpr[] = irParams.map((p) => ({ kind: "varRef", localId: p.localId, type: p.type, loc }));
    const result = builtin.build(L, reads, node, loc);
    const value = predicate ? boolCanon(L.ensureBool(result, node)) : result;
    L.ctx.returnType = value.type;
    const fn: IrFunction = { name, params: irParams, returnType: value.type, locals: L.ctx.locals, body: [{ kind: "return", value, loc }], loc };
    L.liftedFns.push(fn);
    return fn;
  } finally {
    L.fnStack.pop();
  }
}
