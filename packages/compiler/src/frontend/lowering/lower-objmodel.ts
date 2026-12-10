/* Units U3 + U4 (docs/design/dynamic-values.md §4.6 "U3 + U4 plan as
 * built"): the lowering side of the ES5 object model on dynamic values.
 * Every construct here lowers to an `om.*` libCall (backend/wasm/
 * objmodel.ts) when its decisive operand is a dynamic value on the WasmGC
 * lanes' one dynamic world; anything else returns null and keeps the
 * existing path. Also SEMANTICS.md S132: the `Function` constructor and
 * `eval` throw Node's --disallow-code-generation-from-strings EvalError. */
import * as ts from "../ts7/adapter.js";
import { PoisonError, nodeThrowExpr } from "./lower-errors.js";
import { boxFactsOf, fnProtoOfValueNode } from "./fn-box-facts.js";
import { type Lowerer } from "./lowerer.js";
import { BOOL, DYN, F64, JSVAL, STRING, typeEquals, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { unsupportedDiag } from "../../diagnostics/diagnostic.js";
import { lowerHasOwnCall } from "./calls/has-own.js";
import { v8CallSpelling } from "./calls/v8-spelling.js";
import { isJsSourceFileName } from "../shared.js";
import { typedErrorAsJsval } from "./typed-error-dyn.js";
import { stdlibGlobalNameOf } from "./surfaces/provenance.js";
import { declaredDynamicSymbol } from "../types/provenance.js";

/** The object model serves the one-world WasmGC lowering (not the
 * embedded engine's --dynamic island, which has its own). */
export function omActive(L: Lowerer): boolean {
  return L.sharedDynamic && !L.engine;
}

function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** Is the expression a dynamic value (its mapped type the one dynamic
 * world's)? */
export function isDynNode(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return true;
  // A binding that holds the dynamic value whatever its checker type (the
  // dynamic arm, U2a; a JavaScript module global the arm keeps dynamic —
  // zod's frozen `NEVER`): the object-model statics answer on the object.
  let id: ts.Expression = node;
  while (ts.isParenthesizedExpression(id)) id = id.expression;
  if (ts.isIdentifier(id)) {
    const sym = L.checker.getSymbolAtLocation(id);
    if (sym !== undefined) {
      const target = (sym.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(sym) : sym;
      if (L.dynArmSyms.has(sym) || L.dynArmSyms.has(target)) return true;
      const g = L.globalsBySymbol.get(target) ?? L.globalsBySymbol.get(sym);
      if (g !== undefined && (g.type.kind === "dyn" || g.type.kind === "jsval")) return true;
    }
  }
  let m;
  try {
    m = L.mapTypeOf(t);
  } catch {
    return false;
  }
  return m?.kind === "jsval" || m?.kind === "dyn";
}

function js(L: Lowerer, node: ts.Expression): IrExpr {
  return L.lowerExprExpecting(node, JSVAL);
}

function undefJs(loc: SrcLoc): IrExpr {
  return { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
}

function lib(fn: string, args: IrExpr[], loc: SrcLoc, type = JSVAL): IrExpr {
  return { kind: "libCall", fn, args, type, loc } as IrExpr;
}

/** `Object.prototype` as a value. */
export function lowerObjectPrototypeRead(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (!omActive(L)) return null;
  if (expr.name.text !== "prototype" || !L.isStdlibGlobal(expr.expression, "Object")) return null;
  // `Object.prototype.hasOwnProperty.call(...)` and kin keep their own
  // pattern lowering.
  const p = expr.parent;
  if (p !== undefined && ts.isPropertyAccessExpression(p) && p.expression === expr) return null;
  return lib("om.objectProto", [], locOf(expr));
}

const OM_PRIM_OK = new Set(["defineProperty", "defineProperties", "create", "setPrototypeOf", "getOwnPropertyDescriptor"]);

/** `Object.prototype.hasOwnProperty.call(o, k)` (and `{}.hasOwnProperty`)
 * over a dynamic receiver: the own-key test. */
export function lowerHasOwnPropertyCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  if (!omActive(L)) return null;
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "call" || call.arguments.length !== 2) return null;
  const hop = strip(callee.expression);
  if (!ts.isPropertyAccessExpression(hop) || hop.name.text !== "hasOwnProperty") return null;
  const base = strip(hop.expression);
  const isObjProto = ts.isPropertyAccessExpression(base) && base.name.text === "prototype" && L.isStdlibGlobal(base.expression, "Object");
  const isEmptyLit = ts.isObjectLiteralExpression(base) && base.properties.length === 0;
  if (!isObjProto && !isEmptyLit) return null;
  // A typed receiver (a record): Object.hasOwn's own-key answer — the same
  // test (portability-zip's `Object.prototype.hasOwnProperty.call(files,
  // path)`).
  if (!isDynNode(L, call.arguments[0]!)) return lowerHasOwnCall(L, call, call.arguments[0]!, call.arguments[1]!);
  const loc = locOf(call);
  const recv = { kind: "dynFromJsval", value: js(L, call.arguments[0]!), type: DYN, loc } as IrExpr;
  const keyNode = call.arguments[1]!;
  const key0 = L.lowerExpr(keyNode);
  const key: IrExpr = key0.type.kind === "string" ? key0 : ({ kind: "toString", operand: key0, type: STRING, loc: locOf(keyNode) } as IrExpr);
  return { kind: "libCall", fn: "dyn.hasOwn", args: [recv, key], type: BOOL, loc } as IrExpr;
}

/** Object.<member>(...) over a dynamic operand, or null. */
export function lowerObjModelStatic(L: Lowerer, call: ts.CallExpression, member: string): IrExpr | null {
  if (!omActive(L)) return null;
  const args = call.arguments;
  if (args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  // A dynamic first operand, or a primitive one (Node's TypeErrors and
  // primitive answers come from the same helpers).
  const prim = (e: ts.Expression): boolean => {
    const k = L.mapTypeOf(L.typeOf(e))?.kind;
    return k === "f64" || k === "string" || k === "bool" || k === "undefinedT" || k === "nullT";
  };
  const dyn0 = args.length > 0 && (isDynNode(L, args[0]!) || (OM_PRIM_OK.has(member) && prim(args[0]!)));
  const isProtoExpr = (e: ts.Expression | undefined): boolean => {
    if (e === undefined) return false;
    const x = strip(e);
    return ts.isPropertyAccessExpression(x) && x.name.text === "prototype" && L.isStdlibGlobal(x.expression, "Object");
  };
  switch (member) {
    case "defineProperty": {
      if (!dyn0 || args.length < 3) return null;
      // A well-known symbol key (`Symbol.hasInstance`): its reserved
      // string key (om/layout.ts SYM_KEY_PREFIX).
      const k = strip(args[1]!);
      if (ts.isPropertyAccessExpression(k) && L.isStdlibGlobal(k.expression, "Symbol")) {
        if (k.name.text !== "hasInstance") return null;
        const key: IrExpr = { kind: "jsMarshal", value: { kind: "strLit", value: "\uD800@@" + k.name.text, type: STRING, loc }, type: JSVAL, loc } as IrExpr;
        return lib("om.defineProperty", [js(L, args[0]!), key, js(L, args[2]!)], loc);
      }
      // any other symbol key: its reserved string (symbols.ts keyStr)
      const symKey = symbolKeyOf(L, args[1]!);
      if (symKey !== null) {
        const target = js(L, args[0]!);
        const key: IrExpr = { kind: "jsMarshal", value: symKey, type: JSVAL, loc } as IrExpr;
        return lib("om.defineProperty", [target, key, js(L, args[2]!)], loc);
      }
      return lib("om.defineProperty", [js(L, args[0]!), js(L, args[1]!), js(L, args[2]!)], loc);
    }
    case "getOwnPropertySymbols":
      if (!dyn0) return null;
      return lib("dyn.ownSymbols", [{ kind: "dynFromJsval", value: js(L, args[0]!), type: DYN, loc } as IrExpr], loc, DYN);
    case "defineProperties":
      if (!dyn0 || args.length < 2) return null;
      return lib("om.defineProperties", [js(L, args[0]!), js(L, args[1]!)], loc);
    case "getOwnPropertyDescriptor":
      if (!dyn0 || args.length < 1) return null;
      {
        const symKey = args.length > 1 ? symbolKeyOf(L, args[1]!) : null;
        if (symKey !== null) {
          const target = js(L, args[0]!);
          return lib("om.getOwnPropertyDescriptor", [target, { kind: "jsMarshal", value: symKey, type: JSVAL, loc } as IrExpr], loc);
        }
      }
      return lib("om.getOwnPropertyDescriptor", [js(L, args[0]!), args.length > 1 ? js(L, args[1]!) : undefJs(loc)], loc);
    case "getOwnPropertyDescriptors":
      if (!dyn0) return null;
      return lib("om.getOwnPropertyDescriptors", [js(L, args[0]!)], loc);
    case "getOwnPropertyNames":
      if (!dyn0) return null;
      return lib("om.getOwnPropertyNames", [js(L, args[0]!)], loc);
    case "getPrototypeOf":
      if (!dyn0) return null;
      return lib("om.getPrototypeOf", [js(L, args[0]!)], loc);
    case "setPrototypeOf":
      if (!dyn0 || args.length < 2) return null;
      return lib("om.setPrototypeOf", [js(L, args[0]!), js(L, args[1]!)], loc);
    case "create": {
      if (args.length < 1) return null;
      const p0 = strip(args[0]!);
      const nullProto = p0.kind === ts.SyntaxKind.NullKeyword;
      if (!(dyn0 || isProtoExpr(args[0]) || (nullProto && args.length > 1))) return null;
      const proto = nullProto ? ({ kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc } as IrExpr) : js(L, args[0]!);
      return lib("om.create", [proto, args.length > 1 ? js(L, args[1]!) : undefJs(loc)], loc);
    }
    case "freeze":
    case "seal":
    case "preventExtensions": {
      if (!dyn0) return null;
      const level = member === "freeze" ? 2 : member === "seal" ? 1 : 0;
      return lib("om.integrity", [js(L, args[0]!), { kind: "numLit", value: level, type: F64, loc }], loc);
    }
    case "isFrozen":
    case "isSealed":
    case "isExtensible": {
      if (!dyn0) return null;
      const level = member === "isFrozen" ? 2 : member === "isSealed" ? 1 : 0;
      return lib("om.isIntegrity", [js(L, args[0]!), { kind: "numLit", value: level, type: F64, loc }], loc, BOOL);
    }
    default:
      return null;
  }
}

/** A symbol-typed key expression's reserved property key (symbols.ts
 * keyStr), or null when `e` is no symbol: the dynamic objects keep a
 * symbol-keyed property under that string (SEMANTICS.md S016's symbol-keys
 * amendment). WasmGC lanes only. */
export function symbolKeyOf(L: Lowerer, e: ts.Expression): IrExpr | null {
  if (!L.sharedDynamic || L.engine) return null;
  if (L.mapTypeOf(L.typeOf(e))?.kind !== "symbol") return null;
  const v = L.lowerExpr(e);
  if (v.type.kind !== "symbol") return null;
  return { kind: "libCall", fn: "sym.keyStr", args: [v], type: STRING, loc: locOf(e) } as IrExpr;
}

/** Does the program name `Symbol` anywhere (a symbol key can exist)? Only
 * then does a runtime string key on a dynamic receiver pass the reserved-
 * prefix check (dyn.ts keyGuard). */
const symbolPrograms = new WeakMap<Lowerer, boolean>();
export function programUsesSymbols(L: Lowerer): boolean {
  let v = symbolPrograms.get(L);
  if (v === undefined) {
    // the WHOLE program: every module lowered (dependencies, compiled npm
    // JavaScript) and every source the checker holds, declarations aside
    v = L.moduleOrder.some((sf) => sf.text.includes("Symbol")) ||
      L.program.getSourceFiles().some((sf) => !sf.isDeclarationFile && sf.text.includes("Symbol"));
    symbolPrograms.set(L, v);
  }
  return v;
}

/** A program's runtime string key on a dynamic receiver, checked against
 * the reserved symbol-key prefix where symbols exist (dyn.ts keyGuard). A
 * literal key spelled with the prefix refuses at compile time. */
export function guardDynKey(L: Lowerer, key: IrExpr, at: ts.Node): IrExpr {
  if (!L.sharedDynamic || key.type.kind !== "string") return key;
  if (key.kind === "strLit") {
    if ((key as { value: string }).value.startsWith("\uD800@@")) {
      L.unsupported("SC1090", at, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys)");
    }
    return key;
  }
  // a runtime key: the emitter checks it (emitter.ts keyGuard over every
  // dynamic keyed read, write, `in` and delete)
  return key;
}

/** guardDynKey for a key with no syntax node at hand: a literal spelled
 * with the reserved prefix stops at run time instead (the key's own
 * position). */
export function guardDynKeyLoc(L: Lowerer, key: IrExpr): IrExpr {
  if (!L.sharedDynamic || key.type.kind !== "string") return key;
  if (key.kind !== "strLit" || !(key as { value: string }).value.startsWith("\uD800@@")) return key;
  return { kind: "libCall", fn: "dyn.keyGuard", args: [key], type: STRING, loc: key.loc } as IrExpr;
}

/** `delete o.k` / `delete o[k]` on a dynamic receiver, or null. */
export function lowerObjModelDelete(L: Lowerer, expr: ts.DeleteExpression): IrExpr | null {
  if (!omActive(L)) return null;
  const target = strip(expr.expression);
  const loc = locOf(expr);
  if (ts.isPropertyAccessExpression(target)) {
    if (!isDynNode(L, target.expression)) return null;
    return lib("om.delete", [js(L, target.expression), { kind: "strLit", value: target.name.text, type: STRING, loc }], loc, BOOL);
  }
  if (ts.isElementAccessExpression(target)) {
    if (!isDynNode(L, target.expression)) return null;
    const recv = js(L, target.expression);
    const keyNode = target.argumentExpression;
    // a symbol key: its reserved string (stream-chain's `delete o[fListSymbol]`)
    const sym = symbolKeyOf(L, keyNode);
    if (sym !== null) return lib("om.delete", [recv, sym], loc, BOOL);
    const key = L.lowerExpr(keyNode);
    const keyStr: IrExpr = key.type.kind === "string" ? key : { kind: "toString", operand: key, type: STRING, loc: locOf(keyNode) } as IrExpr;
    return lib("om.delete", [recv, guardDynKey(L, keyStr, keyNode)], loc, BOOL);
  }
  return null;
}

let es5RefGuard: ts.Node | null = null;

/** A reference to an ES5 constructor (or a re-routed function): the
 * function as a dynamic FUNC value, so its `prototype`, its own
 * properties, `call`/`apply`/`bind` and `===` all see one value. */
export function lowerEs5Ref(L: Lowerer, expr: ts.Identifier): IrExpr | null {
  const info = L.es5;
  if (info === null || info.ctors.size === 0 || es5RefGuard === expr) return null;
  const p = expr.parent;
  if (p !== undefined && ts.isFunctionDeclaration(p) && p.name === expr) return null;
  const s = L.checker.getSymbolAtLocation(expr);
  if (s === undefined || !info.ctors.has(s)) return null;
  const saved = es5RefGuard;
  es5RefGuard = expr;
  try {
    const raw = L.lowerExpr(expr);
    const out = raw.type.kind === "jsval" || raw.type.kind === "dyn" ? raw : L.jsvalIn(raw, expr);
    // The box reports its definition's kind (a generator's
    // GeneratorFunction, an async function's) and Node's length; a
    // redefined name or length lands in its property table, read first.
    if (out.kind === "jsMarshal" || out.kind === "dynFrom") {
      const facts = boxFactsOf(L, expr, { objectWritesOk: true });
      if (facts !== null) {
        const o = out as { fnProto?: number; fnLength?: number; fnName?: string; srcText?: string };
        o.fnProto = (o.fnProto ?? 0) | facts.fnProto;
        o.fnLength = facts.fnLength;
        if (facts.fnName !== undefined) o.fnName ??= facts.fnName;
        if (facts.srcText !== undefined) o.srcText ??= facts.srcText;
      }
    }
    return out;
  } finally {
    es5RefGuard = saved;
  }
}

/** `v instanceof F` with a dynamic right side (an ES5 constructor, an
 * `any`): the prototype-chain walk. */
export function lowerObjModelInstanceof(L: Lowerer, expr: ts.BinaryExpression): IrExpr | null {
  if (!omActive(L) || expr.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword) return null;
  if (!isDynNode(L, expr.right)) {
    // JavaScript: a right side that cannot be called throws Node's
    // TypeError (the helper's own check).
    if (!isJsSourceFileName(expr.getSourceFile().fileName)) return null;
    const t = L.typeOf(expr.right);
    // A JavaScript function (no class) walks the chain; a non-callable
    // throws.
    if (L.checker.getConstructSignatures(t).length > 0) return null;
    const k = L.mapTypeOf(t)?.kind;
    if (k !== "record" && k !== "f64" && k !== "string" && k !== "bool" && k !== "func") return null;
  }
  // A class or builtin on the right keeps its own lowering.
  const rt = L.checker.getTypeAtLocation(expr.right);
  if (L.checker.getConstructSignatures(rt).length > 0 && (L.typeOf(expr.right).flags & ts.TypeFlags.Any) === 0) return null;
  const loc = locOf(expr);
  return { kind: "jsOp", op: "instanceOf", args: [js(L, expr.left), js(L, expr.right)], type: BOOL, loc } as IrExpr;
}

/** `new C(...)` over a dynamic callee (an ES5 constructor, an `any`). */
export function lowerObjModelNew(L: Lowerer, expr: ts.NewExpression): IrExpr | null {
  if (!omActive(L)) return null;
  if (!isDynNode(L, expr.expression)) {
    // A JavaScript function value (no class): an ES5 constructor too.
    if (!isJsSourceFileName(expr.getSourceFile().fileName)) return null;
    const t = L.typeOf(expr.expression);
    if (L.checker.getCallSignatures(t).length === 0 || L.checker.getConstructSignatures(t).length > 0) return null;
  } else {
    // A dynamic callee that is no ES5 function: the existing lowering
    // first (a class value it can resolve), the object model only where
    // that refuses.
    const cs = ts.isIdentifier(strip(expr.expression)) ? L.checker.getSymbolAtLocation(strip(expr.expression)) : undefined;
    if (cs === undefined || L.es5 === null || !L.es5.ctors.has(cs)) {
      const saved = L.diagSink;
      const captured: typeof L.diags = [];
      L.diagSink = captured;
      let prior: IrExpr | null = null;
      try {
        prior = L.lowerNew(expr);
      } catch (e) {
        if (!(e instanceof PoisonError)) {
          L.diagSink = saved;
          throw e;
        }
      }
      L.diagSink = saved;
      if (prior !== null) {
        for (const d of captured) L.pushDiag(d);
        return prior;
      }
    }
  }
  const args = expr.arguments ?? [];
  if (args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(expr);
  const spelling = v8CallSpelling(expr.expression);
  if (fnProtoOfValueNode(L, expr.expression) === 2) {
    // An arrow, method or async function: Node evaluates the callee and
    // the arguments, then throws its TypeError.
    const stmts: IrStmt[] = [expr.expression, ...args].map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
    return { kind: "seqExpr", stmts, result: nodeThrowExpr(1, "", `${spelling ?? "value"} is not a constructor`, JSVAL, loc), type: JSVAL, loc } as IrExpr;
  }
  return { kind: "jsOp", op: "construct", args: [js(L, expr.expression), ...args.map((a) => js(L, a))], type: JSVAL, loc, ...(spelling !== undefined ? { spelling } : {}) } as IrExpr;
}

/** The keys a for-in over a dynamic value visits (a fresh dynamic array),
 * or null when the operand is not dynamic. */
/** The receiver of a for-in over a dynamic value (a jsval), or null. */
export function lowerObjModelForInReceiver(L: Lowerer, operand: ts.Expression): IrExpr | null {
  if (!omActive(L)) return null;
  if (isDynNode(L, operand)) return js(L, operand);
  // a typed error walks its encoding's keys, as Node walks the error's
  // own enumerable ones (GH #193, typed-error-dyn.ts)
  return typedErrorAsJsval(L, operand);
}

/** The keys a for-in over the (jsval) receiver `recv` visits. */
export function lowerObjModelForInKeysOf(recv: IrExpr, loc: SrcLoc): IrExpr {
  return lib("om.forInKeys", [recv], loc);
}

/* ── SEMANTICS.md S132 ─────────────────────────────────────────────── */

function isFunctionCtorType(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  const sym = t.getSymbol();
  return sym !== undefined && sym.name === "FunctionConstructor" && L.isStdlibSymbol(sym);
}

/** The `Function` constructor as a value, a `Function(...)` / `new
 * Function(...)` through any alias, and `eval(...)`: each throws Node's
 * --disallow-code-generation-from-strings EvalError (the Function forms
 * after converting their arguments to strings). Null for anything else. */
export function lowerCodegenSite(L: Lowerer, expr: ts.Expression): IrExpr | null {
  if (!omActive(L)) return null;
  const loc = locOf(expr);
  if ((ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) && !expr.questionDotToken) {
    // `Function.<member>`: none is modeled (the value is S132's thrower,
    // whose `length`, `name`, `prototype`, `call`, `apply`, `bind` would
    // not be Node's), so each refuses by name
    const recv = strip(expr.expression);
    if (ts.isIdentifier(recv) && recv.text === "Function" && L.isStdlibGlobal(recv, "Function")) {
      const m = ts.isPropertyAccessExpression(expr) ? expr.name.text : expr.argumentExpression.getText();
      L.unsupported("SC1090", expr, `'Function.${m}' (a member of the Function constructor, SEMANTICS.md S132)`);
    }
    return null;
  }
  if (ts.isIdentifier(expr) && expr.text === "Function" && L.isStdlibGlobal(expr, "Function")) {
    return lib("om.codegenFn", [], loc);
  }
  if ((ts.isNewExpression(expr) || ts.isCallExpression(expr)) && !ts.isPropertyAccessExpression(expr.expression)) {
    const callee = expr.expression;
    const args = expr.arguments ?? [];
    if (args.some((a) => ts.isSpreadElement(a))) return null;
    // `eval(x)`, and the indirect `(0, eval)(x)` (its left operand runs)
    let ev: ts.Expression = strip(callee);
    const pre: ts.Expression[] = [];
    if (ts.isBinaryExpression(ev) && ev.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      pre.push(ev.left);
      ev = strip(ev.right);
    }
    if (ts.isCallExpression(expr) && ts.isIdentifier(ev) && ev.text === "eval" && L.isStdlibGlobal(ev, "eval")) {
      const stmts: IrStmt[] = [...pre, ...args].map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
      const thrower: IrExpr = { kind: "jsOp", op: "construct", args: [lib("om.codegenFn", [], loc)], type: JSVAL, loc };
      return stmts.length === 0 ? thrower : { kind: "seqExpr", stmts, result: thrower, type: JSVAL, loc };
    }
    if (isFunctionCtorType(L, callee)) {
      const fn = ts.isIdentifier(callee) && L.isStdlibGlobal(callee, "Function") ? lib("om.codegenFn", [], loc) : js(L, callee);
      return { kind: "jsOp", op: "construct", args: [fn, ...args.map((a) => js(L, a))], type: JSVAL, loc };
    }
  }
  return null;
}

/* ── U4: the ES5 analysis of JavaScript sources ─────────────────────── */

/** What one program's JavaScript sources make dynamic (decided once per
 * lowering, before anything lowers):
 *  - `ctors`: function symbols that are ES5 constructors (`new F`, or a
 *    `F.prototype` reference). F's references are dynamic FUNC values,
 *    and its instance type (`this` in its body, `new F()`) is `any`.
 *  - `syms`: bindings initialized by an object literal that reaches the
 *    object model (an Object.* model call, `delete`, for-in, computed
 *    `in`, a prototype role, a method reading `this`). Their values are
 *    dynamic objects (`any`), built as dynamic literals.
 *  - `lits`: object literals built as dynamic objects in place. */
export interface Es5Info {
  ctors: Set<ts.Symbol>;
  /** docs/design/vue-object-model.md (B): the TypeScript functions among
   * `ctors` -- their module turns the object model on (IrModule.objModel)
   * even with no object-model op of its own reachable. */
  tsCtors: Set<ts.Symbol>;
  syms: Set<ts.Symbol>;
  lits: Set<ts.Node>;
  /** GH #204: functions returning a widened array binding: their result
   * is the dynamic value (dyn-arm.ts dynArmResult). */
  rets: Set<ts.Node>;
}

const OM_TARGET_MEMBERS = new Set([
  "defineProperty", "defineProperties", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  "getOwnPropertyNames", "getPrototypeOf", "setPrototypeOf", "create", "freeze", "seal",
  "preventExtensions", "isFrozen", "isSealed", "isExtensible",
]);

const DESC_KEYS = new Set(["value", "writable", "get", "set", "enumerable", "configurable"]);
const DATA_DESC_KEYS = new Set(["value", "writable", "enumerable", "configurable"]);

/** A CommonJS export table (`module.exports = {…}`, `exports.k = {…}`):
 * the module machinery owns its representation (namespace reads, live
 * getters), so the object model leaves it alone. */
function isCjsExportTable(n: ts.Node): boolean {
  let p = n.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) p = p.parent;
  if (p === undefined || !ts.isBinaryExpression(p) || p.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
  const t = p.left.getText();
  return t === "module.exports" || t.startsWith("exports.") || t.startsWith("module.exports.");
}

/** `require("x")`, or a member read off it (`require("x").C`). */
function rootedInRequire(e: ts.Expression): boolean {
  let x = strip(e);
  while (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = strip(x.expression);
  return ts.isCallExpression(x) && ts.isIdentifier(x.expression) && x.expression.text === "require";
}

/** A preorder walk with an explicit stack (a deeply nested expression
 * must not overflow the compiler's own stack); `visit` answers whether to
 * descend into the node's children. */
function walk(root: ts.Node, visit: (n: ts.Node) => boolean): void {
  const stack: ts.Node[] = [root];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (!visit(n)) continue;
    const kids: ts.Node[] = [];
    ts.forEachChild(n, (k) => {
      kids.push(k);
    });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
}

export function usesThis(fn: ts.Node): boolean {
  let found = false;
  walk(fn, (n) => {
    if (found) return false;
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      found = true;
      return false;
    }
    // A nested non-arrow function has its own `this`.
    if (n !== fn && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isMethodDeclaration(n))) return false;
    return true;
  });
  return found;
}

/** docs/design/vue-object-model.md (B): TypeScript functions that are
 * dynamic constructors -- newed, their `.prototype` touched, or the value
 * reaching a declared-dynamic slot (types.ts declaredDynamicSymbol): an
 * argument to such a parameter (a `@ts-expect-error`'d call included: it
 * runs regardless, D3), an `as` cast to such a type, or a binding typed by
 * one. `call`/`apply`/`bind` reads are not a TypeScript trigger (common in
 * typed code, which keeps its static calls). */
function collectTsDynCtors(L: Lowerer, files: readonly ts.SourceFile[]): Set<ts.Symbol> {
  const out = new Set<ts.Symbol>();
  const checker = L.checker;
  const tsFiles = files.filter((sf) => !sf.isDeclarationFile && !isJsSourceFileName(sf.fileName) && !sf.fileName.includes("/node_modules/"));
  if (tsFiles.length === 0) return out;
  // D1's cast targets first: the interfaces some `as` cast names.
  const casts = new Set<ts.Symbol>();
  for (const sf of tsFiles) {
    walk(sf, (n) => {
      if (ts.isAsExpression(n)) {
        const cs = checker.getTypeAtLocation(n.type).getSymbol();
        if (cs !== undefined && (cs.flags & ts.SymbolFlags.Interface) !== 0) casts.add(cs);
      }
      return true;
    });
  }
  if (casts.size > 0) (L.typeCtx as { castCallableIfaces?: Set<ts.Symbol> }).castCallableIfaces = casts;
  const tsFn = (e: ts.Expression): ts.Symbol | undefined => {
    const x = strip(e);
    if (!ts.isIdentifier(x)) return undefined;
    const sym = checker.getSymbolAtLocation(x);
    if (sym === undefined) return undefined;
    for (const d of checker.declarationsOf(sym)) {
      const sf = d.getSourceFile();
      if (sf.isDeclarationFile || isJsSourceFileName(sf.fileName)) continue;
      if (ts.isFunctionDeclaration(d) && d.body !== undefined) return sym;
      if (ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isFunctionExpression(strip(d.initializer))) return sym;
    }
    return undefined;
  };
  const declDyn = (t: ts.Type | undefined): boolean => {
    if (t === undefined) return false;
    const ds = t.getSymbol();
    return ds !== undefined && declaredDynamicSymbol(ds, t, checker, L.typeCtx);
  };
  for (const sf of tsFiles) {
    walk(sf, (n) => {
      if (ts.isNewExpression(n)) {
        const f = tsFn(n.expression);
        if (f !== undefined) out.add(f);
      } else if (ts.isPropertyAccessExpression(n) && n.name.text === "prototype") {
        const f = tsFn(n.expression);
        if (f !== undefined) out.add(f);
      } else if (ts.isPropertyAccessExpression(n) && (n.name.text === "call" || n.name.text === "apply" || n.name.text === "bind")) {
        // D2: a function reading its (implicit-any) `this`, re-routed
        // through call/apply/bind: its receiver is the thisArg, so it is
        // the dynamic function (a function not reading `this` keeps its
        // direct-call lowering).
        const f = tsFn(n.expression);
        if (f !== undefined && checker.declarationsOf(f).some((d) => {
          const fnNode = ts.isVariableDeclaration(d) && d.initializer !== undefined ? strip(d.initializer) : d;
          return (ts.isFunctionDeclaration(fnNode) || ts.isFunctionExpression(fnNode)) && usesThis(fnNode);
        })) out.add(f);
      } else if (ts.isCallExpression(n)) {
        // the callee's own declaration (through an import alias): its
        // parameter's annotated type decides (an erroneous, suppressed
        // call still names the parameter it passes to)
        const calleeNode = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression;
        let cs = checker.getSymbolAtLocation(calleeNode);
        if (cs !== undefined && (cs.flags & ts.SymbolFlags.Alias) !== 0) cs = checker.getAliasedSymbol(cs);
        const decl = cs !== undefined ? checker.valueDeclarationOf(cs) : undefined;
        let fn: ts.Node | undefined = decl;
        if (fn !== undefined && ts.isVariableDeclaration(fn) && fn.initializer !== undefined) fn = strip(fn.initializer);
        const params = fn !== undefined && (ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn) || ts.isArrowFunction(fn) || ts.isMethodDeclaration(fn))
          ? fn.parameters
          : undefined;
        n.arguments.forEach((a, i) => {
          const f = tsFn(a);
          const param = params?.[i];
          if (f === undefined || param === undefined || param.type === undefined) return;
          if (declDyn(checker.getTypeAtLocation(param.type))) out.add(f);
        });
      } else if (ts.isAsExpression(n)) {
        let inner: ts.Expression = n.expression;
        while (ts.isAsExpression(inner) || ts.isParenthesizedExpression(inner)) inner = inner.expression;
        const f = tsFn(inner);
        if (f !== undefined && declDyn(checker.getTypeAtLocation(n.type))) out.add(f);
      } else if (ts.isVariableDeclaration(n) && n.type !== undefined && n.initializer !== undefined) {
        const f = tsFn(n.initializer);
        if (f !== undefined && declDyn(checker.getTypeAtLocation(n.type))) out.add(f);
      }
      return true;
    });
  }
  return out;
}

export function collectEs5(L: Lowerer, files: readonly ts.SourceFile[]): Es5Info | null {
  if (!omActive(L)) return null;
  const jsFiles = files.filter((sf) => !sf.isDeclarationFile && isJsSourceFileName(sf.fileName));
  const tsCtors = collectTsDynCtors(L, files);
  if (jsFiles.length === 0 && tsCtors.size === 0) return null;
  const info: Es5Info = { ctors: new Set(tsCtors), tsCtors, syms: new Set(), lits: new Set(), rets: new Set() };
  const checker = L.checker;
  const symOf = (e: ts.Expression): ts.Symbol | undefined => {
    const x = strip(e);
    if (!ts.isIdentifier(x)) return undefined;
    return checker.getSymbolAtLocation(x);
  };
  const fnSymbol = (s: ts.Symbol | undefined): ts.Symbol | undefined => {
    if (s === undefined) return undefined;
    for (const d of checker.declarationsOf(s)) {
      if (!isJsSourceFileName(d.getSourceFile().fileName)) continue;
      if (ts.isFunctionDeclaration(d)) return s;
      if (ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isFunctionExpression(strip(d.initializer))) return s;
    }
    return undefined;
  };
  /** Marks an expression whose value must be a dynamic object: an object
   * literal in place, or the binding an object literal initializes. */
  const markDyn = (e: ts.Expression | undefined): void => {
    if (e === undefined) return;
    const x = strip(e);
    if (ts.isObjectLiteralExpression(x)) {
      if (!isCjsExportTable(x)) info.lits.add(x);
      return;
    }
    const s = symOf(x);
    if (s === undefined) return;
    // A function given properties or a prototype role: a dynamic FUNC.
    const f = fnSymbol(s);
    if (f !== undefined) {
      info.ctors.add(f);
      return;
    }
    for (const d of checker.declarationsOf(s)) {
      if (ts.isVariableDeclaration(d) && d.initializer !== undefined && ts.isObjectLiteralExpression(strip(d.initializer)) && isJsSourceFileName(d.getSourceFile().fileName)) {
        info.syms.add(s);
        info.lits.add(strip(d.initializer));
      }
    }
  };
  // Descriptor-shaped literals, made dynamic only where the program hands
  // descriptors to the object model at all (an option table's
  // `{ value: … }` row elsewhere keeps its typed record).
  const descLits: ts.ObjectLiteralExpression[] = [];
  let descConsumer = false;
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      if (ts.isNewExpression(n)) {
        const f = fnSymbol(symOf(n.expression));
        if (f !== undefined) info.ctors.add(f);
      } else if (ts.isPropertyAccessExpression(n) && (n.name.text === "call" || n.name.text === "apply" || n.name.text === "bind")) {
        // A function whose receiver is re-routed: a dynamic FUNC value.
        const f = fnSymbol(symOf(n.expression));
        if (f !== undefined) info.ctors.add(f);
      } else if (ts.isPropertyAccessExpression(n) && n.name.text === "prototype") {
        const f = fnSymbol(symOf(n.expression));
        if (f !== undefined) info.ctors.add(f);
        // `F.prototype = { ... }`: the prototype object is dynamic.
        const p = n.parent;
        if (p !== undefined && ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) markDyn(p.right);
      } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) &&
                 n.expression.expression.text === "Object" && OM_TARGET_MEMBERS.has(n.expression.name.text)) {
        const m = n.expression.name.text;
        if (m === "defineProperty" || m === "defineProperties" || (m === "create" && n.arguments.length > 1)) descConsumer = true;
        markDyn(n.arguments[0]);
        if (m === "setPrototypeOf") markDyn(n.arguments[1]);
        if (m === "defineProperties" || m === "create") markDyn(n.arguments[1]);
        if (m === "defineProperty") markDyn(n.arguments[2]);
      } else if (ts.isDeleteExpression(n)) {
        const t = strip(n.expression);
        if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) markDyn(t.expression);
      } else if (ts.isForInStatement(n)) {
        markDyn(n.expression);
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword && !ts.isStringLiteral(strip(n.left))) {
        markDyn(n.right);
      } else if (ts.isObjectLiteralExpression(n) && n.properties.length > 0 && n.properties.every((p) =>
        !ts.isSpreadAssignment(p) && p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && DESC_KEYS.has(p.name.text)) &&
        // at least one key only a descriptor has (a Proxy handler's
        // `{ get, set }` is not one)
        n.properties.some((p) => !ts.isSpreadAssignment(p) && p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && DATA_DESC_KEYS.has(p.name.text))) {
        // A property-descriptor-shaped literal: a dynamic object, so its
        // accessor halves are what the object model reads.
        if (!isCjsExportTable(n)) descLits.push(n);
      } else if (ts.isObjectLiteralExpression(n)) {
        // A method (or function-valued property) reading `this`.
        for (const p of n.properties) {
          const fn = ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)
            ? p
            : ts.isPropertyAssignment(p) && ts.isFunctionExpression(strip(p.initializer)) ? strip(p.initializer) : undefined;
          if (fn !== undefined && usesThis(fn)) {
            if (!isCjsExportTable(n)) info.lits.add(n);
            break;
          }
        }
      }
      return true;
    });
  }
  if (descConsumer) for (const n of descLits) info.lits.add(n);
  // A binding initialized by a value rooted at a dynamic function or
  // object (`const b = f.bind(o)`, `const p = F.prototype`): dynamic too.
  {
    const rootSym = (e: ts.Expression): ts.Symbol | undefined => {
      let x = strip(e);
      for (;;) {
        if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = strip(x.expression);
        else if (ts.isCallExpression(x)) x = strip(x.expression);
        else break;
      }
      return ts.isIdentifier(x) ? checker.getSymbolAtLocation(x) : undefined;
    };
    for (let changed = true; changed;) {
      changed = false;
      for (const sf of jsFiles) {
        walk(sf, (n) => {
          if (ts.isVariableDeclaration(n) && n.initializer !== undefined && ts.isIdentifier(n.name)) {
            const init = strip(n.initializer);
            if (ts.isPropertyAccessExpression(init) || ts.isElementAccessExpression(init) || ts.isCallExpression(init)) {
              const r = rootSym(init);
              if (r !== undefined && (info.ctors.has(r) || info.syms.has(r))) {
                const s = checker.getSymbolAtLocation(n.name);
                if (s !== undefined && !info.syms.has(s) && !info.ctors.has(s)) {
                  info.syms.add(s);
                  changed = true;
                }
              }
            }
          }
          return true;
        });
      }
    }
  }
  // A dynamic literal's nested object literals are dynamic too (a
  // descriptor map's descriptors, a prototype's nested tables).
  {
    const work = [...info.lits];
    while (work.length > 0) {
      const lit = work.pop()!;
      if (!ts.isObjectLiteralExpression(lit)) continue;
      for (const p of lit.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const v = strip(p.initializer);
        if (ts.isObjectLiteralExpression(v) && !info.lits.has(v)) {
          info.lits.add(v);
          work.push(v);
        }
      }
    }
  }
  // An array literal holding a dynamic literal is dynamic too (its
  // elements are dynamic objects, not one typed union).
  for (const lit of [...info.lits]) {
    let p = lit.parent;
    while (p !== undefined && ts.isParenthesizedExpression(p)) p = p.parent;
    while (p !== undefined && ts.isArrayLiteralExpression(p) && !info.lits.has(p)) {
      info.lits.add(p);
      // its object-literal elements are dynamic objects too
      for (const el of p.elements) {
        const x = strip(el as ts.Expression);
        if (ts.isObjectLiteralExpression(x)) info.lits.add(x);
      }
      p = p.parent;
    }
  }
  // A MODULE-SCOPE class declaration over a program function or variable
  // (`function Base() {}` … `class D extends Base {}`) keeps main's
  // refusal, raised eagerly: the class machinery's own refusal is deferred
  // to the class's first use, and the declaration alone already breaks the
  // base's prototype (review, item 8).
  for (const sf of jsFiles) {
    for (const st of sf.statements) {
      if (!ts.isClassDeclaration(st)) continue;
      const clause = (st.heritageClauses ?? []).find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
      const base0 = clause?.types[0]?.expression;
      if (base0 === undefined) continue;
      const base = strip(base0);
      // The base's own value, resolved through parentheses, aliases,
      // imports, require bindings and member reads: its type's symbol. A
      // function there (declared, a function expression or an arrow) and
      // no class is an ES5 base.
      const fnLike = (d: ts.Node): boolean => ts.isFunctionDeclaration(d) || ts.isFunctionExpression(d) || ts.isArrowFunction(d);
      const isClassDecl = (d: ts.Node): boolean => ts.isClassDeclaration(d) || ts.isClassExpression(d);
      const bt = checker.getTypeAtLocation(base);
      const tsym = bt.getSymbol();
      const tdecls = tsym !== undefined ? checker.declarationsOf(tsym) : [];
      let es5 = tdecls.length > 0 && !tdecls.some(isClassDecl) && tdecls.some(fnLike);
      // A bare binding the checker types loosely: its own declaration (a
      // binding of a member read off an object holding the function).
      if (!es5 && ts.isIdentifier(base)) {
        const s = checker.getSymbolAtLocation(base);
        const decls = s !== undefined ? checker.declarationsOf(s) : [];
        es5 = decls.length > 0 && !decls.some(isClassDecl) && decls.every((d) => {
          if (!isJsSourceFileName(d.getSourceFile().fileName)) return false;
          if (ts.isFunctionDeclaration(d)) return true;
          if (!ts.isVariableDeclaration(d) || d.initializer === undefined) return false;
          const init = strip(d.initializer);
          if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return true;
          return (ts.isPropertyAccessExpression(init) || ts.isElementAccessExpression(init)) && !rootedInRequire(init);
        });
      }
      if (!es5) continue;
      L.pushDiag(unsupportedDiag("SC1090", locOf(base0), `extending classes not declared in the program ('${base0.getText()}')`));
    }
  }
  // `class X extends <dynamic> {}`: a dynamic value (om/dyn-class.ts dynClass).
  // Iterative (walk): a thousands-deep expression must not overflow the
  // compiler's stack before the expression lowering's depth fence fires.
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      if ((ts.isClassDeclaration(n) || ts.isClassExpression(n)) && isDynClassDecl(L, n)) {
        const nameNode = n.name ?? (ts.isVariableDeclaration(n.parent) ? n.parent.name : undefined);
        const s = nameNode !== undefined ? checker.getSymbolAtLocation(nameNode) : undefined;
        if (s !== undefined) info.ctors.add(s);
      }
      return true;
    });
  }
  // A literal marked in place whose declaration binds it: the binding too.
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.initializer !== undefined && info.lits.has(strip(n.initializer)) && ts.isIdentifier(n.name)) {
        const s = checker.getSymbolAtLocation(n.name);
        if (s !== undefined) info.syms.add(s);
      }
      return true;
    });
  }
  collectWidenedArrays(L, jsFiles, info);
  if (info.ctors.size === 0 && info.syms.size === 0 && info.lits.size === 0) return null;
  return info;
}

