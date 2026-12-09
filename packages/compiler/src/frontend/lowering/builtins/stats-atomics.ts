/* fs Stats methods, and `Atomics` calls over a shared Int32Array. */
import { isBigIntStatsType } from "../lower-bigint.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, IrExpr, STRING } from "../../../ir/nodes.js";

/** Method calls on Stats-typed receivers: isFile()/isDirectory()/
   * isSymbolicLink() are pure reads on the stat snapshot (a followed
   * statSync snapshot never answers true to isSymbolicLink — take
   * lstatSync's, Node's own split). Everything else @types/node declares
   * (mtime, mode, ...) fences member-qualified. Null for non-Stats
   * receivers. */
  export function lowerStatsMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "stats") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    // The remaining type predicates read the full record's mode: a
    // BigIntStats receiver (lower-bigint.ts).
    if (
      (name === "isBlockDevice" || name === "isCharacterDevice" || name === "isFIFO" || name === "isSocket") &&
      call.arguments.length === 0 && isBigIntStatsType(L, access.expression)
    ) {
      const receiver = L.lowerExpr(access.expression);
      const k = name === "isBlockDevice" ? "block" : name === "isCharacterDevice" ? "char" : name === "isFIFO" ? "fifo" : "socket";
      return { kind: "libCall", fn: "stats.isKind", args: [receiver, { kind: "strLit", value: k, type: STRING, loc: locOf(call) }], type: BOOL, loc: locOf(call) };
    }
    if (
      (name === "isFile" || name === "isDirectory" || name === "isSymbolicLink") &&
      call.arguments.length === 0
    ) {
      const receiver = L.lowerExpr(access.expression);
      const fn =
        name === "isFile" ? "stats.isFile"
        : name === "isDirectory" ? "stats.isDirectory"
        : "stats.isSymbolicLink";
      return { kind: "libCall", fn, args: [receiver], type: BOOL, loc: locOf(call) };
    }
    L.noLowering(
      `Stats.${name}`,
      call,
      "isFile(), isDirectory(), isSymbolicLink(), size, and mtimeMs are the supported Stats members (a BigIntStats — { bigint: true } — adds every numeric field and type predicate)",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** Is `node` syntactically `new Int32Array(new SharedArrayBuffer(n))` (both
 * the stdlib constructors), or a read of a `const` variable or a
 * `static readonly` class property whose initializer is? */
function visiblySharedInt32Array(L: Lowerer, node: ts.Expression): boolean {
  const strip = (n: ts.Node): ts.Node => {
    while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
    return n;
  };
  const isStdCtor = (e: ts.Expression, name: string): boolean =>
    ts.isIdentifier(e) && e.text === name && L.isStdlibSymbol(L.resolveValueSymbol(e) ?? undefined);
  const isSharedNew = (n: ts.Node): boolean => {
    n = strip(n);
    if (!ts.isNewExpression(n) || !isStdCtor(n.expression, "Int32Array")) return false;
    const a = n.arguments;
    if (a === undefined || a.length !== 1) return false;
    const inner = strip(a[0]!);
    return ts.isNewExpression(inner) && isStdCtor(inner.expression, "SharedArrayBuffer");
  };
  const n = strip(node);
  if (isSharedNew(n)) return true;
  const sym =
    ts.isIdentifier(n) ? L.resolveValueSymbol(n)
    : ts.isPropertyAccessExpression(n) ? (L.checker.getSymbolAtLocation(n.name) ?? null)
    : null;
  if (sym === null) return false;
  const d = L.checker.valueDeclarationOf(sym);
  if (d === undefined) return false;
  if (ts.isVariableDeclaration(d)) {
    return (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0 && d.initializer !== undefined && isSharedNew(d.initializer);
  }
  if (ts.isPropertyDeclaration(d)) {
    const mods = ts.getCombinedModifierFlags(d);
    return (mods & ts.ModifierFlags.Static) !== 0 && (mods & ts.ModifierFlags.Readonly) !== 0 &&
      d.initializer !== undefined && isSharedNew(d.initializer);
  }
  return false;
}

/** `Atomics.wait(int32Array, idx, expected, timeoutMs)` — the
   * synchronous-sleep idiom (RouteStore's
   * `Atomics.wait(sleepBuffer, 0, 0, ms)`): scriptc has no threads, so
   * nothing can ever notify a waiter and the spec's behavior for every
   * compilable program is exactly "compare, then sleep out the timeout"
   * — "not-equal" when the element differs, a real nanosleep and
   * "timed-out" otherwise ("ok" is unreachable). The timeout argument is
   * REQUIRED: without it Node blocks until a notify that cannot exist
   * here — a certain deadlock, fenced with that explanation. Every other
   * Atomics member (notify has no one to wake; add/load/... — nothing
   * races) fences member-qualified. Null for non-Atomics receivers. */
  export function lowerAtomicsCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    const member = L.stdlibGlobalMember(access, "Atomics");
    if (member === null) return null;
    const loc = locOf(call);
    if (member !== "wait") {
      L.noLowering(
        `Atomics.${member}`,
        call,
        "Atomics.wait(int32Array, idx, expected, timeoutMs) is the supported Atomics surface " +
          "(scriptc has no threads — wait is the synchronous-sleep idiom, and nothing else has anyone to race)",
        L.checker.getSymbolAtLocation(access.name),
      );
    }
    if (call.arguments.length !== 4 || call.arguments.some(ts.isSpreadElement)) {
      L.noLowering(
        `Atomics.wait with ${call.arguments.length} arguments`,
        call,
        "the timeout is required: without it the wait blocks forever — scriptc has no threads, " +
          "so no notify can ever arrive (Atomics.wait(arr, idx, expected, timeoutMs))",
      );
    }
    const arrNode = call.arguments[0]!;
    const arrIr = L.mapTypeOf(L.typeOf(arrNode));
    if (!(arrIr?.kind === "bytes" && arrIr.elem === "i32")) {
      L.noLowering(
        `Atomics.wait over '${L.checker.typeToString(L.typeOf(arrNode))}' values`,
        arrNode,
        "an Int32Array is the supported waitable array",
      );
    }
    // The buffer is erased at construction (containers/bytes-new.ts), so the
    // lowered value cannot say whether it is shared, and Node throws
    // TypeError "[object Int32Array] is not a shared typed array." for an
    // unshared one. The wait is admitted only where the SOURCE shows the
    // array is `new Int32Array(new SharedArrayBuffer(n))`: that expression
    // itself, or a `const` / `static readonly` binding initialized with
    // it (no other assignment can reach either).
    if (!visiblySharedInt32Array(L, arrNode)) {
      L.noLowering(
        "Atomics.wait over an Int32Array not visibly backed by a SharedArrayBuffer",
        arrNode,
        "Node throws TypeError for an unshared Int32Array; pass `new Int32Array(new SharedArrayBuffer(n))` " +
          "directly or through a const (or static readonly field) initialized with it",
      );
    }
    const arr = L.lowerExpr(arrNode);
    const idx = L.lowerExprExpecting(call.arguments[1]!, F64);
    const expected = L.lowerExprExpecting(call.arguments[2]!, F64);
    const timeout = L.lowerExprExpecting(call.arguments[3]!, F64);
    return { kind: "libCall", fn: "atomics.wait", args: [arr, idx, expected, timeout], type: STRING, loc };
  }
