/* An explicit `encoding: undefined` on the async exec options
 * (SEMANTICS.md S134 (b)): the object-literal check
 * (checkedExecEncodingLiteral), the scan that refuses later writes of
 * such a key (refuseEncodingWrites), and the execFile reader's
 * present-key test (encodingKeyPresent). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { locOf } from "../../program.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, type SrcLoc, UNDEFINED_T, typeKey } from "../../../ir/nodes.js";
import { siteKey, Fn, ref, ifs, optionFence, armsOf } from "./shared.js";

/* ── an explicit `encoding: undefined` ────────────────────────────────── */

/** Node's promisified execFile spreads its options over `{ encoding:
 * "utf8" }`, so an `encoding` key that is PRESENT and holds undefined
 * answers Buffers, where an absent one answers strings. A typed record
 * holds the two alike (S091), so the build stops by name where a present
 * key can hold undefined (SEMANTICS.md S134 (b)): at an object literal
 * built for the async exec options (its contextual type is an
 * ExecOptions / ExecFileOptions record) that writes `encoding` with a
 * value that may be undefined — the value is checked when the literal is
 * built — and, for an options value whose type has a REQUIRED `encoding`
 * key admitting undefined (`{ ...o, encoding: x }` held in a const), in
 * the execFile reader (encodingKeyPresent). */
const ASYNC_EXEC_OPTION_RECORDS = new Set([
  "ExecOptions",
  "ExecOptionsWithStringEncoding",
  "ExecOptionsWithBufferEncoding",
  "ExecFileOptions",
  "ExecFileOptionsWithStringEncoding",
  "ExecFileOptionsWithBufferEncoding",
  "ExecFileOptionsWithOtherEncoding",
]);