/** GH #204: a JavaScript array binding whose program writes elements of
 * another kind than the element type the checker inferred from its
 * literals (moment's `a = (c && ["s", n]) || ["yy", m]; a[2] =
 * withoutSuffix; a[3] = +x > 0; a[4] = locale`) is the dynamic array, as
 * a JavaScript `let` assigned an `any` value is the dynamic value
 * (jsLetAssignedUnion's top): the binding joins `syms` and the fresh
 * values it is assigned join `lits`, so they build the dynamic array in
 * place and every use asks the value. Only bindings every assigned value
 * of which is FRESH (an array literal, or an `&&`/`||`/`??`/`?:` chain
 * over them) widen: nothing else holds the typed original, so no copy
 * exists. A binding assigned any other array (an alias) keeps its typed
 * array and the store's named SC1100 fence. */
function collectWidenedArrays(L: Lowerer, jsFiles: readonly ts.SourceFile[], info: Es5Info): void {
  const checker = L.checker;
  // Per symbol: the right-hand sides written into its elements, and every
  // value assigned to the binding itself (initializer included).
  const writes = new Map<ts.Symbol, ts.Expression[]>();
  const assigned = new Map<ts.Symbol, ts.Expression[]>();
  const symOfId = (e: ts.Expression): ts.Symbol | undefined => {
    const x = strip(e);
    return ts.isIdentifier(x) ? checker.getSymbolAtLocation(x) : undefined;
  };
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
    const l = m.get(k);
    if (l === undefined) m.set(k, [v]);
    else l.push(v);
  };
  const ELEM_WRITERS: Record<string, number> = { push: 0, unshift: 0, fill: 0, splice: 2 };
  const widened = new Set<ts.Symbol>();
  let dynResultCall: (x: ts.Expression) => boolean = () => false;
  const unseen = new Set<ts.Symbol>();
  /** An identifier written other than by a plain `x = v`. */
  const otherWrite = (n: ts.Identifier): boolean => {
    let top: ts.Node = n;
    for (;;) {
      const q = top.parent;
      if (q !== undefined && (ts.isParenthesizedExpression(q) || ts.isArrayLiteralExpression(q) || ts.isObjectLiteralExpression(q) ||
        ts.isPropertyAssignment(q) || ts.isShorthandPropertyAssignment(q) || ts.isSpreadElement(q) || ts.isSpreadAssignment(q))) {
        top = q;
        continue;
      }
      break;
    }
    const q = top.parent;
    if (q === undefined) return false;
    if (ts.isBinaryExpression(q) && q.left === top && ASSIGN_OPS.has(q.operatorToken.kind)) {
      return top !== n || q.operatorToken.kind !== ts.SyntaxKind.EqualsToken;
    }
    if ((ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) &&
      (q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken)) return true;
    if ((ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === top) return true;
    // A binding pattern element declaring it.
    return ts.isBindingElement(q) && q.name === top;
  };
  const K = ts.SyntaxKind;
  const ASSIGN_OPS = new Set<ts.SyntaxKind>([
    K.EqualsToken, K.PlusEqualsToken, K.MinusEqualsToken, K.AsteriskEqualsToken, K.AsteriskAsteriskEqualsToken,
    K.SlashEqualsToken, K.PercentEqualsToken, K.LessThanLessThanEqualsToken, K.GreaterThanGreaterThanEqualsToken,
    K.GreaterThanGreaterThanGreaterThanEqualsToken, K.AmpersandEqualsToken, K.BarEqualsToken, K.CaretEqualsToken,
    K.AmpersandAmpersandEqualsToken, K.BarBarEqualsToken, K.QuestionQuestionEqualsToken,
  ]);
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      if (ts.isBinaryExpression(n) && ASSIGN_OPS.has(n.operatorToken.kind)) {
        const left = strip(n.left);
        if (ts.isElementAccessExpression(left)) {
          const s = symOfId(left.expression);
          // A compound write stores the operator's result.
          if (s !== undefined) push(writes, s, n.operatorToken.kind === ts.SyntaxKind.EqualsToken ? n.right : n);
        } else if (ts.isIdentifier(left) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          const s = checker.getSymbolAtLocation(left);
          if (s !== undefined) push(assigned, s, n.right);
        }
      } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const from = ELEM_WRITERS[n.expression.name.text];
        if (from !== undefined) {
          const s = symOfId(n.expression.expression);
          if (s !== undefined) {
            const args = n.expression.name.text === "fill" ? n.arguments.slice(0, 1) : n.arguments.slice(from);
            for (const a of args) push(writes, s, ts.isSpreadElement(a) ? n : a);
          }
        }
      } else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined) {
        const s = checker.getSymbolAtLocation(n.name);
        if (s !== undefined) push(assigned, s, n.initializer);
      } else if (ts.isIdentifier(n) && otherWrite(n)) {
        // Written some other way (a destructuring target, a for-in/of head,
        // `++`, a compound assignment): its values are not all seen.
        const s = checker.getSymbolAtLocation(n);
        if (s !== undefined) unseen.add(s);
      }
      return true;
    });
  }
  /** Collects the fresh-array nodes of a value (the literals and the
   * chain nodes over them) into `out`; false when the value may be an
   * array someone else holds. A non-array operand (a `&&` test, a falsy
   * left) adds nothing. */
  const freshNodes = (e: ts.Expression, out: ts.Node[]): boolean => {
    const x = strip(e);
    if (dynResultCall(x)) return true;
    if (x !== e) out.push(e);
    if (ts.isArrayLiteralExpression(x)) {
      if (x.elements.some((el) => ts.isSpreadElement(el))) return false;
      out.push(x);
      return true;
    }
    if (ts.isConditionalExpression(x)) {
      out.push(x);
      return freshOrScalar(x.whenTrue, out) && freshOrScalar(x.whenFalse, out);
    }
    if (ts.isBinaryExpression(x)) {
      const k = x.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) {
        // `t && [..]`: the left is the value only when falsy — no array.
        out.push(x);
        return freshOrScalar(x.right, out);
      }
      if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) {
        out.push(x);
        return freshOrScalar(x.left, out) && freshOrScalar(x.right, out);
      }
    }
    return false;
  };
  const freshOrScalar = (e: ts.Expression, out: ts.Node[]): boolean => {
    const x = strip(e);
    if (dynResultCall(x)) return true;
    if (ts.isArrayLiteralExpression(x) || ts.isConditionalExpression(x) ||
        (ts.isBinaryExpression(x) && (x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          x.operatorToken.kind === ts.SyntaxKind.BarBarToken || x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken))) {
      return freshNodes(e, out);
    }
    // A value of no object type is no array anyone holds.
    const t = checker.getTypeAtLocation(x);
    const parts = t.isUnionType() ? t.getTypes() : [t];
    return parts.every((p) => (p.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) === 0);
  };
  const fits = (r: IrType | null, elem: IrType): boolean => {
    if (r === null) return false;
    if (typeEquals(r, elem)) return true;
    if (elem.kind !== "union") return false;
    const arms = L.unions.get(elem.unionId)?.arms ?? [];
    const rArms = r.kind === "union" ? L.unions.get(r.unionId)?.arms ?? [] : [r];
    return rArms.length > 0 && rArms.every((a) => arms.some((b) => typeEquals(a, b)));
  };
  // Returns, per binding: a function returning a widened binding returns
  // the dynamic value (its inferred array type is no storage the value
  // fits).
  const returnsOf = new Map<ts.Symbol, ts.Node[]>();
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      if (ts.isReturnStatement(n) && n.expression !== undefined) {
        const s = symOfId(n.expression);
        let fn: ts.Node | undefined = n.parent;
        while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
        if (s !== undefined && fn !== undefined) push(returnsOf, s, fn);
      }
      return true;
    });
  }
  /** A call of a function whose result is already the dynamic value: the
   * binding shares it, no copy. */
  dynResultCall = (x: ts.Expression): boolean => ts.isCallExpression(x) && retsCall(L, info, x);
  for (let changed = true; changed;) {
    changed = false;
    for (const [s, vals0] of assigned) {
      const ws = writes.get(s) ?? [];
      if (widened.has(s) || info.syms.has(s) || info.ctors.has(s) || unseen.has(s)) continue;
      const decls = checker.declarationsOf(s);
      if (decls.length === 0 || !decls.every((d) => ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && isJsSourceFileName(d.getSourceFile().fileName) &&
        ts.isVariableDeclarationList(d.parent) && (ts.isVariableStatement(d.parent.parent) || (ts.isForStatement(d.parent.parent) && d.parent.parent.initializer === d.parent)))) continue;
      // A JSDoc `@type` is the program's own claim: it stays.
      if (decls.some((d) => {
        const stmt = d.parent.parent;
        const text = stmt.getSourceFile().text;
        return /@type\b/.test(text.slice(stmt.pos, stmt.getStart()));
      })) continue;
      let mapped: IrType | null = null;
      try {
        mapped = L.mapTypeOf(checker.getTypeAtLocation((decls[0] as ts.VariableDeclaration).name));
      } catch {
        mapped = null;
      }
      if (mapped?.kind !== "array") continue;
      const elem = mapped.elem;
      const widen = ws.some((w) => {
        let r: IrType | null = null;
        try {
          r = L.mapTypeOf(checker.getTypeAtLocation(w));
        } catch {
          r = null;
        }
        return !fits(r, elem);
      });
      // A binding assigned the dynamic array a function returns holds that
      // same value (no copy), written or not.
      const holdsDynResult = vals0.some((v) => dynResultCall(strip(v)));
      if (!widen && !holdsDynResult) continue;
      const nodes: ts.Node[] = [];
      const vals = vals0;
      if (vals.length === 0 || !vals.every((v) => freshNodes(v, nodes))) continue;
      info.syms.add(s);
      // Element and member reads, calls and operators over it take the
      // dynamic arm (dyn-arm-rooted.ts armRooted): the value is asked at run time.
      L.dynArmSyms.add(s);
      for (const x of nodes) info.lits.add(x);
      widened.add(s);
      for (const fn of returnsOf.get(s) ?? []) info.rets.add(fn);
      changed = true;
    }
  }
}

