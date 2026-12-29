/* Ambient global bindings read the global object (wasm and wasm-native,
 * library mode included).
 *
 * `declare const k: number;` and `declare function hostAdd(a: number):
 * number;` define nothing: Node erases them, so every use of the name is a
 * lookup on the global object. What the program (or a JavaScript module, or
 * the host) put there is what the use sees; a name nothing put there throws
 * Node's catchable `ReferenceError: <name> is not defined`. This module
 * lowers exactly that, on the lanes that model the global object
 * (objmodel/shared.ts omActive):
 *
 *   - a READ (`k`, `pw.field`, `pw.a.b`) is the global object's property,
 *     read live at each use: each member step reads the live object too,
 *     and only the finished value crosses into typed code, through the
 *     tier's checked conversions (Lowerer.coerceToExpected);
 *   - a CALL (`hostAdd(1)`, `pw.registerSystem(f)`, `pw.a.m()`) calls the
 *     live function value with its arguments marshaled in (a method call
 *     passes its receiver as `this`), and its result crosses back the same
 *     way;
 *   - `typeof k` answers "undefined" for a name nothing defined, as Node
 *     does for an unresolvable reference;
 *   - a statement `k = v` writes the global object's property (strict code
 *     throws the ReferenceError when nothing defined it, sloppy code
 *     creates it), and a statement `pw.a.b = v` writes the live member.
 *     Compound and update writes (`k += 1`, `k++`, `pw.count += 1`) and an
 *     assignment used as a value (`(k = 10)`) are not lowered here: they
 *     keep the build-time refusals of their ordinary lowering (SC1090,
 *     named by site). An `any`-typed global is the live dynamic object, so
 *     its members take every write form.
 *
 * The crossing is the tier's checked conversion of a dynamic value, so a
 * value of a type other than the declared one ends the program at the
 * SC1100 fence where Node would carry on with it: that is SEMANTICS.md
 * S009 (a checked cast validates) as amended by S122 (the failed check
 * ends the program), not a new divergence.
 *
 * A use whose finished value is a typed heap value (a record, an array, an
 * instance of a viewable class, or a union of one of them with
 * `undefined`/`null`, strings, numbers or booleans, which cross by value:
 * ambient-own-view.ts) never copies it: such a value is one the
 * program shared with dynamic code (SEMANTICS.md S115: a typed composite
 * handed to dynamic code is its live view), so the crossing takes the
 * program's own view of exactly that type back by reference, `undefined`
 * as the slot's undefined (S119), and ends the program at S115's named
 * fence for anything else (a value dynamic code built, a view of another
 * type): the same exit every dynamic value takes into such a slot, never a
 * copy that writes or identity tests could tell from the original.
 * A call landing there asks for its result's view (`viewResult`,
 * island-views/view-results.ts): a compiled function stored on the global
 * object answers it with its result's live view, a fresh literal included,
 * where it would answer other dynamic callers with a plain copy.
 * A call whose result is such a value ends the chain (endsAtResult): used
 * directly as a receiver (`f().map(cb)`), it takes the same exit as `const
 * r = f()`, and the member access lowers on the typed value.
 *
 * A use whose finished value has no checked conversion (an interface of
 * methods held as a value, an unregistered class) keeps the never-defined
 * lowering of namespaces/ambient-reads.ts (nsUndefRead), guarded here: when the
 * name IS defined at run time, that use stops by name (SC1090) instead of
 * throwing a ReferenceError Node would not throw. The same guard covers the
 * other ambient roots that lowering serves (namespaces, classes, enums,
 * decorators).
 *
 * The global object's Object.prototype members (`toString`, ...) resolve
 * through its prototype in Node; an ambient global spelled like one is
 * refused by name rather than guessed, on every path (refuseProtoName).
 *
 * Which names these are is the type-stripping model of
 * program/strip-model.ts: a name with no surviving declaration. The same
 * model decides the module-level cases before lowering
 * (program/stripped-exports.ts): an `export declare const ek` is erased
 * with its statement, so a named import of it is Node's link-time
 * SyntaxError, a namespace read (`ns.ek`) is Node's undefined (refused by
 * name), and a local `export { ek }` of it is V8's parse-time SyntaxError.
 * `export default ek` is no erasure: it binds `default` and reads `ek` off
 * the global object when the module runs (erased-default-export.ts).
 *
 * Library-mode host imports are module members of `declare module "<host>"`
 * declarations, never globals, so they are not ambient globals here: their
 * hostCall lowering (lower-host.ts) answers them, and an import binding
 * shadows any global of the same name. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { locOf } from "../program.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { BOOL, DYN, JSVAL, STRING, VOID, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { globalObjectValue } from "./objmodel/builtin-box.js";
import { soleValueArm } from "./unit-arm-exit.js";
import { omActive } from "./objmodel/shared.js";
import { viewableClass } from "./class-views.js";
import { isStrictCodeAt } from "./calls/fn-decls.js";
import { calleeNameOf, v8Source } from "./calls/call-printer.js";
import { declLeavesBinding, isTypeWorldDecl } from "../program/strip-model.js";
import { crossesAsOwnView, crossesBesideScalars, isObjectBesideScalars, ownViewExit } from "./ambient-own-view.js";
import { askForView } from "./island-views/view-results.js";
import { stdlibGlobalNameOf } from "./surfaces/provenance.js";
import { ambientUndefinedFnSymbolOf } from "./namespaces/ambient-reads.js";

/** Object.prototype's own names: an ambient global spelled like one would
 * read the prototype's member in Node (the global object inherits it). */
