/* `console.log(...)` and its kin (log, info, debug: stdout; error, warn:
 * stderr), lowered. The builtin console's call is lowerConsoleBuiltin; a
 * program that could put its own console on globalThis gets the call that
 * chooses between the two at run time (console-swap.ts, SEMANTICS.md S155). */
import * as ts from "../ts7/adapter.js";
import { beforeAssertion, beforeAssertionBoxed, evaluateAssertedFirst } from "./exprs/non-null.js";
import type { Lowerer } from "./lowerer.js";
import { jsFuncNameOf } from "./fn-names.js";
import { DYN, F64, STRING, VOID, canBoxFuncIntoDyn, type IrExpr, type SrcLoc } from "../../ir/nodes.js";
import { afterArgs, evaluateArgsFirst } from "./exprs/operands.js";
import { mayHoldSlotUndef, undefinedAsText } from "./exprs/undef-values.js";
import { lowerConsoleInspectArg } from "./inspect/console-value.js";
import { lowerFormatCall } from "./inspect/format.js";
import { lowerRuntimeFormat, runtimeFormatString, type RuntimeFormatArg } from "./inspect/runtime-format.js";
import { consoleMaySwap, lowerSwappableConsoleCall } from "./console-swap.js";

export type ConsoleMember = "log" | "info" | "debug" | "error" | "warn";

/** `console.<member>(...)` of the standard library's console. */
export function lowerConsoleCall(L: Lowerer, expr: ts.CallExpression, consoleMember: ConsoleMember, loc: SrcLoc): IrExpr {
  if (consoleMaySwap(L)) {
    return lowerSwappableConsoleCall(L, expr, consoleMember, loc, (pre) => lowerConsoleBuiltin(L, expr, consoleMember, loc, pre));
  }
  return lowerConsoleBuiltin(L, expr, consoleMember, loc);
}

/** The builtin console's call. `pre`: the arguments, already lowered and
 * evaluated in order (console-swap.ts binds them before it reads the
 * console); without it they lower here. */