/** Lowerer.typeOf's ES5 answer: `any` for a dynamic binding's references
 * (its declaration name included), a dynamic literal, a reference to an
 * ES5 constructor, and any value of an ES5 constructor's instance type. */
export function es5TypeOf(L: Lowerer, info: Es5Info, node: ts.Node): ts.Type | null {
  if (ts.isIdentifier(node)) {
    // the class declaration's own name is the dynamic class value
    const p0 = node.parent;
    if (p0 !== undefined && (ts.isClassDeclaration(p0) || ts.isClassExpression(p0)) && p0.name === node) {
      const s0 = L.checker.getSymbolAtLocation(node);
      if (s0 !== undefined && info.ctors.has(s0)) return L.checker.getAnyType();
    }
    const p = node.parent;
    if (p !== undefined && ts.isPropertyAccessExpression(p) && p.name === node) return null;
    if (p !== undefined && (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name === node) return null;
    const s = p !== undefined && ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p) : L.checker.getSymbolAtLocation(node);
    if (s !== undefined && (info.syms.has(s) || info.ctors.has(s))) {
      // The function declaration's own name keeps its function type.
      if (p !== undefined && ts.isFunctionDeclaration(p) && p.name === node) return null;
      return L.checker.getAnyType();
    }
  }
  if (info.lits.has(node)) return L.checker.getAnyType();
  // GH #204: the call of a function returning a widened array binding is
  // that dynamic array, and so is a member or element read, or a method
  // call, rooted at it (`h(true)[2]`).
  if (info.rets.size > 0 && ts.isExpression(node)) {
    let x: ts.Expression = node;
    for (;;) {
      x = strip(x);
      if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = x.expression;
      else if (ts.isCallExpression(x) && !retsCall(L, info, x) && (ts.isPropertyAccessExpression(strip(x.expression)) || ts.isElementAccessExpression(strip(x.expression)))) x = strip(x.expression);
      else break;
    }
    if (ts.isCallExpression(x) && retsCall(L, info, x)) return L.checker.getAnyType();
  }
  // In a program the object model reaches, a JavaScript value of the
  // empty object-literal type (`{}` built and filled dynamically, or the
  // result of Object.defineProperties({}, ...)) is a dynamic object.
  if (ts.isExpression(node) && isJsSourceFileName(node.getSourceFile().fileName)) {
    const t = L.checker.getTypeAtLocation(node);
    const ts0 = t.getSymbol();
    if ((t.flags & ts.TypeFlags.Object) !== 0 && ts0 !== undefined && (ts0.flags & ts.SymbolFlags.ObjectLiteral) !== 0 &&
        L.checker.getPropertiesOfType(t).length === 0 && L.checker.getCallSignatures(t).length === 0 && L.checker.getConstructSignatures(t).length === 0) {
      return L.checker.getAnyType();
    }
  }
  if (info.ctors.size > 0 && (ts.isExpression(node) || node.kind === ts.SyntaxKind.ThisKeyword)) {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getSymbol();
    // An ES5 constructor's instance type, and the function's own type
    // wherever a value of it flows (a factory returning it).
    if (sym !== undefined && info.ctors.has(sym)) return L.checker.getAnyType();
  }
  return null;
}

