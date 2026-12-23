/* What an object converts to where a library method wants a number
 * (SEMANTICS.md S083): NaN for almost every object without a conversion of
 * its own, decided from its static type. It serves the values a
 * `() => void` function returned that have no dynamic form, whose view
 * (stmts/throw-value.ts opaqueView) carries the answer. */
import type { Lowerer } from "../lowerer.js";
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";
import type { IrType } from "../../../ir/nodes.js";

const CONVERSIONS = /\b(?:valueOf|toString|toPrimitive)\b/;
const known = new WeakMap<Lowerer, boolean>();

/** Does the program write a `valueOf`, a `toString` or a
 * `Symbol.toPrimitive` anywhere: a member of a class or an object literal,
 * an assignment to such a property, or the name in a string (a computed
 * key, `Object.defineProperty`)? Where it does not, no object of its own
 * has a conversion that runs its code. A call of one (`x.toString()`) and
 * a type's member define nothing. */
export function definesConversion(L: Lowerer): boolean {
  let v = known.get(L);
  if (v === undefined) known.set(L, (v = [...new Set([...L.moduleOrder, ...L.program.getSourceFiles()])].some(spellsConversion)));
  return v;
}

function spellsConversion(sf: ts.SourceFile): boolean {
  // (The text test keeps the walk to the files that can answer yes.)
  if (sf.isDeclarationFile || !CONVERSIONS.test(sf.text)) return false;
  let found = false;
  walkPreorder(sf, (n) => {
    if (found) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) found = CONVERSIONS.test(n.text);
    else if (ts.isIdentifier(n)) found = CONVERSIONS.test(n.text) && !onlyReads(n);
  });
  return found;
}

/** Is the name `n` only read, or a type's member? */
function onlyReads(n: ts.Identifier): boolean {
  const at = n.parent;
  if (ts.isPropertySignature(at) || at.kind === ts.SyntaxKind.MethodSignature) return true;
  if (!ts.isPropertyAccessExpression(at) || at.name !== n || n.text === "toPrimitive") return false;
  let read: ts.Node = at;
  while (ts.isParenthesizedExpression(read.parent) || ts.isAsExpression(read.parent) || ts.isNonNullExpression(read.parent)) read = read.parent;
  const user = read.parent;
  // A call, or a member of what it reads (`x.toString.call(y)`); anything
  // else may write it.
  return (ts.isCallExpression(user) && user.expression === read) || (ts.isPropertyAccessExpression(user) && user.expression === read);
}

/** The built-in objects whose text is no number ("[object Map]", a
 * pattern, an address), and which the program can give no member. */
const NAN_KINDS: ReadonlySet<IrType["kind"]> = new Set<IrType["kind"]>([
  "map", "set", "generator", "promise", "regex", "url", "arraybuffer",
  "stats", "spawnRes", "child", "netServer", "netSocket", "http2Session", "http2Stream", "dgramSocket", "testCtx",
  "httpReq", "httpRes", "httpClientReq", "childStream", "procStream", "fsWatcher", "fileHandle", "secureCtx",
]);
/** The elements an array joins as their own text. */
const JOINED: ReadonlySet<IrType["kind"]> = new Set<IrType["kind"]>(["f64", "string", "bool", "bigint"]);

/** How ToNumber converts an object of type `t`: always to NaN, or by its
 * text (an array's elements joined, an Error's `name: message`). Undefined
 * where its own conversion may run, or where its text is not made here (a
 * tuple, an array of arrays or objects, a typed array, URLSearchParams). */
export function numberOfObject(L: Lowerer, t: IrType): "nan" | "text" | undefined {
  if (NAN_KINDS.has(t.kind)) return "nan";
  if (t.kind === "array") return JOINED.has(t.elem.kind) ? "text" : undefined;
  if (definesConversion(L)) return undefined;
  if (t.kind === "func" || t.kind === "classval") return "nan";
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    return shape === undefined || shape.tuple === true || shape.indexValue !== undefined ? undefined : "nan";
  }
  if (t.kind !== "object") return undefined;
  for (let info = L.classes.get(t.className) ?? null; info !== null; info = info.base) {
    if (info.def.name === "%DOMException") return undefined;
    if (info.builtinError) return "text";
    if (info.base === null) return "nan";
  }
  return undefined;
}
