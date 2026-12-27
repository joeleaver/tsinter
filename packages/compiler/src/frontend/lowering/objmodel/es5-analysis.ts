/* Unit U4: the ES5 analysis of JavaScript sources (collectEs5, decided
 * once per lowering): ES5 constructors, the bindings and object
 * literals that reach the object model, and the TypeScript functions
 * that are dynamic constructors. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { isJsSourceFileName } from "../../shared.js";
import { declaredDynamicSymbol } from "../../types/provenance.js";
import { objectStaticMember } from "../../types/static-alias.js";
import { isDynClassDecl } from "./dyn-class.js";
import { omActive, strip } from "./shared.js";
import { collectWidenedArrays } from "./widened-arrays.js";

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
export function walk(root: ts.Node, visit: (n: ts.Node) => boolean): void {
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
  const isObject = (e: ts.Expression): boolean => ts.isIdentifier(e) && e.text === "Object";
  for (const sf of jsFiles) {
    walk(sf, (n) => {
      const m = ts.isCallExpression(n) ? objectStaticMember(L.staticAliases, n, isObject) : null;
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
      } else if (ts.isCallExpression(n) && m !== null && OM_TARGET_MEMBERS.has(m)) {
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