/** Is `call` a call of a function returning a widened array binding (by
 * its name, a function declaration or a `var f = function` binding)? */
export function retsCall(L: Lowerer, info: Es5Info, call: ts.CallExpression): boolean {
  const callee = strip(call.expression);
  if (!ts.isIdentifier(callee)) return false;
  const fs = L.checker.getSymbolAtLocation(callee);
  if (fs === undefined) return false;
  return L.checker.declarationsOf(fs).some((d) => info.rets.has(d) ||
    (ts.isVariableDeclaration(d) && d.initializer !== undefined && info.rets.has(strip(d.initializer))));
}

/* ── builtins as dynamic values: Error, Object, globalThis ─────────── */

/** Error's own statics, readable through the dynamic Error value. */
const ERROR_STATICS = new Set(["captureStackTrace", "stackTraceLimit", "prepareStackTrace", "isError", "prototype"]);
const BOX_BUILTINS = new Set(["Error", "Object", "globalThis"]);
/** Node v24.18.1's global object's own property names, measured on the
 * reference host (`Object.getOwnPropertyNames(globalThis)`): what `in`
 * answers through the globalThis value (units U3 + U4). */
const NODE24_GLOBALS: readonly string[] = [
  "Object", "Function", "Array", "Number", "parseFloat", "parseInt", "Infinity", "NaN",
  "undefined", "Boolean", "String", "Symbol", "Date", "Promise", "RegExp", "Error",
  "AggregateError", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError",
  "URIError", "globalThis", "JSON", "Math", "Intl", "ArrayBuffer", "Atomics", "Uint8Array",
  "Int8Array", "Uint16Array", "Int16Array", "Uint32Array", "Int32Array", "BigUint64Array",
  "BigInt64Array", "Uint8ClampedArray", "Float32Array", "Float64Array", "DataView", "Map",
  "BigInt", "Set", "Iterator", "WeakMap", "WeakSet", "Proxy", "Reflect", "FinalizationRegistry",
  "WeakRef", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape",
  "unescape", "eval", "isFinite", "isNaN", "console", "process", "global", "Buffer",
  "clearImmediate", "setImmediate", "URL", "URLSearchParams", "DOMException", "AbortController",
  "AbortSignal", "Event", "EventTarget", "CustomEvent", "TextEncoder", "TextDecoder",
  "TransformStream", "TransformStreamDefaultController", "WritableStream",
  "WritableStreamDefaultController", "WritableStreamDefaultWriter", "ReadableStream",
  "ReadableStreamDefaultReader", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest",
  "ReadableByteStreamController", "ReadableStreamDefaultController", "ByteLengthQueuingStrategy",
  "CountQueuingStrategy", "TextEncoderStream", "TextDecoderStream", "CompressionStream",
  "DecompressionStream", "clearInterval", "clearTimeout", "setInterval", "setTimeout",
  "queueMicrotask", "structuredClone", "atob", "btoa", "BroadcastChannel", "MessageChannel",
  "MessagePort", "Blob", "File", "Performance", "PerformanceEntry", "PerformanceMark",
  "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList",
  "PerformanceResourceTiming", "performance", "URLPattern", "fetch", "FormData", "Headers",
  "Request", "Response", "MessageEvent", "CloseEvent", "WebSocket", "crypto", "Crypto",
  "CryptoKey", "SubtleCrypto", "SuppressedError", "DisposableStack", "AsyncDisposableStack",
  "Float16Array", "SharedArrayBuffer", "WebAssembly", "Navigator", "navigator",
];

