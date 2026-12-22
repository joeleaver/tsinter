/* Method calls on a dynamic receiver: which methods dispatch at run time,
 * and their arguments. */
import * as ts from "../../ts7/adapter.js";
import { lowerReceiver } from "../isarray-narrowing.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, IrStmt, JSVAL, STRING, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { declaredOverDynamic } from "../../declared-dynamic.js";
import { bufEncoding } from "../containers/buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { dynStringReceiver, lowerDynArrayFilterCall, lowerDynArrayFlatMapCall } from "../containers/dyn-receivers.js";
import { lowerRegexMethodCall, lowerStringMethodCall } from "../containers/string-regex.js";
import { codePointAtOn } from "../stdlib-members/strings.js";
import { lowerDynObjectLiteral } from "../exprs/dyn-object-literal.js";
import { probeLowerHeld, holdProbe } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { calleeNameOf } from "./call-printer.js";
import { arrayMethodValue } from "./array-method-value.js";

/** METHOD calls on dyn receivers (`pkg.name.replace(...)`, `rawName.split`,
 * `ws.packages.filter(...)` — JSON.parse-derived values): validate the
 * receiver's dyn kind, extract, and ride the STATIC method machinery — the
 * dyn boundary's trust-but-verify stance extended to receivers. The
 * receiver-kind mismatch throws V8's own catchable TypeErrors (nullish:
 * "Cannot read properties of undefined (reading 'replace')"; other kinds:
 * "pkg.name.replace is not a function") — though BEFORE the arguments
 * evaluate, where JS evaluates them first for the non-nullish case
 * (SEMANTICS.md). String methods ride the string/regex intrinsic tables
 * through a validated-string receiver; `.filter` runs the predicate over
 * the dyn array and validated-extracts the survivors into the element type
 * the checker committed the result to. Null when the receiver isn't a dyn
 * value or the method isn't claimable (the method-call fence stays). */
/** An argument of a call through a dynamic value. A FRESH object literal
 * (zod's `.datetime({ offset: true })` options) is built as the dynamic
 * object itself: nothing else holds it, so no copy is involved; its member
 * values cross one by one. */
function dynCallArg(L: Lowerer, a: ts.Expression): IrExpr {
  if (L.sharedDynamic && !L.engine && ts.isObjectLiteralExpression(a) && freshDynLiteral(L, a)) {
    return lowerDynObjectLiteral(L, a);
  }
  return L.lowerExprExpecting(a, DYN);
}

/** Only a literal whose member values are scalars, RegExps (the shared box)
 * or nested fresh literals of the same kind takes the member-by-member
 * build: a typed object or array member (`{ inner }`) must keep the one
 * shared value the ordinary crossing gives it, so a later write through
 * the package's reference reaches the program's. */
