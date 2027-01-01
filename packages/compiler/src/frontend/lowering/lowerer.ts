/* AST + checker → IR.
 *
 * Invariants:
 * - Runs only on programs that passed preflight (tsc-clean), so the lowerer
 *   may assume the checker's guarantees (no undeclared identifiers, no
 *   ill-typed operators) and every remaining rejection is a *scriptc*
 *   limitation with its own SC1xxx/SC2xxx code.
 * - Collects ALL diagnostics instead of stopping at the first: an
 *   unsupported construct poisons its enclosing statement (PoisonError),
 *   the statement is skipped, and lowering continues. The user sees every
 *   blocker at once — this list is the seed of the coverage report.
 * - Lexical scoping is resolved here: locals get function-unique ids
 *   ("x.0", "x.1" for shadowing); the IR is scope-flat.
 */
import type { ClosedSlots } from "./closed-slot-choice.js";
import { ClosedSlotKeys } from "./closed-slot-keys.js";
import * as ts from "../ts7/adapter.js";
import { LiveTypes } from "./array-extras/live-types.js";
import { isDtsMirrorPath } from "../npm-static.js";
import { buildStaticAliasIndex, type StaticAliasIndex } from "../types/static-alias.js";
import { collectEs5, type Es5Info } from "./objmodel/es5-analysis.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { FenceLedger } from "./fence-accounting.js";
import { NarrowingAssert } from "./narrowing-assert.js";
import type {
  IrExpr,
  IrLocal,
  IrType,
  SrcLoc,
} from "../../ir/nodes.js";
import {
  type StartupCrash,
  isJsSourceFile,
  locOf,
  workspacePackageOfPath,
} from "../program.js";
import { buildSoleClassIndex, TestedInterfaces, type SoleClassIndex } from "../types/sole-class.js";
import { buildProtoLiteralIndex, type ProtoLiteralIndex } from "../types/proto-literal.js";
import { withMapperHook } from "../types/record-groups.js";
import { type TypeMapperCtx } from "../types/mapper-ctx.js";
import { buildSoleLiteralIndex, type SoleLiteralIndex } from "../types/sole-literal.js";
import { rememberTypes } from "../types/remembered-types.js";
import { buildDualMemberIndex, type DualMemberIndex } from "../types/dual-members.js";
import { programHoldsBigint } from "./big-widen.js";
import { fieldArmParamType } from "./island-views/field-arm.js";
import { collectDynArmSyms, dynArmResultType } from "./dyn-arm.js";
import { registerBuiltinEmitterClass, registerBuiltinStreamClasses } from "./classes/builtin-bases.js";
import { mixinClassInstanceType, mixinIntersectionInstanceType } from "./lower-mixins.js";
import { GenericLowering } from "./calls/generic-lowering.js";
import { AmbientUnions } from "./ambient-union-rounds.js";
import { TupleArms } from "./tuple-arms.js";
import { KeptDefaults } from "./keep-default.js";
import { MissingTests } from "./missing-tests.js";
import { type Lift, RefusalLifts } from "./refusal-lifts.js";
import { MapFills } from "./containers/map-fills.js";
import { type CarryNotes, newCarryNotes } from "./carried-copies.js";
import type { GenericTwinValues } from "./calls/generic-twins.js";
import type { ArmFailures } from "./arm-failures.js";
import { nsPathPrefix } from "./namespaces/collect.js";
import type { LowererMode } from "./lower-api.js";
import type { FnCtx } from "./fn-ctx.js";
import { installPart } from "../../partial-class/install-part.js";
import { lwSymbolsPart } from "./lowererb/symbols.js";
import { lwCjsInteropPart } from "./lowererb/cjs-interop.js";
import { lwProgramPart } from "./lowererb/program.js";
import { lwLowerProgramPart } from "./lowererb/lower-program.js";
import { lwDiagnosticsPart } from "./lowererb/diagnostics.js";
import { lwTypeQueriesPart } from "./lowererb/type-queries.js";
import { lwPresencePart } from "./lowererb/presence.js";
import { lwBoundaryPart } from "./lowererb/boundary.js";
import { lwCoercePart } from "./lowererb/coerce.js";
import { lwWidthPart } from "./lowererb/width.js";
import { lwWidthHelpersPart } from "./lowererb/width-helpers.js";
import { lwFnAdaptersPart } from "./lowererb/fn-adapters.js";
import { lwUnionRetagPart } from "./lowererb/union-retag.js";
import { lwJsvalPart } from "./lowererb/jsval.js";
import { lwExpectingPart } from "./lowererb/expecting.js";
import { lwFunctionsPart } from "./lowererb/functions.js";
import { lwClassesPart } from "./lowererb/classes.js";
import { lwScopingPart } from "./lowererb/scoping.js";
import { lwStatementsPart } from "./lowererb/statements.js";
import { lwExpressionsPart } from "./lowererb/expressions.js";
import { lwMembersPart } from "./lowererb/members.js";
import { lwBuiltinNamespacesPart } from "./lowererb/builtin-namespaces.js";
import { lwStdlibPart } from "./lowererb/stdlib.js";
import { LowererTypeState } from "./lowererb/type-state.js";
import { adoptRestKeys } from "./rest-keys.js";
import { RecordFamilies, ShapeFamilies } from "../types/record-families.js";
import { completeTypes, KnownOptional } from "../types/known-optional.js";
import { programStdlibFiles } from "./stdlib-files.js";
import { buildVoidPlaces } from "./thenables/void-places.js";
import type { VoidPlaces } from "../types/thenable-slot.js";
import type { Slot } from "./exprs/slot-map.js";