/** Is `name` one of Node's own global-object properties (NODE24_GLOBALS)? */
export function isNodeGlobalName(name: string): boolean {
  return NODE24_GLOBALS.includes(name);
}

/** Is this identifier a standard-library `Error` / `Object` /
 * `globalThis` in a position that takes the value itself (not a call,
 * `new`, `instanceof`, `typeof`, a heritage clause or a static member the
 * existing lowering serves)? */
export function builtinBoxPosition(L: Lowerer, id: ts.Identifier): string | null {
  if (!omActive(L)) return null;
  // Node's `global` is the same object as globalThis, and so is a local
  // alias of it (`const g = globalThis`, surfaces/provenance.ts
  // stdlibGlobalAliasDecl): the same box.
  const name = id.text === "Error" || id.text === "Object" || id.text === "globalThis"
    ? id.text
    : stdlibGlobalNameOf(L, id) === "globalThis" ? "globalThis" : null;
  if (name === null || !BOX_BUILTINS.has(name)) return null;
  if (!L.isStdlibGlobal(id, name)) return null;
  let child: ts.Node = id;
  let p = id.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined) return null;
  if (ts.isPropertyAccessExpression(p) && p.expression === child) {
    const m = p.name.text;
    if (name === "Error") {
      // `Error.captureStackTrace(this, …)` over a statically typed class
      // instance keeps its own lowering (commander's error constructors:
      // lowerErrorCaptureStackTrace, or its refusal) — the dynamic value's
      // capture applies to dynamic objects only (S132 U3+U4 amendment (g4)).
      const call = p.parent;
      if (m === "captureStackTrace" && call !== undefined && ts.isCallExpression(call) && call.expression === p && call.arguments.length >= 1 &&
        !ts.isSpreadElement(call.arguments[0]!) && L.mapTypeOf(L.typeOf(call.arguments[0]!))?.kind === "object") return null;
      return ERROR_STATICS.has(m) ? name : null;
    }
    if (name === "globalThis") {
      // a member the standard library declares keeps its own lowering
      // (the object's own aliases aside: `globalThis.global` must be the
      // box itself, so it reads through the box and stops by name)
      if (m === "global" || m === "globalThis") return name;
      const t = L.checker.getTypeAtLocation(id);
      return L.checker.getPropertyOfType(t, m) === undefined ? name : null;
    }
    return null;
  }
  if (ts.isElementAccessExpression(p) && p.expression === child) {
    // GH #238 (review): `Error["prototype"]` is `Error.prototype`.
    if (name === "Error") return ts.isStringLiteralLike(p.argumentExpression) && p.argumentExpression.text === "prototype" ? name : null;
    return name === "globalThis" ? name : null;
  }
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === child) return null;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === child) return null;
  if (ts.isTypeOfExpression(p) || ts.isExpressionWithTypeArguments(p) || ts.isHeritageClause(p) || ts.isDecorator(p)) return null;
  if (ts.isShorthandPropertyAssignment(p) || ts.isExportSpecifier(p) || ts.isImportSpecifier(p)) return null;
  // `const { crypto } = globalThis`: destructuring a builtin keeps its own
  // member-token lowering (the standard globals read through it)
  if (ts.isVariableDeclaration(p) && p.initializer === child && !ts.isIdentifier(p.name)) return null;
  return name;
}

