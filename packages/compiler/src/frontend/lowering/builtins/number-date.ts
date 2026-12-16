/* `Number` statics (calls and constants), and `Date.now()` / `new Date(ms?).toISOString()`. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { own } from "../own.js";
import { locOf } from "../../program.js";
import { bindOnce } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { probeLower } from "../exprs/probes.js";
import { BOOL, DYN, F64, IrExpr, IrLibFn, JSVAL, STRING, SrcLoc, canConvertToDyn } from "../../../ir/nodes.js";

/** The lowered Number statics, by member name. The predicate quartet has
 * static C implementations (JS-exact: the ES2015 statics never coerce, so
 * only f64-typed arguments route through — anything else fences honestly
 * instead of folding to false past possible side effects). */
export const NUMBER_STATIC_PREDICATES: Record<string, IrLibFn | undefined> = {
  isFinite: "number.isFinite",
  isNaN: "number.isNaN",
  isInteger: "number.isInteger",
  isSafeInteger: "number.isSafeInteger",
};

/** The Number constants, baked as literals — non-finite ones included
 * (numLits carry NaN and the infinities; both backends spell them). */
const NUMBER_CONSTANTS: Record<string, number | undefined> = {
  MAX_SAFE_INTEGER: 9007199254740991,
  MIN_SAFE_INTEGER: -9007199254740991,
  EPSILON: 2.220446049250313e-16,
  MAX_VALUE: 1.7976931348623157e308,
  MIN_VALUE: 5e-324,
  NaN: NaN,
  POSITIVE_INFINITY: Infinity,
  NEGATIVE_INFINITY: -Infinity,
};

/** Method calls on THE `Number` global: the predicate statics lower to
   * plain C over f64 arguments; `Number.parseFloat`/`Number.parseInt` ARE
   * the global parsers (the spec aliases them), so they get the same
   * island lowering — engine execution under --dynamic, per-site SC2012
   * without it (parseInt takes an explicit radix, like the global). Null
   * for non-Number receivers. */
  export function lowerNumberStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    const member = L.stdlibGlobalMember(access, "Number");
    if (member === null) return null;
    const loc = locOf(call);
    const fn = own(NUMBER_STATIC_PREDICATES, member);
    if (fn !== undefined) {
      if (call.arguments.length !== 1) {
        L.noLowering(`Number.${member} with ${call.arguments.length} arguments`, call);
      }
      const argNode = call.arguments[0]!;
      return numberPredicateOf(L, member, fn, L.lowerExpr(argNode), argNode, call, loc);
    }
    if (member === "parseFloat" || member === "parseInt") {
      // Number.parseInt / Number.parseFloat ARE the global functions
      // (`Number.parseInt === parseInt`, ES2015 20.1.2.12/13): the same
      // static lowerings — num.parseInt with the omitted radix completed
      // to 0 (the spec's undefined: base 10 with the 0x escape), and
      // num.parseFloat over a string argument. Other argument types keep
      // the island path below (or its fence).
      if (!call.arguments.some((a) => ts.isSpreadElement(a))) {
        if (member === "parseInt" && (call.arguments.length === 1 || call.arguments.length === 2)) {
          // GH #104 (SEMANTICS.md S119): ToString of a slot holding
          // undefined is the text "undefined" (NaN).
          const s = undefinedAsText(L.lowerExprExpecting(call.arguments[0]!, STRING), loc);
          const radix: IrExpr = call.arguments[1]
            ? L.lowerExprExpecting(call.arguments[1], F64)
            : { kind: "numLit", value: 0, type: F64, loc };
          if (s.type.kind === "string" && radix.type.kind === "f64") {
            return { kind: "libCall", fn: "num.parseInt", args: [s, radix], type: F64, loc };
          }
        }
        if (member === "parseFloat" && call.arguments.length === 1) {
          const probed = probeLower(L, call.arguments[0]!);
          if (probed?.type.kind === "string") {
            return { kind: "libCall", fn: "num.parseFloat", args: [undefinedAsText(probed, loc)], type: F64, loc };
          }
        }
      }
      const want = member === "parseFloat" ? 1 : 2;
      if (call.arguments.length !== want) {
        L.noLowering(
          `Number.${member} with ${call.arguments.length} argument${call.arguments.length === 1 ? "" : "s"}`,
          call,
          member === "parseInt" ? "pass an explicit radix: Number.parseInt(s, 10)" : undefined,
        );
      }
      L.requireDynamicApi(`'Number.${member}'`, call);
      const callee: IrExpr = { kind: "jsOp", op: "globalGet", name: member, args: [], type: JSVAL, loc };
      const args = call.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
      const result: IrExpr = { kind: "jsOp", op: "callFn", args: [callee, ...args], type: JSVAL, loc };
      return { kind: "jsExit", value: result, type: F64, loc };
    }
    return null; // other Number statics land on the member fence
  }