/* ── the island boundary, in one voice ────────────────────────────────
 * Whether a value can cross between the static world and the island is
 * ONE question — canCrossIslandBoundary (nodes.ts), asked here through
 * boundarySafe() — and each rejected direction has ONE message builder,
 * so the rule and its wording cannot drift apart across the implicit
 * coercion path, the explicit marshal path, and the exact-type fence. */

export class Lowerer extends LowererTypeState {
  readonly checker: ts.TypeChecker;
  /** Unit U2a (dyn-arm.ts): the crossings this pass lowers on the DYNAMIC
   * ARM (keys of the casts, initializers and `param:` parameters a
   * previous pass's S125 (c) judgement refused). */
  readonly dynArmSites: ReadonlySet<string>;
  /** Unit U2: the slots (exit keys, and `spec:` keys of U2b bindings) the
   * dynamic arm did not build, which therefore copy only exactly-fitting
   * values (dyn-arm-exits.ts exactGuard). */
  readonly exactSites: ReadonlySet<string>;
  /** M0 (arm-failures.ts): the failed share attempts by site. */
  readonly armFailures: ArmFailures;
  /** LowererMode.emitterStatic: families kept static (events/dyn-family.ts). */
  readonly emitterStatic: ReadonlySet<string>;
  /** The families this pass found dynamic mode cannot lower: the next
   * pass keeps them static (lower-entry.ts). */
  readonly emitterStaticRetry = new Set<string>();
  /** LowererMode.tupleArms. */
  readonly tupleArms: TupleArms;
  /** LowererMode.keptDefaults, the `??` whose default each value lost (null
   * for one that lost several), and whether this pass kept one. */
  readonly keptDefaults: KeptDefaults;
  readonly lostDefaults = new WeakMap<IrExpr, ts.BinaryExpression | null>();
  keepsDefault = false;
  /** The slots being filled, by the expression whose value goes in; none in a
   * lowering without the lift (exprs/slot-map.ts). */
  readonly slots = new Map<ts.Expression, Slot>();
  /** The spreads built for a map beside a typed record, and the type they are
   * judged by (exprs/slot-map.ts entersMap, width-collect.ts noteSpreadExit). */
  readonly besideRecord = new WeakMap<object, IrType>();
  /** LowererMode.refusalLifts. */
  readonly refusalLifts: RefusalLifts;
  /** Where this pass compiled a use through one (lift-evidence.ts). */
  readonly lifted = new Map<Lift, readonly SrcLoc[]>();
  /** A spread of a converted list was lifted (width-copies.ts). */
  listsConverted = false;
  /** The lines of copy-proof.ts on this lowering's copies, with its switch on. */
  copyProof: readonly string[] | null = null;
  /** The `map` results of a certain length (GH #1318). */
  readonly mapFills = new MapFills();
  /** What carried-scan.ts reads, and its lines; null unless TSINTER_CARRY_SCAN=1. */
  readonly carry: CarryNotes | null = newCarryNotes();
  /** LowererMode.generics, and the generic functions this pass gave an
   * `any` slot, by declaration (calls/generic-any-value.ts). */
  readonly generics: GenericLowering;
  /** LowererMode.ambientUnions. */
  readonly ambientUnions: AmbientUnions;
  readonly genericAnyValues = new Set<ts.Node>();
  /** The functions this pass gave a typed slot (sameFunctionValue). */
  readonly genericTypedValues = new Set<ts.Node>();
  readonly genericTwinValues: GenericTwinValues = { values: new Map(), readers: [] };
  /** The expressions and methods whose value a record's dynamic slot takes
   * where the checker's contextual type does not say so. */
  readonly genericAnySlots = new Set<ts.Node>();
  /** The literals a library call reads at their static types though its
   * parameter is `any` (an emitted payload, against its event's tuple). */
  readonly typedSlotLiterals = new Set<ts.Node>();
  /** Those of them whose reader cannot tell a generic function is left out. */
  readonly unseenSlotLiterals = new Set<ts.Node>();
  /** Whether each literal that left a generic member out never leaves its
   * variable (exprs/confined-literal.ts). */
  readonly confinedLiterals = new Map<ts.Node, boolean>();
  /** The record shapes made for a literal's generic members, with the names
   * of the fields that hold them (exprs/object-literal-generic.ts). */
  readonly genericShapes = new Map<string, Set<string>>();
  /** LowererMode.externalFns: functions called from outside the program. */
  readonly externalFns: ReadonlySet<string>;
  get bigWiden(): boolean {
    if (this.bigWidenGate === null) this.bigWidenGate = this.sharedDynamic && programHoldsBigint(this.program, this.moduleOrder);
    return this.bigWidenGate;
  }
  /** Per binding context: an implicit-any instance body answers its own. */
  get bigWidenMemo(): Map<ts.Node, boolean> {
    const k = this.implicitParamTypes;
    if (k === null) return this.bigWidenTop;
    let m = this.bigWidenBound.get(k);
    if (m === undefined) this.bigWidenBound.set(k, (m = new Map()));
    return m;
  }
  /** The dynamic arm is in play in this pass (typeOf's override runs). */
  get dynArmActive(): boolean {
    return this.dynArmSites.size > 0 || this.dynArmSyms.size > 0;
  }
  readonly noSpec: ReadonlySet<string>;
  /** The one mapType context: registries + hooks, assembled in the
   * constructor (typeParamResolver reads the CURRENT instantiation bindings
   * through `this`, so the same ctx serves generic bodies too). */
  readonly typeCtx: TypeMapperCtx;

