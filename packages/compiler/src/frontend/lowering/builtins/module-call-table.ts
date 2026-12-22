/* The table-driven tail of builtin-module calls: the zlib data check, the
 * variadic-pack entries and the generic completion (builtins/module-call.ts
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { IrExpr, STRING, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import {
  FS_PATH_TEXT,
  FS_DATA_TEXT,
  PATH_PARAMS,
  FS_PARAMS,
  FS_FD_MEMBERS,
  isPathModule,
  checkedStrParam,
  deferArgChecks,
} from "./args.js";
import { CallGuards, utf8Proven } from "./option-guards.js";

// zlib takes Buffers; a string argument (the lib admits it) gets the
// wrap-it-first hint instead of a generic type mismatch.
export function checkZlibDataArg(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
): void {
  const dataIr = L.mapTypeOf(L.typeOf(expr.arguments[0]!));
  if (!(dataIr?.kind === "bytes" && dataIr.elem === "u8")) {
    L.noLowering(
      `${bi.member} of '${dataIr ? L.fmt(dataIr) : L.checker.typeToString(L.typeOf(expr.arguments[0]!))}' data`,
      expr.arguments[0]!,
      `zlib works on Buffers: ${bi.member}(Buffer.from(s, "utf8"))`,
    );
  }
}

// The variadic-pack table entries (path.join/resolve): the arguments
// pack into one string[].
export function lowerVariadicPackCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  fn: BuiltinModuleFn,
  loc: SrcLoc,
): IrExpr {
  // join(...parts) forwards the array itself; mixing spread and plain
  // arguments (or spreading anything but a string[]) stays out.
  const spread = expr.arguments.find(ts.isSpreadElement);
  if (spread) {
    if (expr.arguments.length === 1) {
      // The whole-array form forwards the operand directly (no copy).
      const packed = L.lowerExprExpecting(spread.expression, arrayOf(STRING));
      return { kind: "libCall", fn: fn.fn, args: [packed], type: fn.result, loc };
    }
    // The MIXED form — resolve(tmpPath, ...paths), test/common's
    // tmpdir.resolve: plain arguments and spread arrays pack into one
    // fresh string[] (arrayLit's spread positions copy element-wise,
    // JS-exact; a dyn spread source rides the validated extraction).
    const elems = expr.arguments.map((a) =>
      ts.isSpreadElement(a)
        ? L.lowerExprExpecting(a.expression, arrayOf(STRING))
        : L.lowerExprExpecting(a, STRING));
    const spreads = expr.arguments.flatMap((a, i) => (ts.isSpreadElement(a) ? [i] : []));
    const packed: IrExpr = { kind: "arrayLit", elems, spreads, type: arrayOf(STRING), loc };
    return { kind: "libCall", fn: fn.fn, args: [packed], type: fn.result, loc };
  }
  // A string-typed argument holding undefined meets the runtime's own
  // check of the packed array, which walks it as Node's join and
  // resolve do (resolve stops at an absolute path).
  const elems = expr.arguments.map((a, i) =>
    isPathModule(bi.module) && L.mapTypeOf(L.typeOf(a))?.kind !== "string"
      ? checkedStrParam(L, a, bi.member === "resolve" ? `paths[${i}]` : "path", "of type string", false)
      : L.lowerExprExpecting(a, STRING));
  return deferArgChecks(L, elems, loc, (elems) => ({ kind: "libCall", fn: fn.fn, args: [{ kind: "arrayLit", elems, type: arrayOf(STRING), loc }], type: fn.result, loc }));
}

// The generic table completion: arity against the table entry, the
// fileURLToPath receiver forms, the utf8 fence, then the libCall.
export function lowerModuleTableCall(
  L: Lowerer,
  expr: ts.CallExpression,
  bi: { module: string; member: string },
  fn: BuiltinModuleFn,
  loc: SrcLoc,
  name: string,
): IrExpr {
  const required = fn.params.length - (fn.defaults?.length ?? 0);
  if (expr.arguments.length < required || expr.arguments.length > fn.params.length) {
    L.noLowering(
      `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
      expr,
      bi.member === "readFileSync" || bi.member === "readFile"
        ? `pass the encoding: ${bi.member}(path, "utf8") — Buffer reads and options objects have no lowering`
        : `the supported form takes ${fn.params.length} argument${fn.params.length === 1 ? "" : "s"} (no options objects)`,
    );
  }
  if (bi.module === "url" && bi.member === "fileURLToPath") {
    // Node accepts a URL value or a URL string — one libFn per receiver
    // form, picked by the argument's static type. Unions (URL |
    // undefined, ...) must narrow first, like everywhere else.
    const argNode = expr.arguments[0]!;
    const arg = L.lowerExpr(argNode);
    if (arg.type.kind === "url") {
      return { kind: "libCall", fn: "url.fileURLToPathUrl", args: [arg], type: STRING, loc };
    }
    if (arg.type.kind === "string") {
      return { kind: "libCall", fn: "url.fileURLToPathStr", args: [arg], type: STRING, loc };
    }
    L.noLowering(
      `fileURLToPath of '${L.fmt(arg.type)}' values`,
      argNode,
      "pass a URL value or a URL string (narrow unions first)",
    );
  }
  const readsText = (bi.module === "fs" && bi.member === "readFileSync") ||
    (bi.module === "fs/promises" && bi.member === "readFile");
  if (readsText) {
    // The runtime reads utf8 unconditionally; any other encoding would
    // silently decode wrong, so the ARGUMENT'S TYPE must be the literal
    // "utf8" — or Node's "utf-8" alias, the same decoder (the fallback
    // declaration enforces the pair at typecheck; @types/node accepts
    // every BufferEncoding).
    const enc = L.typeOf(expr.arguments[1]!);
    if (!(enc.isStringLiteralType() && (enc.value === "utf8" || enc.value === "utf-8"))) {
      L.noLowering(
        `${bi.member} with a non-"utf8" encoding`,
        expr.arguments[1]!,
        `only utf8 reads are supported: ${bi.member}(path, "utf8")`,
      );
    }
  }
  // The read's encoding is a UTF-8 name by its type; where the text does
  // not prove it holds one, the held value is checked before the read.
  const g = new CallGuards(L, readsText && !utf8Proven(L, expr.arguments[1]!, false));
  const paramNames = isPathModule(bi.module) ? PATH_PARAMS[bi.member] : bi.module === "fs" ? FS_PARAMS[bi.member] : undefined;
  const args = expr.arguments.map((a, i) => {
    if (bi.module === "fs" && i === 1 && (bi.member === "writeFileSync" || bi.member === "appendFileSync")) {
      return checkedStrParam(L, a, "data", FS_DATA_TEXT, true);
    }
    if (readsText && i === 1) {
      const held = g.utf8(a, `${bi.module === "fs" ? "a " : "an fs.promises."}${bi.member} encoding`, false);
      if (held !== null) return held;
    }
    const pn = paramNames?.[i];
    if (pn === undefined) return g.hold(L.lowerExprExpecting(a, fn.params[i]));
    return g.hold(bi.module === "fs" ? checkedStrParam(L, a, pn, FS_PATH_TEXT, FS_FD_MEMBERS.has(bi.member) ? "fd" : true) : checkedStrParam(L, a, pn, "of type string", false));
  });
  for (let i = args.length; i < fn.params.length; i++) {
    const dflt = fn.defaults![i - required]!;
    args.push({ kind: "strLit", value: dflt, type: STRING, loc });
  }
  return g.wrap(deferArgChecks(L, args, loc, (args) => ({ kind: "libCall", fn: fn.fn, args, type: fn.result, loc })));
}
