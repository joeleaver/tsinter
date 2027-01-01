/* Member reads `recv.name`: the special forms, then the CommonJS, namespace
 * and field reads (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import { lowerExecErrorMember } from "../child-options/exec-error.js";
import { lowerReceiver } from "../isarray-narrowing.js";
import { testedLength } from "../isarray-static-read.js";
import * as ts from "../../ts7/adapter.js";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  JSVAL,
  STRING,
  SrcLoc,
  arrayOf,
} from "../../../ir/nodes.js";
import { liftClassReceiver } from "../class-views.js";
import {
  cjsClassExprWholeExportOf,
  isCjsJsFile,
  isJsSourceFile,
  isModuleExportsAccess,
  isNodeEsmFile,
  locOf,
} from "../../program.js";
import { typedCtorStaticMember } from "../typed-ctor-value.js";
import { lowerProcessVersionsProbe } from "../builtins/process-properties.js";
import { lowerEnumAccess } from "../lower-enums.js";
import { ambientNsRootOf, ambientUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { lowerArrayExtrasRead } from "../array-extras/members.js";
import { expandoMemberRead } from "../lower-expando.js";
import { lowerStaticFieldRead } from "../classes/statics.js";
import { lowerExecCompanionRead } from "../regex/exec-companion.js";
import { lowerStreamStateProperty } from "../stream/properties.js";
import { lowerExpr, lowerStreamObjectProperty } from "./dispatch.js";
import { checkedDynKeyGet } from "./keyed-reads.js";
import { isRequireMainFilename, lowerReplacedExportsRead, lowerCjsExportTableThisMember, realSourcePath } from "./module-reads.js";
import { lowerDynChainTail } from "./dyn-chain.js";
import { chainTailClaimed } from "./optional-chain.js";
import { lowerMatchGroupsRead } from "./regex-groups.js";
import { argumentsCountIsStatic } from "./this-arguments.js";
import { lowerBuiltinCallbackValue } from "../builtins/builtin-callbacks.js";
import { sizeOfTurn } from "../stmts/for-of-collections.js";

/** `recv.name` forms claimed first: `import.meta`, `super.x`, enum members,
 * `require.main.filename`, optional chains, island receivers and match-result
 * companions. Undefined for any other member read. */