  get ctx(): FnCtx {
    const top = this.fnStack[this.fnStack.length - 1];
    if (!top) throw new Error("lowerer bug: no active function context");
    return top;
  }

  get scopes(): Map<ts.Symbol, IrLocal>[] {
    return this.ctx.scopes;
  }

  /** Names of bodies the discovery pass reached; null lowers everything
   * (the discovery pass itself). */
  readonly reachable: ReadonlySet<string> | null;
  /** Coverage remainder mode: the reachability gate inverts (see wantBody)
   * and no module is built. */
  readonly remainder: boolean;
  readonly alreadyFlushed: ReadonlySet<ts.Symbol>;
  /** LowererMode.classUnionChecks: class-union narrowings are checks,
   * never dropped. */
  readonly classUnionChecks: boolean;
  /** LowererMode.uncheckedMissing: asked by exprs/present.ts alone. */
  readonly uncheckedMissing: boolean;
  /** LowererMode.missingTests: noted by exprs/present.ts alone. */
  readonly missingTests: MissingTests;
  /** LowererMode.subclassChecks: subclass downcasts are checked (S122). */
  readonly subclassChecks: boolean;
  /** LowererMode.testedInterfaces (types/sole-class.ts). */
  readonly testedInterfaces: TestedInterfaces;
  /** This lowering answered a class question of a record, a data interface
   * or a mixed union, where develop refused (lower-class-unions.ts,
   * exprs/private-in.ts, exprs/in-class-arm.ts, exprs/narrowing.ts; an
   * interface stored as its class for a question is the other way, read
   * from the sole-class index): lowerToIr then lowers it with
   * subclassChecks. */
  answeredClassQuestion = false;
  /** LowererMode.extrasLive: the cores whose values may carry named members. */
  readonly extrasLive: LiveTypes;
  /** LowererMode.matchRows: match rows carry their named members. */
  readonly matchRows: boolean;
  /** LowererMode.keyedLive: the index values whose shapes are keyed. */
  readonly keyedLive: ReadonlySet<string>;
  /** LowererMode.orderLive: the shapes whose records keep their own key order. */
  readonly orderLive: ReadonlySet<string>;
  /** The keys that calls through closed slots would add (S173). */
  readonly closedSlotKeys = new ClosedSlotKeys();
  /** LowererMode.recordFamilies. */
  readonly recordFamilies: RecordFamilies;
  /** LowererMode.closedSlots. */
  readonly closedSlots: ClosedSlots | null;
  /** LowererMode.optionalLive: the fields known as optional from the start. */
  readonly optionalLive: ReadonlySet<string>;
  /** LowererMode.narrowingFacts: assert mode's marks and counts, or null. */
  readonly narrowingAssert: NarrowingAssert | null;
  /** LowererMode.sharedDynamic: one dynamic world (wasm lanes) — `any`,
   * `unknown`, `object` and JS residue are the shared island value. */
  readonly sharedDynamic: boolean;
  /** An operand with effects was left out (exprs/not-evaluated.ts). */
  losesEffects = false;
  /** The island world is on: --dynamic, or the WasmGC lanes' one dynamic
   * world (sharedDynamic). Every island lowering gates on this; the
   * engine-only surfaces (package code, `__island_eval`, the
   * requires-dynamic diagnostics) gate on `engine`. */
  readonly dynamic: boolean;
  /** LowererMode.startupCrash — buildMain opens %main with the throw. */
  readonly startupCrash: StartupCrash | null;
  /** Diagnostics converted into runtimeFence statements (JS sources —
   * see lowerStmts): off the build, preserved here so coverage reporting
   * can still name every deferred fence. */
  readonly runtimeFences = new FenceLedger(this);