const OBJECT_PROTO_NAMES = new Set([
  "constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
  "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
]);

function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** Steps through the assertion forms that change only the checker's view. */
function stripAssertions(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertion(x)) {
      x = x.expression;
      continue;
    }
    return x;
  }
}

/** The expression `e` is the receiver or callee of (through parens and
 * assertions, as chainOf strips them), or undefined. */
function outerOf(e: ts.Expression): ts.Expression | undefined {
  let p: ts.Node | undefined = e.parent;
  let inner: ts.Node = e;
  while (p !== undefined && (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertion(p))) {
    inner = p;
    p = p.parent;
  }
  if (p === undefined) return undefined;
  if ((ts.isPropertyAccessExpression(p) || ts.isCallExpression(p)) && p.expression === inner) return p;
  return undefined;
}

function parentOf(n: ts.Node): ts.Node | undefined {
  let p = n.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) p = p.parent;
  return p;
}

/** Is `d` a declaration in a global scope: a file's top level, or a
 * `declare global { }` block? (Members of a `declare module "x"` or a
 * namespace are reached through their container, never as globals.) */
function globalScoped(d: ts.Node): boolean {
  let p: ts.Node | undefined = d.parent;
  if (p !== undefined && ts.isVariableDeclarationList(p)) p = p.parent;
  if (p !== undefined && ts.isVariableStatement(p)) p = p.parent;
  if (p === undefined) return false;
  if (ts.isSourceFile(p)) return true;
  if (!ts.isModuleBlock(p)) return false;
  const md = p.parent;
  return md !== undefined && ts.isModuleDeclaration(md) && ts.isIdentifier(md.name) && md.name.text === "global";
}

/** Is `d` declared where the program owns it: not the standard library or
 * @types/node, not an npm package's declarations (those describe values the
 * package or the runtime defines, and keep their own lowerings), and in a
 * global scope? */
export function ambientGlobalDeclSite(L: Lowerer, d: ts.Node): boolean {
  const sf = d.getSourceFile();
  return !L.isStdlibFile(sf) && !L.isNpmFile(sf) && globalScoped(d);
}

/** The symbol behind `ident` when it names an ambient global binding this
 * lane reads off the global object: no declaration of it survives type
 * stripping (program/strip-model.ts: Node's scope lookup passes it by and
 * reaches the global object), its type-world merge partners aside, and
 * every value declaration is a `declare const`/`let`/`var` (an ambient
 * const's literal initializer is erased with it) or a `declare function`,
 * declared where the program owns it at a global scope
 * (ambientGlobalDeclSite). Other erased forms (`declare class`, `declare
 * enum`, `declare namespace`) keep their own never-defined lowerings,
 * guarded (guardAmbientThrow). Resolution is a probe: no deferred
 * diagnostics flush (the ambientUndefVarRootOf guard). */
export function ambientGlobalSymbolOf(L: Lowerer, ident: ts.Identifier): ts.Symbol | null {
  if (!omActive(L)) return null;
  const wasCollecting = L.collecting;
  L.collecting = true;
  let sym: ts.Symbol | null;
  try {
    sym = L.resolveValueSymbol(ident);
  } finally {
    L.collecting = wasCollecting;
  }
  return sym !== null && isAmbientGlobalSymbol(L, sym) ? sym : null;
}