function freshDynLiteral(L: Lowerer, lit: ts.ObjectLiteralExpression): boolean {
  return lit.properties.every((p) => {
    if (!(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) || ts.isComputedPropertyName(p.name)) return false;
    let v: ts.Expression = ts.isPropertyAssignment(p) ? p.initializer : p.name;
    while (ts.isParenthesizedExpression(v)) v = v.expression;
    if (ts.isObjectLiteralExpression(v)) return freshDynLiteral(L, v);
    const k = L.mapTypeOf(L.typeOf(v))?.kind;
    return k === "f64" || k === "string" || k === "bool" || k === "undefinedT" || k === "nullT" || k === "regex" || k === "bigint";
  });
}

  export function lowerDynReceiverMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(call, access)) return null;
    // Only checker-untyped receivers: `any`/`unknown`, or the `any[]` an
    // Array.isArray guard narrows them to (the value is STILL the checked-dynamic tree
    // array — scalar narrowings bridge through maybeNarrow's dynCheck and
    // take the ordinary typed paths, but there is no static home for an
    // any-elemented array). Typed receivers keep their own lowerings.
    const recvTs = L.typeOf(access.expression);
    const anyArray =
      L.checker.isArrayType(recvTs) &&
      ((L.checker.getTypeArguments(recvTs as ts.TypeReference)[0]?.flags ?? 0) &
        (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    let recv: IrExpr;
    if (recvTs.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) || anyArray) {
      recv = lowerReceiver(L, access.expression);
      // A checker-`any` read that lowered to a typed union of a string and
      // units (a compiled package field its declarations type
      // `string | undefined`, SEMANTICS.md S133 (e)): its dynamic value —
      // a string method call validates the receiver as for any dyn value.
      if (L.sharedDynamic && recv.type.kind === "union") {
        const arms = L.unions.get(recv.type.unionId)?.arms ?? [];
        if (arms.some((a) => a.kind === "string") && arms.every((a) => a.kind === "string" || isUnitType(a))) {
          recv = L.coerceToExpected(recv, JSVAL);
        }
      }
      // One world (U1a): the island receiver is the same \$dyn value.
      if (L.sharedDynamic) recv = asDynOperand(recv);
    } else {
      // A checker-TYPED spelling whose VALUE is still checked-dynamic (an
      // evolving `let h = {}` object flowing back out of a JS helper —
      // tsc types the return by the evolved shape, the binding lowered
      // dyn): probe the lowering and claim exactly the dyn results.
      // The probe is held for the typed path's own lowering of the same
      // receiver (exprs/probes.ts heldProbes): a chain lowers each link once.
      const raw = probeLowerHeld(L, access.expression, call);
      const probed = raw !== null && L.sharedDynamic ? asDynOperand(raw) : raw;
      if (probed?.type.kind !== "dyn") {
        if (raw !== null) holdProbe(L, access.expression, raw, call);
        return null;
      }
      recv = probed;
    }
    // A checker-`any` receiver that already lowered to a real STRING (the
    // chained form — `cfg.host.trim().toLowerCase()`, where the first step
    // extracted): no validation needed, ride the string tables directly.
    if (recv.type.kind === "string") {
      // (codePointAt: a number or undefined, which an f64 slot holds on
      // the WasmGC lanes — S119.)
      const cpAt = access.name.text === "codePointAt" && call.arguments.length === 1 && !call.arguments.some(ts.isSpreadElement) && !call.questionDotToken && !access.questionDotToken
        ? codePointAtOn(L, call, recv, F64)
        : null;
      return cpAt ?? lowerRegexMethodCall(L, call, access, () => recv) ?? lowerStringMethodCall(L, call, access, () => recv);
    }
    if (recv.type.kind !== "dyn") return null;
    // A declared interface over a dynamic implementation (S133 (k)): the
    // method is the implementation's own member (zod's `z.string().trim()`
    // is a schema method, not String.prototype.trim), so no name-based
    // routing applies: the receiver-kind dispatch calls it with `this`
    // bound, and a string receiver still gets String.prototype's method.
    if (
      L.sharedDynamic &&
      !call.questionDotToken &&
      !access.questionDotToken &&
      declaredOverDynamic(L.checker.getNonNullableType(recvTs), L.typeCtx)
    ) {
      if (call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.unsupported("SC1090", call, "spread arguments in calls through 'unknown' values");
      }
      const args = call.arguments.map((a) => dynCallArg(L, a));
      // The result crosses into the declared return type at the use: a
      // declared primitive (`error.format(): string`) checks its kind.
      return L.maybeNarrow({ kind: "dynInvoke", recv, method: access.name.text, calleeName: calleeNameOf(L, access), args, type: DYN, loc: locOf(call) }, call);
    }
    // Typed-destination filter first (validated extraction into a real
    // T[]); an untyped destination falls through to the runtime dispatch
    // below (the survivors stay dyn values).
    if (access.name.text === "filter") {
      const extracted = lowerDynArrayFilterCall(L, call, access, recv);
      if (extracted) return extracted;
    }
    if (access.name.text === "flatMap") return lowerDynArrayFlatMapCall(L, call, access, recv);
    // `x.localeCompare(y)` over a dynamic receiver (commander's help sort,
    // `a.name().localeCompare(b.name())`): a STRING receiver collates as
    // the typed form does (ICU root, SEMANTICS.md S120) — a non-string
    // argument stops by name (Node ToStrings it) — and any other receiver
    // keeps the runtime dispatch (its own member, or Node's TypeError).
    if (
      access.name.text === "localeCompare" && L.sharedDynamic && call.arguments.length >= 1 &&
      !call.arguments.some(ts.isSpreadElement) && !call.questionDotToken && !access.questionDotToken
    ) {
      const loc = locOf(call);
      const args = call.arguments.map((a) => dynCallArg(L, a));
      return { kind: "call", callee: dynLocaleCompareHelper(L, calleeNameOf(L, access), args.length, loc), args: [recv, ...args], type: DYN, loc };
    }
    // String methods claim only names NO other dyn-representable kind's
    // prototype declares (Array carries includes/indexOf/slice too): for
    // these, "the receiver is a string, or the call throws V8's TypeError"
    // IS Node's semantics for every possible dyn value. Shared names would
    // need a receiver-kind dispatch — they keep the fence.
    // codePointAt is String.prototype's alone too; its result is a number
    // or undefined, which an f64 slot holds on the WasmGC lanes (S119).
    if (
      access.name.text === "codePointAt" && call.arguments.length === 1 &&
      !call.arguments.some(ts.isSpreadElement) && !call.questionDotToken && !access.questionDotToken
    ) {
      const cp = codePointAtOn(L, call, dynStringReceiver(L, recv, access), F64);
      if (cp) return cp;
    }
    if (DYN_STRING_ONLY_METHODS.has(access.name.text)) {
      const checked = (): IrExpr => dynStringReceiver(L, recv, access);
      return lowerRegexMethodCall(L, call, access, checked) ?? lowerStringMethodCall(L, call, access, checked);
    }
    // toString() is a shared prototype name with its OWN receiver-kind
    // dispatched runtime lowering (dyn.toString: Buffer-flavored bytes
    // decode per the encoding — a stream chunk's common consumption —
    // and strings/numbers/booleans/arrays/objects answer JS-exactly).
    // The optional argument is a literal encoding (meaningful for bytes;
    // JS ignores extra toString arguments on the other kinds, and so
    // does the runtime dispatch). A number is no encoding but a radix,
    // which the runtime dispatch below reads.
    const radix = call.arguments[0] !== undefined && (L.typeOf(call.arguments[0]).flags & ts.TypeFlags.NumberLike) !== 0;
    if (access.name.text === "toString" && call.arguments.length <= 1 && !radix) {
      // "" when the call has NO argument (GH #134: an own toString member
      // is called with the call's arguments, so the backends tell the two
      // apart; for a Buffer "" is the utf8 default).
      const enc = call.arguments[0]
        ? bufEncoding(L, "toString", call.arguments[0])
        : { canonical: "", guard: null };
      // The source spelling rides along for the ONE receiver whose
      // prototype lacks toString: a null-prototype dictionary throws
      // Node's "<spelling> is not a function" at runtime.
      const at = locOf(call);
      const argType = call.arguments[0] && L.typeOf(call.arguments[0]);
      // The argument as the program wrote it ("HEX", not "hex").
      const arg: IrExpr[] = enc.guard ? [L.coerceToExpected(enc.guard.value, DYN)]
        : argType?.isStringLiteralType() ? [{ kind: "strLit", value: argType.value, type: STRING, loc: at }] : [];
      return guardedOperands(L, enc.guard, [recv], [], ([r]) => ({
        kind: "libCall",
        fn: "dyn.toString",
        args: [
          r!,
          { kind: "strLit", value: enc.canonical, type: STRING, loc: at },
          { kind: "strLit", value: calleeNameOf(L, access), type: STRING, loc: at },
          ...arg,
        ],
        type: STRING,
        loc: at,
      }), at);
    }
    // SHARED prototype names with a runtime dispatch (scr_dyn_invoke):
    // push/slice/join/forEach/map/apply/... dispatch on the receiver's
    // RUNTIME kind — the honest answer for names more than one dyn-
    // representable prototype declares (test/common's mustCall internals:
    // mustCallChecks.push(context), failed.forEach(fn), fn.apply(this,
    // args)). Implemented (kind, name) pairs run JS-exact; real-but-
    // unimplemented methods throw a LOUD not-supported Error; names the
    // kind's prototype lacks throw Node's "x.y is not a function"; OBJ
    // receivers call the own member.
    // GH #183/#185: an untyped Map / WeakMap / WeakSet (the checker types
    // it Map<any, any>, ...) answers its own methods from its table through
    // the same runtime dispatch.
    const containerMethod = BUILTIN_CONTAINER_METHODS.has(access.name.text) && builtinContainerType(L, access.expression);
    // keys() / values() / entries() whose iterator is only iterated (a
    // spread, a for-of, Array.from): the entries' snapshot array, which
    // iterates exactly as the iterator does. Any other use keeps the
    // runtime's named fence (an iterator object has no dynamic form).
    if (containerMethod && /^(keys|values|entries)$/.test(access.name.text) && call.arguments.length === 0 && onlyIterated(call)) {
      return { kind: "dynInvoke", recv, method: `%${access.name.text}`, calleeName: calleeNameOf(L, access), args: [], type: DYN, loc: locOf(call) };
    }
    // String.prototype's legacy HTML methods (`pc.bold(s)` over picocolors'
    // color table) join the dispatch on the WasmGC lanes, whose ladder
    // fences a STR receiver by name and calls an OBJ's own member.
    const legacyHtml = L.sharedDynamic === true && STR_LEGACY_HTML_METHODS.has(access.name.text);
    if ((containerMethod || legacyHtml || DYN_DISPATCH_METHODS.has(access.name.text)) && !call.questionDotToken && !access.questionDotToken) {
      if (call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.unsupported("SC1090", call, "spread arguments in calls through 'unknown' values");
      }
      const args = call.arguments.map((a) => dynCallArg(L, a));
      return {
        kind: "dynInvoke",
        recv,
        method: access.name.text,
        calleeName: calleeNameOf(L, access),
        args,
        ...arrayMethodValue(L, access.name.text, access.expression, recv),
        type: DYN,
        loc: locOf(call),
      };
    }
    // Names NO dyn-representable prototype declares: the member can only
    // be an OWN property, so "read the member, call it" IS Node's
    // semantics for every possible dyn value — `handlers.onDone(x)` on a
    // checked-dynamic object calls the stored function (dynKeyGet answers
    // the member or undefined; dynCall throws Node's exact catchable
    // "handlers.onDone is not a function" on a non-function). Prototype
    // names (map/join/hasOwnProperty/call/...) keep the fence: on a real
    // dyn array/string/object Node would run the METHOD, which no stored
    // member models. Order note: JS reads the callee before evaluating
    // arguments — dynKeyGet's undefined-receiver TypeError fires first,
    // exactly Node.
    if (DYN_PROTO_METHOD_NAMES.has(access.name.text)) return null;
    // Optional forms (`obj.cb?.()`, `obj?.cb()`) belong to the chain
    // machinery's short-circuit semantics — not modeled here yet.
    if (call.questionDotToken || access.questionDotToken) return null;
    const loc = locOf(call);
    if (call.arguments.some((a) => ts.isSpreadElement(a))) {
      L.unsupported("SC1090", call, "spread arguments in calls through 'unknown' values");
    }
    const member: IrExpr = {
      kind: "dynKeyGet",
      key: { kind: "strLit", value: access.name.text, type: STRING, loc: locOf(access) },
      value: recv,
      type: DYN,
      loc: locOf(access),
    };
    // A FRESH object literal argument (zod's `.datetime({ offset: true })`
    // options) is built as the dynamic object itself: nothing else holds
    // it, so no copy is involved (its member values cross one by one).
    const args = call.arguments.map((a) => dynCallArg(L, a));
    // One world, a TypeScript call site (U1b): `c.who()` over a dynamic
    // value is a METHOD call — the receiver-kind dispatch whose OBJ arm
    // reads the own member and calls it with `this` bound, as Node does
    // (a JavaScript function stored on the object may read `this`).
    // JavaScript sources keep the plain call (SEMANTICS.md S042).
    if (L.sharedDynamic && !isJsSourceFile(call.getSourceFile())) {
      return { kind: "dynInvoke", recv, method: access.name.text, calleeName: calleeNameOf(L, access), args, type: DYN, loc };
    }
    // A JavaScript source binds `this` too, through the element-call form
    // (GH #133's recvThis; GH #145, the U2 review): S042's JS residue retires.
    return { kind: "dynCall", callee: member, calleeName: calleeNameOf(L, access), args, ...(L.sharedDynamic ? { recvThis: true as const } : {}), type: DYN, loc };
  }

