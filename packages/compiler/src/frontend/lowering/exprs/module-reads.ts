/* Reads of module identity and CommonJS exports: source paths,
 * require.main.filename, a replaced module.exports, and accessor
 * properties of an export table. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, SrcLoc, UNDEFINED_T } from "../../../ir/nodes.js";
import {
  cjsExportAssignmentOf,
  cjsExportDiscardReason,
  isCjsExportTableLiteral,
  isJsSourceFile,
  isNodeEsmFile,
  locOf,
} from "../../program.js";
import { currentWorld } from "../../world/source-world.js";

  /** True when `expr` is `require.main.filename` (either dot optional) on
   * the AMBIENT CommonJS require — the entry-module identity read. The
   * value is the ENTRY file's path, a compile-time constant like
   * __filename; ESM files stay out (Node never defines require there —
   * the ambient symbol would not resolve anyway). Shared by the property
   * lowering (the fold) and lowerStringMethodCall's receiver gate (the
   * checker types the chain `string | undefined`, but the folded receiver
   * IS a string). */
  export function isRequireMainFilename(L: Lowerer, expr: ts.Expression): boolean {
    if (!ts.isPropertyAccessExpression(expr) || expr.name.text !== "filename") return false;
    const main = expr.expression;
    if (!ts.isPropertyAccessExpression(main) || main.name.text !== "main") return false;
    if (!L.isStdlibGlobal(main.expression, "require")) return false;
    return !isNodeEsmFile(expr.getSourceFile());
  }

/** `exports.<name>` in a JS module whose `module.exports =` REPLACED the
   * export object, with no `exports.<name> =` attachment anywhere in the
   * file: the read observes the ORIGINAL (empty-here) exports object, so
   * the honest value is undefined (Node's object identity exactly; tsc's
   * CJS model types the read off the replacement — identity-blind). Null
   * everywhere else: no replacement, a real attachment of this name, a
   * shadowing binding named `exports`, or write position. */
  export function lowerReplacedExportsRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken) return null;
    const recv = expr.expression;
    if (!ts.isIdentifier(recv) || recv.text !== "exports") return null;
    const sf = expr.getSourceFile();
    if (!isJsSourceFile(sf) || isNodeEsmFile(sf)) return null;
    if (L.peekLocal(recv) || L.globalOf(recv)) return null; // a user binding shadows
    // Write position is the export-assignment machinery's territory.
    if (ts.isBinaryExpression(expr.parent) && expr.parent.left === expr &&
        expr.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      return null;
    }
    let replaced = false;
    for (const stmt of sf.statements) {
      const cjs = cjsExportAssignmentOf(stmt);
      if (!cjs) continue;
      if (cjs.kind === "table" && cjsExportDiscardReason(stmt) === null) replaced = true;
      if (cjs.kind === "member" && ts.isIdentifier(cjs.name) && cjs.name.text === expr.name.text) {
        return null; // a real attachment of this name exists somewhere
      }
    }
    if (!replaced) return null;
    return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
  }

/** A read that resolves to a CJS export-table ACCESSOR property
   * (`module.exports = { get path() {...}, set path(v) {...} }`): the
   * getter lifts as a module-level function (module globals need no
   * captures) — interned per declaration so every read site calls ONE
   * function — and the read IS the call, Node's per-read evaluation
   * exactly. Null when the identifier doesn't resolve to such a property
   * (or it has no getter: a setter-only read answers undefined in Node —
   * rare enough to keep fenced). */
  export function cjsExportAccessorRead(L: Lowerer, ident: ts.Identifier): IrExpr | null {
    const symbol = L.resolveValueSymbol(ident);
    const getter = symbol ? L.checker.declarationsOf(symbol).find(ts.isGetAccessorDeclaration) : undefined;
    if (!getter) return null;
    if (!ts.isObjectLiteralExpression(getter.parent) || !isCjsExportTableLiteral(getter.parent)) {
      return null;
    }
    return cjsAccessorCall(L, getter, locOf(ident));
  }

/** The interned lifted-getter call both accessor-read paths share. */
  function cjsAccessorCall(L: Lowerer, getter: ts.GetAccessorDeclaration, loc: SrcLoc): IrExpr | null {
    let fn = L.cjsAccessorFns.get(getter);
    if (!fn) {
      const closure = L.lowerLambda(getter);
      if (closure.kind !== "closure" || closure.type.kind !== "func") return null; // defensive
      fn = { fnName: closure.fnName, type: closure.type };
      L.cjsAccessorFns.set(getter, fn);
    }
    // Lifted functions carry the closure ABI (an env parameter, even
    // capture-free) — the read calls through a zero-capture closure value,
    // the interned identity every lifted lambda uses.
    const closureVal: IrExpr = { kind: "closure", fnName: fn.fnName, captures: [], type: fn.type, loc };
    return { kind: "callValue", callee: closureVal, args: [], type: fn.type.ret, loc };
  }

/** `this.<name>` INSIDE a CJS export-table accessor (test/common's
   * `get localhostIPv4() { if (this.inFreeBSDJail) ... }`): Node binds the
   * getter's receiver to module.exports, so the read is the SIBLING table
   * property — a sibling GETTER's lifted call (per-read evaluation, like
   * any accessor read). Only arrows inherit the binding (a nested function
   * expression's `this` is its own). Null everywhere else — non-getter
   * siblings and absent names keep their per-site fences (none of the
   * probed suite shapes read them). */
  export function lowerCjsExportTableThisMember(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.expression.kind !== ts.SyntaxKind.ThisKeyword || expr.questionDotToken) return null;
    if (!isJsSourceFile(expr.getSourceFile())) return null;
    // The enclosing accessor, crossing only arrow boundaries (arrows
    // inherit `this`; any other function form rebinds it).
    let n: ts.Node = expr.parent;
    while (n !== undefined && !ts.isGetAccessorDeclaration(n) && !ts.isSetAccessorDeclaration(n)) {
      if (ts.isFunctionLike(n) && !ts.isArrowFunction(n)) return null;
      if (ts.isSourceFile(n)) return null;
      n = n.parent;
    }
    if (n === undefined || !ts.isObjectLiteralExpression(n.parent) || !isCjsExportTableLiteral(n.parent)) {
      return null;
    }
    const sibling = n.parent.properties.find(
      (p): p is ts.GetAccessorDeclaration =>
        ts.isGetAccessorDeclaration(p) && ts.isIdentifier(p.name) && p.name.text === expr.name.text,
    );
    if (!sibling) return null;
    return cjsAccessorCall(L, sibling, locOf(expr));
  }

/** A source file's real path (symlinks resolved), as Node's module loader
 * names the module; the path as given when it cannot be resolved. */
export function realSourcePath(file: string): string {
  const world = currentWorld();
  try {
    return world.realpath(file);
  } catch {
    return file;
  }
}