/** Is `sym` an ambient global binding (ambientGlobalSymbolOf's test, on a
 * symbol already resolved: a bare name's, or the member symbol of
 * `globalThis.k`, which for a `declare var`/`declare function` global is
 * the same symbol)? */
export function isAmbientGlobalSymbol(L: Lowerer, sym: ts.Symbol): boolean {
  if (!omActive(L) || L.isStdlibSymbol(sym) || L.trapBindings.has(sym)) return false;
  let saw = false;
  for (const d of L.checker.declarationsOf(sym)) {
    if (isTypeWorldDecl(d)) continue;
    if (declLeavesBinding(d)) return false;
    if (ts.isVariableDeclaration(d)) {
      if (!ts.isIdentifier(d.name)) return false;
    } else if (!ts.isFunctionDeclaration(d)) {
      return false;
    }
    if (!ambientGlobalDeclSite(L, d)) return false;
    saw = true;
  }
  return saw;
}

/* ── chains ─────────────────────────────────────────────────────────── */

type Chain =
  | { kind: "root"; id: ts.Identifier }
  /** `globalThis.k` (or `global.k`) naming an ambient global: a property
   * read of the global object, so a name nothing defined reads undefined
   * (no ReferenceError, unlike the bare name). `id` is the member name. */
  | { kind: "gprop"; node: ts.PropertyAccessExpression; id: ts.Identifier }
  | { kind: "get"; node: ts.PropertyAccessExpression; name: string; base: Chain }
  | { kind: "call"; node: ts.CallExpression; base: Chain };

/** A call's arguments in the shape the live chain lowers: positional ones,
 * then at most one spread, last (jsOp callSpread's modeled shape, as for
 * any island callee — GH #725: `pw_log(...args)` on a rest global). */
function chainArgsFit(call: ts.CallExpression): boolean {
  const spreadAt = call.arguments.findIndex(ts.isSpreadElement);
  return spreadAt < 0 || spreadAt === call.arguments.length - 1;
}

/** `e` as a chain over an ambient global: the name itself, `.name` member
 * reads and calls (no optional links; a spread argument only last). */
function chainOf(L: Lowerer, e: ts.Expression): Chain | null {
  const x = stripAssertions(e);
  if (ts.isIdentifier(x)) return ambientGlobalSymbolOf(L, x) !== null ? { kind: "root", id: x } : null;
  if (ts.isPropertyAccessExpression(x)) {
    if (x.questionDotToken !== undefined || !ts.isIdentifier(x.name)) return null;
    if (globalThisAmbientMember(L, x)) return { kind: "gprop", node: x, id: x.name };
    const base = chainOf(L, x.expression);
    return base === null || endsAtResult(L, base) ? null : { kind: "get", node: x, name: x.name.text, base };
  }
  if (ts.isCallExpression(x)) {
    if (x.questionDotToken !== undefined || !chainArgsFit(x)) return null;
    const base = chainOf(L, x.expression);
    return base === null || endsAtResult(L, base) ? null : { kind: "call", node: x, base };
  }
  return null;
}

/** Does the chain end at `base`, a call whose result is a record, an array
 * or a viewable class instance (alone or with `undefined`/`null`)? Such a
 * result is a value, not a live path into the global object: it crosses
 * into its declared type through the own-view exit (ambient-own-view.ts),
 * exactly as when the program binds it to a local first, and the member
 * reads, method calls and element accesses on it lower on that typed value
 * (SEMANTICS.md S115, ambient-global note). The live chain stays when the
 * typed lowering has nothing to run over the rest of it (liveRestAbove). */
function endsAtResult(L: Lowerer, base: Chain): boolean {
  if (base.kind !== "call") return false;
  const t = useTypeOf(L, base.node);
  if (t === undefined || t === null || !crossesAsOwnView(L, t)) return false;
  return !liveRestAbove(L, base.node);
}

/** Along the `.name` reads and calls above `call` that the live chain
 * would claim (chainOf's shapes), is there a read the typed value cannot
 * serve: one off a receiver whose type has no typed form, or a callable
 * member (a method signature, possibly generic, or a function-typed field)
 * of a record, which holds no method to call? Those keep the whole chain
 * live, as before call results ended it (corpus 2591: a never-defined
 * global's `chain(1).map(cb)` throws Node's ReferenceError). */
