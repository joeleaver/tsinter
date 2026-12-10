/* The exec error's own member reads (cmd, killed, code, signal, stdout,
 * stderr), off the error's dynamic value: lowerExecErrorMember and its
 * interned helper. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, type IrExpr, type IrStmt, type IrType, type SrcLoc, typeKey } from "../../../ir/nodes.js";
import { siteKey, Fn, str, ref, or, ifs, dynOf, optionFence, armsOf } from "./shared.js";

/* ── exec-error member reads ──────────────────────────────────────────── */

/** The exec error's own members (@types/node ExecException, and
 * ExecFileException's `code`), read off the error's dynamic value. */
const EXEC_ERROR_MEMBERS = new Set(["cmd", "killed", "code", "signal", "stdout", "stderr"]);

/** True when `sym` is a member @types/node declares on the exec error
 * types (ExecException, or the type literal ExecFileException adds). */
function isExecErrorMember(L: Lowerer, sym: ts.Symbol | undefined): boolean {
  if (sym === undefined || !EXEC_ERROR_MEMBERS.has(sym.name)) return false;
  const decls = L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => {
    if (!L.isStdlibFile(d.getSourceFile())) return false;
    const owner = d.parent;
    if (owner === undefined) return false;
    if (ts.isInterfaceDeclaration(owner)) return owner.name.text === "ExecException";
    if (owner.kind === ts.SyntaxKind.TypeLiteral) {
      const alias = owner.parent;
      return alias !== undefined && (ts.isTypeAliasDeclaration(alias) || ts.isIntersectionTypeNode(alias));
    }
    return false;
  });
}

/** `err.stdout` (and cmd, killed, code, signal, stderr) on an %Error-typed
 * receiver whose member comes from @types/node's exec error types: the
 * member of the error's dynamic value, converted to the declared type.
 * A value the declared type cannot hold (Node's `signal: null` on an exit
 * where @types/node declares a string) ends the program by name. Null for
 * anything else, so the property chain keeps trying. */
export function lowerExecErrorMember(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (expr.questionDotToken) return null;
  const sym = L.checker.getSymbolAtLocation(expr.name);
  if (!isExecErrorMember(L, sym)) return null;
  const recvT = L.mapTypeOf(L.typeOf(expr.expression));
  if (recvT?.kind !== "object") return null;
  let info = L.classes.get(recvT.className) ?? null;
  while (info && info.base) info = info.base;
  if (!info || info.def.name !== "%Error") return null;
  const loc = locOf(expr);
  const want = L.mapTypeOf(L.typeOf(expr));
  if (want === null) return null;
  const recv = L.lowerExpr(expr.expression);
  const member: IrExpr = {
    kind: "dynKeyGet",
    key: str(expr.name.text, loc),
    value: dynOf(recv, loc),
    type: DYN,
    loc,
  };
  return { kind: "call", callee: execErrMemberHelper(L, want, expr.name.text, expr, loc), args: [member], type: want, loc };
}

/** `%execErr.<n>(d) -> want` — an exec-error member's dynamic value as
 * its declared type: undefined (an absent member) is the declared
 * undefined; a value of one of the declared arms converts (dynCheck); any
 * other value is a run-time fence naming the member. */
function execErrMemberHelper(L: Lowerer, want: IrType, member: string, blame: ts.Node, loc: SrcLoc): string {
  const key = `execErr:${member}:${typeKey(want)}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const name = `%execErr.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const d = f.local("d", DYN, false);
  const dRef = ref(d, DYN, loc);
  const test = (t: "string" | "number" | "boolean" | "null" | "bytes"): IrExpr => ({ kind: "dynTest", test: t, value: dRef, type: BOOL, loc });
  const arms = armsOf(L, want);
  let fits: IrExpr | null = null;
  for (const arm of arms) {
    const t =
      arm.kind === "string" ? test("string") :
      arm.kind === "f64" ? test("number") :
      arm.kind === "bool" ? test("boolean") :
      arm.kind === "nullT" ? test("null") :
      arm.kind === "bytes" ? test("bytes") :
      arm.kind === "undefinedT" ? null :
      L.noLowering(`the exec error member '${member}' read as '${L.fmt(want)}'`, blame);
    if (t !== null) fits = fits === null ? t : or(fits, t, loc);
  }
  const body: IrStmt[] = [];
  const absent = L.wrappedUndefined(want, loc);
  if (absent !== null) {
    body.push(ifs({ kind: "dynTest", test: "undefined", value: dRef, type: BOOL, loc }, [{ kind: "return", value: absent, loc }], null, loc));
  }
  const fence = optionFence(`the exec error member '${member}' holding a value outside its declared type '${L.fmt(want)}'`, loc);
  if (fits === null) {
    body.push(fence);
  } else {
    body.push(ifs(fits, [], [fence], loc));
  }
  body.push({ kind: "return", value: { kind: "dynCheck", value: dRef, type: want, loc }, loc });
  L.liftedFns.push({ name, params: [{ localId: d, name: "d", type: DYN }], returnType: want, locals: f.locals, body, loc });
  return name;
}