export function lowerConsoleBuiltin(L: Lowerer, expr: ts.CallExpression, consoleMember: ConsoleMember, loc: SrcLoc, pre?: IrExpr[]): IrExpr {
  // console.log/info/debug write stdout; console.error and console.warn
  // are one stream in Node (warn IS error, info and debug ARE log) and
  // write stderr with the exact same formatting. Node's formatter is
  // formatWithOptions: string arguments print verbatim, numbers and
  // booleans directly, and EVERYTHING else through util.inspect at the
  // rest-args depth 2 — which the static inspect machinery renders
  // here (arrays, records, unions, Maps/Sets, undefined/null, ...);
  // shapes inspect cannot render keep honest per-argument fences.
  const surface = `console.${consoleMember}`;
  const stdoutMember = consoleMember === "log" || consoleMember === "info" || consoleMember === "debug";
  // A LITERAL format string with %-specifiers and further arguments
  // (`console.log('Mismatched %s function calls. Expected %s, actual
  // %d.', name, seg, n)` — test/common's exit report): Node's console
  // formatter IS util.format — route through the format lowering and
  // print its one string. Specifier-free first strings keep the
  // plain space-joined path below (identical output, cheaper).
  if (
    expr.arguments.length > 1 &&
    expr.arguments[0] !== undefined &&
    (ts.isStringLiteral(expr.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(expr.arguments[0])) &&
    /%[sdifjoOc%]/.test(expr.arguments[0].text)
  ) {
    const formatted = lowerFormatCall(L, expr, loc, false, pre);
    return {
      kind: "intrinsic",
      name: stdoutMember ? "console.log" : "console.error",
      args: [formatted],
      type: VOID,
      loc,
    };
  }
  // Each argument's VALUE first (the jsval fence, function boxing);
  // its printed text second — the two steps a runtime format string
  // splits (board #237).
  // GH #117: every argument evaluates before any formats.
  const asserted = pre ?? expr.arguments.map((a) => L.lowerExpr(a));
  // A value prints as it was before an assertion (`console.log(x!)`); one a
  // runtime format string may convert (`%d`) keeps its asserted type, and
  // the conversion asks for null apart.
  const scanned = asserted.length > 1 && !ts.isStringLiteralLike(expr.arguments[0]!) && runtimeFormatString(L, asserted[0]!, loc) !== null;
  const raw = scanned ? asserted : asserted.map((v) => beforeAssertionBoxed(L, v));
  const first = expr.arguments.some(ts.isSpreadElement) ? { stmts: [], values: raw }
    : scanned ? evaluateAssertedFirst(L, raw, loc) : evaluateArgsFirst(L, raw, loc);
  const values: RuntimeFormatArg[] = expr.arguments.map((a, i) => {
    const lowered = first.values[i]!;
    if (lowered.type.kind === "jsval") {
      // An island value prints through the checked-dynamic renderer
      // (the jsval→dyn crossing wraps BY REFERENCE; nothing is
      // copied): primitives and plain data — dense Arrays, plain
      // objects — render as Node's util.inspect does (on the native
      // lanes through a read-only snapshot of the engine value, which
      // printing cannot observe), every other engine shape keeps the
      // renderer's loud fence. Unit H: `any[]` IS the island array, so
      // `console.log(xs)` over one lands here.
      return { node: a, value: { kind: "dynFromJsval", value: lowered, type: DYN, loc: lowered.loc } };
    }
    // A function VALUE prints Node's [Function: name] form by boxing
    // across the checked-dynamic boundary (the box carries the
    // best-effort reference-site name — the documented naming stance)
    // and rendering through the dyn arm below.
    if (
      lowered.type.kind === "func" &&
      canBoxFuncIntoDyn(lowered.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
    ) {
      const name = jsFuncNameOf(a);
      const boxed: IrExpr = {
        kind: "dynFrom",
        value: lowered,
        type: DYN,
        ...(name !== null ? { fnName: name } : {}),
        loc,
      };
      return { node: a, value: boxed, noSpecs: "function values (Node's %s prints the function's source text)" };
    }
    // Unit U (SEMANTICS.md S119): a string slot holding undefined
    // prints `undefined` — and, as a first argument, is no format
    // string (the text has no '%', so the runtime scan splices nothing).
    if (lowered.type.kind === "string" && mayHoldSlotUndef(lowered) && (!scanned || beforeAssertion(L, lowered) === lowered)) {
      return { node: a, value: undefinedAsText(lowered, loc) };
    }
    return { node: a, value: lowered };
  });
  // A RUNTIME first string with further arguments (board #237): Node's
  // formatWithOptions scan runs at run time over the format string
  // (literal first arguments took the compile-time port above).
  if (values.length > 1 && !expr.arguments.some(ts.isSpreadElement)) {
    const formatted = lowerRuntimeFormat(L, values, "console", loc, surface);
    if (formatted !== null) {
      return afterArgs(first.stmts, {
        kind: "intrinsic",
        name: stdoutMember ? "console.log" : "console.error",
        args: [formatted],
        type: VOID,
        loc,
      }, loc);
    }
  }
  const args = values.map(({ node: a, value }) => {
    const lowered = beforeAssertionBoxed(L, value);
    // Checked-dynamic values carry their own shape, so the runtime
    // renders them exactly like Node's console formatter renders a
    // non-format argument: strings VERBATIM, everything else through
    // inspect at the rest-args depth 2 (formatWithOptions) — scalar
    // kinds byte-exactly, boxed functions as [Function: name] /
    // [Function (anonymous)], composites through the dyn walk
    // (insp.dyn). Never throws — Node's console.log never does.
    if (lowered.type.kind === "dyn") {
      return {
        kind: "libCall",
        fn: "insp.dynS",
        args: [lowered, { kind: "numLit", value: 2, type: F64, loc }],
        type: STRING,
        loc,
      } satisfies IrExpr;
    }
    // number/string/boolean ride the ScrLogArg protocol directly (the
    // runtime formats them Node-exactly — including -0).
    if (lowered.type.kind === "f64" || lowered.type.kind === "string" || lowered.type.kind === "bool") {
      return lowered;
    }
    // Everything else renders through the static inspect machinery at
    // the rest-args depth 2 (formatWithOptions): arrays, records,
    // unions (a string arm prints VERBATIM — the console.log vs
    // inspect distinction, per arm), Maps/Sets, plain undefined/null,
    // regexes, symbols, error values, Buffers. Shapes inspect cannot
    // render fence honestly with the reason.
    return lowerConsoleInspectArg(L, a, lowered, surface, loc);
  });
  return afterArgs(first.stmts, {
    kind: "intrinsic",
    name: stdoutMember ? "console.log" : "console.error",
    args,
    type: VOID,
    loc,
  }, loc);
}