export function lowerMemberSpecialForm(
  L: Lowerer,
  expr: ts.PropertyAccessExpression,
  loc: SrcLoc,
): IrExpr | undefined {
  // `c.size` in a loop over Sets and Maps of different types.
  const size = sizeOfTurn(L, expr);
  if (size !== null) return size;
  // `import.meta.main` (Node 24): true exactly in the module Node was
  // started with — the build's entry; a compile-time constant.
  if (ts.isMetaProperty(expr.expression) && expr.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      expr.expression.name.text === "meta" && expr.name.text === "main") {
    return { kind: "boolLit", value: expr.getSourceFile().fileName === L.entry.fileName, type: BOOL, loc: locOf(expr) };
  }
  // `super.x`: the base chain's GETTER, called directly (super
  // dispatch is static in JS — never through the dynamic class).
  // super.method() calls are routed at the call site; a bare super
  // property read lands here.
  if (expr.expression.kind === ts.SyntaxKind.SuperKeyword) {
    return L.lowerSuperAccessorRead(expr);
  }
  // `import.meta.url` / `.filename` / `.dirname`: per-MODULE
  // compile-time constants, the module's SOURCE location at build time,
  // symlinks resolved as Node's loader resolves them (SEMANTICS.md
  // S139: Node's exact values when the binary runs beside the tree it
  // was built from; they do not follow a moved binary). In a CommonJS
  // module Node refuses the whole file at parse ("Cannot use
  // 'import.meta' outside a module"), so the build refuses by name.
  // The rest of import.meta (resolve, the object itself) keeps the
  // module-loader fence.
  if (
    ts.isMetaProperty(expr.expression) &&
    expr.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    expr.expression.name.text === "meta" &&
    (expr.name.text === "url" || expr.name.text === "filename" || expr.name.text === "dirname")
  ) {
    if (!isNodeEsmFile(expr.getSourceFile())) {
      L.unsupported(
        "SC1090",
        expr,
        "'import.meta' in a CommonJS module (Node refuses the file: SyntaxError: Cannot use 'import.meta' outside a module)",
      );
    }
    const file = realSourcePath(expr.getSourceFile().fileName);
    const value =
      expr.name.text === "url" ? pathToFileURL(file).href : expr.name.text === "filename" ? file : dirname(file);
    return { kind: "strLit", value, type: STRING, loc: locOf(expr) };
  }
  // Enum member reads (`E.A`) fold to their compile-time constants —
  // claimed FIRST so no receiver-shaped path (records, islands, the
  // identifier fence on the enum object) sees them. lower-enums.ts.
  {
    const en = lowerEnumAccess(L, expr);
    if (en) return en;
  }
  // Item 10: `Float32Array.name` / `.length` / `.BYTES_PER_ELEMENT`
  // fold to Node's constants (typed-ctor-value.ts).
  {
    const tc = typedCtorStaticMember(L, expr);
    if (tc) return tc;
  }
  // `require.main.filename` / `require.main?.filename` — CommonJS
  // entry-module identity: in a compiled binary require.main IS the
  // entry module (never undefined in a CJS graph, so the chain's guard
  // folds away), and its filename is the ENTRY file's real path —
  // Node's exact value when the same tree runs in place, exactly the
  // __filename stance. Checked BEFORE the optional-chain gate: the
  // checker types the chain `string | undefined`, but the value is a
  // compile-time string.
  if (isRequireMainFilename(L, expr)) {
    return { kind: "strLit", value: L.entry.fileName, type: STRING, loc };
  }
  // Optional chaining `a?.b`: the guard lowers here (a tag test around
  // the plain property lowering that follows); the handled marker keeps this
  // re-entrant dispatch from looping.
  if (expr.questionDotToken && !L.chainHandled.has(expr)) {
    // (`process.versions?.electron`: versions is never nullish, and the
    // probe reads undefined — no guard to build.)
    const probe = lowerProcessVersionsProbe(L, expr);
    if (probe) return probe;
    return L.lowerOptionalChain(expr);
  }
  // `a?.b.c` — the tail of a chain whose token sits deeper: the whole
  // tail short-circuits with the guard.
  if (!expr.questionDotToken && chainTailClaimed(L, expr)) {
    return L.lowerOptionalChain(expr);
  }
  const dynTail = lowerDynChainTail(L, expr);
  if (dynTail !== null) return dynTail;
  // Island receiver: o.x is an engine property read (getProp may throw
  // — reading off null/undefined — bridged catchably like everything
  // at the boundary). `o?.x` arrives here too, through the chain
  // lowering's re-dispatch (a questionDotToken past the gate above is
  // always chain-handled; the receiver reads back as the chain's
  // bound handle).
  // One world (U1b): `s._readableState.<name>` types its inner access
  // 'any' (an island receiver now) — the state-read surface claims it
  // first, as it did over the checked-dynamic spelling.
  if (L.sharedDynamic) {
    const state = lowerStreamStateProperty(L, expr);
    if (state) return state;
  }
  // GH #135: `arguments.constructor` is Object in Node; this tier's
  // `arguments` is an array (SEMANTICS.md S081), whose constructor
  // would answer Array — refused by name rather than answered wrong.
  if (
    expr.name.text === "constructor" &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "arguments" &&
    (L.checker.getSymbolAtLocation(expr.expression)?.declarations ?? []).length === 0
  ) {
    L.unsupported("SC1090", expr, "reading 'constructor' of a function's 'arguments' object (Node answers Object; this tier's arguments is an array, SEMANTICS.md S081)");
  }
  const testedLen = expr.name.text === "length" ? testedLength(L, expr) : null;
  if (testedLen !== null) return testedLen;
  if (L.isIslandExpr(expr.expression)) {
    // (A typed class instance behind the checker's `any`: its live view,
    // made while lowering — liftClassReceiver.)
    const receiver = liftClassReceiver(L, lowerReceiver(L, expr.expression));
    // The checker said 'any' but the VALUE lives in the checked-dynamic tree (`this`
    // in a plain JS function — dyn.this — or a checked-dynamic local
    // behind an any-typed spelling): the property read is the checked-dynamic tree's
    // own keyed read, dyn results and dyn chains exactly like every
    // checked-dynamic member access (a nullish receiver throws V8's
    // catchable TypeError, exactly Node). Never a jsOp over a dyn —
    // the two dynamic worlds don't share a value representation.
    if (receiver.type.kind === "dyn") {
      return checkedDynKeyGet(L, {
        kind: "dynKeyGet",
        key: { kind: "strLit", value: expr.name.text, type: STRING, loc },
        value: receiver,
        type: DYN,
        loc,
      });
    }
    const read: IrExpr = { kind: "jsOp", op: "getProp", name: expr.name.text, args: [receiver], type: JSVAL, loc };
    // A member the .d.ts DECLARES as a primitive exits eagerly to that
    // static type (`f.mediaType` on a package handle IS a string):
    // primitives copy by value across the boundary — no aliasing, no
    // cost — and every static consumer (intrinsics, templates,
    // comparisons) works on the result. Trust-but-verify: a lying
    // declaration throws the catchable TypeError instead of smuggling
    // a mistyped handle into string ops. A Uint8Array member exits the
    // same way (`result.audio.uint8Array` — the generated-media
    // payload) as a validated u8 COPY, the boundary's aliasing stance
    // (divergences 44/45; engine Buffers pass — they ARE Uint8Arrays).
    // Other composites stay handles (eager JSON copies would change
    // aliasing), and chain-handled reads stay jsval (the chain's unit
    // path is the engine's undefined — see lowerOptionalChain).
    if (!expr.questionDotToken) {
      const declared = L.mapTypeOf(L.typeOf(expr));
      if (
        declared &&
        (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string" ||
          (declared.kind === "bytes" && declared.elem === "u8"))
      ) {
        return { kind: "jsExit", value: read, type: declared, loc };
      }
    }
    return read;
  }
  // `m.groups` on a match result whose regex is statically known:
  // the compile-time record projection over the honest slice (or
  // Node's undefined when the pattern has no named groups) — see
  // lowerMatchGroupsRead.
  // Board #301: `.index` / `.input` / `.groups` of an exec/match result
  // binding with hidden companions (regex/exec-companion.ts).
  {
    const c = lowerExecCompanionRead(L, expr);
    if (c !== null) return c;
  }
  {
    const g = lowerMatchGroupsRead(L, expr);
    if (g !== null) return g;
  }
  // `m.index` on a for-of-over-matchAll binding reads the companion-
  // index array at this iteration's cursor — always a number: every
  // drained row matched, so the lib's `.index` is never undefined
  // here (lowerForOfMatchAll).
  if (expr.name.text === "index" && !expr.questionDotToken && ts.isIdentifier(expr.expression)) {
    const sym = L.checker.getSymbolAtLocation(expr.expression);
    const companion = sym !== undefined ? L.matchAllIndexBindings.get(sym) : undefined;
    if (companion !== undefined) {
      return {
        kind: "arrayGet",
        arr: { kind: "varRef", localId: companion.idxsLocalId, type: arrayOf(F64), loc },
        index: { kind: "varRef", localId: companion.curLocalId, type: F64, loc },
        type: F64,
        loc,
      };
    }
  }
  return undefined;
}