  constructor(
    readonly program: ts.Program,
    readonly entry: ts.SourceFile,
    readonly moduleOrder: ts.SourceFile[],
    /** --dynamic: the build embeds the engine for package code (npm
     * imports, dynamic import() of the program's own files, the
     * requires-dynamic diagnostics' gate). */
    readonly engine: boolean,
    mode: LowererMode = {},
  ) {
    super();
    this.isStdlibFile = programStdlibFiles(program);
    this.sharedDynamic = mode.sharedDynamic ?? false;
    this.dynamic = engine || this.sharedDynamic;
    this.reachable = mode.reachable ?? null;
    this.remainder = mode.remainder ?? false;
    this.alreadyFlushed = mode.alreadyFlushed ?? new Set();
    this.classUnionChecks = mode.classUnionChecks ?? false;
    this.uncheckedMissing = mode.uncheckedMissing ?? false;
    this.missingTests = mode.missingTests ?? new MissingTests(true);
    this.subclassChecks = mode.subclassChecks ?? false;
    this.testedInterfaces = mode.testedInterfaces ?? new TestedInterfaces();
    this.extrasLive = new LiveTypes(mode.extrasLive);
    this.matchRows = mode.matchRows ?? false;
    this.keyedLive = mode.keyedLive ?? new Set();
    this.orderLive = mode.orderLive ?? new Set();
    this.shapes.orderLive = this.orderLive;
    this.optionalLive = mode.optionalLive ?? new Set();
    this.closedSlots = mode.closedSlots ?? null;
    this.recordFamilies = mode.recordFamilies ?? new RecordFamilies(null);
    if (this.recordFamilies.on) this.shapes.families = new ShapeFamilies(this.recordFamilies, completeTypes(this), (arms) => this.unions.intern(arms));
    if (this.optionalLive.size > 0) {
      this.shapes.knownOptional = this.unions.knownOptional = new KnownOptional(this.optionalLive, completeTypes(this));
    }
    this.narrowingAssert = mode.narrowingFacts ? new NarrowingAssert(mode.narrowingFacts, mode.narrowingMarks ?? true, mode.narrowingOwed) : null;
    this.startupCrash = mode.startupCrash ?? null;
    this.dynArmSites = mode.dynArmSites ?? new Set();
    this.noSpec = mode.noSpec ?? new Set();
    this.exactSites = mode.exactSites ?? new Set();
    this.armFailures = mode.armFailures ?? new Map();
    this.emitterStatic = mode.emitterStatic ?? new Set();
    this.generics = mode.generics ?? new GenericLowering(false);
    this.ambientUnions = mode.ambientUnions ?? new AmbientUnions(false);
    this.tupleArms = mode.tupleArms ?? new TupleArms(false);
    this.keptDefaults = mode.keptDefaults ?? new KeptDefaults(false);
    this.refusalLifts = mode.refusalLifts ?? new RefusalLifts();
    this.externalFns = new Set(mode.externalFns ?? []);
    this.checker = program.getTypeChecker();
    if (mode.restKeys) adoptRestKeys(this, mode.restKeys);
    const hasTypeScript = (moduleOrder.length > 0 ? moduleOrder : [entry]).some((sf) => !isJsSourceFile(sf));
    this.typeCtx = {
      checker: this.checker,
      shapes: this.shapes,
      unions: this.unions,
      classNamer: this.classNamer,
      // Every hook runs inside withMapperHook (types/record-groups.ts): the type mapper's
      // recursive-group signal never unwinds through a hook frame.
      ...(this.typeParamResolver !== undefined
        ? { resolveTypeParam: (t: ts.Type) => withMapperHook(() => this.typeParamResolver!(t)) }
        : {}),
      ...(this.typeParamTsResolver !== undefined
        ? { resolveTypeParamTs: (t: ts.Type) => withMapperHook(() => this.typeParamTsResolver!(t)) }
        : {}),
      genericClassInstance: (decl, ref) => withMapperHook(() => this.genericClassInstanceType(decl, ref)),
      mixinClassInstance: (decl) => mixinClassInstanceType(this, decl),
      mixinIntersectionInstance: (widened) => withMapperHook(() => mixinIntersectionInstanceType(this, widened)),
      noInferRefused: () => void this.refusalLifts.takes("type inside a NoInfer"),
      // One answer for every file, as a type maps the same in all of them.
      listOfCollections: () => hasTypeScript && this.refusalLifts.takes("list of Sets or Maps"),
      isStdlibFile: this.isStdlibFile,
      isNpmFile: this.isNpmFile,
      ...(mode.ownModules !== undefined ? { ownModules: mode.ownModules } : {}),
      dynamic: this.dynamic,
      engine: this.engine,
      sharedDynamic: this.sharedDynamic,
      ...(mode.keyedLive !== undefined ? { keyedLive: mode.keyedLive } : {}),
      ...(mode.indexTargets !== undefined ? { indexTargets: mode.indexTargets } : {}),
      // fileTag is filled just below; the hook is only ever CALLED during
      // lowering, long after the constructor completes.
      isProgramFile: (sf) => this.fileTag.has(sf),
      dynArmResultType: (decl) => withMapperHook(() => dynArmResultType(this, decl)),
      dynArmParamType: (decl) => withMapperHook(() => fieldArmParamType(this, decl)),
      programBuiltClassDecl: (decl) => {
        const n = (decl as { name?: ts.Node }).name;
        return n !== undefined && ts.isIdentifier(n) && this.programBuiltClassNames().has(n.text);
      },
    };
    // --dynamic: modules reachable only through dynamic import() joined
    // moduleOrder BEFORE any pass constructed — lowerToIr runs
    // appendDynamicImportModules once on the shared array (a per-pass run
    // here minted cycle refusals into the DISCOVERY pass, whose
    // diagnostics are discarded by design, and the extended order left
    // nothing for the emit pass to re-detect).
    this.moduleOrder.forEach((sf, i) => {
      this.fileTag.set(sf, sf === entry ? "" : `%m${i}.`);
    });
    if (this.moduleOrder.length === 0) this.fileTag.set(entry, "");
    // SEMANTICS.md S157: an interface implemented by one program class is
    // that class. Built before anything maps a type, so no interface is
    // memoized in its record form first.
    (this.typeCtx as { soleClass?: SoleClassIndex }).soleClass = buildSoleClassIndex(this.checker, this.moduleOrder.length > 0 ? this.moduleOrder : [entry], this.testedInterfaces);
    // The constants standing for library statics (types/static-alias.ts),
    // which the indexes and scans below read calls through.
    this.staticAliases = buildStaticAliasIndex(this.checker, this.isStdlibFile, this.moduleOrder.length > 0 ? this.moduleOrder : [entry]);
    // SEMANTICS.md S161: prototype literals. Built before anything maps a
    // type, so their interfaces map to their data records from the start.
    (this.typeCtx as { protoLiterals?: ProtoLiteralIndex }).protoLiterals = buildProtoLiteralIndex(this.checker, this.isStdlibFile, this.isNpmFile, this.staticAliases, this.moduleOrder.length > 0 ? this.moduleOrder : [entry]);
    // The interface members one literal implements that have a closed slot
    // (types/sole-literal.ts), in a lowering with such slots. Built before
    // the dual members, which can be some of them.
    if (mode.closedSlots !== undefined && mode.closedSlots.level !== "none") {
      const { voidParameters, level, literals } = mode.closedSlots;
      (this.typeCtx as { soleLiterals?: SoleLiteralIndex }).soleLiterals = buildSoleLiteralIndex(this.checker, this.typeCtx, this.moduleOrder.length > 0 ? this.moduleOrder : [entry], level, literals);
      this.typeCtx.soleLiterals!.own.ctx = this.typeCtx;
      mode.closedSlots.members = this.typeCtx.soleLiterals!.own;
      (this.typeCtx as { converts?: TypeMapperCtx["converts"] }).converts = (from, to) => this.coercibleValue(from, to);
      voidParameters.startIn({ checker: this.checker, isLibrary: this.isStdlibFile });
      (this.typeCtx as { droppedVoid?: TypeMapperCtx["droppedVoid"] }).droppedVoid = (...dropped) => voidParameters.drop(...dropped);
    }
    // Dual members (types/dual-members.ts): data members a program literal
    // satisfies with an accessor. Built before anything maps a type.
    (this.typeCtx as { dualMembers?: DualMemberIndex }).dualMembers = buildDualMemberIndex(this.checker, this.isStdlibFile, this.staticAliases, this.moduleOrder.length > 0 ? this.moduleOrder : [entry], this.refusalLifts.lifted("getter for a method"), this.typeCtx.soleLiterals?.own ?? null);
    // Phantom fields (types/phantom-fields.ts), likewise.
    if (this.refusalLifts.lifted("phantom field") && this.refusalLifts.phantoms !== null) {
      (this.typeCtx as { phantoms?: ReadonlySet<string> }).phantoms = this.refusalLifts.phantoms.names;
    }
    // Where a `() => void` function's result is kept for a promise to
    // adopt (thenables/void-places.ts). Built before anything maps a type.
    (this.typeCtx as { voidPlaces?: VoidPlaces }).voidPlaces = buildVoidPlaces(this.checker, this.moduleOrder.length > 0 ? this.moduleOrder : [entry]);
    this.registerBuiltinErrorClasses();
    registerBuiltinEmitterClass(this);
    registerBuiltinStreamClasses(this);
    collectDynArmSyms(this);
    this.es5 = collectEs5(this, this.moduleOrder.length > 0 ? this.moduleOrder : [entry]);
    if (this.es5 !== null) {
      const ctors = this.es5.ctors;
      (this.typeCtx as { es5EmptyDyn?: boolean }).es5EmptyDyn = true;
      (this.typeCtx as { es5DynSymbol?: (s: ts.Symbol) => boolean }).es5DynSymbol = (s) => ctors.has(s);
    }
    // The context is complete: from here on, what a type maps to is
    // remembered.
    rememberTypes(this.typeCtx);
    // Symbol keys (objmodel/keys.ts): a program string LITERAL spelled with
    // the reserved U+D800 '@@' prefix refuses by name, wherever it appears
    // in the whole program — a key, a value later used as one, a JSON text.
    // (A string the program BUILDS at run time is the object store's check,
    // dyn.ts storeKeyGuard.)
    if (this.sharedDynamic && !this.engine) {
      for (const sf of this.moduleOrder.length > 0 ? this.moduleOrder : [entry]) {
        if (sf.isDeclarationFile || !sf.text.includes("\uD800") && !/\\u\{?0*[dD]800/.test(sf.text)) continue;
        ts.walkPreorder(sf, (n) => {
          if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text.startsWith("\uD800@@")) {
            this.pushDiag(unsupportedDiag("SC1090", locOf(n), "a string literal beginning with U+D800 '@@' (the form this build reserves for symbol property keys)"));
          }
          return undefined;
        });
      }
    }
  }

