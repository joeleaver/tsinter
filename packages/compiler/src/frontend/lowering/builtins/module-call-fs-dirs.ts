/* fs directory create/remove with options: mkdirSync, rmSync and their
 * fs/promises forms (builtins/module-call.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { checkedFileMode, fspCheckedFileMode } from "../containers/node-validators.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrType,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import {
  literalBoolOptions,
  optionMember,
  FS_PATH_TEXT,
  FS_FD_MEMBERS,
  checkedStrParam,
  deferArgChecks,
} from "./args.js";

// mkdirSync(p, options): the lowered options form is a literal
// `{ recursive?: <boolean literal>, mode?: <number> }` — recursive:
// true routes to Node's recursive algorithm (the mode, when present,
// applies to every directory the walk creates, like Node's), false/
// absent is the plain mkdir. The recursive form's return value (the
// first created directory, `string | undefined` under @types/node)
// has no lowering — statement position only.
export function lowerFsMkdirSync(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const optsNode = expr.arguments[1]!;
  let recursive = false;
  let modeNode: ts.Expression | null = null;
  let ok = ts.isObjectLiteralExpression(optsNode);
  if (ok) {
    for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
      const m = optionMember(p);
      if (!m) { ok = false; break; }
      if (m.name === "recursive") {
        if (m.value.kind === ts.SyntaxKind.TrueKeyword) recursive = true;
        else if (m.value.kind === ts.SyntaxKind.FalseKeyword) recursive = false;
        else { ok = false; break; }
      } else if (m.name === "mode") {
        modeNode = m.value;
      } else { ok = false; break; }
    }
  }
  if (!ok) {
    L.noLowering(
      "mkdirSync with an options argument beyond { recursive, mode }",
      optsNode,
      "the recursive flag must be a boolean literal and mode a number; other options have no lowering",
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  const mode: IrExpr | null = modeNode ? checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc, "options.mode") : null;
  if (!recursive) {
    return mode
      ? deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.mkdirModeSync", args, type: VOID, loc }))
      : { kind: "libCall", fn: "fs.mkdirSync", args: [path], type: VOID, loc };
  }
  if (!ts.isExpressionStatement(expr.parent)) {
    L.noLowering(
      "mkdirSync's return value in the recursive form",
      expr,
      "the first-created-directory result has no lowering — call it as a statement",
    );
  }
  return mode
    ? deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.mkdirRecursiveModeSync", args, type: VOID, loc }))
    : { kind: "libCall", fn: "fs.mkdirRecursiveSync", args: [path], type: VOID, loc };
}

// fs.promises.mkdir(p, options): the mkdirSync matrix behind settled
// promises — literal { recursive?: <boolean literal>, mode?: number }.
// The recursive form's value (`string | undefined`) has no lowering;
// `await` in statement position is the supported use.
export function lowerFspMkdir(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const optsNode = expr.arguments[1]!;
  let recursive = false;
  let modeNode: ts.Expression | null = null;
  let ok = ts.isObjectLiteralExpression(optsNode);
  if (ok) {
    for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
      const m = optionMember(p);
      if (!m) { ok = false; break; }
      if (m.name === "recursive") {
        if (m.value.kind === ts.SyntaxKind.TrueKeyword) recursive = true;
        else if (m.value.kind === ts.SyntaxKind.FalseKeyword) recursive = false;
        else { ok = false; break; }
      } else if (m.name === "mode") {
        modeNode = m.value;
      } else { ok = false; break; }
    }
  }
  if (!ok) {
    L.noLowering(
      "fs.promises.mkdir with an options argument beyond { recursive, mode }",
      optsNode,
      "the recursive flag must be a boolean literal and mode a number; other options have no lowering",
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  const mode: IrExpr | null = modeNode ? L.lowerExprExpecting(modeNode, F64) : null;
  const type: IrType = { kind: "promise", inner: VOID };
  if (!recursive) {
    return mode
      ? deferArgChecks(L, [path, mode], loc, ([p, m]) => fspCheckedFileMode(L, [p!], m!, loc, "mode", (held, cm) => ({ kind: "libCall", fn: "fsp.mkdirMode", args: [...held, cm], type, loc })))
      : { kind: "libCall", fn: "fsp.mkdir", args: [path], type, loc };
  }
  return mode
    ? deferArgChecks(L, [path, mode], loc, ([p, m]) => fspCheckedFileMode(L, [p!], m!, loc, "mode", (held, cm) => ({ kind: "libCall", fn: "fsp.mkdirRecursiveMode", args: [...held, cm], type, loc })))
    : { kind: "libCall", fn: "fsp.mkdirRecursive", args: [path], type, loc };
}

// rmSync(p, options): literal { recursive?, force? } booleans — the
// cleanup shape rmSync(dir, { recursive: true, force: true }) —
// plus the maxRetries/retryDelay numbers (the tmpdir-harness shape
// rmSync(p, { maxRetries: 3, recursive: true, force: true })): those
// lower as ordinary number expressions into the retry libCall, whose
// runtime implements Node's linear-backoff retry on
// EBUSY/EMFILE/ENFILE/ENOTEMPTY/EPERM. The retry-free shape keeps the
// historical rmOptsSync byte for byte.
// fs/promises rm(path, { recursive, force }) (paperclip's cleanup
// shape): the rmSync options over a settled promise.
export function lowerFspRm(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const opts = literalBoolOptions(L, expr.arguments[1]!, ["recursive", "force"], []);
  if (opts === null) {
    L.noLowering(
      "fs/promises rm with an options argument beyond { recursive, force }",
      expr.arguments[1]!,
      "the recursive/force flags must be boolean literals; other options have no lowering",
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
  const flag = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
  return { kind: "libCall", fn: "fsp.rmOpts", args: [path, flag(opts.bools["recursive"] === true), flag(opts.bools["force"] === true)], type: { kind: "promise", inner: VOID }, loc };
}

// rmSync(p, options) — the options matrix is described above lowerFspRm.
export function lowerFsRmSync(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const opts = literalBoolOptions(L, expr.arguments[1]!, ["recursive", "force"], ["maxRetries", "retryDelay"]);
  if (opts === null) {
    L.noLowering(
      "rmSync with an options argument beyond { recursive, force, maxRetries, retryDelay }",
      expr.arguments[1]!,
      "the recursive/force flags must be boolean literals; maxRetries/retryDelay are numbers; other options have no lowering",
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  const flag = (v: boolean): IrExpr => ({ kind: "boolLit", value: v, type: BOOL, loc });
  const recursive = flag(opts.bools["recursive"] === true);
  const force = flag(opts.bools["force"] === true);
  if (opts.exprs["maxRetries"] === undefined && opts.exprs["retryDelay"] === undefined) {
    return { kind: "libCall", fn: "fs.rmOptsSync", args: [path, recursive, force], type: VOID, loc };
  }
  // Node's defaults: maxRetries 0, retryDelay 100 (only reached when
  // at least one of the pair is spelled — the plain form above owns
  // the both-omitted case).
  const num = (node: ts.Expression | undefined, dflt: number): IrExpr =>
    node ? L.lowerExprExpecting(node, F64) : { kind: "numLit", value: dflt, type: F64, loc };
  return deferArgChecks(L, [path, recursive, force, num(opts.exprs["maxRetries"], 0), num(opts.exprs["retryDelay"], 100)], loc, (args) => ({
    kind: "libCall",
    fn: "fs.rmRetrySync",
    args,
    type: VOID,
    loc,
  }));
}