function liveRestAbove(L: Lowerer, call: ts.CallExpression): boolean {
  let cur: ts.Expression = call;
  for (;;) {
    const p = outerOf(cur);
    if (p !== undefined && ts.isPropertyAccessExpression(p) && p.questionDotToken === undefined && ts.isIdentifier(p.name)) {
      const recv = L.mapTypeOf(L.typeOf(cur));
      if (recv === null) return true;
      const arm = recv.kind === "union" ? soleValueArm(L, recv.unionId) : recv;
      if (arm !== null && arm.kind === "record" && L.checker.getCallSignatures(L.typeOf(p)).length > 0) return true;
      cur = p;
    } else if (p !== undefined && ts.isCallExpression(p) && p.questionDotToken === undefined && !p.arguments.some(ts.isSpreadElement)) {
      cur = p;
    } else {
      return false;
    }
  }
}

function rootOf(c: Chain): ts.Identifier {
  return c.kind === "root" || c.kind === "gprop" ? c.id : rootOf(c.base);
}

/** Is `e` the global object itself, spelled `globalThis` or `global` (or a
 * local alias of it), on a lane that models the global object? */
export function isGlobalThisRef(L: Lowerer, e: ts.Expression): boolean {
  const x = stripAssertions(e);
  return omActive(L) && ts.isIdentifier(x) && stdlibGlobalNameOf(L, x) === "globalThis";
}

/** Is `pa` (`globalThis.k`) a member access naming an ambient global
 * (isAmbientGlobalSymbol): a `declare var`/`declare function` global the
 * program owns, which `typeof globalThis` lists as its own member? */
export function globalThisAmbientMember(L: Lowerer, pa: ts.PropertyAccessExpression): boolean {
  if (pa.questionDotToken !== undefined || !ts.isIdentifier(pa.name) || !isGlobalThisRef(L, pa.expression)) return false;
  const sym = L.checker.getSymbolAtLocation(pa.name);
  return sym !== undefined && isAmbientGlobalSymbol(L, sym);
}

/** The ambient global `e`'s evaluation reads first (the root of a
 * member/element/call chain), or null. For sites that lower only the
 * never-defined story (a decorator expression, whose application has no
 * lowering): they emit the root's guarded throw (nsUndefRead), which stops
 * by name when the global object does define it. */
export function ambientGlobalRootOf(L: Lowerer, e: ts.Expression): ts.Identifier | null {
  let r = stripAssertions(e);
  for (;;) {
    if (ts.isPropertyAccessExpression(r) || ts.isElementAccessExpression(r) || ts.isCallExpression(r)) r = stripAssertions(r.expression);
    else break;
  }
  return ts.isIdentifier(r) && ambientGlobalSymbolOf(L, r) !== null ? r : null;
}

/** The type a claimed use crosses into: null when its value is discarded
 * (an expression statement, or a void result: the dynamic value stands, as
 * for any dynamic call), undefined when no checked conversion reaches the
 * use's type. A type whose own identity a foreign .d.ts declares (one
 * beside the JavaScript it describes, or a package's: a `declare
 * function`'s type, an interface) has no mapping of its own (map-type-structural.ts,
 * program-dts.ts: its values are the dynamic world's); such a use crosses
 * into the slot it lands in, its contextual type (`const f: (a: number) =>
 * number = hostAdd`), when that maps. A program-owned .d.ts's types map
 * like the program's own. */
function useTypeOf(L: Lowerer, e: ts.Expression, ownView = true): IrType | null | undefined {
  const mapped = landingTypeOf(L, e);
  if (mapped === null || mapped === undefined) return mapped;
  if (mapped.kind === "jsval" || mapped.kind === "dyn") return mapped;
  // A record or array (alone or with undefined/null) crosses only as the
  // value itself, never as a composed root; a class instance also crosses
  // by value (crossesByValue), so a chain may compose over it.
  if (crossesAsOwnView(L, mapped) && !crossesByValue(L, mapped)) return ownView ? mapped : undefined;
  if (!crossesByValue(L, mapped)) return undefined;
  const probe = L.coerceToExpected({ kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc: locOf(e) }, mapped);
  return probe.type.kind === "jsval" ? undefined : mapped;
}

