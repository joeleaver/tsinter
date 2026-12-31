/* Lowerer state base: types and the helpers generated for them
 * (lowerer.ts's Lowerer extends the chain module-state →
 * class-fn-state → type-state): the shape and union registries,
 * binding facts (never reassigned, trapped, nullish, dead), narrowed
 * and evolved types, the width plans, the named helpers each kind of
 * coercion or library call generates, optional chains, matchAll and
 * exec companions, numeric iterators, big-number widening, observed
 * types, presence tests and host marshals. Every initializer is inert
 * (tools/split/lib/state-bases.mjs). */
import type { CarryCopy } from "../carried-copies.js";
import type { CarrySite } from "../carried-keys.js";
import * as ts from "../../ts7/adapter.js";
import type { IrExpr, IrStmt, IrType, SrcLoc } from "../../../ir/nodes.js";
import { ShapeRegistry, UnionRegistry } from "../../types/registries.js";
import { GenericFnInfo } from "../calls/generic-instances.js";
import type { ExecCompanionEntry } from "../regex/exec-companion.js";
import type { FnCtx } from "../fn-ctx.js";
import type { KeyedWrite } from "../pass-valid.js";
import { LowererClassFnState } from "./class-fn-state.js";

export class LowererTypeState extends LowererClassFnState {
  /** Per-symbol result of the never-reassigned file scan
   * (bindingNeverReassigned — object-literal generic-method receivers). */
  readonly neverReassignedCache = new Map<ts.Symbol, boolean>();
  /** TRAP bindings: declarations whose initializer provably throws before
   * producing a value (its chain roots at an ambient-undefined name —
   * ambientUndefVarRootOf). Module init unwinds at the declaration, so no
   * reference to the binding can ever execute; the statement lowers to the
   * root's throw, no storage exists, and references lower to the same
   * trap shape (never reached — sound whatever the type). */
  readonly trapBindings = new Set<ts.Symbol>();
  /** NULLISH bindings of unmappable (generic-signature) types: `const i:
   * I<A & B> = null as any` — the binding provably holds null/undefined
   * forever (every write's RHS is nullish too), so no storage exists and
   * each READ knows the value. Member reads and method calls through one
   * lower to Node's exact TypeError ("Cannot read properties of null
   * (reading 'fn')"); nullish-to-nullish flows lower to nothing. The map
   * answers which unit the binding holds (the TypeError names it). Null
   * entries cache probed non-qualifiers. */
  readonly nullishBindings = new Map<ts.Symbol, "null" | "undefined" | null>();
  /** DEAD bindings of unmappable types: never READ anywhere in the
   * program, declared with no initializer or a value-only one (a function
   * literal), every write's RHS side-effect-free. Node materializes the
   * value and drops it — zero observable effect — so the declaration and
   * its writes lower to nothing, and no type fence fires for a value the
   * program never consumes. */
  readonly deadBindings = new Set<ts.Symbol>();
  /** GH #109 (SEMANTICS.md S125): the per-declaration infos of plain
   * functions instantiated per call site over a class-instance or wider
   * record argument (widthSpecializedCall), and the parameter symbols
   * such an instance binds — typeOf answers the bound argument type for
   * them whatever the checker declared. */
  readonly widthSpecInfos = new Map<ts.Node, GenericFnInfo>();
  readonly widthBoundParams = new Set<ts.Symbol>();
  /** stmts/evolving-array.ts: each TypeScript `const xs = []` binding's
   * evolved static array type (null: the rule does not apply). */
  readonly evolvedArrayTypes = new Map<ts.VariableDeclaration, { ts: ts.Type; ir: IrType } | null>();
  /** ALIASED-TYPEOF narrowing (npm-static JS — ms's `var type = typeof
   * val; if (type === 'string') ...`): while a branch such a test proves
   * lowers, the tested operand's symbol maps to the proven ARM's checker
   * type here, and typeOf answers it — the checker only narrows const
   * aliases, so this carries the var/let form the checker cannot.
   * Scoped strictly by narrowingAliases (lowerIf / lowerCondition). */
  readonly aliasNarrowTypes = new Map<ts.Symbol, ts.Type>();
  /** Synthetic array-HOF loop functions (map/filter/forEach desugar),
   * interned per method + element/callback-result type: key → fn name. */
  readonly arrHofHelpers = new Map<string, string>();
  /** Width-coercion helpers (%rec.width.N / %arr.width.N), interned per
   * (from, to) shape pair — see widthCoerce. */
  readonly widthHelpers = new Map<string, string>();
  /** Reads, `in` tests and writes whose key is not the one its type named
   * (exprs/other-key.ts): the interned helpers (key → fn name), and by
   * name what settleOtherKeys needs to finish them. */
  readonly otherKeyHelpers = new Map<string, string>();
  readonly otherKeys = new Map<string, { shapeId: string; what: string; anyKey: boolean }>();
  /** `in` tests answered false because the shape lacks the key, and the
   * shapes whose values keep such keys (carried-keys.ts). */
  readonly carrySites = new WeakMap<object, CarrySite>();
  readonly carryingShapes = new Set<string>();
  /** Literals that spread values without fields; the statements of a merge
   * helper that stand for one ("<helper> <parameter>"); the shapes a rest
   * element read; and whether a spread was lowered whose keys no copy keeps
   * (carried-copies.ts). */
  readonly carryCopies: CarryCopy[] = [];
  readonly carryAnchors = new Map<string, IrStmt>();
  readonly carryRests = new Set<string>();
  carryLost = false;
  /** Did a write of another key get lowered (its blocks: otherKeyWrite)? */
  otherKeyStores = false;
  /** The stops that took the place of such writes, and all such writes
   * (settleOtherKeys; LowerResult.storeStops). */
  readonly storeStops = { names: new Set<string>(), writes: [] as KeyedWrite[] };
  /** The functions that only stop the program at such a key, by message
   * and file, and the test of an Object.prototype name (key "\0proto"). */
  readonly keyStops = new Map<string, string>();
  /** Record shapes a literal of which left out a member the shape has no
   * slot for: a read of another key cannot say it is missing. */
  readonly keysLeftOut = new Set<string>();
  /** The undefined values object literals spell (`{ k: undefined }`): own
   * keys, unlike the undefined that fills a field a literal leaves out. */
  readonly spelledUndefined = new WeakSet<IrExpr>();
  /** Method-call receivers that are TUPLES read as arrays (tupleArrayElem
   * in containers/tuple-receivers.ts), or array-typed receivers of a plain
   * reader whose value may be a tuple: lowerMemberRecv answers the tuple's
   * fresh array copy for these. */
  readonly tupleArrayRecv = new WeakSet<ts.Node>();
  /** The bound receiver copy lowerMemberRecv made for a tupleArrayRecv
   * access (tupleRecvCopy), until the method's lowering moves the copy
   * after the call's arguments (deferTupleRecvCopy). */
  readonly tupleRecvCopies = new WeakMap<ts.Node, IrExpr>();
  /** (fromShape, toShape) pairs whose width plan is being computed — the
   * cycle guard for RECURSIVE shapes (a self-referential record narrowing
   * into a self-referential subset). Re-entering an in-progress pair
   * answers "assume coercible" (the greatest fixed point: every OTHER
   * constraint of the cycle is still checked by the outer call, and the
   * built helper terminates because recordWidthHelper interns its name
   * before building the body, so the recursive reference resolves to the
   * helper itself). */
  readonly widthPlanning = new Set<string>();
  /** Interned node:assert helpers (deep-equality comparisons keyed by
   * typeKey, throws wrappers keyed by callback type + expected class) —
   * the widthHelpers pattern with its own namespace. */
  readonly assertHelpers = new Map<string, string>();
  /** util.inspect's per-type traversal helpers (%util.insp.N), interned
   * by typeKey — the assertHelpers pattern with its own namespace. */
  readonly inspectHelpers = new Map<string, string>();
  /** Union re-tag helpers (%union.retag.N), interned per (from, to)
   * unionId pair — see unionRetagHelper. */
  readonly retagHelpers = new Map<string, string>();
  readonly narrowHelpers = new Map<string, string>();
  /** Interned `%iter.drain.<n>` helpers (classIteratorDrainCall): one per
   * receiver class — the eager drain of a class iterable's protocol into
   * a fresh element array, behind array/call spreads. */
  readonly iterDrainHelpers = new Map<string, string>();
  /** Island-lift builder helpers (%jsin.rec.N / %jsin.arr.N /
   * %jsin.elems.N), interned per source type — see jsvalLiftExpr. */
  readonly jsinHelpers = new Map<string, string>();
  /** GH #683: each thrown type's lifter (stmts/throw-value.ts) by name,
   * built once the program is known to read caught values dynamically,
   * and the throw nodes naming one. */
  readonly thrownLifters = new Map<string, { t: IrType; loc: SrcLoc; built: boolean }>();
  readonly thrownLiftUses: { kind: string; lift?: string }[] = [];
  /** Synthetic Map.forEach loop functions, interned per key/value type +
   * callback arity: key → fn name (see lowerMapForEachCall). */
  readonly mapHofHelpers = new Map<string, string>();
  /** Synthetic Set.forEach loop functions, interned per element type +
   * callback arity/return — Map's pattern. */
  readonly setHofHelpers = new Map<string, string>();
  /** Synthetic URLSearchParams.forEach loop functions, interned per
   * callback arity/return — Map's pattern over the sp index walk. */
  readonly spHofHelpers = new Map<string, string>();
  /** The primitive-constructor VALUES (`String`/`Number`/`Boolean` as
   * bare identifiers — CLI option tables store and compare them): one
   * synthesized coercion function per constructor per program, interned
   * here by name so every reference is the SAME zero-capture closure and
   * `opt.type === String` is JS identity (see primitiveCtorClosure). */
  readonly primitiveCtorFns = new Map<string, string>();
  /** Optional-chain lowering state. While a chain body lowers, the guarded
   * receiver NODE reads as a chainRecv (typed by the narrowed arm) instead
   * of re-lowering, its checker type reads non-nullish (typeOf), and the
   * node carrying the ?. token is marked handled so the receiver-typed
   * lowerings stop declining it (chainBlocked). */
  readonly chainRecvByNode = new Map<ts.Node, IrExpr>();
  readonly chainNarrowedType = new Map<ts.Node, ts.Type>();
  readonly chainHandled = new Set<ts.Node>();
  /** for-of-over-matchAll bindings whose `.index` reads the companion-index
   * array: binding SYMBOL → the hidden number[] of match start indices plus
   * the hidden cursor holding THIS iteration's position (registered while
   * the loop body lowers; the property path serves `m.index` as
   * idxs[cur] — computed only at an actual read, so a drain row is never
   * touched for bodies that ignore it). */
  readonly matchAllIndexBindings = new Map<ts.Symbol, { idxsLocalId: string; curLocalId: string }>();
  /** STORED matchAll drains: `const rows = s.matchAll(re)` lowers through
   * matchAllInto with a hidden companion index array, registered here so a
   * later `for (const m of rows)` in the SAME function serves `m.index`
   * (the ctx guard keeps hidden locals out of closures — a cross-function
   * walk falls back to the plain array walk and the fence). */
  readonly matchAllDrainIndexes = new Map<ts.Symbol, { idxsLocalId: string; ctx: FnCtx }>();
  /** Board #301: exec/match result bindings whose `.index` / `.input` /
   * `.groups` live in hidden companions (regex/exec-companion.ts): every write to
   * the binding is a direct exec/match call (or null) in the declaring
   * function, so the companions always describe the current value. */
  readonly execCompanions = new Map<ts.Symbol, ExecCompanionEntry>();
  /** STORED numeric value iterators: `const it = numbers.values()` (and
   * the equivalent `[Symbol.iterator]()` spelling) over number[] or a
   * represented typed array has no first-class IR value, so its statically
   * known protocol state lives in hidden source/cursor/done locals. A
   * later for-of in the SAME function reads and advances them.
   * `doneLocalId` is sticky: once next() observes the end, later source
   * changes do not revive the exhausted iterator, exactly like Node. */
  readonly numericIterators = new Map<
    ts.Symbol,
    { sourceLocalId: string; sourceType: IrType; indexLocalId: string; doneLocalId: string; ctx: FnCtx }
  >();
  chainCounter = 0;
  /** JavaScript `let` locals widened to the union their assignments hold
   * (stmts/var-decl.ts jsLetAssignedUnion), by local id. */
  readonly jsWidenedLets = new Set<string>();
  /** (K) dyn-arm.ts deferredLetBinding's answers, per declaration. */
  readonly deferredLets = new Map<ts.VariableDeclaration, boolean>();
  /** GH #187 (big-widen.ts): the program can hold a bigint, so arithmetic
   * over `any` answers `any`; its memo tables. */
  bigWidenGate: boolean | null = null;
  readonly bigWidenTop = new Map<ts.Node, boolean>();
  readonly bigWidenBound = new WeakMap<object, Map<ts.Node, boolean>>();
  readonly bigWidenFnMemo = new Map<ts.Node, boolean>();
  /** Record-shape interner: canonical (name-sorted) field list → shapeId.
   * Threaded into every mapType call; its `shapes` array becomes
   * IrModule.records. */
  readonly shapes = new ShapeRegistry();
  /** Union interner: canonical (typeKey-sorted) arm list → unionId.
   * Threaded into every mapType call; its `unions` array becomes
   * IrModule.unions. An arm's index in the canonical list is its runtime
   * tag. */
  readonly unions = new UnionRegistry();
  /** GH #109 (SEMANTICS.md S125): types whose keys a lowering answered
   * statically without referencing the value (a folded `in`) — key
   * observers the width-copy pass cannot see in the IR. */
  readonly keyObservedTypes: IrType[] = [];
  /** The same for class questions (`instanceof`, which can fold). */
  readonly classObservedTypes: IrType[] = [];
  /** Per checker type: does it map to a JSDoc-rule union (typeOf above)? */
  readonly jsMixedUnionTypes = new Map<ts.Type, boolean>();
  /** Per receiver node: does the JSDoc-union rule make it dynamic where the
   * checker typed it otherwise (typeOf's chained-member arm)? */
  readonly ruleDynRecv = new WeakMap<ts.Node, boolean>();
  readonly dynAssignTargets = new WeakMap<ts.Node, ts.Expression | "any" | null>();
  /** Board #178: the record key-presence tests built during lowering —
   * each a `unionIsTag` asking "does this field not hold undefined" —
   * keyed by node, with the shape and field they ask about. Whether the
   * question applies depends on the field's `optional` flag, which a later
   * structurally identical type can still set (IrRecordShape), so the
   * answer is fixed after lowering by resolvePresenceTests. */
  readonly presenceTests = new Map<IrExpr, { shapeId: string; field: string; required?: true }>();
  /** Host-function marshals whose typed-composite result the lowering
   * proved fresh (checkHostFunctionCopies) — the view pass refuses the
   * rest (unit H). */
  readonly checkedHostMarshals = new WeakSet<object>();
  /** Host-function marshals whose array result is a fresh CONTAINER of
   * shared elements: the island gets a fresh island array of element
   * views (unit H). */
  readonly shallowHostMarshals = new WeakSet<object>();
  lastHostShallow = false;
  /** GH #713: the typed composites calls through ambient globals take back
   * by reference, by typeKey (island-views/view-results.ts). */
  readonly viewResultTypes = new Set<string>();
  /** GH #1056: the lowered plain functions that answer a dynamic value, by
   * name, and the types calls through ambient globals declare themselves
   * (island-views/new-results.ts). */
  readonly dynamicAnswers = new Map<string, ts.Node>();
  readonly buildableUses: IrType[] = [];
}
