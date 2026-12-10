/* How lowering fails and fences: PoisonError (an unsupported construct
 * poisons its statement), internal-error positions (locText,
 * tagLowererBug), the type-mapping budget refusal's site name, Node-parity
 * throw expressions, validation-ladder fence strings, and S074's
 * reach-only stops. */
import * as ts from "../ts7/adapter.js";
import { fencedValue } from "./class-views.js";
import { noLoweringDiag } from "../../diagnostics/registry/type-rules.js";
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, F64, STRING, VOID } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import type { Lowerer } from "./lowerer.js";

export class PoisonError extends Error {}

/** `Class.member`, `name`, or the source line, for a mapping site (the
 * budget refusal's naming). */
export function mappingSiteName(site: ts.Node): string {
  let member: string | null = null;
  for (let n: ts.Node | undefined = site; n !== undefined; n = n.parent) {
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) return `${n.name?.text ?? "(anonymous class)"}${member !== null ? `.${member}` : ""}`;
    if (member === null && (ts.isPropertyDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isPropertySignature(n)) && n.name !== undefined) {
      member = ts.isIdentifier(n.name) || ts.isPrivateIdentifier(n.name) || ts.isStringLiteral(n.name) ? n.name.text : n.name.getText();
    }
    if ((ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isParameter(n)) && n.name !== undefined && ts.isIdentifier(n.name)) {
      return member !== null ? `${n.name.text}.${member}` : n.name.text;
    }
    if (ts.isSourceFile(n)) break;
  }
  return member ?? site.getSourceFile().fileName;
}

/** S074's reach-only stops (see lowerNamespaceBuiltinCall). */
export function fspReachOnlyStop(L: Lowerer, call: ts.CallExpression, bi: { module: string; member: string }): IrExpr | null {
  if (bi.module !== "fs/promises") return null;
  const n = call.arguments.length;
  let inner: IrType | null = null;
  let shape = "";
  if ((bi.member === "symlink") && (n === 2 || n === 3)) {
    inner = VOID;
    shape = "symlink";
  } else if (bi.member === "readlink" && n === 1) {
    inner = STRING;
    shape = "readlink";
  } else if (bi.member === "readdir" && n === 2 && ts.isObjectLiteralExpression(call.arguments[1]!) &&
             call.arguments[1]!.properties.some((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "withFileTypes" && p.initializer.kind === ts.SyntaxKind.TrueKeyword)) {
    const t = L.mapTypeOf(L.typeOf(call));
    if (t === null || t.kind !== "promise") return null;
    inner = t.inner;
    shape = "readdir with { withFileTypes: true }";
  }
  if (inner === null) return null;
  const loc = locOf(call);
  const line = ts.getLineAndCharacterOfPosition(call.getSourceFile(), call.getStart()).line + 1;
  const stmts: IrStmt[] = call.arguments.map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
  const promT: IrType = { kind: "promise", inner };
  const placeholder: IrExpr = inner.kind === "void"
    ? { kind: "intrinsic", name: "promise.resolve", args: [], type: promT, loc }
    : inner.kind === "string"
      ? { kind: "intrinsic", name: "promise.resolve", args: [{ kind: "strLit", value: "", type: STRING, loc }], type: promT, loc }
      : { kind: "intrinsic", name: "promise.resolve", args: [{ kind: "arrayLit", elems: [], type: inner, loc } as IrExpr], type: promT, loc };
  const fenced = fencedValue(L, placeholder, "SC1090",
    `fs/promises ${shape} (no lowering yet; SEMANTICS.md S074) is not supported yet [SC1090 at ${loc.file}:${line}]`, loc);
  return stmts.length === 0 ? fenced : { kind: "seqExpr", stmts, result: fenced, type: promT, loc };
}

/** An always-throwing Node-parity error expression (the error.nodeThrow
 * libCall — the lowered form of arms Node rejects unconditionally:
 * ERR_INVALID_THIS receivers, ERR_MISSING_ARGS arity ladders, the
 * symbol-to-string TypeError). kind 0 Error / 1 TypeError / 2 RangeError;
 * an empty code means no code slot. `type` is the replaced expression's
 * own (never materialized — the global.undefRead pattern). */
export function nodeThrowExpr(kind: 0 | 1 | 2, code: string, message: string, type: IrType, loc: SrcLoc): IrExpr {
  return {
    kind: "libCall",
    fn: "error.nodeThrow",
    args: [
      { kind: "numLit", value: kind, type: F64, loc },
      { kind: "strLit", value: code, type: STRING, loc },
      { kind: "strLit", value: message, type: STRING, loc },
    ],
    type,
    loc,
  };
}

/** The post-validation fence STRING a validation-ladder Chk libCall
 * throws after its Node-order checks pass: the same SC2020 text the
 * per-statement runtime fence would have thrown (message + "[code at
 * file:line]"), rendered eagerly so the runtime can throw it verbatim
 * (scr_throw_lowering_fence). The diagnostic joins the runtime-fence
 * ledger exactly like a deferred statement fence — nothing silently
 * drops off the coverage report. */
export function ladderFenceExpr(L: Lowerer, surface: string, node: ts.Node, hint?: string): IrExpr {
  const loc = locOf(node);
  const d = noLoweringDiag(surface, loc, hint);
  L.runtimeFences.record("ladder", d);
  const sf = node.getSourceFile();
  const pos = ts.getLineAndCharacterOfPosition(sf, loc.start);
  return {
    kind: "strLit",
    value: `${d.message} [${d.code} at ${loc.file}:${pos.line + 1}]`,
    type: STRING,
    loc,
  };
}

/** `file:line:col` of a lowering location (1-based), for internal-error
 * messages. */
export function locText(L: Lowerer, loc: SrcLoc): string {
  const sf = L.program.getSourceFile(loc.file);
  if (sf === undefined) return `${loc.file}@${loc.start}`;
  const lc = ts.getLineAndCharacterOfPosition(sf, loc.start);
  return `${loc.file}:${lc.line + 1}:${lc.character + 1}`;
}

/** A "lowerer bug" thrown while lowering `node`: its message gains the
 * innermost source position being lowered (once), so an internal error
 * names the construct that tripped it. Other errors pass unchanged. */
export function tagLowererBug(err: unknown, node: ts.Node): unknown {
  if (!(err instanceof Error) || !err.message.startsWith("lowerer bug") || err.message.includes(" [at ")) return err;
  try {
    const sf = node.getSourceFile();
    const lc = ts.getLineAndCharacterOfPosition(sf, node.getStart());
    err.message += ` [at ${sf.fileName}:${lc.line + 1}:${lc.character + 1}]`;
  } catch {
    // a synthesized node: no position to add
  }
  return err;
}
