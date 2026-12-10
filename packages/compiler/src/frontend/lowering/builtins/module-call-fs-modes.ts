/* fs calls carrying a type or mode argument: symlinkSync, openSync /
 * copyFileSync with a mode, accessSync (builtins/module-call.ts dispatches
 * here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { FS_PATH_TEXT, FS_FD_MEMBERS, checkedStrParam, deferArgChecks } from "./args.js";

// symlinkSync(target, path, type): the type ("dir" | "file" |
// "junction", a literal) matters on Windows only; Node validates it,
// then ignores it here. Any other third argument refuses by name.
export function lowerFsSymlinkSync(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  const t = expr.arguments[2]!;
  if (!ts.isStringLiteral(t) || !["dir", "file", "junction"].includes(t.text)) {
    L.noLowering("symlinkSync with a type other than a 'dir' | 'file' | 'junction' literal", t);
  }
  const target = checkedStrParam(L, expr.arguments[0]!, "target", FS_PATH_TEXT, true);
  const path = checkedStrParam(L, expr.arguments[1]!, "path", FS_PATH_TEXT, true);
  return deferArgChecks(L, [target, path], loc, (args) => ({ kind: "libCall", fn: "fs.symlinkSync", args, type: VOID, loc }));
}

// openSync(path, flags, mode) with a mode (paperclip's 0o600 temp
// files), and copyFileSync(src, dest, mode) with a run-time mode
// (paperclip's durableCopyFile(…, flags = 0) passing COPYFILE_EXCL):
// WasmGC lanes. A mode Node would reject (not an integer, out of its
// range) and COPYFILE_FICLONE_FORCE stop by name (lifted helpers:
// statement bodies).
export function lowerFsModeLaneCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  const [a0, a1, a2] = expr.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  const open = bi.member === "openSync";
  if (open && !ts.isStringLiteral(a1)) L.noLowering("openSync with a flags argument other than a string literal", a1);
  const first = checkedStrParam(L, a0, open ? "path" : "src", FS_PATH_TEXT, true);
  const second: IrExpr = open ? { kind: "strLit", value: (a1 as ts.StringLiteral).text, type: STRING, loc } : checkedStrParam(L, a1, "dest", FS_PATH_TEXT, true);
  const mode = L.lowerExprExpecting(a2, F64);
  if (mode.type.kind !== "f64") L.noLowering(`${bi.member} with a '${L.fmt(mode.type)}' mode`, a2);
  const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
  const flagsLit = open ? (a1 as ts.StringLiteral).text : "";
  const name = open ? `%fs.openSyncMode.${JSON.stringify(flagsLit)}` : "%fs.copyFileMode";
  if (!L.liftedFns.some((f) => f.name === name)) {
    const hl: SrcLoc = { file: "<builtin>", start: 0, end: 0 };
    const n = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc: hl });
    const r = (id: string, t: IrType): IrExpr => ({ kind: "varRef", localId: id, type: t, loc: hl });
    const m = r("m.0", F64);
    const max = open ? 0o37777777777 : 7;
    const bad: IrExpr = {
      kind: "logical", op: "||",
      left: { kind: "unary", op: "!", operand: { kind: "bin", op: "===", left: m, right: { kind: "libCall", fn: "math.trunc", args: [m], type: F64, loc: hl }, type: BOOL, loc: hl }, type: BOOL, loc: hl },
      right: { kind: "logical", op: "||", left: { kind: "bin", op: "<", left: m, right: n(0), type: BOOL, loc: hl }, right: { kind: "bin", op: ">", left: m, right: n(max), type: BOOL, loc: hl }, type: BOOL, loc: hl },
      type: BOOL, loc: hl,
    };
    const fence = (what: string): IrStmt => ({ kind: "runtimeFence", code: "SC2020", message: `${what} is not supported yet (SEMANTICS.md S151) [SC2020 at fs.${bi.member}]`, loc: hl });
    const body: IrStmt[] = [{ kind: "if", cond: bad, then: [fence(`fs.${bi.member} with a mode Node rejects (its ERR_OUT_OF_RANGE / ERR_INVALID_ARG_TYPE)`)], else_: null, loc: hl }];
    if (open) {
      body.push({ kind: "return", value: { kind: "libCall", fn: "fs.openSyncMode", args: [r("a.0", STRING), { kind: "strLit", value: flagsLit, type: STRING, loc: hl }, m], type: F64, loc: hl }, loc: hl });
    } else {
      const bit = (b: number): IrExpr => ({ kind: "bin", op: "!==", left: { kind: "bin", op: "&", left: m, right: n(b), type: F64, loc: hl }, right: n(0), type: BOOL, loc: hl });
      body.push({ kind: "if", cond: bit(4), then: [fence("fs.copyFileSync with COPYFILE_FICLONE_FORCE (a copy-on-write clone, or a failure)")], else_: null, loc: hl });
      body.push({
        kind: "if",
        cond: bit(1),
        then: [{ kind: "exprStmt", expr: { kind: "libCall", fn: "fs.copyFileExclSync", args: [r("a.0", STRING), r("b.0", STRING)], type: VOID, loc: hl }, loc: hl }],
        else_: [{ kind: "exprStmt", expr: { kind: "libCall", fn: "fs.copyFileSync", args: [r("a.0", STRING), r("b.0", STRING)], type: VOID, loc: hl }, loc: hl }],
        loc: hl,
      });
    }
    const params = open
      ? [{ localId: "a.0", name: "a", type: STRING }, { localId: "m.0", name: "m", type: F64 }]
      : [{ localId: "a.0", name: "a", type: STRING }, { localId: "b.0", name: "b", type: STRING }, { localId: "m.0", name: "m", type: F64 }];
    L.liftedFns.push({
      name,
      params,
      returnType: open ? F64 : VOID,
      locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      body,
      loc: hl,
    });
  }
  void line;
  const callArgs = open ? [first, mode] : [first, second, mode];
  return deferArgChecks(L, callArgs, loc, (args) => ({ kind: "call", callee: name, args, type: open ? F64 : VOID, loc }));
}

// accessSync(p, mode?): an omitted mode is Node's F_OK (0). The mode
// is an ordinary number — fs.constants.* reads bake to literals.
export function lowerFsAccessSync(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  loc: SrcLoc,
): IrExpr {
  if (expr.arguments.length < 1 || expr.arguments.length > 2) {
    L.noLowering(`accessSync with ${expr.arguments.length} arguments`, expr);
  }
  const path = checkedStrParam(L, expr.arguments[0]!, "path", FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true);
  const mode: IrExpr = expr.arguments[1]
    ? L.lowerExprExpecting(expr.arguments[1], F64)
    : { kind: "numLit", value: 0, type: F64, loc };
  return deferArgChecks(L, [path, mode], loc, (args) => ({ kind: "libCall", fn: "fs.accessSync", args, type: VOID, loc }));
}
