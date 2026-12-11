/* `new` expressions (lowerNew). The dispatcher keeps each construction
 * form's guard in order; the lowerings live in siblings: new-indirect.ts
 * (through a namespace or module member, or through a class value),
 * new-builtins.ts (errors, emitters, streams and the stdlib value classes),
 * new-collections.ts (Object, Array, Map and the Set family) and
 * new-stdlib.ts (AsyncLocalStorage, Promise, X509Certificate and the
 * stdlib-constructor fence); new-callee.ts names the callee shapes. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { own } from "../own.js";
import { isIntlDtfNew, lowerIntlDtfNew } from "../lower-intl-dtf.js";
import { IrExpr, JSVAL } from "../../../ir/nodes.js";
import { v8CallSpelling } from "../calls/v8-spelling.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { requiresDynamicPackageDiag } from "../../../diagnostics/registry/dynamic.js";
import { lowerHttpAgentNew, lowerHttpServerNew } from "../server/http-server.js";
import { fenceEarlyAliasUse } from "../namespaces/order-fences.js";
import { propertyAssignedClassInfoOf } from "./class-expressions.js";
import { lowerProgramClassNew } from "./construct.js";
import { isNewOfIdentifier, isNewThroughMember } from "./new-callee.js";
import { lowerBuiltinNew } from "./new-builtins.js";
import { lowerArrayOrMapNew, lowerSetFamilyNew } from "./new-collections.js";
import { lowerClassValueNew, lowerNewThroughMember } from "./new-indirect.js";
import { lowerAlsOrPromiseNew, lowerStdlibCtorFence, lowerX509CertificateNew } from "./new-stdlib.js";

export function lowerNew(L: Lowerer, expr: ts.NewExpression): IrExpr {
    const loc = locOf(expr);
    // `new X(...)` where X is a package-declared class, in a static build:
    // the per-package requires-dynamic diagnostic (the constructor runs in
    // the embedded engine). Under --dynamic, X is jsval-typed and lowers
    // to the construct op below.
    if (!L.engine) {
      const pkg = ts.isIdentifier(expr.expression)
        ? L.npmPackageOfSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
        : null;
      if (pkg) {
        L.pushDiag(requiresDynamicPackageDiag(pkg, loc));
        throw new PoisonError();
      }
    }
    // Island construction: a jsval-typed callee (a package-declared class,
    // or any 'any'-typed constructor value) runs JS_CallConstructor —
    // `new Command()` is the npm entry point. Arguments marshal in; the
    // instance stays an island handle. (One world in a JavaScript source
    // without the engine — U1b: the callee is the checked-dynamic value,
    // so construction takes the JS lane's own paths below, as on main —
    // a CJS export member's class value, the named fence otherwise.)
    // (A builtin error class keeps its own construction below, though the
    // object model types it as a dynamic value: units U3 + U4.)
    const builtinErrorCallee = ts.isIdentifier(expr.expression) && L.builtinErrorInfoOf(L.resolveValueSymbol(expr.expression)) !== null;
    if (!builtinErrorCallee && L.isIslandExpr(expr.expression) && !(L.sharedDynamic && !L.engine && isJsSourceFile(expr.getSourceFile()))) {
      const callee = L.lowerExpr(expr.expression);
      const args = (expr.arguments ?? []).map((a) => L.jsvalIn(L.lowerExpr(a), a));
      // "<x> is not a constructor" names the callee as V8 does.
      const spelling = v8CallSpelling(expr.expression);
      return { kind: "jsOp", op: "construct", args: [callee, ...args], type: JSVAL, loc, ...(spelling !== undefined ? { spelling } : {}) };
    }
    // `new events.EventEmitter()` — the namespace-member (and CJS
    // `require('events').EventEmitter`) construction form: the property's
    // symbol resolves to the same ambient class as the named import.
    if (isNewThroughMember(expr)) {
      const viaMember = lowerNewThroughMember(L, expr, loc);
      if (viaMember !== undefined) return viaMember;
    }
    // `new http.Server([options][, handler])` — the constructor spelling
    // of http.createServer (Node's Server class IS the factory's
    // product); routed to server/http-server.ts ahead of the stdlib-ctor fences.
    {
      const httpServer = lowerHttpServerNew(L, expr);
      if (httpServer) return httpServer;
    }
    // `new http.Agent(opts?)` / `new https.Agent(opts?)` — the Agent
    // handle (server/http-server.ts): getName/destroy/counters through the dyn
    // handle ops, requests thread it via the agent option.
    {
      const agent = lowerHttpAgentNew(L, expr);
      if (agent) return agent;
    }
    // new Intl.DateTimeFormat(...) — the built-in form (lower-intl-dtf.ts)
    if (isIntlDtfNew(L, expr)) return lowerIntlDtfNew(L, expr);
    if (isNewOfIdentifier(expr)) {
      // `import C = N.C; new C()` — the alias's own source-order guards
      // (a no-op for every non-import= binding).
      fenceEarlyAliasUse(L, expr.expression, expr);
      const symbol = L.resolveValueSymbol(expr.expression);
      // Errors, emitters, streams and the stdlib value classes (RegExp, URL,
      // Date, StringDecoder, WeakRef, the text codecs, typed arrays):
      // new-builtins.ts.
      const builtin = lowerBuiltinNew(L, expr, symbol, loc);
      if (builtin !== undefined) return builtin;
      const info =
        (symbol ? L.classBySymbol.get(symbol) : undefined) ??
        // `const C = require('./x'); new C()` over `module.exports =
        // class {…}`: the binding aliases the expression's own symbol —
        // the declaration story, collected on demand.
        propertyAssignedClassInfoOf(L, symbol) ??
        undefined;
      // A rebindable decorated name constructs through its VALUE (the
      // classval-typed path below — newValue through the decoration
      // result's construct thunk), never the declaration directly.
      if (info && info.classDecorators?.valueGlobalId === undefined) {
        return lowerProgramClassNew(L, expr, info, loc);
      }
      // `new Object()`, `new Array(...)`, `new Map(...)` (new-collections.ts).
      const arrayOrMap = lowerArrayOrMapNew(L, expr, symbol, loc);
      if (arrayOrMap !== undefined) return arrayOrMap;
      // `new WeakMap()`, `new WeakSet(...)`, `new Set(...)` (new-collections.ts).
      const setFamily = lowerSetFamilyNew(L, expr, symbol, loc);
      if (setFamily !== undefined) return setFamily;
      // `new AsyncLocalStorage()`, `new Promise(executor)` (new-stdlib.ts).
      const asyncNew = lowerAlsOrPromiseNew(L, expr, symbol, loc);
      if (asyncNew !== undefined) return asyncNew;
      // Any other stdlib constructor: the lib fence's constructor
      // chokepoint (new-stdlib.ts).
      const fenced = lowerStdlibCtorFence(L, expr, symbol, loc);
      if (fenced !== undefined) return fenced;
    }
    // `new crypto.X509Certificate(data)` (new-stdlib.ts).
    {
      const x509 = lowerX509CertificateNew(L, expr, loc);
      if (x509 !== undefined) return x509;
    }
    // `new X(...)` through a class value (new-indirect.ts).
    {
      const viaClassValue = lowerClassValueNew(L, expr, loc);
      if (viaClassValue !== undefined) return viaClassValue;
    }
    // Declared-but-unlowered stdlib classes (fallback surface: the
    // http/https Agent): the fence points at the lowered shapes instead
    // of the generic construction rejection.
    {
      const STDLIB_CTOR_HINTS: Record<string, string | undefined> = {
        Agent:
          "constructing an http Agent through an indirect class binding (spell the construction on the module binding — new http.Agent(...)/new https.Agent(...) or the named Agent import — which lowers to the Agent handle)",
      };
      const ctorName = ts.isIdentifier(expr.expression)
        ? expr.expression
        : ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name)
          ? expr.expression.name
          : null;
      if (ctorName !== null) {
        const raw = L.checker.getSymbolAtLocation(ctorName);
        const sym = raw && raw.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(raw) : raw;
        const hint = sym && L.isStdlibSymbol(sym) ? own(STDLIB_CTOR_HINTS, sym.name) : undefined;
        if (hint !== undefined) {
          L.unsupported("SC1090", expr, hint);
        }
      }
    }
    L.unsupported("SC1090", expr, "constructing values other than classes declared in the program");
  }
