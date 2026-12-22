/* fs reads: the Buffer, fd and runtime-encoding forms of readFileSync and
 * fs/promises readFile (builtins/module-call.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BYTES_U8,
  DYN,
  F64,
  IrExpr,
  STRING,
  SrcLoc,
} from "../../../ir/nodes.js";
import { FS_PATH_TEXT, FS_FD_MEMBERS, lowerArgLoose, checkedStrParam } from "./args.js";
import { CallGuards, utf8Proven } from "./option-guards.js";

// The Buffer forms of fs: readFileSync(path)/readFile(path) with NO
// encoding read raw bytes (Node returns a Buffer there), and
// writeFileSync(path, data) with bytes-typed data writes them —
// routed BEFORE the arity/type completion against the utf8 table
// entries.
export function lowerFsReadFileSyncBytes(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  return { kind: "libCall", fn: "fs.readFileSyncBytes", args: [path], type: BYTES_U8, loc };
}

// fs/promises readFile(path) with no encoding: the bytes read behind a promise.
export function lowerFspReadFileBytes(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const path = L.lowerExprExpecting(expr.arguments[0]!, STRING);
  return {
    kind: "libCall",
    fn: "fsp.readFileBytes",
    args: [path],
    type: { kind: "promise", inner: BYTES_U8 },
    loc,
  };
}

// The readFileSync(fd[, "utf8"]) forms — Node accepts a file
// descriptor where it accepts a path (the stdin pattern:
// readFileSync(0, "utf8")). Routed by the ARGUMENT's static type,
// like fileURLToPath; the encoding keeps the utf8-literal fence.
export function lowerFsReadFdSync(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const g = new CallGuards(L, expr.arguments.length === 2 && !utf8Proven(L, expr.arguments[1]!, false));
  const fd = g.hold(L.lowerExprExpecting(expr.arguments[0]!, F64));
  if (expr.arguments.length === 1) {
    return { kind: "libCall", fn: "fs.readFdSyncBytes", args: [fd], type: BYTES_U8, loc };
  }
  const encT = L.typeOf(expr.arguments[1]!);
  if (
    expr.arguments.length !== 2 ||
    !(encT.isStringLiteralType() && (encT.value === "utf8" || encT.value === "utf-8"))
  ) {
    L.noLowering(
      `readFileSync(fd) with a non-"utf8" encoding`,
      expr.arguments[1] ?? expr,
      'only utf8 reads are supported: readFileSync(fd, "utf8")',
    );
  }
  // The encoding is a UTF-8 name here (the runtime decodes UTF-8 only):
  // where the text does not prove it, the held value is checked.
  const enc = g.utf8(expr.arguments[1]!, "a readFileSync encoding", false) ??
    L.lowerExprExpecting(expr.arguments[1]!, STRING);
  return g.wrap({ kind: "libCall", fn: "fs.readFdSync", args: [fd, enc], type: STRING, loc });
}

// readFileSync(path[, enc]) over an untyped (checker-any) path or a
// runtime encoding value; other shapes fall through to the table
// completion.
export function lowerFsReadFileSyncDyn(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr | undefined {
  // The path-form Buffer read and the runtime-encoding dispatch
  // (test/common fixtures.js's readFixtureKey(name, enc) — BOTH the
  // path and the encoding are untyped JS values there: the path is
  // fixturesPath(...)'s checker-any, so the LOWERED kind decides and
  // a dyn path rides a validated string extraction — Node's
  // non-string paths throw ERR_INVALID_ARG_TYPE where the dynCheck
  // throws its path-annotated TypeError. The fd forms (a number
  // argument) and literal-utf8 reads keep their existing lowerings.
  const pathV = lowerArgLoose(L, expr.arguments[0]!);
  if (pathV.type.kind === "string" || pathV.type.kind === "dyn") {
    const pathArg: IrExpr = pathV.type.kind === "dyn"
      ? checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true)
      : pathV;
    if (expr.arguments.length === 1) {
      return { kind: "libCall", fn: "fs.readFileSyncBuf", args: [pathArg], type: BYTES_U8, loc };
    }
    // A runtime encoding value: undefined/null read Buffers, utf8
    // reads a string, real-but-unsupported encodings fence loudly,
    // unknown names throw ERR_UNKNOWN_ENCODING — all at runtime. A
    // non-dyn encoding falls through to the literal-utf8 lowering
    // below (the discarded probe IR never emits).
    const encT = L.typeOf(expr.arguments[1]!);
    if (!(encT.isStringLiteralType() && (encT.value === "utf8" || encT.value === "utf-8"))) {
      const enc = L.lowerExpr(expr.arguments[1]!);
      if (enc.type.kind === "dyn") {
        return { kind: "libCall", fn: "fs.readFileSyncDyn", args: [pathArg, enc], type: DYN, loc };
      }
    }
  }
  return undefined;
}