const mayBeUndefined = (t: ts.Type): boolean =>
  (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
  (t.isUnionType() && t.getTypes().some((x) => (x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0));

function isAsyncExecEncodingDecl(L: Lowerer, sym: ts.Symbol): boolean {
  return L.checker.declarationsOf(sym).some((d) => {
    const owner = d.parent;
    return owner !== undefined && ts.isInterfaceDeclaration(owner) && ASYNC_EXEC_OPTION_RECORDS.has(owner.name.text) && L.isStdlibFile(d.getSourceFile());
  });
}

export function checkedExecEncodingLiteral(
  L: Lowerer,
  expr: ts.ObjectLiteralExpression,
  lower: (L: Lowerer, expr: ts.ObjectLiteralExpression) => IrExpr,
): IrExpr {
  const prop = expr.properties.find(
    (p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && p.name.text === "encoding",
  );
  if (prop === undefined || L.undefSlots !== true) return lower(L, expr);
  const valueNode = ts.isPropertyAssignment(prop) ? prop.initializer : (prop as ts.ShorthandPropertyAssignment).name;
  if (!mayBeUndefined(L.typeOf(valueNode))) return lower(L, expr);
  const ctx = L.checker.getContextualType(expr);
  const parts = ctx === undefined ? [] : ctx.isUnionType() ? ctx.getTypes() : [ctx];
  const forAsyncExec = parts.some((p) => {
    const sym = L.checker.getPropertyOfType(p, "encoding");
    return sym !== undefined && isAsyncExecEncodingDecl(L, sym);
  });
  if (!forAsyncExec) return lower(L, expr);
  const loc = locOf(prop);
  const what = "an explicit 'encoding' that may be undefined in the async exec options (Node answers Buffers for a present undefined key, strings for an absent one)";
  const out = lower(L, expr);
  let lit: IrExpr = out;
  while (lit.kind === "unionWrap") lit = lit.value;
  if (lit.kind !== "recordLit") L.noLowering(what, prop);
  const field = lit.fields.find((f) => f.name === "encoding");
  if (field === undefined) L.noLowering(what, prop);
  const t = field.value.type;
  if (t.kind !== "union" || L.armTag(t.unionId, UNDEFINED_T) < 0) {
    if (t.kind === "undefinedT" || (t.kind === "union" && armsOf(L, t).every((a) => a.kind === "undefinedT"))) L.noLowering(what, prop);
    return out;
  }
  field.value = { kind: "call", callee: encodingPresentHelper(L, t, what, loc), args: [field.value], type: t, loc };
  return out;
}

/** `%cpopts.encPresent.<n>(v) -> v`: the run-time stop for a present
 * `encoding` key holding undefined. */
function encodingPresentHelper(L: Lowerer, t: IrType & { kind: "union" }, what: string, loc: SrcLoc): string {
  const key = `cpopts.encPresent:${typeKey(t)}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const name = `%cpopts.encPresent.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const v = f.local("v", t, false);
  const body: IrStmt[] = [
    ifs({ kind: "unionIsTag", unionId: t.unionId, tag: L.armTag(t.unionId, UNDEFINED_T), negated: false, value: ref(v, t, loc), type: BOOL, loc }, [optionFence(what, loc)], null, loc),
    { kind: "return", value: ref(v, t, loc), loc },
  ];
  L.liftedFns.push({ name, params: [{ localId: v, name: "v", type: t }], returnType: t, locals: f.locals, body, loc });
  return name;
}

const scannedEncodingWrites = new WeakSet<Lowerer>();

/** The remaining ways to make an async exec options record's `encoding`
 * key present while it may hold undefined — a member write (`o.encoding =
 * v`, `o["encoding"] = v`) and Object.assign onto such a record from a
 * source with an `encoding` key that may be undefined — refuse by name at
 * build time (once per program, from the first promisified execFile
 * call): the record cannot carry the key's presence to the call. */
export function refuseEncodingWrites(L: Lowerer): void {
  if (scannedEncodingWrites.has(L)) return;
  scannedEncodingWrites.add(L);
  const what = "an explicit 'encoding' that may be undefined in the async exec options (Node answers Buffers for a present undefined key, strings for an absent one)";
  const asyncEncodingOf = (t: ts.Type): boolean => {
    const parts = t.isUnionType() ? t.getTypes() : [t];
    return parts.some((p) => {
      const sym = L.checker.getPropertyOfType(p, "encoding");
      return sym !== undefined && isAsyncExecEncodingDecl(L, sym);
    });
  };
  const encodingMayBeUndefined = (t: ts.Type): boolean => {
    const parts = t.isUnionType() ? t.getTypes() : [t];
    return parts.some((p) => {
      const sym = L.checker.getPropertyOfType(p, "encoding");
      return sym !== undefined && ((sym.flags & ts.SymbolFlags.Optional) !== 0 || mayBeUndefined(L.checker.getTypeOfSymbol(sym)));
    });
  };
  const blamed: ts.Node[] = [];
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile || L.isStdlibFile(sf)) continue;
    ts.walkPreorder(sf, (n) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = n.left;
        const named =
          (ts.isPropertyAccessExpression(left) && left.name.text === "encoding") ||
          (ts.isElementAccessExpression(left) && ts.isStringLiteral(left.argumentExpression) && left.argumentExpression.text === "encoding");
        if (named && asyncEncodingOf(L.typeOf((left as ts.PropertyAccessExpression | ts.ElementAccessExpression).expression)) && mayBeUndefined(L.typeOf(n.right))) {
          blamed.push(n);
        }
      } else if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "Object" &&
        n.expression.name.text === "assign" &&
        n.arguments.length >= 2 &&
        asyncEncodingOf(L.typeOf(n.arguments[0]!)) &&
        n.arguments.slice(1).some((a) => encodingMayBeUndefined(L.typeOf(a)))
      ) {
        blamed.push(n);
      }
      return undefined;
    });
  }
  for (const n of blamed) {
    try {
      L.noLowering(what, n);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
    }
  }
}

/** True when the options argument's type has a REQUIRED `encoding` key
 * that admits undefined: a present key, so an undefined there is Node's
 * Buffer request (checkedExecEncodingLiteral). */
export function encodingKeyPresent(L: Lowerer, node: ts.Expression): boolean {
  const t = L.checker.getNonNullableType(L.typeOf(node));
  const parts = t.isUnionType() ? t.getTypes() : [t];
  return parts.some((p) => {
    const sym = L.checker.getPropertyOfType(p, "encoding");
    return sym !== undefined && (sym.flags & ts.SymbolFlags.Optional) === 0 && mayBeUndefined(L.checker.getTypeOfSymbol(sym));
  });
}