/** The type a use's value lands in: null when it is discarded, undefined
 * when neither the use's type nor its slot's maps (useTypeOf). */
function landingTypeOf(L: Lowerer, e: ts.Expression): IrType | null | undefined {
  const p = parentOf(e);
  if (p !== undefined && ts.isExpressionStatement(p)) return null;
  const t = L.typeOf(e);
  if ((t.flags & ts.TypeFlags.Void) !== 0) return null;
  let mapped = L.mapTypeOf(t);
  if (mapped === null) {
    const slot = L.checker.getContextualType(e);
    if (slot !== undefined) mapped = L.mapTypeOf(slot);
  }
  return mapped === null || mapped.kind === "void" ? undefined : mapped;
}

/** useTypeOf for the whole chain `c` that `e` spells, unions of one record
 * or array with scalars included (`f(): Found | number`:
 * crossesBesideScalars) in a lowering where they cross
 * (ambient-union-rounds.ts). Such a use is claimed only where the chain has no
 * ordinary lowering over its root alone: the root does not cross, or it is
 * a `declare function` called by name, which has no value to call there
 * (call-declared.ts). Over any other root (a class instance, a function
 * held by a `declare const`) that lowering answers the use. A lowering
 * without the crossing only notes that it met one. */
function chainUseTypeOf(L: Lowerer, e: ts.Expression, c: Chain): IrType | null | undefined {
  const t = useTypeOf(L, e);
  if (t !== undefined) return t;
  const landing = landingTypeOf(L, e);
  if (landing === null || landing === undefined || !isObjectBesideScalars(L, landing)) return undefined;
  const root = rootOf(c);
  const calledByName = c.kind === "call" && c.base.kind !== "get" && c.base.kind !== "call" && ambientUndefinedFnSymbolOf(L, root) !== null;
  if (c.kind !== "root" && !calledByName && useTypeOf(L, root, false) !== undefined) return undefined;
  L.ambientUnions.noteUse(e);
  return L.ambientUnions.on ? landing : undefined;
}

/** Is the call `e` a use chainUseTypeOf claims for its union result? */
function claimsUnionResult(L: Lowerer, e: ts.Expression, c: Chain): boolean {
  const t = chainUseTypeOf(L, e, c);
  return t !== undefined && t !== null && crossesBesideScalars(L, t);
}

/** Does a dynamic value cross into `t` as a value, with nothing shared?
 * Primitives, their unions with undefined/null, and functions (a checked
 * adapter calls the live function). An instance of a program class crosses
 * as itself: the class unview (class-views.ts) hands back the instance the
 * global object holds, identity kept, and stops anything else by name
 * (SEMANTICS.md S115's class amendment; S157 for an interface represented
 * as its class). A record or array, alone or in a union with units and
 * scalars, is the own-view exit's (chainUseTypeOf); any other heap shape (a
 * Map, a union of two records) would be a COPY of a value the global object
 * still holds (S115: the sharing judges refuse such crossings), so a use
 * landing in one is not claimed: it keeps the never-defined lowering,
 * guarded (guardAmbientThrow). */
function crossesByValue(L: Lowerer, t: IrType): boolean {
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
    case "bigint":
    case "undefinedT":
    case "nullT":
    case "func":
    case "jsval":
    case "dyn":
      return true;
    case "object":
      return viewableClass(L, t) !== null;
    case "union": {
      const arms = L.unions.get(t.unionId)?.arms;
      return arms !== undefined && arms.every((a) => crossesByValue(L, a));
    }
    default:
      return false;
  }
}

/** Does this lane read `e` (a chain over an ambient global) off the global
 * object? The never-defined lowering (ambientUndefVarRootOf) stands aside
 * for exactly these: the chain itself crosses, or its root alone does and
 * the chain's ordinary lowering composes over that typed value. */
