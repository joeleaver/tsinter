/* `[].join.call(x)`, `list.slice.apply(x, args)` and `const slice =
 * [].slice; slice.call(x)` in dynamic code (GH #914, #951): a method of
 * Array.prototype read off an array as a value. The read answers undefined,
 * so the call would throw a TypeError Node doesn't. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr } from "../../../ir/nodes.js";
import { bindingNeverWritten } from "../surfaces/provenance.js";
import { stripValueWrappers } from "./nullish-bindings.js";

const ARRAY_PROTO_METHODS: ReadonlySet<string> = new Set([
  "at", "concat", "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex",
  "flat", "flatMap", "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "pop", "push", "reduce",
  "reduceRight", "reverse", "shift", "slice", "some", "sort", "splice", "toLocaleString", "toReversed", "toSorted",
  "toSpliced", "toString", "unshift", "values", "with",
]);

/** The dynInvoke mark for a `.call` or `.apply` on `callee`, which lowered to
 * `recv`: the method's name, and whether the array it was read off is proven
 * here (a binding) or tested when the call runs (the read itself). */
export function arrayMethodValue(L: Lowerer, name: string, callee: ts.Expression, recv: IrExpr): { arrayMember?: { name: string; proven: boolean } } {
  if (!L.sharedDynamic || (name !== "call" && name !== "apply")) return {};
  if (recv.kind === "dynKeyGet") {
    const read = recv.key.kind === "strLit" && recv.optional !== true ? recv.key.value : "";
    return ARRAY_PROTO_METHODS.has(read) ? { arrayMember: { name: read, proven: false } } : {};
  }
  const id = stripValueWrappers(callee);
  if (!ts.isIdentifier(id)) return {};
  const sym = L.resolveValueSymbol(id);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  const decl = decls.length === 1 ? decls[0]! : undefined;
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined || decl.getSourceFile() !== id.getSourceFile()) return {};
  const read = stripValueWrappers(decl.initializer);
  if (!ts.isPropertyAccessExpression(read) || read.questionDotToken !== undefined || !ARRAY_PROTO_METHODS.has(read.name.text)) return {};
  if (!L.checker.isArrayType(L.typeOf(read.expression)) || !bindingNeverWritten(L, decl.name)) return {};
  return { arrayMember: { name: read.name.text, proven: true } };
}