/** The Date slice: `Date.now()` and the COMPOSED
   * `new Date(ms?).toISOString()` — the Date object between the two calls
   * never exists (the crypto randomBytes(n).toString(enc) precedent). An
   * omitted constructor argument completes with date.now; a one-argument
   * form takes the milliseconds. String parsing, Y/M/D fields (local-time
   * semantics), and Date VALUES stay fenced — lowerNew carries the hint.
   * Null when this is neither form. */
  export function lowerDateCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    const loc = locOf(call);
    if (L.stdlibGlobalMember(access, "Date") === "now") {
      if (call.arguments.length !== 0) {
        L.noLowering(`Date.now with ${call.arguments.length} arguments`, call);
      }
      return { kind: "libCall", fn: "date.now", args: [], type: F64, loc };
    }
    // Date.UTC(year[, month[, date[, hours[, minutes[, seconds[, ms]]]]]]):
    // a pure function of its numbers — the runtime's MakeDay/MakeTime/
    // TimeClip. Omitted trailing arguments complete with the spec's
    // defaults (month 0, date 1, time parts 0); tsc pins every present
    // argument to number, so the seven-f64 ABI is exact.
    if (L.stdlibGlobalMember(access, "Date") === "UTC") {
      if (call.arguments.length < 1 || call.arguments.length > 7 ||
          call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.noLowering(`Date.UTC with ${call.arguments.length} arguments`, call);
      }
      const defaults = [0, 0, 1, 0, 0, 0, 0]; // year is always present (arity ≥ 1)
      const args: IrExpr[] = [];
      for (let i = 0; i < 7; i++) {
        const a = call.arguments[i];
        args.push(a !== undefined
          ? L.lowerExprExpecting(a, F64)
          : { kind: "numLit", value: defaults[i]!, type: F64, loc });
      }
      return { kind: "libCall", fn: "date.utc", args, type: F64, loc };
    }
    // Date.parse(string) (paperclip's expiry checks): exactly the composed
    // `new Date(string).getTime()` read -- the same bounded grammar, the
    // same S069 fence outside it. Other argument kinds keep the refusal.
    if (L.stdlibGlobalMember(access, "Date") === "parse") {
      if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) return null;
      const arg = L.lowerExpr(call.arguments[0]!);
      if (arg.type.kind !== "string") {
        L.noLowering(`Date.parse of '${L.fmt(arg.type)}' values`, call.arguments[0]!, "Date.parse lowers for string arguments");
      }
      return { kind: "libCall", fn: "date.parseGetTime", args: [arg], type: F64, loc };
    }
    if (access.name.text !== "toISOString" && access.name.text !== "getTime" && access.name.text !== "getTimezoneOffset") return null;
    const recv = access.expression;
    if (!ts.isNewExpression(recv) || !ts.isIdentifier(recv.expression)) return null;
    const sym = L.resolveValueSymbol(recv.expression);
    if (!sym || sym.name !== "Date" || !L.isStdlibSymbol(sym)) return null;
    if (access.name.text === "getTimezoneOffset") {
      // The composed `new Date(x).getTimezoneOffset()` (cosmokit's
      // module-load `new Date().getTimezoneOffset()`): the host zone's
      // offset at that instant, in minutes west of UTC, V8's truncation
      // toward zero (SEMANTICS.md S113's tzCall OFFSET). An invalid date
      // answers NaN.
      if (call.arguments.length !== 0) L.noLowering("getTimezoneOffset with arguments", call);
      const ctorArgs = recv.arguments ?? [];
      let ms: IrExpr;
      if (ctorArgs.length === 0) {
        ms = { kind: "libCall", fn: "date.now", args: [], type: F64, loc };
      } else if (ctorArgs.length === 1) {
        const arg = L.lowerExpr(ctorArgs[0]!);
        if (arg.type.kind === "f64") ms = arg;
        else if (arg.type.kind === "string") ms = { kind: "libCall", fn: "date.parseGetTime", args: [arg], type: F64, loc };
        else {
          L.noLowering(
            `new Date of '${L.fmt(arg.type)}' values composed with .getTimezoneOffset()`,
            ctorArgs[0]!,
            "only new Date(), new Date(ms) and new Date(dateString) compose with .getTimezoneOffset()",
          );
        }
      } else {
        L.noLowering(
          "new Date with year/month/day arguments",
          recv,
          "the field constructor is local-time; only new Date(), new Date(ms) and new Date(dateString) compose with .getTimezoneOffset()",
        );
      }
      return { kind: "libCall", fn: "date.tzOffsetMin", args: [ms], type: F64, loc };
    }
    if (access.name.text === "getTime") {
      // The composed `new Date(x).getTime()` read — the Date value
      // between the two never materializes (the toISOString precedent).
      // new Date().getTime() IS Date.now(); the STRING form parses the
      // bounded date-string grammar (the X509 validity shape portless's
      // cert-expiry check reads, plus ECMA's own date-time format) and
      // answers NaN elsewhere — a documented divergence from V8's wider
      // parser. The ms form is pointless composition; the fence points at
      // the value.
      if (call.arguments.length !== 0) {
        L.noLowering("getTime with arguments", call);
      }
      const ctorArgs = recv.arguments ?? [];
      if (ctorArgs.length === 0) {
        return { kind: "libCall", fn: "date.now", args: [], type: F64, loc };
      }
      if (ctorArgs.length !== 1) {
        L.noLowering(
          "new Date with year/month/day arguments",
          recv,
          "the field constructor is local-time; only new Date() and new Date(dateString) compose with .getTime()",
        );
      }
      const arg = L.lowerExpr(ctorArgs[0]!);
      if (arg.type.kind !== "string") {
        L.noLowering(
          `new Date of '${L.fmt(arg.type)}' values composed with .getTime()`,
          ctorArgs[0]!,
          arg.type.kind === "f64"
            ? "new Date(ms).getTime() is the ms value — use it directly (or Date.now())"
            : "the composed form parses date STRINGS — narrow unions first",
        );
      }
      return { kind: "libCall", fn: "date.parseGetTime", args: [arg], type: F64, loc };
    }
    if (call.arguments.length !== 0) {
      L.noLowering("toISOString with arguments", call);
    }
    const ctorArgs = recv.arguments ?? [];
    let ms: IrExpr;
    if (ctorArgs.length === 0) {
      ms = { kind: "libCall", fn: "date.now", args: [], type: F64, loc };
    } else if (ctorArgs.length === 1) {
      const arg = L.lowerExpr(ctorArgs[0]!);
      if (arg.type.kind !== "f64") {
        L.noLowering(
          `new Date of '${L.fmt(arg.type)}' values`,
          ctorArgs[0]!,
          "only the milliseconds form composes — new Date(ms).toISOString(); date-string parsing has no lowering",
        );
      }
      ms = arg;
    } else {
      L.noLowering(
        "new Date with year/month/day arguments",
        recv,
        "the field constructor is local-time; only new Date() and new Date(ms) compose with .toISOString()",
      );
    }
    return { kind: "libCall", fn: "date.toISOString", args: [ms], type: STRING, loc };
  }