  /** The constants that name a library static (types/static-alias.ts). */
  readonly staticAliases: StaticAliasIndex;
  /** Units U3 + U4 (objmodel/es5-analysis.ts): what the program's JavaScript
   * sources make dynamic. */
  es5: Es5Info | null = null;

  /** The IR name mapType gives class instance types — must agree with
   * collectClassShape's registration. Namespace-nested classes carry the
   * namespace path (nsPathPrefix), so `namespace A { export class C }`
   * and a top-level `class C` never collide. Class EXPRESSIONS name by
   * SOURCE POSITION (`%cx<start>.<name>`): deterministic across the
   * discovery and emit passes (no counter can drift between them),
   * program-unique through the file qualifier, and collision-free with
   * user identifiers ('%'). */
  readonly classNamer = (decl: ts.ClassLikeDeclaration): string =>
    ts.isClassExpression(decl)
      ? this.qualify(decl.getSourceFile(), `%cx${decl.getStart()}.${decl.name?.text ?? ""}`)
      : this.qualify(decl.getSourceFile(), nsPathPrefix(decl) + (decl.name ? decl.name.text : "%anon"));

  /** Substitutes a bound type parameter anywhere inside mapType's recursion
   * (`T`, `T[]`, `{ v: T }`, `(x: T) => T` all resolve). Inert outside
   * generic instantiation. */
  readonly typeParamResolver = (t: ts.Type): IrType | null => {
    if (!this.typeParamBindings || !(t.flags & ts.TypeFlags.TypeParameter)) return null;
    const sym: ts.Symbol | undefined = t.getSymbol();
    return (sym && this.typeParamBindings.get(sym)) ?? null;
  };

