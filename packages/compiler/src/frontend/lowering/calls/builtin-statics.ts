/* Static calls on builtins: Symbol, Iterator, RegExp, Intl.NumberFormat,
 * Error.captureStackTrace and URL. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, STRING, SYMBOL_T, VOID } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { lowerUrlBaseArgs } from "../builtins/url.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { memberRecvGuard, undefThrowGuard } from "../exprs/undef-guards.js";

/** `Object.keys(r)` / `Object.values(r)` / `Object.entries(r)` over FIXED
   * record shapes: the field list is compile-time-known, so each lowers to
   * an interned helper whose body is a sequence of pushes — no reflection,
   * no runtime walk. ORDER is the shape's first-seen DECLARATION order
   * (threaded through the shape registry), which matches Node whenever
   * objects are constructed in declaration order — the divergence for
   * reordered construction is SEMANTICS.md 36. Fields holding the
   * undefined arm of their union are SKIPPED at runtime (Node's missing
   * key: an unset optional never made it into the object), which also
   * means an EXPLICIT `{ a: undefined }` key is dropped where Node lists
   * it — same rule as jsonStringify, same SEMANTICS entry. Values wrap
   * into the checker's result-element type per field; a multi-arm field
   * union that differs from the result union would need a re-tag — fenced.
   * Null when this isn't an Object static over a fixed record (index
   * signatures keep the SC2020 fence: the overflow needs a runtime walk). */
  /** Statics on the global Symbol object: `Symbol.for(key)` (the global
   * registry — one interned symbol per key, identical on every call, like
   * Node across realms) and `Symbol.keyFor(sym)` (the registry key as the
   * checker's `string | undefined` — undefined for unregistered symbols).
   * Every OTHER member of SymbolConstructor is a well-known symbol
   * (Symbol.iterator, Symbol.asyncIterator, Symbol.toStringTag, ...) —
   * language-level protocol uses (for-of, template literals) already
   * compile through their constructs without reifying the symbol, so the
   * VALUE forms fence with a named message rather than a blanket
   * SymbolConstructor type fence. */
  export function lowerSymbolStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "Symbol")) return null;
    const member = access.name.text;
    const loc = locOf(call);
    if (member === "for") {
      if (call.arguments.length !== 1) {
        L.noLowering(`Symbol.for with ${call.arguments.length} arguments`, call);
      }
      // GH #104 (SEMANTICS.md S119): ToString of a key holding undefined.
      const key = undefinedAsText(L.lowerExprExpecting(call.arguments[0]!, STRING), loc);
      return { kind: "libCall", fn: "sym.for", args: [key], type: SYMBOL_T, loc };
    }
    if (member === "keyFor") {
      if (call.arguments.length !== 1) {
        L.noLowering(`Symbol.keyFor with ${call.arguments.length} arguments`, call);
      }
      const sym = L.lowerExpr(call.arguments[0]!);
      if (sym.type.kind !== "symbol") {
        L.noLowering(
          `Symbol.keyFor of a '${L.fmt(sym.type)}' value`,
          call.arguments[0]!,
          "the argument must be symbol-typed",
        );
      }
      // The checker types the call `string | undefined`, which interns
      // the result union (the map.get pattern); the backend builds the
      // arms from the runtime's +1-or-NULL answer.
      const type = L.irTypeOf(call);
      if (type.kind !== "union") L.badType(call, L.typeOf(call));
      const read: IrExpr = { kind: "libCall", fn: "sym.keyFor", args: [undefThrowGuard(L, sym, "undefined is not a symbol", loc)], type, loc };
      return L.maybeNarrow(read, call);
    }
    L.unsupported(
      "SC1090",
      call,
      `well-known symbols as values (Symbol.${member} — for-of, iteration protocols, and template literals compile through their language constructs; the reified symbol has no static lowering)`,
    );
  }

  /** Method calls on symbol-typed receivers: `.toString()` is the
   * "Symbol(desc)" text (Node's Symbol.prototype.toString — note that
   * template literals and concatenation THROW in JS and stay fenced;
   * toString is the one sanctioned spelling). `.valueOf()` is the
   * identity read. */
  export function lowerSymbolMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "symbol") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "toString" && call.arguments.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      if (receiver.type.kind !== "symbol") return null;
      return { kind: "libCall", fn: "sym.toString", args: [memberRecvGuard(L, access, receiver)], type: STRING, loc };
    }
    if (name === "valueOf" && call.arguments.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      if (receiver.type.kind !== "symbol") return null;
      return memberRecvGuard(L, access, receiver);
    }
    return null; // description-as-a-call, ... → the stdlib member fence
  }

  /** The `Iterator` global's statics (ES2025 — Iterator.from, and the
   * abstract constructor as a value): no first-class iterator objects
   * exist here, so every member fences with the working spelling named
   * instead of the generic-method fence's monomorphization wording. */
  export function lowerIteratorStaticFence(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (!L.isStdlibGlobal(access.expression, "Iterator")) return null;
    if (!L.isStdlibMember(access)) return null;
    L.noLowering(
      `Iterator.${access.name.text}`,
      call,
      "first-class iterator objects have no lowering — iterator helpers compile as one chain on an " +
        "array iterator, consumed in place: arr.values().map(f).take(n).toArray()",
    );
  }

  /** `RegExp.escape(s)` (ES2025) — the one RegExp static with a lowering:
   * a total string→string libCall (scr_regexp_escape). The lib pins the
   * argument to string, so the only unlowered shape is a non-string-typed
   * lowering (dyn/union), which fences. Null for other RegExp members
   * (the stdlib member fence names them). */
  export function lowerRegExpStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "RegExp")) return null;
    if (access.name.text !== "escape") return null;
    if (!L.isStdlibMember(access)) return null;
    if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) {
      L.noLowering(`RegExp.escape with ${call.arguments.length} arguments`, call);
    }
    const arg = L.lowerExprExpecting(call.arguments[0]!, STRING);
    if (arg.type.kind !== "string") L.badType(call.arguments[0]!, L.typeOf(call.arguments[0]!));
    return { kind: "libCall", fn: "regexp.escape", args: [arg], type: STRING, loc: locOf(call) };
  }

  /** The composed en-US Intl.NumberFormat form: `new Intl.NumberFormat(
   * "en-US").format(x)` (and the callable spelling without `new` — the
   * spec makes them the same formatter). Only the COMPOSED form lowers —
   * formatter values have no representation — and only the one locale
   * whose data the runtime embeds, with default options: decimal
   * notation, 0–3 fraction digits rounded half-up on the shortest
   * round-tripping decimal (ICU's rounding input — format(1.0005) is
   * "1.001" though toFixed(3) answers "1.000"), "," grouping. The
   * unlowered forms fence by NAME (no locale — the host environment's
   * default, which a compiled binary cannot carry; other locales — ICU
   * data the binary does not embed; options bags; non-number arguments).
   * Null when the callee isn't a NumberFormat-construction .format. */
  export function lowerIntlNumberFormatCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (access.name.text !== "format") return null;
    let recv: ts.Expression = access.expression;
    while (ts.isParenthesizedExpression(recv)) recv = recv.expression;
    let ctorArgs: readonly ts.Expression[];
    if (ts.isNewExpression(recv) || (ts.isCallExpression(recv) && !recv.questionDotToken)) {
      const ctor = recv.expression;
      if (
        !ts.isPropertyAccessExpression(ctor) || ctor.questionDotToken ||
        ctor.name.text !== "NumberFormat" || !L.isStdlibGlobal(ctor.expression, "Intl")
      ) {
        return null;
      }
      ctorArgs = recv.arguments ?? [];
    } else {
      return null;
    }
    const loc = locOf(call);
    if (ctorArgs.length === 0) {
      L.noLowering(
        "Intl.NumberFormat without a locale",
        recv,
        "the default locale is the host environment's, which a compiled binary cannot carry — " +
          'pass it explicitly: new Intl.NumberFormat("en-US").format(x)',
      );
    }
    if (ctorArgs.length > 1) {
      L.noLowering(
        "Intl.NumberFormat with an options bag",
        ctorArgs[1]!,
        "the embedded data covers DEFAULT options only (decimal notation, up to 3 fraction digits, " +
          'grouping) — new Intl.NumberFormat("en-US").format(x)',
      );
    }
    const locArg = ctorArgs[0]!;
    if (ts.isSpreadElement(locArg) || !ts.isStringLiteralLike(locArg) || locArg.text !== "en-US") {
      L.noLowering(
        !ts.isSpreadElement(locArg) && ts.isStringLiteralLike(locArg)
          ? `Intl.NumberFormat at locale "${locArg.text}"`
          : "Intl.NumberFormat with a non-literal locale",
        locArg,
        '"en-US" (Node\'s default-build locale) is the one locale whose data the runtime embeds — ' +
          "everything else is ICU data the binary does not carry",
      );
    }
    if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) {
      L.noLowering(`Intl.NumberFormat("en-US").format with ${call.arguments.length} arguments`, call);
    }
    const argNode = call.arguments[0]!;
    if (L.mapTypeOf(L.typeOf(argNode))?.kind !== "f64") {
      L.noLowering(
        `Intl.NumberFormat("en-US").format over a '${L.checker.typeToString(L.typeOf(argNode))}'`,
        argNode,
        "a number argument is the lowered form (bigint and numeric-string inputs have no representation)",
      );
    }
    const arg = L.lowerExprExpecting(argNode, F64);
    if (arg.type.kind !== "f64") L.badType(argNode, L.typeOf(argNode));
    return { kind: "libCall", fn: "intl.numFormatEnUs", args: [arg], type: STRING, loc };
  }

  /** `Error.captureStackTrace(target, ctor?)` over a statically typed class
   * instance (commander's error constructors): Node gives the target a
   * fresh `stack`. A typed error's stack is never readable here (a typed
   * `.stack` read refuses by name; through a dynamic value it reads as any
   * error's does): the call evaluates its target and resets a `stack` a
   * dynamic write gave it (error.stackReset). Only error-class instances
   * (any other instance gains an own `stack` a dynamic view would show) and
   * a second argument that is a plain reference (it only trims frames);
   * a class that declares its own `stack` member is refused by name (Node
   * overwrites it). Dynamic targets are left to the other lowerings. */
  export function lowerErrorCaptureStackTrace(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken || access.name.text !== "captureStackTrace") return null;
    if (!ts.isIdentifier(access.expression) || !L.isStdlibGlobal(access.expression, "Error")) return null;
    const args = call.arguments;
    if (args.length < 1 || args.length > 2 || args.some((a) => ts.isSpreadElement(a))) return null;
    const t = L.mapTypeOf(L.typeOf(args[0]!));
    if (t?.kind !== "object") return null;
    const info = L.classes.get(t.className);
    if (info === undefined) return null;
    // an error only: on any other instance Node makes an own `stack` the
    // instance's dynamic view would show (the existing refusal stands)
    {
      let err = false;
      for (let c: typeof info | null = info; c; c = c.base) if (c.builtinError) err = true;
      if (!err) return null;
    }
    const loc = locOf(call);
    if (info.fields.has("stack") || L.findMethodOn(info, "stack") || L.findMethodOn(info, "get:stack") || L.findMethodOn(info, "set:stack")) {
      L.unsupported("SC1090", call, `Error.captureStackTrace on an instance whose class declares its own 'stack' member (Node overwrites it with a captured trace)`);
    }
    // The second argument only trims frames; a plain reference to it (an
    // identifier, `this.constructor`) has no effect of its own.
    const pure = (e: ts.Expression): boolean => {
      let x = e;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isIdentifier(x) || x.kind === ts.SyntaxKind.ThisKeyword) return true;
      return ts.isPropertyAccessExpression(x) && x.name.text === "constructor" && pure(x.expression);
    };
    // a second argument with effects of its own keeps the existing refusal
    if (args.length > 1 && !pure(args[1]!)) return null;
    // the target: a `stack` a dynamic write gave it is replaced (it reads
    // as any error's unread stack does — GH #135's registered undefined)
    return { kind: "libCall", fn: "error.stackReset", args: [L.lowerExpr(args[0]!)], type: VOID, loc } as IrExpr;
  }