export function ambientGlobalReadable(L: Lowerer, e: ts.Expression): boolean {
  const c = chainOf(L, e);
  if (c === null) {
    // a chain shape this module does not claim (an optional link, an
    // element access, `new`, a tagged template) over a root that crosses
    const top = stripAssertions(e);
    let r = top;
    for (;;) {
      // a call the chain ends at (endsAtResult), or one whose union result
      // the steps above it take typed: that call is the claimed use
      if (r !== top && ts.isCallExpression(r)) {
        const rc = chainOf(L, r);
        if (rc !== null && (endsAtResult(L, rc) || claimsUnionResult(L, r, rc))) return true;
      }
      if (ts.isPropertyAccessExpression(r) || ts.isElementAccessExpression(r) || ts.isCallExpression(r) || ts.isNewExpression(r)) r = stripAssertions(r.expression);
      else if (ts.isTaggedTemplateExpression(r)) r = stripAssertions(r.tag);
      else break;
    }
    return ts.isIdentifier(r) && r !== top && ambientGlobalSymbolOf(L, r) !== null && useTypeOf(L, r, false) !== undefined;
  }
  // A root composed over (its chain's ordinary lowering on the typed root)
  // crosses by value only: a heap-typed root's own-view exit serves the
  // uses this module claims, not chains it leaves to the typed lowering.
  return chainUseTypeOf(L, stripAssertions(e), c) !== undefined || useTypeOf(L, rootOf(c), false) !== undefined;
}

/* ── the global object's property ───────────────────────────────────── */

function strLit(value: string, loc: SrcLoc): IrExpr {
  return { kind: "strLit", value, type: STRING, loc };
}

/** Is `name` defined on the global object? (HasProperty: the global
 * object's own properties; its prototype's names are refused up front.) */
function definedTest(name: string, loc: SrcLoc): IrExpr {
  return {
    kind: "libCall",
    fn: "dyn.hasKey",
    args: [{ kind: "dynFromJsval", value: globalObjectValue(loc), type: DYN, loc }, strLit(name, loc)],
    type: BOOL,
    loc,
  };
}

function undefRead(name: string, type: IrType, loc: SrcLoc): IrExpr {
  return { kind: "libCall", fn: "global.undefRead", args: [strLit(name, loc)], type, loc };
}

/** The global's value, or Node's ReferenceError when nothing defined it.
 * `crossing`: jsOp getProp's (ir/nodes/expr/lib-island.ts). */
export function globalRead(name: string, loc: SrcLoc, crossing = false): IrExpr {
  return {
    kind: "ternary",
    cond: definedTest(name, loc),
    then: { kind: "jsOp", op: "getProp", name, args: [globalObjectValue(loc)], type: JSVAL, loc, ...(crossing ? { crossing } : {}) },
    else_: undefRead(name, JSVAL, loc),
    type: JSVAL,
    loc,
  };
}

/** Refuses an ambient global spelled like an Object.prototype member: the
 * global object inherits it, so in Node the name is always defined. Every
 * path asks: the claimed uses here, and the never-defined lowering
 * (guardAmbientThrow), whose defined-test sees own properties only. */
export function refuseProtoName(L: Lowerer, name: string, node: ts.Node): boolean {
  if (!OBJECT_PROTO_NAMES.has(name)) return false;
  L.unsupported("SC1090", node, `the ambient global '${name}' (the global object inherits Object.prototype's '${name}', whose lookup is not modeled)`);
  return true;
}

/** `c` read live. `crossing`: globalRead's, for the global at its root. */
function lowerChain(L: Lowerer, c: Chain, crossing = false): IrExpr {
  if (c.kind === "root") return globalRead(c.id.text, locOf(c.id), crossing);
  if (c.kind === "gprop") return { kind: "jsOp", op: "getProp", name: c.id.text, args: [globalObjectValue(locOf(c.node))], type: JSVAL, loc: locOf(c.node), ...(crossing ? { crossing } : {}) };
  if (c.kind === "get") return { kind: "jsOp", op: "getProp", name: c.name, args: [lowerChain(L, c.base, crossing)], type: JSVAL, loc: locOf(c.node) };
  const loc = locOf(c.node);
  const callee = stripAssertions(c.node.expression);
  const last = c.node.arguments[c.node.arguments.length - 1];
  if (last !== undefined && ts.isSpreadElement(last)) return lowerSpreadChainCall(L, c, callee, last, loc, crossing);
  if (c.base.kind === "get" && ts.isPropertyAccessExpression(callee)) {
    const recv = lowerChain(L, c.base.base, crossing);
    const args = c.node.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
    return { kind: "jsOp", op: "callMethod", name: c.base.name, spelling: calleeNameOf(L, callee), args: [recv, ...args], type: JSVAL, loc };
  }
  const fn = lowerChain(L, c.base, crossing);
  const args = c.node.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
  return { kind: "jsOp", op: "callFn", spelling: calleeNameOf(L, callee), args: [fn, ...args], type: JSVAL, loc };
}

