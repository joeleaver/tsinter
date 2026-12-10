/* fs writes: writeFileSync's bytes and options forms and fs/promises
 * writeFile (builtins/module-call.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { FS_WRITE_FILE_DOCUMENTED_OPTIONS, fenceOrDropOptionKey } from "../surfaces/options.js";
import { checkedFileMode, fspCheckedFileMode } from "../containers/node-validators.js";
import {
  BYTES_U8,
  F64,
  IrExpr,
  IrType,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import {
  optionMember,
  FS_PATH_TEXT,
  FS_DATA_TEXT,
  FS_FD_MEMBERS,
  checkedStrParam,
  deferArgChecks,
} from "./args.js";

// fs.promises.writeFile(p, data, options): writeFileSync's options
// matrix behind a settled promise — a literal { mode?: <number>,
// flag?: "w" | "wx", encoding?: "utf8" } over string data (deepseek's
// startup report: { flag: 'wx', mode: 0o600 }). "wx" is the exclusive
// create (EEXIST rejects).
export function lowerFspWriteFile(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const optsNode = expr.arguments[2]!;
  // The bare-encoding spelling — writeFile(p, s, "utf8") — is the
  // options record's encoding alone (writeFileSync's own rule).
  {
    const t = L.typeOf(optsNode);
    if (t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8") &&
        L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string") {
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
      const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
      const type: IrType = { kind: "promise", inner: VOID };
      return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fsp.writeFile", args, type, loc }));
    }
  }
  let modeNode: ts.Expression | null = null;
  let exclusive = false;
  let ok = ts.isObjectLiteralExpression(optsNode) && L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string";
  if (ok) {
    for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
      const m = optionMember(p);
      if (!m) { ok = false; break; }
      const t = L.typeOf(m.value);
      if (m.name === "mode") modeNode = m.value;
      else if (m.name === "encoding") {
        if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) { ok = false; break; }
      } else if (m.name === "flag") {
        if (!t.isStringLiteralType() || (t.value !== "w" && t.value !== "wx")) { ok = false; break; }
        exclusive = t.value === "wx";
      } else { ok = false; break; }
    }
  }
  if (!ok) {
    L.noLowering(
      "fs.promises.writeFile with 3 arguments",
      optsNode,
      'the supported options are a literal { mode: <number>, flag: "w" | "wx", encoding: "utf8" } over string data',
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, true);
  const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
  const type: IrType = { kind: "promise", inner: VOID };
  if (!exclusive && modeNode === null) {
    return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fsp.writeFile", args, type, loc }));
  }
  const mode: IrExpr = modeNode === null ? { kind: "numLit", value: 0o666, type: F64, loc } : L.lowerExprExpecting(modeNode, F64);
  return deferArgChecks(L, [path, data, mode], loc, ([p, d, m]) => fspCheckedFileMode(L, m!, loc, "mode", (cm) => ({ kind: "libCall", fn: exclusive ? "fsp.writeFileExclMode" : "fsp.writeFileMode", args: [p!, d!, cm], type, loc })));
}

// writeFileSync(path, data) with bytes-typed data (one of the Buffer forms
// described at lowerFsReadFileSyncBytes, module-call-fs-read.ts); other
// data falls through to the later arms.
export function lowerFsWriteFileSyncBytes(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr | undefined {
  const dataIr = L.mapTypeOf(L.typeOf(expr.arguments[1]!));
  if (dataIr?.kind === "bytes") {
    if (dataIr.elem !== "u8") {
      L.noLowering(
        `writeFileSync of '${L.fmt(dataIr)}' data`,
        expr.arguments[1]!,
        "byte writes take Uint8Array/Buffer data",
      );
    }
    const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
    const data = L.lowerExprExpecting(expr.arguments[1]!, BYTES_U8);
    return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSyncBytes", args, type: VOID, loc }));
  }
  return undefined;
}

// writeFileSync(p, data, options): the lowered options are a literal
// `{ mode?: <number>, encoding?: "utf8" }` — the mode is open(2)'s
// O_CREAT argument (creation only; an existing file keeps its
// permissions, exactly Node), and the encoding may only spell the
// utf8 the runtime writes anyway. String data only — the Buffer form
// never carries options in the supported corpus.
export function lowerFsWriteFileSyncOptions(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const optsNode = expr.arguments[2]!;
  // The bare-encoding spelling — writeFileSync(p, data, "utf-8") — is
  // the options record's encoding key alone: utf8 is what the runtime
  // writes anyway, so string data takes the plain write. Any OTHER
  // encoding name changes bytes and keeps the fence below.
  {
    const t = L.typeOf(optsNode);
    if (
      t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8") &&
      L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string"
    ) {
      const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
      const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
      return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSync", args, type: VOID, loc }));
    }
  }
  let modeNode: ts.Expression | null = null;
  // flag: "w" is the default disposition (truncate-or-create); "wx"
  // adds open(2)'s O_EXCL (EEXIST when the path exists, Node's own
  // error). Other flags keep the fence ('a' IS appendFileSync).
  let exclusive = false;
  let ok = ts.isObjectLiteralExpression(optsNode);
  if (ok) {
    for (const p of (optsNode as ts.ObjectLiteralExpression).properties) {
      const m = optionMember(p);
      if (!m) { ok = false; break; }
      if (m.name === "mode") {
        modeNode = m.value;
      } else if (m.name === "encoding") {
        const t = L.typeOf(m.value);
        if (!t.isStringLiteralType() || (t.value !== "utf8" && t.value !== "utf-8")) { ok = false; break; }
      } else if (m.name === "flag") {
        const t = L.typeOf(m.value);
        if (t.isStringLiteralType() && (t.value === "w" || t.value === "wx")) {
          exclusive = t.value === "wx";
          continue;
        }
        // Documented, behavior-changing (open(2)'s disposition — 'a'
        // IS appendFileSync), no lowering: fence by name.
        L.noLowering(
          "writeFileSync with the flag option",
          p,
          "flag 'w' (the default) and 'wx' (exclusive create) lower — appendFileSync is the lowered append; other flags have no lowering",
        );
      } else {
        // The options-record stance: documented keys with no lowering
        // fence by name; undocumented keys drop like Node.
        fenceOrDropOptionKey(
          L, p, m.name, "writeFileSync", FS_WRITE_FILE_DOCUMENTED_OPTIONS,
          'the supported options are { mode: <number>, encoding: "utf8" }',
        );
      }
    }
  }
  if (!ok || L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind !== "string") {
    L.noLowering(
      "fs.writeFileSync with 3 arguments",
      optsNode,
      'the supported options are { mode: <number>, encoding: "utf8" } over string data',
    );
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  const data = checkedStrParam(L, expr.arguments[1]!, "data", FS_DATA_TEXT, true);
  if (exclusive) {
    const exclMode: IrExpr = modeNode === null ? { kind: "numLit", value: 0o666, type: F64, loc } : checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc);
    return deferArgChecks(L, [path, data, exclMode], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileExclModeSync", args, type: VOID, loc }));
  }
  if (modeNode === null) {
    // encoding-only options change nothing: the plain write.
    return deferArgChecks(L, [path, data], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileSync", args, type: VOID, loc }));
  }
  const mode = checkedFileMode(L, L.lowerExprExpecting(modeNode, F64), loc);
  return deferArgChecks(L, [path, data, mode], loc, (args) => ({ kind: "libCall", fn: "fs.writeFileModeSync", args, type: VOID, loc }));
}