/** Property READS on THE `Number` global: the finite constants bake as
   * number literals. NaN/POSITIVE_INFINITY/NEGATIVE_INFINITY and method
   * members as values fall through to the member fence. Null for
   * non-Number receivers. */
  export function lowerNumberStaticProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    const member = L.stdlibGlobalMember(expr, "Number");
    if (member === null) return null;
    const value = own(NUMBER_CONSTANTS, member);
    if (value === undefined) return null;
    return { kind: "numLit", value, type: F64, loc: locOf(expr) };
  }

/** `Number.<predicate>(arg0)` over an already-lowered argument: the call
   * form above and the array-method callback wrapper (builtin-callbacks.ts)
   * share it. `argNode` names the argument in refusals; `site` is the node
   * the dynamic-API requirement reports. */
  export function numberPredicateOf(L: Lowerer, member: string, fn: IrLibFn, arg0: IrExpr,
    argNode: ts.Node, site: ts.Node, loc: SrcLoc): IrExpr {
    // One world without the engine (U1a, the Number(x) precedent): an
    // island-typed value is the checked-dynamic value, so the dyn arm
    // below answers it.
    let arg = L.sharedDynamic && !L.engine ? asDynOperand(arg0) : arg0;
    // A union with a number arm (paperclip's `Number.isInteger(entry.idx)`
    // over `number | undefined`): the value boxed is the dyn arm's
    // question — is it a number, and then the predicate.
    if (arg.type.kind === "union" && L.sharedDynamic && !L.engine && canConvertToDyn(arg.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
      const boxed = L.coerceToExpected(arg, DYN);
      if (boxed.type.kind === "dyn") arg = boxed;
    }
    // An ISLAND ('any'-typed) argument evaluates the predicate in the
    // engine — the statics never coerce, so the engine's answer over the
    // real value is JS-exact where a static fence would refuse the
    // editorconfig `(value) => Number.isSafeInteger(value)` shape; the
    // boolean exits validated like every island boolean.
    if (arg.type.kind === "jsval") {
      L.requireDynamicApi(`'Number.${member}'`, site);
      const numberGlobal: IrExpr = { kind: "jsOp", op: "globalGet", name: "Number", args: [], type: JSVAL, loc };
      const raw: IrExpr = { kind: "jsOp", op: "callMethod", name: member, args: [numberGlobal, arg], type: JSVAL, loc };
      return { kind: "jsExit", value: raw, type: BOOL, loc };
    }
    // A checked-dynamic ('unknown') argument — paperclip's
    // `Number.isInteger(record.pid)` over a parsed JSON record: the
    // statics never coerce, so the answer is "is it a number" and then
    // the predicate over that number (JS-exact for every dyn kind).
    if (arg.type.kind === "dyn") {
      return bindOnce(L, arg, loc, (read) => ({
        kind: "logical",
        op: "&&",
        left: { kind: "dynTest", test: "number", value: read, type: BOOL, loc },
        right: { kind: "libCall", fn, args: [{ kind: "dynCheck", value: read, type: F64, loc }], type: BOOL, loc },
        type: BOOL,
        loc,
      }));
    }
    if (arg.type.kind !== "f64") {
      L.noLowering(
        `Number.${member} of '${L.fmt(arg.type)}' values`,
        argNode,
        "the Number statics never coerce — a statically non-number argument is constantly false in JS (narrow unions first, or write the constant)",
      );
    }
    return { kind: "libCall", fn, args: [arg], type: BOOL, loc };
  }