/** A chain call whose last argument is a spread: jsOp callSpread, the
 * engine's own `f(...pre, ...s)` (the iterator protocol and V8's
 * not-iterable TypeError), in its method form when the callee is a member
 * read (`this` bound to the receiver, read once). */
function jsStr(value: string, loc: SrcLoc): IrExpr {
  return { kind: "jsMarshal", value: strLit(value, loc), type: JSVAL, loc };
}

function lowerSpreadChainCall(L: Lowerer, c: Chain & { kind: "call" }, callee: ts.Expression, last: ts.SpreadElement, loc: SrcLoc, crossing: boolean): IrExpr {
  const pre = (): IrExpr => ({
    kind: "jsOp",
    op: "arrLit",
    args: c.node.arguments.slice(0, -1).map((a) => L.jsvalIn(L.lowerExpr(a), a)),
    type: JSVAL,
    loc,
  });
  const name = v8Source(last.expression) ?? "";
  if (c.base.kind === "get" && ts.isPropertyAccessExpression(callee)) {
    const recv = lowerChain(L, c.base.base, crossing);
    const leading = pre();
    const spread = L.jsvalIn(L.lowerExpr(last.expression), last.expression);
    return { kind: "jsOp", op: "callSpread", name, args: [recv, leading, spread, jsStr(c.base.name, loc), jsStr(calleeNameOf(L, callee), loc)], type: JSVAL, loc };
  }
  const fn = lowerChain(L, c.base, crossing);
  const leading = pre();
  const spread = L.jsvalIn(L.lowerExpr(last.expression), last.expression);
  return { kind: "jsOp", op: "callSpread", name, spelling: calleeNameOf(L, callee), args: [fn, leading, spread], type: JSVAL, loc };
}

/** `e` when it is a use of an ambient global this lane reads off the global
 * object (the whole chain, claimed at its outermost node), else null. */
export function lowerAmbientGlobalUse(L: Lowerer, e: ts.Identifier | ts.PropertyAccessExpression | ts.CallExpression): IrExpr | null {
  const c = chainOf(L, e);
  if (c === null) return null;
  const t = chainUseTypeOf(L, e, c);
  if (t === undefined) return null;
  const root = rootOf(c);
  refuseProtoName(L, root.text, root);
  // (The use chainUseTypeOf claims only where the unions cross.)
  const crossing = t !== null && !crossesAsOwnView(L, t) && crossesBesideScalars(L, t);
  const value = lowerChain(L, c, crossing);
  if (t === null) return value;
  return crossing || crossesAsOwnView(L, t) ? ownViewExit(L, askForView(L, value, t, e), t) : L.coerceToExpected(value, t);
}

/** `typeof k` on an ambient global: Node's answer for an unresolvable
 * reference is "undefined", never the ReferenceError. */
export function lowerAmbientGlobalTypeof(L: Lowerer, expr: ts.TypeOfExpression): IrExpr | null {
  const x = stripAssertions(expr.expression);
  const loc = locOf(expr);
  if (ts.isPropertyAccessExpression(x) && globalThisAmbientMember(L, x)) {
    // `typeof globalThis.k`: the property's own typeof, undefined included
    refuseProtoName(L, x.name.text, x.name);
    return { kind: "jsOp", op: "typeof", args: [lowerChain(L, { kind: "gprop", node: x, id: x.name as ts.Identifier })], type: STRING, loc };
  }
  if (!ts.isIdentifier(x) || ambientGlobalSymbolOf(L, x) === null) return null;
  refuseProtoName(L, x.text, x);
  return {
    kind: "ternary",
    cond: definedTest(x.text, loc),
    then: { kind: "jsOp", op: "typeof", args: [{ kind: "jsOp", op: "getProp", name: x.text, args: [globalObjectValue(loc)], type: JSVAL, loc }], type: STRING, loc },
    else_: strLit("undefined", loc),
    type: STRING,
    loc,
  };
}

/** A statement `k = v` or `pw.a.b = v` over an ambient global: the global
 * object's (or the live member's) property is written. Node evaluates the
 * target's receiver, then the value, then writes; for a bare name in
 * strict code the write of a name nothing defined is the ReferenceError
 * (sloppy code creates the global). Null for anything else. */