/** `arguments.length`, the CommonJS and namespace-qualified reads, and the
 * field-read chain (record fields, builtin and stdlib properties). Undefined
 * for any other member read. */
export function lowerMemberModuleOrField(
  L: Lowerer,
  expr: ts.PropertyAccessExpression,
  loc: SrcLoc,
): IrExpr | undefined {
  // `arguments.length` in a TYPED function whose signature is
  // FIXED-ARITY (no optional/default/rest parameters): tsc enforces
  // exact arity at every DIRECT call site and call/apply/bind
  // indirection is fenced, so where every invocation is such a call
  // (argumentsCountIsStatic proves it) the actual count IS the
  // declared count — a compile-time constant. Anywhere else (a value,
  // a callback, a wider signature) the count is a runtime fact and
  // the read refuses (GH #22). Arrows don't bind `arguments` (the walk
  // skips them, exactly JS's scoping); variable-arity signatures keep
  // the fence (the count would need a hidden argc). The JS-source
  // variadic `arguments` object (dynRest) was claimed at identifier
  // lowering.
  if (
    expr.name.text === "length" &&
    !expr.questionDotToken &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === "arguments" &&
    !L.ctx.argumentsLocal &&
    L.typeOf(expr.expression).getSymbol()?.name === "IArguments" &&
    L.isStdlibSymbol(L.typeOf(expr.expression).getSymbol())
  ) {
    let fn: ts.Node | undefined = expr.parent;
    while (
      fn !== undefined &&
      !ts.isFunctionDeclaration(fn) && !ts.isFunctionExpression(fn) &&
      !ts.isMethodDeclaration(fn) && !ts.isConstructorDeclaration(fn) &&
      !ts.isGetAccessorDeclaration(fn) && !ts.isSetAccessorDeclaration(fn)
    ) {
      fn = ts.isSourceFile(fn) ? undefined : fn.parent;
    }
    if (fn !== undefined) {
      // A `this:` parameter is a type annotation, never an argument;
      // a `void`-typed parameter may be omitted by the caller (tsc's
      // trailing-void rule), so its count is not fixed.
      const realParams = (fn as ts.FunctionLikeDeclaration).parameters.filter(
        (p) => !(ts.isIdentifier(p.name) && p.name.text === "this"),
      );
      const voidish = (p: ts.ParameterDeclaration): boolean =>
        p.type !== undefined &&
        (p.type.kind === ts.SyntaxKind.VoidKeyword ||
          (ts.isUnionTypeNode(p.type) && p.type.types.some((t) => t.kind === ts.SyntaxKind.VoidKeyword)));
      const fixedArity = realParams.every(
        (p) => p.questionToken === undefined && p.initializer === undefined &&
          p.dotDotDotToken === undefined && !voidish(p),
      );
      // Board #164: only TypeScript enforces the arity — a JavaScript
      // caller may pass any count (`m(1, 2)` on a parameterless method
      // is legal JS), so a JS-source function never folds. And tsc
      // enforces it only at DIRECT calls: a function taken as a value
      // reaches callers that pass more than it declares — every
      // builtin callback slot (`[1, 2].map(function () { ... })` gets
      // element, index and array), any wider function-typed slot TS
      // assignability admits, a method reached through a base or
      // structural type that declares more parameters (GH #22) — so
      // the fold needs argumentsCountIsStatic's proof first.
      const jsSource = isJsSourceFile(fn.getSourceFile());
      if (fixedArity && !jsSource && !argumentsCountIsStatic(L, fn as ts.FunctionLikeDeclaration)) {
        L.unsupported(
          "SC1090",
          expr,
          "'arguments.length' in a function that can be called with more arguments than it declares (it is used as a value, passed as a callback, or reachable through a wider signature — the count is not static there)",
        );
      }
      if (fixedArity && !jsSource) {
        return {
          kind: "numLit",
          value: realParams.length,
          type: F64,
          loc,
        };
      }
      L.unsupported(
        "SC1090",
        expr,
        jsSource
          ? "'arguments.length' in a JavaScript method, constructor or accessor (callers may pass any count, which this function has no hidden argc for)"
          : "'arguments.length' in functions with optional, default, or rest parameters (the count varies per call — a fixed-arity signature folds to a constant)",
      );
    }
  }
  // CommonJS namespace binding (`const lib = require("./lib.js")`):
  // `lib.member` IS the member — the export table is alias plumbing,
  // so the NAME resolves exactly like a bare identifier reference
  // (resolveValueSymbol lands on the exporter's declaration and every
  // existing path — globals, function values, classes — applies).
  if (!expr.questionDotToken && L.cjsLocalModuleBindingOf(expr.expression)) {
    // A binding whose dep is a class-expression WHOLE export
    // (`module.exports = class {…}`): the member surface is the
    // CLASS's — `C.name` folds to NamedEvaluation's answer and own
    // statics read their globals (lowerStaticFieldRead resolves the
    // binding through the expression's own symbol). The plain
    // member-name delegation below would resolve `name` against the
    // stdlib var instead — a wrong VALUE, not a fence. Unknown
    // members fall through to the delegation (expando statics ride
    // their pre-registered export globals).
    const viaClass = lowerStaticFieldRead(L, expr);
    if (viaClass) return viaClass;
    return lowerExpr(L, expr.name);
  }
  // `module.exports` READ in a CommonJS file whose whole export IS a
  // class expression (`module.exports = class …{}`): the read answers
  // the class VALUE — `new module.exports()` inside the module is the
  // requirer's `new C()` spelled locally. Top-level reads ABOVE the
  // assignment fall through to their existing fences (Node still
  // answers the original export object there); function bodies
  // resolve unconditionally — they run after the module evaluated,
  // the same approximation identifier exports already make. Every
  // other module.exports read keeps its existing story.
  if (!expr.questionDotToken && isModuleExportsAccess(expr) && isCjsJsFile(expr.getSourceFile())) {
    const whole = cjsClassExprWholeExportOf(expr.getSourceFile());
    if (whole) {
      let inBody = false;
      for (let p: ts.Node = expr.parent; !ts.isSourceFile(p); p = p.parent) {
        if (ts.isFunctionLike(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) {
          inBody = true;
          break;
        }
      }
      if (inBody || expr.getStart() > whole.stmt.getEnd()) {
        return L.classValueRef(L.lowerClassExpressionInfo(whole.classExpr), expr);
      }
    }
  }
  // `module.exports.Sub` / `exports.Sub` READ in the same module: an
  // EXPRESSION-valued member rides its pre-registered export global —
  // exactly what requirers see through `require('./x').Sub`, and the
  // global IS the storage every `exports.Sub =` statement assigns, so
  // the read is Node's live member. Identifier-valued members have no
  // global (pure alias plumbing) and fall through unchanged; write
  // positions belong to the export-assignment machinery.
  {
    const sf = expr.getSourceFile();
    const cjsMemberRecv =
      isModuleExportsAccess(expr.expression) ||
      (ts.isIdentifier(expr.expression) &&
        expr.expression.text === "exports" &&
        !L.resolveLocal(expr.expression) &&
        !L.globalOf(expr.expression));
    const writePos =
      ts.isBinaryExpression(expr.parent) &&
      expr.parent.left === expr &&
      expr.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (!expr.questionDotToken && cjsMemberRecv && !writePos && isCjsJsFile(sf)) {
      const sym =
        L.checker.getSymbolAtLocation(expr.name) ??
        L.cjsModuleExportSymbol(sf, expr.name.text);
      const resolved =
        sym !== undefined && sym.flags & ts.SymbolFlags.Alias
          ? L.checker.getAliasedSymbol(sym)
          : sym;
      const g =
        (sym ? L.globalsBySymbol.get(sym) : undefined) ??
        (resolved ? L.globalsBySymbol.get(resolved) : undefined);
      if (g) return { kind: "varRef", localId: g.id, type: g.type, loc };
    }
  }
  // Namespace-qualified reads (`N.x`, `A.B.C.f`, import= alias
  // chains): the member is a compile-time-known declaration of a
  // lowered namespace block — it resolves exactly like a bare
  // identifier reference (globals, function values, classes), guarded
  // by the namespace source-order fences (namespaces/order-fences.ts).
  if (!expr.questionDotToken) {
    const nsMember = nsMemberIdentOf(L, expr);
    if (nsMember) {
      const memberSym = L.checker.getSymbolAtLocation(nsMember);
      if (memberSym) fenceEarlyNsMemberRef(L, expr, memberSym);
      return lowerExpr(L, nsMember);
    }
    // Expando function members (`foo.bar` after `foo.bar = 12`): the
    // member's module global (lower-expando.ts), before the ambient-
    // namespace fence — a declare-namespace merge over a real function
    // (`declare namespace Foo { var baz: number }` + `function Foo`)
    // reads its assigned members, not the ambient ReferenceError.
    {
      const ex = expandoMemberRead(L, expr);
      if (ex) return L.maybeNarrow(ex, expr);
    }
    // An AMBIENT namespace receiver (`M.x` where only `declare
    // namespace M` exists): the namespace object never exists at
    // runtime — Node's exact catchable ReferenceError at the access,
    // the ambient `declare const` stance.
    const ambientRoot = ambientNsRootOf(L, expr.expression);
    if (ambientRoot !== null) {
      const t = ambientUndefReadType(L, expr);
      if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
    }
  }
  // `exports.<name>` READS in a module whose export object was
  // REPLACED (`module.exports = ...`): `exports` still references the
  // ORIGINAL object — Node's aliasing rule — so when nothing ever
  // attached this name to it (`exports.<name> =` nowhere in the
  // file), the honest answer is undefined. tsc types the read off the
  // REPLACEMENT (its CJS model is identity-blind), which is exactly
  // the silent divergence this lowering closes. Reads in modules with
  // real `exports.<name> =` attachments keep their fences.
  {
    const ex = lowerReplacedExportsRead(L, expr);
    if (ex) return ex;
  }
  // `this.<name>` inside a CJS export-table getter: Node binds the
  // receiver to module.exports — the read is the sibling getter's
  // lifted call.
  {
    const tm = lowerCjsExportTableThisMember(L, expr);
    if (tm) return tm;
  }
  const handled =
    L.lowerProcessEnvGet(expr) ??
    L.lowerServerProperty(expr) ??
    // diagnostics_channel Channel receivers — name/hasSubscribers
    // over the f64 channel handle.
    L.lowerDcChannelProperty(expr) ??
    // TracingChannel receivers — the five event channels and
    // hasSubscribers over the f64 tracing handle.
    L.lowerDcTracingChannelProperty(expr) ??
    L.lowerTestCtxProperty(expr) ??
    L.lowerProcessProperty(expr) ??
    L.lowerProcessStreamProperty(expr) ??
    L.lowerFsConstantsProperty(expr) ??
    // http2.constants.NGHTTP2_CANCEL (any constants-object spelling):
    // the baked-literal table.
    L.lowerBuiltinConstantsProperty(expr) ??
    // Builtin namespace imports (`path.sep`, `os.EOL`,
    // `fs.constants.R_OK` where the root is `import * as ...`): the
    // same constants and per-member fences as named builtin imports.
    L.lowerNamespaceBuiltinProperty(expr) ??
    L.lowerJsonProperty(expr) ??
    lowerExecErrorMember(L, expr) ??
    L.lowerErrorCodeProperty(expr) ??
    // Number./Math. statics as array-method callbacks (the wrapper).
    lowerBuiltinCallbackValue(L, expr) ??
    L.lowerNumberStaticProperty(expr) ??
    L.lowerMathProperty(expr) ??
    // An array-extending interface's named member (array-extras/).
    lowerArrayExtrasRead(L, expr) ??
    L.lowerIntrinsicProperty(expr) ??
    // The _readableState/_writableState scalar READS (the suite's
    // asserts) — checked before the generic stream property surface:
    // the inner access maps no type of its own.
    lowerStreamStateProperty(L, expr) ??
    lowerStreamObjectProperty(L, expr) ??
    L.lowerUnionProperty(expr) ??
    L.lowerFieldRead(expr);
  // A union-typed field read narrows like an identifier when the
  // checker has narrowed this use to one arm.
  if (handled) return L.maybeNarrow(handled, expr);
  return undefined;
}