/** `o.m(args)` where `m` is an object-literal GENERIC method (own type
   * parameters — the member is excluded from the record shape, see
   * isGenericCallableMemberType): monomorphized per call site against the
   * DEFINING literal's declaration, exactly like top-level generic
   * functions. Resolution is static, so the receiver must provably BE the
   * defining literal: a const binding whose initializer is that literal,
   * read directly. The receiver read is pure and the compiled instance is
   * a plain module function (no `this`, fenced), so the call lowers to a
   * direct `call` of the instance with the receiver unevaluated. Claims
   * every call whose member is generic-callable — lowering it or fencing
   * with a named message. */
  /** The URL statics. URL.parse(input, base?) and URL.canParse(input,
   * base?) take the constructor's argument routes (lowerUrlBaseArgs):
   * parse answers the `URL | null` union, canParse a boolean; neither
   * throws on the wasm tier, and a base on the native lanes is
   * SEMANTICS.md S096. URL.revokeObjectURL() with NO argument: Node's
   * ERR_MISSING_ARGS throws before the registry lookup, so the
   * zero-argument contract is exact without any blob machinery. The
   * one-argument form (Node's silent no-op for unregistered ids) and
   * createObjectURL keep their fences — a compiled program has no blob
   * registry to consult. */
  export function lowerUrlStaticCall(L: Lowerer, call: ts.CallExpression, callee: ts.Expression): IrExpr | null {
    if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined) return null;
    if (!ts.isIdentifier(callee.expression) || callee.expression.text !== "URL") return null;
    const member = callee.name.text;
    if (member === "parse" || member === "canParse") {
      const sym = L.resolveValueSymbol(callee.expression);
      if (!sym || !L.isStdlibSymbol(sym) || call.questionDotToken !== undefined) return null;
      const loc = locOf(call);
      if (member === "canParse") {
        return lowerUrlBaseArgs(
          L,
          "URL.canParse",
          call,
          (input) => ({ kind: "libCall", fn: "url.canParse", args: [input], type: BOOL, loc }),
          (input, base) => ({ kind: "libCall", fn: "url.canParseBase", args: [input, base], type: BOOL, loc }),
        );
      }
      const type = L.mapTypeOf(L.typeOf(call));
      const def = type?.kind === "union" ? L.unions.get(type.unionId) : undefined;
      if (!type || !def || def.arms.length !== 2 || !def.arms.some((a) => a.kind === "url") || !def.arms.some((a) => a.kind === "nullT")) {
        L.noLowering("URL.parse with a result type other than 'URL | null'", call, "the standard library's URL.parse signature is the lowered form");
      }
      return lowerUrlBaseArgs(
        L,
        "URL.parse",
        call,
        (input) => ({ kind: "libCall", fn: "url.parse", args: [input], type, loc }),
        (input, base) => ({ kind: "libCall", fn: "url.parseBase", args: [input, base], type, loc }),
      );
    }
    if (member !== "revokeObjectURL" || call.arguments.length !== 0) return null;
    const sym = L.resolveValueSymbol(callee.expression);
    if (!sym || !L.isStdlibSymbol(sym)) return null;
    return nodeThrowExpr(1, "ERR_MISSING_ARGS", 'The "url" argument must be specified', VOID, locOf(call));
  }
