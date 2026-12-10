/* `new` expressions (lowerNew). */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { nodeThrowExpr, PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { own } from "../own.js";
import { withEsFnName } from "../fn-names.js";
import { isIntlDtfNew, lowerIntlDtfNew } from "../lower-intl-dtf.js";
import { lowerWeakRefNew } from "../lower-weakref.js";
import { BOOL, DYN, F64, bytesOf, IrExpr, IrStmt, IrType, JSVAL, RUNTIME_EMITTER_CLASS, STRING, URL_T, VOID, arrayOf, isSupportedMapKey, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { v8CallSpelling } from "../calls/v8-spelling.js";
import { isCjsJsFile, isJsSourceFile, isModuleExportsAccess, locOf } from "../../program.js";
import { bufEncoding } from "../containers/buffer-instance.js";
import { lowerMapSeedArrayNew } from "../containers/map-seed.js";
import { pureReemittable } from "../exprs/operands.js";
import { undefinedAsAbsent } from "../exprs/undef-values.js";
import { lowerSetFromIterable } from "../stdlib-members/iterables.js";
import { lowerTypedNewArray } from "../typed-new-array.js";
import { dynArrayTarget, lowerDynArrayNew } from "../dyn-array-make.js";
import { lowerSearchParamsNew, lowerUrlBaseArgs } from "../builtins/url.js";
import { fencedValue } from "../class-views.js";
import { requiresDynamicPackageDiag } from "../../../diagnostics/registry/dynamic.js";
import { lowerStreamNew } from "../stream/construct.js";
import { lowerHttpAgentNew, lowerHttpServerNew } from "../server/http-server.js";
import { ambientNsRootOf, ambientUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse, fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { builtinStreamInfoOf } from "./builtin-bases.js";
import { propertyAssignedClassInfoOf } from "./class-expressions.js";
import type { ClassInfo } from "./class-info.js";
import { lowerProgramClassNew, weakSetSeedHelper } from "./construct.js";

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
    if (ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name)) {
      const memberSym = L.checker.getSymbolAtLocation(expr.expression.name);
      const resolved =
        memberSym && memberSym.flags & ts.SymbolFlags.Alias
          ? L.checker.getAliasedSymbol(memberSym)
          : memberSym;
      const emitterInfo = L.builtinEmitterInfoOf(resolved);
      if (emitterInfo) {
        if ((expr.arguments ?? []).length > 0) {
          L.unsupported("SC1090", expr.arguments![0]!, "EventEmitter constructor options ('captureRejections')");
        }
        return {
          kind: "libCall",
          fn: "emitter.new",
          args: [],
          type: { kind: "object", className: RUNTIME_EMITTER_CLASS },
          loc,
        };
      }
      // `new stream.Readable({...})` — the namespace-member (and CJS
      // `require('stream').Readable`) construction form.
      const streamInfoNs = builtinStreamInfoOf(L, resolved);
      if (streamInfoNs) return lowerStreamNew(L, expr, streamInfoNs);
      // `new N.C(...)` / `new a.Point(...)` — construction through a
      // USER namespace qualifier (import= alias chains included): the
      // member resolves to the registered program class, guarded by the
      // namespace source-order fences (namespaces/order-fences.ts).
      if (!expr.expression.questionDotToken && nsMemberIdentOf(L, expr.expression)) {
        if (memberSym) fenceEarlyNsMemberRef(L, expr.expression, memberSym);
        // resolveValueSymbol (not the bare alias chase): the reference
        // must flush deferred collection diagnostics like any other.
        const classSym = L.resolveValueSymbol(expr.expression.name);
        const info = classSym ? L.classBySymbol.get(classSym) : undefined;
        // Qualified spellings of a rebindable decorated class (an import=
        // alias chain landing on it) cannot construct the declaration
        // directly — the decoration result decides. The bare-name path
        // routes through the class VALUE; the qualified one fences.
        if (info?.classDecorators?.valueGlobalId !== undefined) {
          L.unsupported(
            "SC1090",
            expr,
            "constructing a decorated class through a qualified name (a replacing decorator rebinds the class name — construct through the bare name)",
          );
        }
        if (info) return lowerProgramClassNew(L, expr, info, loc);
        L.unsupported(
          "SC1090",
          expr,
          `constructing '${expr.expression.name.text}' (a namespace member with no class lowering)`,
        );
      }
      // `new B.C()` where B is an AMBIENT namespace (fundule merges
      // included): Node evaluates the callee first and throws
      // ReferenceError before any argument runs — undefRead reproduces it
      // exactly.
      if (!expr.expression.questionDotToken) {
        const ambientRoot = ambientNsRootOf(L, expr.expression.expression);
        if (ambientRoot !== null) {
          const t = ambientUndefReadType(L, expr);
          if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
        }
      }
      // Construction through a CJS export member tsgo types `any`
      // (expando members — `new module.exports.Sub()` / `new
      // exports.Sub()` in-file, `new C.Sub()` through the require
      // binding): the member IS its pre-registered export global —
      // construction dispatches through the class VALUE, the classval
      // path's newValue with the global as the callee. Resolution is the
      // member-export symbol's; the class collects on demand (a body
      // lowering ahead of the assignment statement).
      if (
        !expr.expression.questionDotToken &&
        ((isCjsJsFile(expr.getSourceFile()) &&
          (isModuleExportsAccess(expr.expression.expression) ||
            (ts.isIdentifier(expr.expression.expression) &&
              expr.expression.expression.text === "exports" &&
              !L.peekLocal(expr.expression.expression) &&
              !L.globalOf(expr.expression.expression)))) ||
          L.cjsLocalModuleBindingOf(expr.expression.expression))
      ) {
        // Candidate symbols for the export global: the member symbol as
        // spelled, its alias-chased resolution (resolveValueSymbol carries
        // the dep-module fallback tsgo needs at member-use sites), and the
        // in-file module-export symbol.
        const candidates = [
          memberSym,
          resolved,
          L.resolveValueSymbol(expr.expression.name) ?? undefined,
          L.cjsModuleExportSymbol(expr.getSourceFile(), expr.expression.name.text),
        ];
        const exportSym = candidates.find((s) => s !== undefined);
        const g = candidates
          .map((s) => (s ? L.globalsBySymbol.get(s) : undefined))
          .find((x) => x !== undefined);
        if (g && g.type.kind === "classval") {
          const info =
            L.classes.get(g.type.className) ??
            propertyAssignedClassInfoOf(L, exportSym) ??
            L.classes.get(g.type.className);
          if (info && !info.generic) {
            L.noteEdge(`%${info.def.name}.constructor`);
            const below = (c: ClassInfo): void => {
              for (const s of c.subclasses) {
                L.noteEdge(`%${s.def.name}.constructor`);
                below(s);
              }
            };
            below(info);
            const callee: IrExpr = { kind: "varRef", localId: g.id, type: g.type, loc };
            const args = L.completeArgs(expr.arguments ?? [], info.ctorParams, loc, expr);
            return {
              kind: "newValue",
              callee,
              args,
              type: { kind: "object", className: info.def.name },
              loc,
            };
          }
        }
      }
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
    if (ts.isIdentifier(expr.expression)) {
      // `import C = N.C; new C()` — the alias's own source-order guards
      // (a no-op for every non-import= binding).
      fenceEarlyAliasUse(L, expr.expression, expr);
      const symbol = L.resolveValueSymbol(expr.expression);
      // `new Error(msg?)` (and TypeError/RangeError/SyntaxError): the
      // runtime-provided classes construct through one libCall — the result
      // TYPE names which builtin, and the message completes to "" exactly
      // like Node's message property default.
      const errInfo = L.builtinErrorInfoOf(symbol);
      // `new DOMException(message?, nameOrOptions?)`: both arguments cross
      // as dyn values (absent → the dyn undefined), and the runtime owns
      // WebIDL's resolution — ToString of the message ("" for undefined),
      // name from a string / an options object's `name` member (with the
      // `cause` own-property record) / "Error" for absent, and the legacy
      // numeric code from the name table.
      if (errInfo && errInfo.def.name === "%DOMException") {
        const args = expr.arguments ?? [];
        if (args.length > 2) {
          L.noLowering(`new DOMException with ${args.length} arguments`, expr);
        }
        const toDynArg = (a: ts.Expression | undefined): IrExpr => {
          if (!a) return dynUndefinedExpr(loc);
          const v = L.lowerExpr(a);
          if (v.type.kind === "dyn") return v;
          if (v.kind === "unitLit" || (v.type.kind !== "jsval" && L.dynConvertible(v.type))) {
            return { kind: "dynFrom", value: v, type: DYN, loc };
          }
          L.noLowering(
            `new DOMException with a '${L.fmt(v.type)}' argument`,
            a,
            "message strings and string/options-object names lower (Node ToStrings other values — convert explicitly)",
          );
        };
        const msgArg = toDynArg(args[0]);
        const nameArg = toDynArg(args[1]);
        return {
          kind: "libCall",
          fn: "error.newDom",
          args: [msgArg, nameArg],
          type: { kind: "object", className: "%DOMException" },
          loc,
        };
      }
      if (errInfo) {
        const msg = L.errorMessageArg(expr.arguments ?? [], loc, expr);
        return {
          kind: "libCall",
          fn: "error.new",
          args: [msg],
          type: { kind: "object", className: errInfo.def.name },
          loc,
        };
      }
      // `new EventEmitter()`: the runtime-provided emitter constructs
      // through one libCall. Zero arguments — the options bag
      // (@types/node's captureRejections) has no lowering.
      const emitterInfo = L.builtinEmitterInfoOf(symbol);
      if (emitterInfo) {
        if ((expr.arguments ?? []).length > 0) {
          L.unsupported("SC1090", expr.arguments![0]!, "EventEmitter constructor options ('captureRejections')");
        }
        return {
          kind: "libCall",
          fn: "emitter.new",
          args: [],
          type: { kind: "object", className: RUNTIME_EMITTER_CLASS },
          loc,
        };
      }
      // `new Readable({...})` and the other stream classes: the options
      // object parses structurally in the stream spoke.
      const streamInfo = builtinStreamInfoOf(L, symbol);
      if (streamInfo) return lowerStreamNew(L, expr, streamInfo);
      // `new URL(input)`: the WHATWG URL class (stdlib/@types provenance —
      // a user's own `class URL` resolves through classBySymbol below).
      // An input string and an optional base (lowerUrlBaseArgs routes the
      // base); invalid input or base throws a catchable TypeError
      // ("Invalid URL"), like Node.
      // `new RegExp(pattern, flags?)`: runtime construction over the same
      // libregexp engine the literals ride. The pattern compiles EAGERLY,
      // so bad input throws Node's catchable SyntaxError at construction.
      // String arguments only (Node also accepts a RegExp to copy — that
      // form keeps the fence).
      if (symbol && symbol.name === "RegExp" && L.isStdlibSymbol(symbol)) {
        const args = expr.arguments ?? [];
        if (args.length > 2) {
          L.noLowering(`new RegExp with ${args.length} arguments`, expr);
        }
        const strArg = (a: ts.Expression | undefined, what: string): IrExpr => {
          if (!a) return { kind: "strLit", value: "", type: STRING, loc };
          const v0 = L.lowerExpr(a);
          // A dynamic argument (paperclip's `new RegExp(value.textValidation
          // .pattern)` over a parsed record): Node's ToString of it, undefined
          // the absent argument; a RegExp to copy stops by name (S151).
          if (L.sharedDynamic && !L.engine && (v0.type.kind === "jsval" || v0.type.kind === "dyn")) {
            const dv = v0.type.kind === "dyn" ? v0 : ({ kind: "dynFromJsval", value: v0, type: DYN, loc } as IrExpr);
            const tmp = L.declareHiddenLocal("%rxArg", DYN);
            const ref = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: DYN, loc });
            return {
              kind: "seqExpr",
              stmts: [{ kind: "varDecl", localId: tmp.id, init: dv, loc }],
              result: {
                kind: "ternary",
                cond: { kind: "dynTest", test: "regex", value: ref(), type: BOOL, loc },
                then: fencedValue(L, { kind: "strLit", value: "", type: STRING, loc }, "SC2020",
                  `new RegExp copying a RegExp held in a dynamic value is not supported yet (SEMANTICS.md S151) [SC2020 at ${loc.file}:${ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1}]`, loc),
                else_: {
                  kind: "ternary",
                  cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc },
                  then: { kind: "strLit", value: "", type: STRING, loc },
                  else_: { kind: "libCall", fn: "dyn.toStringCoerce", args: [ref()], type: STRING, loc },
                  type: STRING,
                  loc,
                },
                type: STRING,
                loc,
              },
              type: STRING,
              loc,
            };
          }
          const v = v0;
          if (v.type.kind !== "string") {
            L.noLowering(
              `new RegExp with a '${L.fmt(v.type)}' ${what}`,
              a,
              "string arguments are the lowered form (a RegExp copy or ToString coercion has no lowering)",
            );
          }
          // GH #104 (SEMANTICS.md S119): a slot holding undefined is an
          // absent pattern or flags argument — `new RegExp(u)` is /(?:)/.
          return undefinedAsAbsent(L, v, { kind: "strLit", value: "", type: STRING, loc });
        };
        const pattern = strArg(args[0], "pattern");
        const flags = strArg(args[1], "flags argument");
        return { kind: "libCall", fn: "regex.new", args: [pattern, flags], type: { kind: "regex" }, loc };
      }
      if (symbol && symbol.name === "URL" && L.isStdlibSymbol(symbol)) {
        const args = expr.arguments ?? [];
        if (args.length === 0 || args.length > 2) {
          L.noLowering(
            `new URL with ${args.length} argument${args.length === 1 ? "" : "s"}`,
            expr,
            "an input string and an optional base are the supported form",
            symbol,
          );
        }
        return lowerUrlBaseArgs(
          L,
          "new URL",
          expr,
          (input) => ({ kind: "libCall", fn: "url.new", args: [input], type: URL_T, loc }),
          (input, base) => ({ kind: "libCall", fn: "url.newBase", args: [input, base], type: URL_T, loc }),
        );
      }
      // `new URLSearchParams(init?)`: the WHATWG list (stdlib provenance —
      // see lowerSearchParamsNew for the lowered init shapes).
      if (symbol && symbol.name === "URLSearchParams" && L.isStdlibSymbol(symbol)) {
        return lowerSearchParamsNew(L, expr, loc);
      }
      // `new Date(...)` NOT consumed by the composed toISOString lowering
      // (lowerDateCall claims that form before the receiver lowers): Date
      // values have no representation — point at what does compile.
      // On the WasmGC lanes a Date, FormData or Blob value is the dynamic
      // value (types.ts) and no such object is ever built: the arguments
      // evaluate as Node evaluates them, then a named stop -- paperclip's
      // live in code its workload does not reach (SEMANTICS.md S149).
      if (symbol && (symbol.name === "Date" || symbol.name === "FormData" || symbol.name === "Blob") &&
          L.sharedDynamic && (L.isStdlibSymbol(symbol) || L.nodeTypesOnlySymbol(symbol)) && !(expr.arguments ?? []).some((a) => ts.isSpreadElement(a))) {
        const what = symbol.name === "Date" ? "a Date object (new Date(...) as a value"
          : symbol.name === "FormData" ? "a FormData object (new FormData()" : "a Blob object (new Blob(...)";
        const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
        const stmts: IrStmt[] = (expr.arguments ?? []).map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
        const fenced = fencedValue(L, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, "SC1090",
          `${what}; SEMANTICS.md S149) is not supported yet [SC1090 at ${loc.file}:${line}]`, loc);
        return stmts.length === 0 ? fenced : { kind: "seqExpr", stmts, result: fenced, type: JSVAL, loc };
      }
      if (symbol && symbol.name === "Date" && L.isStdlibSymbol(symbol)) {
        L.noLowering(
          "new Date",
          expr,
          "Date values have no representation — Date.now() and the composed new Date(ms?).toISOString() form compile",
          symbol,
        );
      }
      // `new StringDecoder(encoding?)` (node:string_decoder): the decoder
      // is a two-field record — the CANONICAL encoding name (aliases fold
      // at compile time, exactly what `.encoding` answers in Node) and
      // the packed-f64 pending state starting at 0 (nothing buffered).
      // The encoding must be a literal (Node's alias set); omitted means
      // utf8, Node's default.
      if (symbol && symbol.name === "StringDecoder" && L.isStdlibSymbol(symbol)) {
        const args = expr.arguments ?? [];
        if (args.length > 1) {
          L.noLowering("new StringDecoder with 2 arguments", expr, undefined, symbol);
        }
        const encName = args.length === 1 ? bufEncoding(L, "new StringDecoder", args[0]!) : "utf8";
        const decT = L.mapTypeOf(L.typeOf(expr));
        if (decT?.kind !== "record") L.badType(expr, L.typeOf(expr));
        return {
          kind: "recordLit",
          fields: [
            { name: "%enc", value: { kind: "strLit", value: encName, type: STRING, loc } },
            { name: "%pending", value: { kind: "numLit", value: 0, type: F64, loc } },
          ],
          type: decT,
          loc,
        };
      }
      // `new TextEncoder()` / `new TextDecoder()` (default utf-8): the
      // codec is its one-field record (types.ts), the encoding name the
      // `.encoding` property answers. The composed forms
      // (`new TextEncoder().encode(s)`) never build it (lowerTextCodecCall
      // claims those before the receiver lowers).
      // new WeakRef(target) / new FinalizationRegistry(cleanup) (lower-weakref.ts)
      {
        const wr = lowerWeakRefNew(L, expr, symbol ?? undefined);
        if (wr !== null) return wr;
      }
      if (symbol && (symbol.name === "TextDecoder" || symbol.name === "TextEncoder") && L.isStdlibSymbol(symbol)) {
        const opts = L.checkTextCodecCtor(expr, symbol.name);
        const codecT = L.mapTypeOf(L.typeOf(expr));
        if (codecT?.kind !== "record") L.badType(expr, L.typeOf(expr));
        // The options bag is a literal of literals (checkTextCodecCtor):
        // nothing in it evaluates observably.
        return {
          kind: "recordLit",
          fields: [
            { name: "%enc", value: { kind: "strLit", value: "utf-8", type: STRING, loc } },
            ...(symbol.name === "TextDecoder" ? [{ name: "%opts", value: { kind: "numLit", value: opts, type: F64, loc } as IrExpr }] : []),
          ],
          type: codecT,
          loc,
        };
      }
      // `new Uint8Array(...)` / `new Uint32Array(...)` / `new
      // Float32Array(...)`: the typed-array constructors with a runtime
      // representation (stdlib provenance — see lowerBytesNew for the
      // lowered argument shapes; a user's own class with one of the names
      // resolves through classBySymbol below).
      const bytesNew = L.lowerBytesNew(expr, symbol);
      if (bytesNew) return bytesNew;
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
      // `new Map<K, V>()`: the lib Map constructor. The SEEDED forms: an
      // entries ARRAY LITERAL of PAIR LITERALS at the construction site
      // (`new Map([[k, v], ...])`) — each pair's key/value lower as
      // ordinary K/V-typed expressions and the backend set()s them in
      // order, so the tuple array never exists as a value — and a
      // `[K, V][]`-typed tuple-array VALUE (lowerMapSeedArrayNew: a
      // construct-and-set loop, pairs in array order, duplicates
      // overwrite). Other seeds — another Map, general iterables — keep
      // the fence: never silently an empty map. Unsupported key/value
      // types get their half named specifically instead of the component
      // fence (SC2009, which names Map slots at value positions elsewhere).
      // `new Array<T>()` and the ELEMENTS forms (`new Array('hi', 'bye')`,
      // any argument list that is not one lone number) ARE array literals
      // — the spec's ArrayCreate + element writes. The one-NUMBER form
      // allocates a HOLE array (reads answer undefined where the element
      // type says T) — no honest lowering exists unless the element type
      // admits undefined, so it fences by name.
      // `new Object()` — the spec's OrdinaryObjectCreate, exactly what the
      // `{}` literal builds (fresh reference identity, no own properties) —
      // lowers as the empty record. The ARGUMENT form is Object(x): it
      // returns its argument for objects and BOXES primitives — the wrapper
      // story with no lowering — so it keeps the constructor fence.
      if (
        symbol?.name === "Object" &&
        L.isStdlibSymbol(symbol) &&
        (expr.arguments ?? []).length === 0
      ) {
        return {
          kind: "recordLit",
          fields: [],
          type: { kind: "record", shapeId: L.shapes.intern([]) },
          loc,
        };
      }
      if (symbol?.name === "Array" && L.isStdlibSymbol(symbol)) {
        const args = expr.arguments ?? [];
        if (args.some(ts.isSpreadElement)) {
          L.noLowering("new Array with spread arguments", expr, "write the array literal: [...xs]");
        }
        // GH #214 H3: into a dynamic array (`any[]`, `unknown[]`, an untyped
        // JavaScript binding), every form is the spec's, holes and all.
        const dynTarget = dynArrayTarget(L, expr);
        if (dynTarget !== null) {
          const made = lowerDynArrayNew(L, expr, dynTarget);
          if (made) return made;
        }
        // Typed targets: S119's holes for a number, the elements otherwise
        // (typed-new-array.ts).
        return lowerTypedNewArray(L, expr, loc);
      }
      if (symbol?.name === "Map" && L.isStdlibSymbol(symbol)) {
        const seedArg = (expr.arguments?.length ?? 0) === 1 ? expr.arguments![0]! : null;
        const isPairLit = (el: ts.Expression): el is ts.ArrayLiteralExpression =>
          ts.isArrayLiteralExpression(el) && el.elements.length === 2 &&
          !el.elements.some(ts.isSpreadElement);
        const entriesLit =
          seedArg && ts.isArrayLiteralExpression(seedArg) && seedArg.elements.every(isPairLit)
            ? seedArg.elements.filter(isPairLit)
            : null;
        let tsType = L.typeOf(expr);
        let mapped = L.mapTypeOf(tsType);
        // JavaScript's `new Map()` has no type-argument syntax: the no-arg
        // constructor overload pins Map<any, any> whatever the JSDoc says
        // (`@type` on the declaration types the VARIABLE, not this
        // expression). The CONTEXTUAL type carries the annotation — adopt
        // it when it is a supported map. TS type arguments keep winning:
        // their expression type already maps.
        if (mapped?.kind !== "map") {
          const ctx = L.checker.getContextualType(expr);
          const ctxMapped = ctx ? L.mapTypeOf(ctx) : null;
          if (ctx && ctxMapped?.kind === "map") {
            tsType = ctx;
            mapped = ctxMapped;
          }
        }
        // JavaScript's untyped-key Map (Map<any, V>) keeps its fence, as `new
        // Set()` does below: a Map has no dynamic form in JS object literals.
        if (isJsSourceFile(expr.getSourceFile()) && mapped?.kind === "map" && (mapped.key.kind === "dyn" || mapped.key.kind === "jsval")) {
          mapped = null;
        }
        if (seedArg && !entriesLit && mapped?.kind === "map") {
          const seeded = lowerMapSeedArrayNew(L, seedArg, mapped);
          if (seeded) return seeded;
        }
        if ((expr.arguments?.length ?? 0) > 0 && !entriesLit) {
          L.noLowering(
            "new Map(entries)",
            expr,
            "supported seeds: an array literal of [key, value] pair literals, or a " +
              "[K, V][]-typed tuple-array value — construct the Map empty and set() " +
              "each entry otherwise",
          );
        }
        if (mapped?.kind === "map") {
          if (!entriesLit) return { kind: "mapNew", type: mapped, loc };
          const seed = entriesLit.map((pair) => ({
            key: L.lowerExprExpecting(pair.elements[0]!, mapped.key),
            value: L.lowerExprExpecting(pair.elements[1]!, mapped.value),
          }));
          return { kind: "mapNew", seed, type: mapped, loc };
        }
        const targs = L.checker.getTypeArguments(tsType as ts.TypeReference);
        // JAVASCRIPT `new Map()` whose arguments never resolved past
        // Map<any, any> (no annotation, no contextual type, no seed): the
        // WeakMap stance below — the VALUE lowers as an opaque dyn object
        // (identity and truthiness are real), and every reached METHOD use
        // meets its own per-site fence at runtime. The formatter's
        // config-cache shape: module init constructs the caches
        // unconditionally; the format path never touches them. TypeScript
        // keeps the compile fence.
        if (
          isJsSourceFile(expr.getSourceFile()) &&
          (expr.arguments?.length ?? 0) === 0 &&
          targs.length > 0 &&
          targs.every((t) => (t.flags & ts.TypeFlags.Any) !== 0)
        ) {
          return { kind: "dynObjLit", builtin: "Map", type: DYN, loc };
        }
        const keyIr = targs[0] ? L.mapTypeOf(targs[0]) : null;
        if (targs[0] && (!keyIr || !isSupportedMapKey(keyIr))) {
          L.unsupported(
            "SC1090",
            expr,
            `Map keys of type '${L.checker.typeToString(targs[0])}' ` +
              `(a Map key may be any value but void or a generator)`,
          );
        }
        if (targs[1]) {
          L.unsupported(
            "SC1090",
            expr,
            `Map values of type '${L.checker.typeToString(targs[1])}' ` +
              `(Map values must be number, string, boolean, records, class instances, ` +
              `arrays, promises, functions, Maps, Sets, or unions of those — not 'unknown' or 'any')`,
          );
        }
        L.badType(expr, tsType);
      }
      // `new Set<T>()`: Map's sibling. The SEEDED form lowers for any
      // T[]-typed argument — literal or variable, T already a legal
      // element type — as construct + bulk add (duplicates collapse,
      // insertion order preserved, exactly JS). Non-array seeds (another
      // Set, general iterables) keep the fence. Unsupported element types
      // are named specifically.
      // `new WeakMap()` / `new WeakSet()` in JAVASCRIPT sources: no weak
      // container exists in the value model, but harness code constructs
      // one unconditionally and touches it only on paths tests don't
      // reach — the value lowers as an opaque dyn object (identity only;
      // every reached METHOD use meets its own per-site fence → runtime
      // fence). TypeScript keeps the compile fence.
      // A TYPED `new WeakMap<K, V>()` / `new WeakSet<T>()` (object keys,
      // docs/design/object-keys.md): the map/set storage marked weak — a
      // strong table, which nothing in the language can tell apart.
      // JavaScript keeps the opaque stand-in below: an untyped weak table
      // there is a WeakMap<object, any>, and its any values have no slot.
      if ((symbol?.name === "WeakMap" || symbol?.name === "WeakSet") && L.isStdlibSymbol(symbol) && !isJsSourceFile(expr.getSourceFile())) {
        let wt = L.mapTypeOf(L.typeOf(expr));
        const wantKind = symbol.name === "WeakMap" ? "map" : "set";
        if (wt?.kind !== wantKind || wt.weak !== true) {
          const ctx = L.checker.getContextualType(expr);
          const cm = ctx ? L.mapTypeOf(ctx) : null;
          if (cm?.kind === wantKind && cm.weak === true) wt = cm;
        }
        if (wt?.kind === wantKind && wt.weak === true) {
          if ((expr.arguments?.length ?? 0) > 0) {
            L.noLowering(
              `new ${symbol.name}(entries)`,
              expr,
              `construct the ${symbol.name} empty and ${wantKind === "map" ? "set()" : "add()"} each entry`,
            );
          }
          return wt.kind === "map" ? { kind: "mapNew", type: wt, loc } : { kind: "setNew", type: wt, loc };
        }
      }
      if (
        (symbol?.name === "WeakMap" || symbol?.name === "WeakSet") &&
        L.isStdlibSymbol(symbol) &&
        isJsSourceFile(expr.getSourceFile()) &&
        (expr.arguments?.length ?? 0) === 0
      ) {
        return { kind: "dynObjLit", builtin: symbol.name as "WeakMap" | "WeakSet", type: DYN, loc };
      }
      // zod's module-load `new WeakSet([Object.prototype, Error.prototype])`
      // (v4/core/errors.js): the untyped stand-in, then add() of each
      // element in order, as Node's constructor does. A seed that is not an
      // array at run time stops by name (SEMANTICS.md S149).
      if (
        symbol?.name === "WeakSet" &&
        L.isStdlibSymbol(symbol) &&
        isJsSourceFile(expr.getSourceFile()) &&
        expr.arguments?.length === 1 &&
        !ts.isSpreadElement(expr.arguments[0]!)
      ) {
        const seedNode = expr.arguments[0]!;
        // A binding the checker types as a WeakSet the static build maps
        // (zod's: WeakSet<Object | Error>, elements the dynamic value):
        // the typed weak table, seeded element by element from the literal.
        const wt = L.mapTypeOf(L.typeOf(expr));
        if (wt?.kind === "set" && wt.weak === true && ts.isArrayLiteralExpression(seedNode) &&
            !seedNode.elements.some((e) => ts.isSpreadElement(e) || e.kind === ts.SyntaxKind.OmittedExpression)) {
          const t = L.declareHiddenLocal("%wseed", wt);
          const tRef: IrExpr = { kind: "varRef", localId: t.id, type: wt, loc };
          const stmts: IrStmt[] = [{ kind: "varDecl", localId: t.id, init: { kind: "setNew", type: wt, loc }, loc }];
          // Node evaluates the whole array literal, then adds each element
          // in order: a primitive or a registered symbol (Symbol.for) throws
          // its TypeError "Invalid value used in weak set" there. Elements
          // of a kind the weak table's element type does not hold refuse by
          // name.
          const adds: IrStmt[] = [];
          let thrown = false;
          for (const e of seedNode.elements) {
            const v = L.lowerExpr(e);
            const tmp = L.declareHiddenLocal("%wseedv", v.type);
            stmts.push({ kind: "varDecl", localId: tmp.id, init: v, loc });
            if (thrown) continue;
            const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: v.type, loc };
            const registered = ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) &&
              L.stdlibGlobalMember(e.expression, "Symbol") === "for";
            const primitive = v.type.kind === "f64" || v.type.kind === "string" || v.type.kind === "bool" || v.type.kind === "bigint" || isUnitType(v.type);
            if (registered || primitive) {
              adds.push({ kind: "exprStmt", expr: nodeThrowExpr(1, "", "Invalid value used in weak set", VOID, loc), loc });
              thrown = true;
              continue;
            }
            // An element of the table's type, or one arm of its union
            // (`[obj, arr, fn]`), coerces in; a symbol or another kind
            // refuses by name.
            const cv = v.type.kind === "symbol" ? null : L.coerceToExpected(ref, wt.elem);
            if (cv === null || !typeEquals(cv.type, wt.elem)) {
              L.noLowering(
                `new WeakSet(array) with a '${L.fmt(v.type)}' element where the set holds '${L.fmt(wt.elem)}'`,
                e,
                "construct the WeakSet empty and add() each element",
              );
            }
            adds.push({ kind: "exprStmt", expr: { kind: "setIntrinsic", method: "add", receiver: tRef, args: [cv], type: VOID, loc }, loc });
          }
          stmts.push(...adds);
          return { kind: "seqExpr", stmts, result: tRef, type: wt, loc };
        }
        const seed = L.jsvalIn(L.lowerExpr(seedNode), seedNode);
        return { kind: "call", callee: weakSetSeedHelper(L, loc), args: [seed], type: DYN, loc };
      }
      if (symbol?.name === "Set" && L.isStdlibSymbol(symbol)) {
        const tsType = L.typeOf(expr);
        let mapped = L.mapTypeOf(tsType);
        // JavaScript's untyped `new Set()` (Set<any>) keeps its fence: its
        // values reach JS object literals, where a Set has no dynamic form
        // yet (object keys unit — typed Set<unknown> in TypeScript compiles).
        if (
          isJsSourceFile(expr.getSourceFile()) &&
          mapped?.kind === "set" &&
          (mapped.elem.kind === "dyn" || mapped.elem.kind === "jsval")
        ) {
          mapped = null;
        }
        if (mapped?.kind === "set" && (expr.arguments?.length ?? 0) === 1) {
          const argNode = expr.arguments![0]!;
          // An array LITERAL seed builds element-wise (its contextual type
          // is the lib constructor's `readonly T[] | Iterable<T> | null`
          // union — unmappable, so the generic literal path can't type it);
          // an array-typed VALUE seed lowers as itself.
          if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement)) {
            const elems = argNode.elements.map((el) => L.lowerExprExpecting(el, mapped.elem));
            const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(mapped.elem), loc };
            return { kind: "setNew", seed, type: mapped, loc };
          }
          if (!ts.isSpreadElement(argNode)) {
            const argIr = L.mapTypeOf(L.typeOf(argNode));
            if (argIr?.kind === "array" && typeEquals(argIr.elem, mapped.elem)) {
              let seed = L.lowerExpr(argNode);
              // A T[]-DECLARED seed whose value is an island handle (a
              // package's exported array — the binding never held a
              // static array): the VALIDATED exit copies the engine
              // array out (strict elements, the catchable TypeError on a
              // lying handle), and the bulk add proceeds on the copy —
              // construction reads the seed once and keeps only its
              // (string/number) elements, so nothing can observe the copy
              // — it counts as fresh (SEMANTICS.md S115 (d)).
              if (seed.type.kind === "jsval" && L.boundaryExitSafe(arrayOf(mapped.elem))) {
                seed = { kind: "jsExit", value: seed, type: arrayOf(mapped.elem), fresh: true, loc: seed.loc };
              }
              if (typeEquals(seed.type, arrayOf(mapped.elem))) {
                // GH #104 (SEMANTICS.md S119): a seed slot holding
                // undefined is no seed — `new Set(u)` is empty.
                seed = undefinedAsAbsent(L, seed, { kind: "arrayLit", elems: [], type: seed.type, loc });
                return { kind: "setNew", seed, type: mapped, loc };
              }
              // Any other lowered kind falls through to the named fence
              // below — never a mistyped seed into the validator.
            }
          }
        }
        // JavaScript's identity-Set idiom: `new Set([setTimeout, atob,
        // ...])` — the element TYPE (a union of stdlib signatures) has no
        // mapping, but the element VALUES all lower to identity tokens
        // (interned strings — see the JS token stance in exprs/builtin-tokens.ts), so
        // the honest construction is a Set of those scalars.
        if (
          !mapped &&
          isJsSourceFile(expr.getSourceFile()) &&
          (expr.arguments?.length ?? 0) === 1 &&
          ts.isArrayLiteralExpression(expr.arguments![0]!) &&
          !(expr.arguments![0] as ts.ArrayLiteralExpression).elements.some(ts.isSpreadElement)
        ) {
          const lit = expr.arguments![0] as ts.ArrayLiteralExpression;
          const elems = lit.elements.map((el) => L.lowerExpr(el));
          const first = elems[0];
          if (
            first !== undefined &&
            (first.type.kind === "string" || first.type.kind === "f64") &&
            elems.every((e) => e.type.kind === first.type.kind)
          ) {
            const setT: IrType = { kind: "set", elem: first.type };
            const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(first.type), loc };
            return { kind: "setNew", seed, type: setT, loc };
          }
        }
        // Step 2B: any other iterable seed [...x] reads (stdlib-members/iterables.ts).
        if (mapped?.kind === "set" && (expr.arguments?.length ?? 0) === 1) {
          const fromIter = lowerSetFromIterable(L, expr.arguments![0]!, mapped, loc);
          if (fromIter) return fromIter;
        }
        if ((expr.arguments?.length ?? 0) > 0) {
          L.noLowering(
            "new Set(values)",
            expr,
            "construct the Set empty and add() each value — only an array of " +
              "already-legal elements (string or number) seeds a Set",
          );
        }
        if (mapped?.kind === "set") return { kind: "setNew", type: mapped, loc };
        const targs = L.checker.getTypeArguments(tsType as ts.TypeReference);
        if (targs[0]) {
          L.unsupported(
            "SC1090",
            expr,
            `Set elements of type '${L.checker.typeToString(targs[0])}' ` +
              `(a Set element may be any value but void or a generator)`,
          );
        }
        L.badType(expr, tsType);
      }
      // `new AsyncLocalStorage()` (node:async_hooks): a fresh store id —
      // an f64 handle (types.ts), the Channel story. Construction options
      // ({ defaultValue, name }) have no lowering yet.
      if (symbol?.name === "AsyncLocalStorage" && L.isStdlibSymbol(symbol)) {
        if ((expr.arguments?.length ?? 0) > 0) {
          L.noLowering(
            "new AsyncLocalStorage(options)",
            expr,
            "the zero-argument constructor is the supported form (defaultValue/name options have no lowering yet)",
          );
        }
        return { kind: "libCall", fn: "als.new", args: [], type: F64, loc };
      }
      // `new Promise<T>((resolve) => ...)`: the ambient Promise constructor.
      if (symbol?.name === "Promise" && L.isStdlibSymbol(symbol)) {
        const type = L.irTypeOf(expr);
        if (type.kind !== "promise") L.badType(expr, L.typeOf(expr));
        const args = expr.arguments ?? [];
        if (args.length !== 1) {
          L.unsupported("SC1090", expr, "Promise construction without an executor");
        }
        // `new Promise(setImmediate)` (the Node-suite early-exit shape):
        // the executor IS the stdlib setImmediate, so resolve rides the
        // immediate queue — a dedicated runtime constructor arms an
        // immediate that fulfills with the undefined dyn value.
        {
          const a0 = args[0]!;
          if (ts.isIdentifier(a0) && a0.text === "setImmediate") {
            const sym = L.checker.getSymbolAtLocation(a0);
            const decls = sym ? L.checker.declarationsOf(sym) : [];
            if (decls.length > 0 && decls.every((d) => L.isStdlibFile(d.getSourceFile()))) {
              // The settled value is the undefined dyn value — the result
              // is promise<dyn> whatever T the checker inferred for the
              // unusual executor (Promise<unknown> in the suite's shape).
              return {
                kind: "libCall",
                fn: "timers.immediatePromise",
                args: [],
                type: { kind: "promise", inner: DYN },
                loc,
              };
            }
          }
        }
        // Executors bind resolve alone or (resolve, reject): reject is a
        // real closure rejecting the promise with an Error reason (the
        // ambient override pins `reason: Error` — rejection payloads share
        // the thrown-value representation, and the OBJ kind keeps
        // catch-side instanceof and the uncaught printer working). First
        // settle wins, exactly JS: reject-after-resolve and double-reject
        // are no-ops, and an executor throw after any settle is swallowed.
        const executor = L.lowerExpr(args[0]!);
        if (executor.type.kind !== "func") L.badType(args[0]!, L.typeOf(args[0]!));
        if (executor.type.params.length > 1) {
          const rj = executor.type.params[1]!;
          if (
            executor.type.params.length > 2 ||
            rj.kind !== "func" ||
            rj.ret.kind !== "void" ||
            rj.params.length !== 1 ||
            rj.params[0]!.kind !== "object" ||
            rj.params[0]!.className !== "%Error"
          ) {
            // A non-contextually-typed executor VALUE whose second param
            // isn't the pinned (reason: Error) => void shape.
            L.unsupported(
              "SC1090",
              args[0]!,
              "Promise executors whose reject parameter is not '(reason: Error) => void'",
            );
          }
        }
        return { kind: "newPromise", executor, type, loc };
      }
      // The lib fence's CONSTRUCTOR chokepoint: `new` of any other
      // stdlib-declared constructor (Date, WeakMap, Proxy,
      // ArrayBuffer, RegExp, ... — and @types/node's URL, AbortController,
      // TextEncoder, ...) typechecks and reports SC2020 here. The named
      // families carry pointed hints: each states WHY no honest static
      // lowering exists (or what to use instead).
      if (L.isStdlibSymbol(symbol ?? undefined)) {
        // The deprecated `new Buffer(string, encoding?)` ctor's string arm
        // with a NON-STRING first argument and a string second: Node
        // throws ERR_INVALID_ARG_TYPE synchronously (and DEP0005 never
        // fires on this throwing path, so the compiled silence matches).
        // Every other new Buffer form keeps the fence below — the
        // constructing forms would owe the deprecation warning.
        if (
          expr.expression.text === "Buffer" &&
          expr.arguments?.length === 2 &&
          !expr.arguments.some(ts.isSpreadElement) &&
          L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind !== "string" &&
          L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string"
        ) {
          const first = L.lowerExpr(expr.arguments[0]!);
          if (first.kind === "unitLit" || first.type.kind === "dyn" || L.dynConvertible(first.type)) {
            const got: IrExpr =
              first.type.kind === "dyn" ? first : withEsFnName(L, { kind: "dynFrom", value: first, type: DYN, loc }, expr.arguments[0]!);
            // The encoding argument still evaluates in Node before the
            // throw only via the ctor body's later reads — it does NOT
            // observe it before throwing, so dropping it is exact for
            // effect-free operands; effectful ones keep the fence.
            const enc = L.lowerExpr(expr.arguments[1]!);
            if (enc.kind === "strLit" || pureReemittable(enc)) {
              return { kind: "libCall", fn: "buffer.newStringFail", args: [got], type: bytesOf("u8"), loc };
            }
          }
        }
        const ctorHints: Record<string, string | undefined> = {
          RegExp: "use a regex literal (/pattern/flags) — constructed regexes have no lowering",
          String: "boxed wrapper objects have no lowering — use the string primitive (the box is only distinguishable via typeof/identity, which nothing here can honor)",
          Number: "boxed wrapper objects have no lowering — use the number primitive",
          Boolean: "boxed wrapper objects have no lowering — use the boolean primitive",
          WeakMap: "weak collections observe garbage collection, which reference counting never exposes — a strong Map behaves identically in-language: use Map",
          WeakSet: "weak collections observe garbage collection, which reference counting never exposes — a strong Set behaves identically in-language: use Set",
          WeakRef: "deref()-after-collect exposes GC timing — genuinely dynamic; hold a strong reference instead",
          FinalizationRegistry: "finalization callbacks expose GC timing — genuinely dynamic; release resources explicitly instead",
          SharedArrayBuffer: "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage",
          ArrayBuffer: "no free-standing ArrayBuffer value exists — typed arrays own their storage: allocate the view directly (new Uint8Array(n)), or erase a fresh buffer into one (new Uint8Array(new ArrayBuffer(n)), new DataView(new ArrayBuffer(n), ...))",
          Proxy: "property-access metaprogramming has no static lowering (every property read must resolve at compile time)",
          Function: "runtime code generation cannot be compiled ahead of time (the eval stance) — write the function",
        };
        L.noLowering(
          `new ${expr.expression.text}`,
          expr,
          ctorHints[expr.expression.text],
          symbol,
        );
      }
    }
    // `new crypto.X509Certificate(data)` — the Dirent-style data record:
    // the certificate's lowered members (fingerprint — the SHA-1 of the
    // DER, uppercase colon-separated — plus the validFrom/validTo
    // validity window in Node's ASN1_TIME_print shape) compute AT
    // CONSTRUCTION, when Node parses too, so unparseable input throws
    // Node's exact PEM error here (ERR_OSSL_PEM_NO_START_LINE) and the
    // handle never exists. Both import forms (`crypto.X509Certificate`
    // through the namespace, named `X509Certificate`); Buffer input only
    // — the readFileSync idiom. mapType interns the matching record, so
    // locals and the composed member reads all flow. The data argument
    // feeds THREE field computations, so construction goes through an
    // interned helper whose parameter evaluates it exactly once.
    {
      const callee = expr.expression;
      const isX509 =
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === "X509Certificate" &&
          L.builtinNamespaceModuleOf(callee.expression) === "crypto") ||
        (ts.isIdentifier(callee) &&
          (() => {
            const bi = L.builtinImportOf(callee);
            return bi?.module === "crypto" && bi.member === "X509Certificate";
          })());
      if (isX509) {
        const args = expr.arguments ?? ([] as unknown as ts.NodeArray<ts.Expression>);
        if (args.length !== 1) {
          L.noLowering(
            "X509Certificate with this argument shape",
            expr,
            "the supported form is new X509Certificate(readFileSync(path))",
          );
        }
        const data = L.lowerExpr(args[0]!);
        const isBytes = data.type.kind === "bytes" && data.type.elem === "u8";
        if (!isBytes && data.type.kind !== "string") {
          L.noLowering(
            `X509Certificate over '${L.fmt(data.type)}' data`,
            args[0]!,
            "pass the certificate Buffer or PEM string (an fs.readFileSync result)",
          );
        }
        const t = L.mapTypeOf(L.typeOf(expr));
        if (t?.kind !== "record") L.badType(expr, L.typeOf(expr));
        const key = `x509.record:${isBytes ? "bytes" : "str"}`;
        let helper = L.widthHelpers.get(key);
        if (!helper) {
          helper = `%x509.record.${L.widthHelpers.size}`;
          L.widthHelpers.set(key, helper);
          const dataT = data.type;
          const dRef: IrExpr = { kind: "varRef", localId: "d.0", type: dataT, loc };
          const field = (
            name: string,
            fn: "crypto.x509Fingerprint" | "crypto.x509FingerprintStr" |
                "crypto.x509ValidFrom" | "crypto.x509ValidFromStr" |
                "crypto.x509ValidTo" | "crypto.x509ValidToStr",
          ): { name: string; value: IrExpr } => ({
            name,
            value: { kind: "libCall", fn, args: [dRef], type: STRING, loc },
          });
          L.liftedFns.push({
            name: helper,
            params: [{ localId: "d.0", name: "d", type: dataT }],
            returnType: t,
            locals: [{ id: "d.0", name: "d", type: dataT, mutable: false }],
            body: [
              {
                kind: "return",
                value: {
                  kind: "recordLit",
                  fields: [
                    field("fingerprint", isBytes ? "crypto.x509Fingerprint" : "crypto.x509FingerprintStr"),
                    field("validFrom", isBytes ? "crypto.x509ValidFrom" : "crypto.x509ValidFromStr"),
                    field("validTo", isBytes ? "crypto.x509ValidTo" : "crypto.x509ValidToStr"),
                  ],
                  type: t,
                  loc,
                },
                loc,
              },
            ],
            loc,
          });
        }
        return { kind: "call", callee: helper, args: [data], type: t, loc };
      }
    }
    // `new X(...)` through a class VALUE (a classval-typed binding, array
    // element, map read, param): the newValue dispatch through the class
    // object's construct thunk. Arguments complete against the STATIC
    // class's one constructor signature — exact for every value legally
    // in the slot (the classval widening rule pins the ABI). tsc typed
    // the site against the slot's construct signature; a UNION-typed
    // callee (unannotated heterogeneous registries) keeps a pointed
    // fence — annotate the slot with the common constructor type.
    {
      const calleeT = L.mapTypeOf(L.typeOf(expr.expression));
      if (calleeT?.kind === "classval") {
        let info = L.classes.get(calleeT.className);
        if (!info && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name)) {
          // A property-assigned class expression not collected yet (this
          // body lowers ahead of the assignment statement — hoisted
          // functions): collect it on demand and retry, keeping the
          // dynamic newValue dispatch below (the runtime field value
          // decides, exactly Node under reassignment-through-aliases).
          propertyAssignedClassInfoOf(L, L.checker.getSymbolAtLocation(expr.expression.name));
          info = L.classes.get(calleeT.className);
        }
        if (!info) {
          // The TYPE world names a class the lowering never registered —
          // a fenced class expression, an abstract/deferred declaration:
          // flush its own diagnostics (they tell the real story) and
          // poison this construction site, never an ICE.
          L.flushDeferredClass(calleeT.className);
          L.unsupported(
            "SC1090",
            expr,
            "constructing through a class value whose class has no lowering (the class declaration itself was rejected — see its own diagnostic)",
          );
        }
        // A classval of a generic FAMILY (`new () => Box<any>` slots): no
        // single constructor ABI exists to complete against. No producer
        // can fill such a slot (family values and widenings both fence),
        // so the construction site is the honest place to name it.
        if (info.generic) {
          L.unsupported(
            "SC1090",
            expr,
            "constructing through a class value of an uninstantiated generic type (annotate the slot with a concrete instantiation — e.g. 'new (v: number) => Box<number>')",
          );
        }
        const callee = L.lowerExpr(expr.expression);
        if (callee.type.kind !== "classval") L.badType(expr.expression, L.typeOf(expr.expression));
        L.noteEdge(`%${info.def.name}.constructor`);
        // Every constructor a value in this slot can dispatch to is a
        // descendant's — mark them reachable like a virtual edge.
        const below = (c: ClassInfo): void => {
          for (const s of c.subclasses) {
            L.noteEdge(`%${s.def.name}.constructor`);
            below(s);
          }
        };
        below(info);
        const args = L.completeArgs(expr.arguments ?? [], info.ctorParams, loc, expr);
        return {
          kind: "newValue",
          callee,
          args,
          type: { kind: "object", className: info.def.name },
          loc,
        };
      }
      if (calleeT?.kind === "union") {
        const def = L.unions.get(calleeT.unionId);
        if (def?.arms.some((a) => a.kind === "classval")) {
          L.unsupported(
            "SC1090",
            expr,
            "constructing through a union of class values (annotate the slot with the common constructor type — e.g. `new () => Base` — or narrow first)",
          );
        }
      }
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