/** Is `e` the globalThis box (`globalThis`, `global`) in a position that
 * takes the value? */
export function isGlobalBox(L: Lowerer, e: ts.Expression): boolean {
  const x = strip(e);
  return ts.isIdentifier(x) && builtinBoxPosition(L, x) === "globalThis";
}

/** The builtin as its dynamic value. */
export function lowerBuiltinBox(L: Lowerer, id: ts.Identifier): IrExpr | null {
  const name = builtinBoxPosition(L, id);
  if (name === null) return null;
  return builtinBoxValue(L, id, name);
}

/** The right side of `v instanceof Error` on the dynamic path: the Error
 * value (om/construct.ts instanceOf answers isError for it). */
export function builtinBoxOperand(L: Lowerer, right: ts.Expression): IrExpr | null {
  const r = strip(right);
  if (!omActive(L) || !ts.isIdentifier(r) || r.text !== "Error" || !L.isStdlibGlobal(r, "Error")) return null;
  return builtinBoxValue(L, r, "Error");
}

function builtinBoxValue(L: Lowerer, id: ts.Identifier, name: string): IrExpr {
  const loc = locOf(id);
  // globalThis: Node's own global object's names (NODE24_GLOBALS, measured;
  // not the type declarations, which name globals Node does not have —
  // localStorage, CommonJS's module-scope names — and miss some it does —
  // navigator, WebSocket): each is a hidden accessor that stops by name
  // when read through the value.
  const globals = name === "globalThis" ? NODE24_GLOBALS.join("\n") : "";
  return lib("om.builtinValue", [{ kind: "strLit", value: name, type: STRING, loc } as IrExpr, { kind: "strLit", value: globals, type: STRING, loc } as IrExpr], loc);
}

