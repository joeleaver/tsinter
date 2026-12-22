/* Builtin-module calls of node:timers/promises, node:diagnostics_channel and
 * readline.createInterface (builtins/module-call.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { READLINE_DOCUMENTED_OPTIONS, fenceOrDropOptionKey } from "../surfaces/options.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrType,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { dcChannelNameArg, dcSubscriberArg, DC_TRACE_EVENTS } from "./diagnostics-channel.js";
import { CallGuards, argProven } from "./option-guards.js";

// node:timers/promises — setTimeout([delay]) and setImmediate(): void
// promises the shared timer heap settles. The omitted delay completes
// to Node's 1ms floor (scr_timer_coerce_ms clamps anyway; the literal
// keeps the emitted call self-describing); the resolve-value and
// options (AbortSignal) forms fence per shape — a promise that
// ignored its cancellation signal would hold the loop open where
// Node exits.
export function lowerTimersPromisesCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr | undefined {
  const promiseVoid: IrType = { kind: "promise", inner: VOID };
  if (bi.member === "setTimeout") {
    if (expr.arguments.length > 1) {
      L.noLowering(
        "timers/promises setTimeout with a resolve value or options",
        expr.arguments[1]!,
        "the lowered form is setTimeout(delay?) resolving undefined — resolve values and AbortSignal cancellation have no lowering",
      );
    }
    const ms: IrExpr = expr.arguments[0]
      ? L.lowerExprExpecting(expr.arguments[0], F64)
      : { kind: "numLit", value: 1, type: F64, loc };
    return { kind: "libCall", fn: "tp.setTimeout", args: [ms], type: promiseVoid, loc };
  }
  if (bi.member === "setImmediate") {
    if (expr.arguments.length > 0) {
      L.noLowering(
        "timers/promises setImmediate with a resolve value",
        expr.arguments[0]!,
        "the lowered form is setImmediate() resolving undefined",
      );
    }
    return { kind: "libCall", fn: "tp.setImmediate", args: [], type: promiseVoid, loc };
  }
  return undefined;
}

// node:diagnostics_channel — the module-level pub/sub surface. The
// subscriber arguments box into the checked-dynamic tree (dyn) so JS harness wrappers
// (test/common's mustCall — a rest-args function value) and typed
// closures both cross; publish and the Channel methods lower in
// lowerDcChannelMethodCall over the f64 channel handle.
export function lowerDiagnosticsChannelCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr | undefined {
  if (bi.member === "channel" && expr.arguments.length === 1) {
    const name = dcChannelNameArg(L, expr.arguments[0]!);
    return { kind: "libCall", fn: "dc.channel", args: [name], type: F64, loc };
  }
  if ((bi.member === "subscribe" || bi.member === "unsubscribe") && expr.arguments.length === 2) {
    const name = dcChannelNameArg(L, expr.arguments[0]!);
    const cb = dcSubscriberArg(L, expr.arguments[1]!);
    return bi.member === "subscribe"
      ? { kind: "libCall", fn: "dc.subscribe", args: [name, cb], type: VOID, loc }
      : { kind: "libCall", fn: "dc.unsubscribe", args: [name, cb], type: BOOL, loc };
  }
  if (bi.member === "hasSubscribers" && expr.arguments.length === 1) {
    const name = dcChannelNameArg(L, expr.arguments[0]!);
    return { kind: "libCall", fn: "dc.hasSubscribers", args: [name], type: BOOL, loc };
  }
  // tracingChannel: the string form interns the five tracing:<name>:*
  // channels; the collection form takes an object literal whose five
  // event members are Channel-typed values (Node's TracingChannelCollection).
  if (bi.member === "tracingChannel" && expr.arguments.length === 1) {
    const a = expr.arguments[0]!;
    if (ts.isObjectLiteralExpression(a)) {
      const byEvent = new Map<string, IrExpr>();
      for (const p of a.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name) ||
            !(DC_TRACE_EVENTS as readonly string[]).includes(p.name.text)) {
          L.noLowering(
            "tracingChannel with this collection shape",
            p,
            "the supported collection form assigns each of start/end/asyncStart/asyncEnd/error a Channel value inline",
          );
        }
        byEvent.set(p.name.text, L.lowerExprExpecting(p.initializer, F64));
      }
      if (byEvent.size !== 5) {
        L.noLowering(
          "tracingChannel with a partial collection",
          a,
          "the supported collection form names all five event channels",
        );
      }
      return {
        kind: "libCall",
        fn: "dc.tracingChannelOf",
        args: DC_TRACE_EVENTS.map((ev) => byEvent.get(ev)!),
        type: F64,
        loc,
      };
    }
    const name = dcChannelNameArg(L, a);
    return { kind: "libCall", fn: "dc.tracingChannel", args: [name], type: F64, loc };
  }
  return undefined;
}

// readline.createInterface({ input: process.stdin, output:
// process.stdout }): exactly that options shape — the runtime reads
// fd 0 and writes prompts to stdout, so any OTHER stream would be a
// lie. `terminal` is accepted only as the literal false (the pipe
// behavior this implements); other members fence by name.
export function lowerReadlineCreateInterface(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const optsNode = expr.arguments.length === 1 ? expr.arguments[0] : undefined;
  if (!optsNode || !ts.isObjectLiteralExpression(optsNode)) {
    L.noLowering(
      "createInterface with this argument shape",
      expr,
      "the supported form is createInterface({ input: process.stdin, output: process.stdout })",
    );
  }
  let sawInput = false;
  // Node writes a question's prompt only to an output stream, and
  // honours crlfDelay as `crlfDelay ? max(100, crlfDelay) : 100`: the
  // interface is told whether `output` was given and the raw delay (0,
  // falsy, when absent).
  let sawOutput = false;
  let crlfDelay: IrExpr = { kind: "numLit", value: 0, type: F64, loc };
  // `terminal` typed false where the text does not prove it: the members
  // are evaluated in property order and the held value checked before
  // the interface is made.
  const g = new CallGuards(L, optsNode.properties.some((p) =>
    ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "terminal" && !argProven(L, p.initializer, [false])));
  for (const p of optsNode.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) {
      L.noLowering(
        "createInterface with this options shape",
        p,
        "spreads, computed keys, and shorthand options have no lowering — write each member inline",
      );
    }
    const member = p.name.text;
    const streamOf = (node: ts.Expression): string | null =>
      ts.isPropertyAccessExpression(node) ? L.stdlibGlobalMember(node, "process") : null;
    if (member === "input") {
      if (streamOf(p.initializer) !== "stdin") {
        L.noLowering(
          "createInterface with a non-stdin input",
          p.initializer,
          "process.stdin is the one supported input stream",
        );
      }
      sawInput = true;
    } else if (member === "output") {
      if (streamOf(p.initializer) !== "stdout") {
        L.noLowering(
          "createInterface with a non-stdout output",
          p.initializer,
          "process.stdout is the one supported output stream",
        );
      }
      sawOutput = true;
    } else if (member === "terminal") {
      const t = L.typeOf(p.initializer);
      if (!(t.flags & ts.TypeFlags.BooleanLiteral) || L.checker.typeToString(t) !== "false") {
        L.noLowering(
          "createInterface with terminal enabled",
          p.initializer,
          "terminal line editing has no lowering — the pipe behavior is what compiles",
        );
      }
      g.guard(p.initializer, [false], "a createInterface terminal", true);
    } else if (member === "crlfDelay") {
      // The splitter compares the time since a chunk-final \r with
      // the delay (Node's kSawReturnAt), so any number lowers.
      crlfDelay = g.hold(L.lowerExprExpecting(p.initializer, F64));
    } else if (member === "completer") {
      L.noLowering(
        "createInterface with a completer",
        p,
        "tab completion needs an interactive terminal — the lowered interface reads piped lines (terminal: false)",
      );
    } else {
      fenceOrDropOptionKey(
        L, p, member, "createInterface", READLINE_DOCUMENTED_OPTIONS,
        "input, output, terminal: false, and crlfDelay: Infinity are the supported options",
      );
      // An undocumented key, dropped like Node drops it.
    }
  }
  if (!sawInput) {
    L.noLowering(
      "createInterface without an input stream",
      optsNode,
      "pass { input: process.stdin, output: process.stdout }",
    );
  }
  return g.wrap({
    kind: "libCall",
    fn: "rl.create",
    args: [{ kind: "boolLit", value: sawOutput, type: BOOL, loc }, crlfDelay],
    type: F64,
    loc,
  });
}