/** Prototype method names of the checked-dynamic tree-representable kinds (String, Array,
 * Object, Function, Number prototypes): a dyn receiver call on one of
 * these could be a REAL method on a real value, which a stored-member
 * read would silently mis-answer — they keep the fence. Everything else
 * is own-property-or-throw for every dyn value (the honest dynCall). */
/** `%dyn.lcmp(r, a)`: localeCompare over a dynamic receiver (see the
 * call site in the dynamic method lowering). */
function dynLocaleCompareHelper(L: Lowerer, calleeName: string, argc: number, loc: SrcLoc): string {
  const key = `dyn.lcmp:${calleeName}:${argc}`;
  let name = L.arrHofHelpers.get(key);
  if (name) return name;
  name = `%dyn.lcmp.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: DYN, loc };
  const argRefs: IrExpr[] = Array.from({ length: argc }, (_, i) => ({ kind: "varRef", localId: `a${i}.0`, type: DYN, loc }));
  const isStr = (v: IrExpr): IrExpr => ({ kind: "dynTest", test: "string", value: v, type: BOOL, loc });
  const asStr = (v: IrExpr): IrExpr => ({ kind: "dynCheck", value: v, type: STRING, loc });
  const onString: IrStmt[] = argc === 1
    ? [{
        kind: "if",
        cond: isStr(argRefs[0]!),
        then: [{
          kind: "return",
          value: { kind: "dynFrom", value: { kind: "strIntrinsic", method: "localeCompare", receiver: asStr(r), args: [asStr(argRefs[0]!)], type: F64, loc }, type: DYN, loc },
          loc,
        }],
        else_: null,
        loc,
      },
      { kind: "runtimeFence", code: "SC1090", message: "localeCompare on a dynamic string with an argument that is not a string (Node converts it to a string first) is not supported yet [SC1090 at a dynamic string]", loc }]
    : [{ kind: "runtimeFence", code: "SC1090", message: "localeCompare with a locales or options argument on a dynamic string is not supported yet [SC1090 at a dynamic string]", loc }];
  L.liftedFns.push({
    name,
    params: [{ localId: "r.0", name: "r", type: DYN }, ...argRefs.map((_, i) => ({ localId: `a${i}.0`, name: `a${i}`, type: DYN }))],
    returnType: DYN,
    locals: [{ id: "r.0", name: "r", type: DYN, mutable: false }, ...argRefs.map((_, i) => ({ id: `a${i}.0`, name: `a${i}`, type: DYN, mutable: false }))],
    body: [
      { kind: "if", cond: isStr(r), then: onString, else_: null, loc },
      { kind: "return", value: { kind: "dynInvoke", recv: r, method: "localeCompare", calleeName, args: argRefs, type: DYN, loc }, loc },
    ],
    loc,
  });
  return name;
}

const DYN_PROTO_METHOD_NAMES = new Set([
  // Object.prototype
  "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
  // Function.prototype
  "apply", "bind", "call",
  // Array.prototype (less the dyn-claimed filter/flatMap — still listed:
  // the claim above runs first)
  "at", "concat", "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "pop", "push", "reduce", "reduceRight", "reverse", "shift", "slice", "some", "sort", "splice", "toReversed", "toSorted", "toSpliced", "unshift", "values", "with",
  // String.prototype (the shared-name remainder — the string-only set
  // was claimed above)
  "anchor", "big", "blink", "bold", "codePointAt", "fixed", "fontcolor", "fontsize", "isWellFormed", "italics", "link", "localeCompare", "normalize", "small", "strike", "sub", "sup", "toLocaleLowerCase", "toLocaleUpperCase", "toWellFormed",
  // Number.prototype
  "toExponential", "toFixed", "toPrecision",
]);

/** String.prototype's Annex B HTML methods — the wasm dyn ladder's
 * STR_UNSUPPORTED set (backend/wasm/dynb/names.ts). */
const STR_LEGACY_HTML_METHODS = new Set([
  "anchor", "big", "blink", "bold", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup",
]);

/** The SHARED prototype names scr_dyn_invoke dispatches at runtime (the
 * subset of DYN_PROTO_METHOD_NAMES with a receiver-kind dispatch): the
 * runtime runs the real method for the receiver's kind, throws Node's
 * is-not-a-function where the kind's prototype lacks the name, and
 * fences LOUDLY on real-but-unimplemented pairs. */
/** GH #183/#185: the methods an untyped Map, WeakMap or WeakSet answers
 * from its table (dynb/names.ts's BUILTIN_METHODS). */
const BUILTIN_CONTAINER_METHODS = new Set(["get", "set", "has", "delete", "add", "clear", "forEach", "keys", "values", "entries"]);

/** Is the call's value only iterated: spread (`[...x]`, `f(...x)`), a
 * for-of's iterable, or `Array.from(x)`'s one argument? */
function onlyIterated(call: ts.CallExpression): boolean {
  let n: ts.Node = call;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if (ts.isSpreadElement(p)) return true;
  if (ts.isForOfStatement(p) && p.expression === n) return true;
  return ts.isCallExpression(p) && p.arguments.length === 1 && p.arguments[0] === n &&
    ts.isPropertyAccessExpression(p.expression) && ts.isIdentifier(p.expression.expression) &&
    p.expression.expression.text === "Array" && p.expression.name.text === "from";
}

/** Is the expression's checker type the standard library's Map, WeakMap
 * or WeakSet (a receiver whose dynamic value may be an untyped
 * container)? */
function builtinContainerType(L: Lowerer, node: ts.Expression): boolean {
  const t = L.typeOf(node);
  const sym = t.getSymbol() ?? t.getAliasSymbol();
  if (!sym || !["Map", "WeakMap", "WeakSet"].includes(sym.name)) return false;
  const decls = L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => d.getSourceFile().isDeclarationFile);
}

/** GH #900: more shared prototype names, handed to the runtime dispatch
 * where a TypeScript call site's receiver is dynamic but not by its checker
 * type (call-island.ts); it answers each on an array or a byte array, or
 * stops by name. */
export const DYN_LATE_DISPATCH_METHODS = new Set([
  "findLast", "findLastIndex", "reduce", "reduceRight", "fill", "with",
  "toReversed", "toSorted", "copyWithin", "entries", "keys", "values",
  "hasOwnProperty", "propertyIsEnumerable", "isPrototypeOf",
]);

export const DYN_DISPATCH_METHODS = new Set([
  "apply", "call",
  "push", "pop", "shift", "unshift", "slice", "at",
  "indexOf", "lastIndexOf", "includes", "join", "concat", "reverse", "sort",
  "forEach", "map", "filter", "some", "every", "find", "findIndex",
  // The native-handle receiver surface (SCR_DYN_HANDLE — req/res/socket
  // boxed through the checked-dynamic boundary): these names dispatch on
  // the runtime kind so a boxed IncomingMessage/ServerResponse/Socket
  // routes onto the same entry points the static lowerings use (modeled
  // members) or the loud not-supported ladder (real-but-unmodeled ones).
  // On every other dyn kind they answer exactly what the stored-member
  // path answered (OBJ own members call; the rest throw Node's
  // is-not-a-function).
  "on", "once", "addListener", "removeListener", "off", "removeAllListeners",
  "emit", "prependListener", "prependOnceListener", "listeners", "listenerCount",
  "write", "end", "destroy", "pipe", "unpipe", "resume", "pause",
  "setEncoding", "setDefaultEncoding", "setTimeout", "read", "isPaused",
  "writeHead", "setHeader", "getHeader", "hasHeader", "removeHeader",
  "getHeaders", "getHeaderNames", "appendHeader", "flushHeaders",
  "writeContinue", "writeEarlyHints", "cork", "uncork", "addTrailers",
  "ref", "unref", "address", "setNoDelay", "setKeepAlive", "connect",
  "resetAndDestroy", "destroySoon",
  // The Agent handle's own member (no other dyn prototype declares it,
  // so the remainder keeps the stored-member answers).
  "getName",
  // GH #183/#185: an untyped Map / WeakMap / WeakSet (a dynamic container
  // object) answers these from its table wherever it is reached through a
  // dynamic value (`holder.m.set(k, v)`); on every other kind they answer
  // exactly what the stored-member path did (OBJ own members call; the
  // rest throw Node's is-not-a-function).
  "get", "set", "has", "delete", "add", "clear",
  // GH #900: a byte array's view method; no other dyn prototype declares it.
  "subarray",
  // The netServer half of the handle surface (`let server; server =
  // createServer(...)` — the handle lives in a dyn binding whose
  // closures the checker cannot narrow): listen/close dispatch onto the
  // server ops; no other dyn prototype declares either name, so the
  // remainder keeps the stored-member answers.
  "listen", "close",
  // Promise.prototype (SCR_DYN_PROMISE receivers): the reaction trio
  // rides the fiber machinery (scr_dyn_promise_then); on every other dyn
  // kind then/catch/finally answer the stored-member path (OBJ own
  // members call, the rest throw Node's is-not-a-function).
  "then", "catch", "finally",
  // The h2 session/stream half (SCR_DYNH_H2_SESSION/STREAM — boxed
  // through a mustCall-wrapped listener's parameter): request/respond
  // and the stream/session methods dispatch onto the http2 ops. Names
  // shared with the http/net surface (write/end/close/on/...) are
  // already above; these are the h2-only additions.
  "respond", "respondWithFile", "respondWithFD", "pushStream",
  "request", "sendTrailers", "priority", "settings", "goaway", "ping",
  "additionalHeaders", "altsvc", "origin",
]);

/** STR_METHODS ∪ the regex-form names, MINUS everything Array (or any
 * other dyn kind's prototype) also declares. */
const DYN_STRING_ONLY_METHODS = new Set([
  "charCodeAt", "charAt", "startsWith", "endsWith", "substring", "repeat",
  "trim", "trimStart", "trimEnd", "split", "padStart", "padEnd",
  "toLowerCase", "toUpperCase", "replace", "replaceAll", "match", "matchAll",
  "search",
]);