  /** The ts-level twin of typeParamResolver: the bound CHECKER type of a
   * type parameter in the current instantiation (typeParamTsBindings), for
   * the resolutions where mapType's widening already dropped what the body
   * needs (indexed accesses over literal-bound keys). Inert outside
   * call-keyed generic instantiation. */
  readonly typeParamTsResolver = (t: ts.Type): ts.Type | null => {
    if (!this.typeParamTsBindings || !(t.flags & ts.TypeFlags.TypeParameter)) return null;
    const sym: ts.Symbol | undefined = t.getSymbol();
    return (sym && this.typeParamTsBindings.get(sym)) ?? null;
  };

  /** True for the STANDARD LIBRARY's source files: the shipped ambient
   * .d.ts files (core + overrides + fallback), a lib.*.d.ts bundled with the typescript
   * package (asked via program.isSourceFileDefaultLibrary, never by path
   * matching), or the ADOPTED @types/node surface standing in for the
   * fallback (see loadProgram — the lowering tables recognize the same
   * members by name + this provenance, and everything else those files
   * declare hits the SC2020-family fence). The file half of every
   * supported-surface provenance check. Remembered per file
   * (stdlib-files.ts, which names what the answer depends on). */
  readonly isStdlibFile: (sf: ts.SourceFile) => boolean;