export function lowerAmbientGlobalAssign(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
  if (expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
  const left = strip(expr.left);
  const loc = locOf(expr);
  if (ts.isIdentifier(left)) {
    if (ambientGlobalSymbolOf(L, left) === null) return null;
    refuseProtoName(L, left.text, left);
    const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
    const write = (v: IrExpr): IrStmt => ({ kind: "exprStmt", expr: { kind: "jsOp", op: "setProp", name: left.text, args: [globalObjectValue(loc), v], type: VOID, loc }, loc });
    if (!isStrictCodeAt(expr)) return write(value);
    const tmp = L.declareHiddenLocal("%ambient", JSVAL);
    const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: JSVAL, loc };
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: tmp.id, init: value, loc },
        { kind: "if", cond: { kind: "unary", op: "!", operand: definedTest(left.text, loc), type: BOOL, loc }, then: [{ kind: "exprStmt", expr: undefRead(left.text, VOID, loc), loc }], else_: null, loc },
        write(ref),
      ],
      loc,
    };
  }
  if (!ts.isPropertyAccessExpression(left) || left.questionDotToken !== undefined || !ts.isIdentifier(left.name)) return null;
  if (globalThisAmbientMember(L, left)) {
    // `globalThis.k = v`: [[Set]] on the global object, which creates the
    // property when nothing defined it (a property write, never the
    // bare name's ReferenceError); the receiver has no effects to order.
    refuseProtoName(L, left.name.text, left.name);
    return globalObjectSet(left.name.text, L.jsvalIn(L.lowerExpr(expr.right), expr.right), loc);
  }
  const c = chainOf(L, left.expression);
  if (c === null) return null;
  refuseProtoName(L, rootOf(c).text, rootOf(c));
  const tmp = L.declareHiddenLocal("%ambient", JSVAL);
  const recv = lowerChain(L, c);
  const value = L.jsvalIn(L.lowerExpr(expr.right), expr.right);
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: tmp.id, init: recv, loc },
      { kind: "exprStmt", expr: { kind: "jsOp", op: "setProp", name: left.name.text, args: [{ kind: "varRef", localId: tmp.id, type: JSVAL, loc }, value], type: VOID, loc }, loc },
    ],
    loc,
  };
}

/** `globalThis[name] = value` as a statement ([[Set]] on the global object). */
export function globalObjectSet(name: string, value: IrExpr, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "jsOp", op: "setProp", name, args: [globalObjectValue(loc), value], type: VOID, loc }, loc };
}

/** The never-defined lowering's throw (`read`, a global.undefRead of
 * `name`), guarded: when the global object does define `name` at run time,
 * the use stops by name (SC1090) rather than throw a ReferenceError Node
 * would not throw; when it does not, `read` throws Node's ReferenceError.
 * The stop is a lifted function whose body is the runtimeFence (an
 * expression-position fence, as stubExprFence builds), and it joins the
 * fence ledger as a "ladder" entry: a check (is the name defined?) runs in
 * Node's order first and only a use that passes it stops. Unguarded on
 * lanes without the global object. */
export function guardAmbientThrow(L: Lowerer, name: string, node: ts.Node, read: IrExpr): IrExpr {
  if (refuseProtoName(L, name, node) || !omActive(L)) return read;
  const loc = read.loc;
  const d = unsupportedDiag(
    "SC1090",
    loc,
    `using the ambient global '${name}' here once the global object defines it (its declared type has no checked crossing from a dynamic value at this use)`,
  );
  L.runtimeFences.record("ladder", d);
  const sf = node.getSourceFile();
  const line = ts.getLineAndCharacterOfPosition(sf, node.getStart()).line + 1;
  const fn = `%fn${L.lambdaCounter++}_ambientfence`;
  L.liftedFns.push({
    name: fn,
    params: [],
    returnType: read.type,
    locals: [],
    captures: [],
    body: [{ kind: "runtimeFence", code: "SC1090", message: `${d.message} [SC1090 at ${loc.file}:${line}]`, loc }],
    loc,
  });
  const stop: IrExpr = { kind: "call", callee: fn, args: [], type: read.type, loc };
  return { kind: "ternary", cond: definedTest(name, loc), then: stop, else_: read, type: read.type, loc };
}