/** The global object as its dynamic value, at no source spelling (the
 * ambient-global reads of ambient-globals.ts). */
export function globalObjectValue(loc: SrcLoc): IrExpr {
  return lib("om.builtinValue", [{ kind: "strLit", value: "globalThis", type: STRING, loc } as IrExpr, { kind: "strLit", value: NODE24_GLOBALS.join("\n"), type: STRING, loc } as IrExpr], loc);
}

/** `Error.captureStackTrace(o)` and the other statics the dynamic value
 * serves, called: a method call on the value. */
export function lowerBuiltinBoxCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return null;
  const box = lowerBuiltinBox(L, callee.expression);
  if (box === null) return null;
  if (call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  // the member read off the value, then called (these statics ignore
  // their receiver)
  const fn: IrExpr = { kind: "jsOp", op: "getProp", name: callee.name.text, args: [box], type: JSVAL, loc } as IrExpr;
  return { kind: "jsOp", op: "callFn", args: [fn, ...call.arguments.map((a) => js(L, a))], type: JSVAL, loc, spelling: callee.getText() } as IrExpr;
}

/** `class X extends <dynamic> {}` (no members) in a JavaScript function
 * or module: the class is a dynamic value (om/dyn-class.ts dynClass). */
export function isDynClassDecl(L: Lowerer, node: ts.ClassLikeDeclaration): boolean {
  if (!omActive(L) || !isJsSourceFileName(node.getSourceFile().fileName)) return false;
  if (node.members.length > 0) return false;
  // A module-scope class DECLARATION keeps the class machinery's own
  // refusal (its binding is a module global the dynamic class value does
  // not yet initialize in order with ES5 prototype writes).
  if (ts.isClassDeclaration(node) && node.parent !== undefined && ts.isSourceFile(node.parent)) return false;
  const clauses = node.heritageClauses ?? [];
  if (clauses.length !== 1 || clauses[0]!.token !== ts.SyntaxKind.ExtendsKeyword || clauses[0]!.types.length !== 1) return false;
  const base = clauses[0]!.types[0]!.expression;
  // a base the class machinery resolves (a program class, a builtin error
  // class named directly) keeps it
  const sym = ts.isIdentifier(base) ? L.checker.getSymbolAtLocation(base) : undefined;
  const decl = sym !== undefined ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl !== undefined && (ts.isClassDeclaration(decl) || ts.isClassExpression(decl))) return false;
  // a PROPERTY-ASSIGNED class base (`exports.O = class extends exports.I {}`)
  // keeps the class machinery too: it pins a single assignment, fences a
  // base assigned below the class (Node's TypeError) and a reassigned one
  // by name, where the dynamic read would refuse the class value crossing
  if (ts.isPropertyAccessExpression(base) && ts.isIdentifier(base.name)) {
    const ms = L.checker.getSymbolAtLocation(base.name);
    const rs = ms !== undefined && (ms.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(ms) : ms;
    const classValued = (d: ts.Node): boolean => {
      if (ts.isClassDeclaration(d) || ts.isClassExpression(d)) return true;
      if (!ts.isBinaryExpression(d) || d.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
      const r = strip(d.right);
      return ts.isClassExpression(r);
    };
    if (rs !== undefined && L.checker.declarationsOf(rs).some(classValued)) return false;
  }
  if (ts.isIdentifier(base) && (L.isStdlibGlobal(base, "Error") || L.isStdlibGlobal(base, "TypeError") || L.isStdlibGlobal(base, "RangeError"))) return false;
  return true;
}

export function lowerDynClass(L: Lowerer, node: ts.ClassLikeDeclaration): IrExpr {
  const base = node.heritageClauses![0]!.types[0]!.expression;
  const loc = locOf(node);
  const name = node.name?.text ?? namedEvaluationName(node);
  return lib("om.dynClass", [js(L, base), { kind: "strLit", value: name, type: STRING, loc } as IrExpr], loc);
}

/** The name an anonymous class expression takes from where it is bound
 * (ECMAScript NamedEvaluation): `const D = class …`, `D = class …`,
 * `{ D: class … }`, a default `(D = class …)`; "" elsewhere. */
function namedEvaluationName(node: ts.Node): string {
  let child: ts.Node = node;
  let p = node.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined) return "";
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.initializer === child) {
    const nm = p.name as ts.Node | undefined;
    return nm !== undefined && ts.isIdentifier(nm) ? nm.text : "";
  }
  if (ts.isBinaryExpression(p) && p.right === child && ts.isIdentifier(p.left) &&
      (p.operatorToken.kind === ts.SyntaxKind.EqualsToken || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
       p.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken || p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken)) return p.left.text;
  if (ts.isPropertyAssignment(p) && p.initializer === child) {
    const nm = p.name as ts.Node;
    if (ts.isIdentifier(nm) || ts.isStringLiteral(nm) || ts.isNumericLiteral(nm) || ts.isPrivateIdentifier(nm)) return (nm as unknown as { text: string }).text;
  }
  if (ts.isShorthandPropertyAssignment(p) && p.objectAssignmentInitializer === child) return (p.name as unknown as { text: string }).text;
  return "";
}