  /** True for an npm package's shipped declaration files — under
   * node_modules but NOT the standard library (typescript's own lib files
   * live under node_modules too), or inside a registered workspace-linked
   * package (a node_modules symlink whose realpath'd files carry no
   * node_modules segment — shared.ts). The provenance half of the npm
   * typing rule (package types are island handles) and of the per-package
   * requires-dynamic attribution. */
  readonly isNpmFile = (sf: ts.SourceFile): boolean =>
    sf.isDeclarationFile &&
    (sf.fileName.includes("/node_modules/") || workspacePackageOfPath(sf.fileName) !== null) &&
    !this.isStdlibFile(sf) &&
    // SEMANTICS.md S133: a compiled package's declared surface is the
    // program's own vocabulary (its classes map to the compiled JS, its
    // interfaces to records) — never engine handles.
    !isDtsMirrorPath(sf.fileName);
}

/* Lowerer's methods that live in part files (lowererb/, partial-class/install-part.ts). */
installPart(Lowerer, lwSymbolsPart);
installPart(Lowerer, lwCjsInteropPart);
installPart(Lowerer, lwProgramPart);
installPart(Lowerer, lwLowerProgramPart);
installPart(Lowerer, lwDiagnosticsPart);
installPart(Lowerer, lwTypeQueriesPart);
installPart(Lowerer, lwPresencePart);
installPart(Lowerer, lwBoundaryPart);
installPart(Lowerer, lwCoercePart);
installPart(Lowerer, lwWidthPart);
installPart(Lowerer, lwWidthHelpersPart);
installPart(Lowerer, lwFnAdaptersPart);
installPart(Lowerer, lwUnionRetagPart);
installPart(Lowerer, lwJsvalPart);
installPart(Lowerer, lwExpectingPart);
installPart(Lowerer, lwFunctionsPart);
installPart(Lowerer, lwClassesPart);
installPart(Lowerer, lwScopingPart);
installPart(Lowerer, lwStatementsPart);
installPart(Lowerer, lwExpressionsPart);
installPart(Lowerer, lwMembersPart);
installPart(Lowerer, lwBuiltinNamespacesPart);
installPart(Lowerer, lwStdlibPart);
