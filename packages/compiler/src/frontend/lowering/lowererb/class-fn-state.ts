/* Lowerer state base: classes and functions (lowerer.ts's Lowerer
 * extends the chain module-state → class-fn-state → type-state):
 * signatures, generic functions and their instantiation, emit-time
 * specialization, the dynamic-arm sites and specializations, the
 * function stack and lifted functions, labels, and classes (rests,
 * class expressions, mixins, generic instances). Every initializer is
 * inert (tools/split/lib/state-bases.mjs). */
import * as ts from "../../ts7/adapter.js";
import type { ThisAs } from "../this-uses.js";
import type { IrExpr, IrFunction, IrLocal, IrStmt, IrType } from "../../../ir/nodes.js";
import type { ClassRest } from "../class-rest.js";
import type { RestKeyWant } from "../rest-keys.js";
import type { CtorInits } from "../class-construction.js";
import type { SpecBinding } from "../dyn-arm-spec.js";
import { ClassInfo, GenericClassInfo } from "../classes/class-info.js";
import { MixinFnShape } from "../lower-mixins.js";
import { FnSig } from "../calls/params.js";
import { GenericFnInfo, GenericInstance } from "../calls/generic-instances.js";
import type { EmitSpecCtx, EmitSpecRequest } from "../events/emit-overrides.js";
import type { ExpandoMember } from "../lower-expando.js";
import type { FnCtx } from "../fn-ctx.js";
import { LowererModuleState } from "./module-state.js";

export class LowererClassFnState extends LowererModuleState {
  readonly fnSigsBySymbol = new Map<ts.Symbol, FnSig>();
  readonly genericFnsBySymbol = new Map<ts.Symbol, GenericFnInfo>();
  /** Object-literal GENERIC methods (`{ m<T>(x: T) {...} }`), interned by
   * their function-like node — instances ride the same monomorphization
   * queue (objLitGenericFnInfoOf). */
  readonly objLitGenericFns = new Map<ts.Node, GenericFnInfo>();
  /** Generic arrow/function-expression INITIALIZERS of never-reassigned
   * bindings (`const f = <T>(x: T) => x`), interned by the function-like
   * node — registered in genericFnsBySymbol under the binding's symbol
   * (and a named function expression's own inner name), so calls and
   * pinned values resolve through genericFnOf exactly like top-level
   * generic function declarations (bindingGenericFnInfoOf). */
  readonly bindingGenericFns = new Map<ts.Node, GenericFnInfo>();
  /** IMPLICIT-ANY function-value bindings (npm-static JS — `const knownBy
   * = (cmd) => ...`), by their VariableDeclaration: the registered info,
   * or null for probed non-qualifiers (implicitLocalFnNodeOf). */
  readonly implicitLocalFns = new Map<ts.Node, GenericFnInfo | null>();
  /** Monomorphization worklist: instances queued by call sites, drained in
   * run() (processing an instance body can queue more). */
  readonly instantiationQueue: { info: GenericFnInfo; inst: GenericInstance }[] = [];
  /** Non-null while an instance body lowers: type-parameter symbol →
   * concrete IR type, consulted inside mapType's recursion. */
  typeParamBindings: Map<ts.Symbol, IrType> | null = null;
  /** The ts-level twin of typeParamBindings, non-null while a CALL-keyed
   * instance body lowers: type-parameter symbol → the bound CHECKER type,
   * consulted where the mapped IrType has already widened away information
   * the body needs — indexed accesses (`T[K]` needs K's literal key) and
   * keyed record reads (`o[k]` where k's type is a literal-bound K). */
  typeParamTsBindings: Map<ts.Symbol, ts.Type> | null = null;
  /** Non-null while an IMPLICIT-ANY instance body lowers (npm-static JS —
   * calls/implicit-instances.ts): bound param symbol →
   * the call site's checker type, consulted by typeOf for identifier
   * references the checker still types `any`. The implicit twin of
   * typeParamBindings — the checker has no `T` to substitute, so the
   * binding rides the node-type accessor instead of mapType. */
  implicitParamTypes: Map<ts.Symbol, ts.Type> | null = null;
  /** IMPLICIT-ANY instances lowered EAGERLY at first demand (their return
   * types are inferred from the body — the call site needs them settled),
   * collected here for run()'s function list (the liftedFns discipline). */
  readonly implicitFns: IrFunction[] = [];
  /** S125 share-vs-copy, A4 (the boxed declared function): a declared
   * function's declaration and signature by its IR name (lazily indexed). */
  declByFnNameIndex: Map<string, { decl: ts.FunctionDeclaration; sig: FnSig }> | null = null;
  /** A declared function's boxed instances, by instance name (dynboxClosure):
   * a refusal judged on the instance maps back to the declaration. */
  readonly dynboxDecls = new Map<string, { decl: ts.FunctionDeclaration; sig: FnSig }>();
  /** Non-null while an instance body lowers: appended to every diagnostic
   * so a body error names WHICH instantiation triggered it. */
  instantiationContext: string | null = null;
  /** Emit-override specializations (`%C.emit:<event>` — events/emit-overrides.ts's
   * emit-overrides block): interned names, the drive-loop queue, and the
   * currently-lowering specialization's context (the super-forward
   * interception reads it). */
  readonly emitSpecDone = new Set<string>();
  readonly emitSpecQueue: EmitSpecRequest[] = [];
  emitSpecCtx: EmitSpecCtx | null = null;
  /** Board #301: lambdas whose ABI return type is fixed by their call
   * site (a function replacer returns string), consulted by
   * lambdaSignature before the declared/inferred return. */
  readonly lambdaRetOverrides = new Map<ts.Node, IrType>();
  /** Keyed by program-wide qualified class name (what IR object types carry). */
  readonly classes = new Map<string, ClassInfo>();
  readonly classBySymbol = new Map<ts.Symbol, ClassInfo>();
  /** The class whose members are lowering — `super` binds lexically to it
   * (arrows inside methods lower within this window, so they see it too). */
  currentClass: ClassInfo | null = null;
  /** Expando function members (`foo.bar = 12` on a module-level function
   * or callable const): per function symbol, each written member's module
   * global — string keys for spelled/folded names, ts.Symbols for
   * unique-symbol keys (lower-expando.ts). */
  readonly expandoMembers = new Map<ts.Symbol, Map<string | ts.Symbol, ExpandoMember>>();
  /** Parameters forced to the island-handle type (jsval) regardless of
   * their checker type: then-handler params whose settled value is an
   * engine handle (a dynamic import's namespace object) — paramShape's
   * early-out. */
  readonly jsvalParamOverrides = new Set<ts.ParameterDeclaration>();
  /** The parameters a call site's armed closure holds on the dynamic arm
   * while it lowers (calls/arm-binding-calls.ts; dyn-arm.ts dynArmParam). */
  readonly scopedArmParams = new Set<ts.ParameterDeclaration>();
  /** The refused crossings at contained slots this pass found (the next
   * pass's sites). */
  readonly dynArmRetry = new Set<string>();
  /** The judged copies at contained slots S125 (c) accepted (a further
   * pass tries them on the dynamic arm, falling back if it fails). */
  readonly dynArmSoft = new Set<string>();
  /** GH #307: the record literal of each object rest over a class instance
   * → its source (class-rest.ts), and whether there is any. */
  readonly classRests = new WeakMap<object, ClassRest>();
  classRestNoted = false;
  /** The record literals the program wrote (exprs/object-literal.ts): new
   * objects in JavaScript too. A `recordLit` missing here is one the
   * lowering made, perhaps a copy (across-records.ts). Each with its keys
   * in the order JavaScript creates them, null where the literal's spelling
   * doesn't say (spelledKeys). */
  readonly writtenRecords = new WeakMap<IrExpr, readonly string[] | null>();
  /** What a deep comparison or an inspection reads for one member of a
   * record that can run getters → that member (assert/member-order.ts). */
  readonly memberReads = new WeakMap<IrStmt, string>();
  /** GH #307: an object rest of a RECORD whose IR shows no whole-value use of
   * its source (class-rest.ts noteRecordRest) → that record's type. */
  readonly recordRests = new WeakMap<object, IrType>();
  /** GH #307 (rest-keys.ts): the slots for a rest's added keys this pass
   * asks for, the copies of records with added keys it made (from the
   * source's type to the fresh object's, and the keys copied), and whether it lowers with
   * added slots at all. */
  readonly restKeyWants: RestKeyWant[] = [];
  readonly restKeyFlows: { from: IrType; to: IrType; keys: ReadonlySet<string> }[] = [];
  restKeysOn = false;
  /** GH #307: each key a subclass adds to a rest over a class instance
   * (`restSeenKey`) → could the program see that rest without it? Decided by
   * the pass that has no added slots, and kept for the passes after it. */
  restSeen = new Map<string, boolean>();
  /** GH #307: the added slots (shape id, NUL, key) whose key can be there
   * and hold undefined, and each `Object.assign` helper's source and target
   * types (a key its source lacks never reaches the target). */
  readonly undefinedAddedKeys = new Set<string>();
  readonly assignFlows: { from: IrType; to: IrType }[] = [];
  /** GH #307 (class-construction.ts): where each constructor gives the
   * instance its class's own fields. */
  readonly ctorInits = new Map<string, CtorInits>();
  /** The static classes whose instances record how far they are built, and
   * the hidden field that does (null: some constructor cannot). */
  readonly builtFields = new Map<string, string | null>();
  /** A judged exit's IR node → the key of its contained slot. */
  readonly dynArmExitNodes = new WeakMap<object, string>();
  /** Bindings and parameters holding the dynamic arm. */
  readonly dynArmSyms = new Set<ts.Symbol>();
  /** Function name → the source parameters of the function literal it
   * was lowered from (the width-copy pass names a refused parameter). */
  readonly dynArmFnParams = new Map<string, readonly ts.ParameterDeclaration[]>();
  /** Function name → the function literal it was lowered from (the
   * width-copy pass names a refused result: `ret:` sites). */
  readonly dynArmFnNodes = new Map<string, ts.Node>();
  /** Unit U2b (dyn-arm-spec.ts): the speculative bindings declared so far, the
   * ones whose arm the current lowering fixed, how deep, every key this
   * pass speculated, the keys a failed speculation asks the next pass to
   * bind eagerly, and the keys this pass binds eagerly. */
  readonly specBindings = new Map<ts.Symbol, SpecBinding>();
  /** Locals that joined the arm from an arm initializer, by the statement
   * list they live in (removed from dynArmSyms when it is lowered). */
  readonly armTransient = new Map<ts.Symbol, readonly ts.Statement[]>();
  /** Unit U2b: each function lowering's remaining split budget (dyn-arm-spec.ts). */
  readonly specBudget = new WeakMap<object, number>();
  readonly specFixed = new Set<ts.Symbol>();
  specDepth = 0;
  readonly specKeys = new Set<string>();
  readonly specRetry = new Set<string>();
  /** Parameters forced to the checked-dynamic type (DYN) regardless of
   * their checker type: on the one-world lanes, an `unknown`/`any`-typed
   * callback parameter of a checked-dynamic receiver's HOF, whose helper
   * hands it the dyn element — the same value under the dyn type (U1a). */
  readonly dynParamOverrides = new Set<ts.ParameterDeclaration>();
  // Stack of function contexts (bottom = the function being declared at
  // top level, top = the innermost nested function currently lowering).
  fnStack: FnCtx[] = [];
  readonly liftedFns: IrFunction[] = [];
  lambdaCounter = 0;
  /** Statement lists currently mid-lowering, innermost last: the forward-
   * capture machinery (predeclareForwardCapture) needs to know which later
   * statements of an OPEN list a symbol's declaration sits in, which scope
   * frame list-level declarations register into, and where to insert the
   * scope-entry TDZ varDecl (before the statement being lowered). */
  readonly activeStmtLists: {
    stmts: readonly ts.Statement[];
    index: number;
    ctx: FnCtx;
    frame: Map<ts.Symbol, IrLocal>;
    out: IrStmt[];
  }[] = [];
  /** Forward-captured consts pre-declared as TDZ boxes, keyed by symbol:
   * lowerVarDecl consumes the entry when the source declaration arrives and
   * emits the initializing `assign` instead of a fresh declaration. */
  readonly tdzPredeclared = new Map<ts.Symbol, IrLocal>();
  /** Non-null while a method body lowers once more against an ancestor of
   * its class (this-uses.ts, GH #300): the method, and the ancestor's
   * instance type its own `this` reads as. */
  thisAs: ThisAs | null = null;
  programBuiltClassSet: Set<string> | null = null;
  /** S125 A4 extension: the capture-free function literals lowered so far
   * (their closure IR), by node. */
  readonly lambdaClosures = new WeakMap<ts.Node, IrExpr>();
  /** Class EXPRESSIONS collected this run, in first-encounter order: the
   * emit pass lowers their members after the init bodies (declaration
   * members ride fp.classDecls; expressions register only when their
   * containing statement lowers). */
  readonly exprClasses: ClassInfo[] = [];
  readonly exprClassInfoByNode = new Map<ts.ClassExpression, ClassInfo>();
  /** Class expressions whose collection is IN FLIGHT — the reentrancy
   * guard for heritage-demanded collection (lowerClassExpressionInfo). */
  readonly collectingExprClasses = new Set<ts.ClassExpression>();
  /** Static-init statements of class expressions inside the statement
   * currently lowering — lowerFileInit drains the buffer immediately
   * BEFORE that statement (JS's order for the supported whole-initializer
   * positions). */
  readonly pendingClassExprInits: IrStmt[] = [];
  /** Discovery hook: registers a just-collected expression class's member
   * bodies as worklist units (the units map is otherwise built before
   * lowering starts). Null in the emit pass. */
  onExprClassCollected: ((info: ClassInfo) => void) | null = null;
  /** Mixin functions (`(Base: T) => class extends Base {…}`) by their
   * function-like node: recognized shape, or null for checked
   * non-qualifiers (lower-mixins.ts). */
  readonly mixinFnShapes = new Map<ts.Node, MixinFnShape | null>();
  /** Mixin instantiations by CALL SITE (one class per once-evaluated call
   * — the class-expression identity rule); null marks a poisoned
   * instantiation so re-demands fence instead of half-collecting. */
  readonly mixinInstanceByCall = new Map<ts.CallExpression, ClassInfo | null>();
  /** Mixin calls whose instantiation is IN FLIGHT — the cyclic-extends
   * backstop (the collectingExprClasses rule). */
  readonly mixinCollectingCalls = new Set<ts.CallExpression>();
  /** Per mixin-class-node demand count: only the FIRST instantiation
   * counts statements toward coverage (the generic-instance rule). */
  readonly mixinOrdinals = new Map<ts.ClassLikeDeclaration, number>();
  /** The mixin instantiation whose source is CURRENTLY collecting or
   * lowering: mapType resolves the inner class node's own instance type
   * (`this` inside members, self-referential fields) to THIS
   * instantiation — the shared AST means the checker keeps answering the
   * one class node for every instantiation, like generic bindings. */
  mixinTypeContext: { classNode: ts.ClassLikeDeclaration; className: string } | null = null;
  /** PINNED mixin instantiations (const-binding / heritage call sites) by
   * their class node — the intersection resolver's candidate sets
   * (mixinIntersectionInstanceType). */
  readonly mixinInstancesByClassNode = new Map<ts.ClassLikeDeclaration, ClassInfo[]>();
  /** Generic classes (monomorphization by flow): declaration → the family's
   * instance table. Filled by collectClassShapeInner's family mode;
   * consulted by mapType's genericClassInstance hook. */
  readonly genericClassByDecl = new Map<ts.ClassLikeDeclaration, GenericClassInfo>();
  /** Instantiations in demand order — the member-lowering worklist run()'s
   * monomorphization fixpoint drains (an instantiation's methods can
   * demand further instances of either kind). */
  readonly genericClassInstances: ClassInfo[] = [];
  /** Discovery hook: a generic-class instantiation collected mid-lowering
   * (instantiations are demand-driven, not units — their members lower in
   * the instance drain). Null everywhere today; reserved for symmetry with
   * onExprClassCollected should instantiations ever need eager
   * registration. */
  onLateClassCollected: ((info: ClassInfo) => void) | null = null;
  /** The label names a `lbl:` chain put on the statement currently being
   * lowered — set by lowerLabeled around lowering the labeled construct,
   * consumed exactly once by the construct's own lowering (takeLabels).
   * A lowering that never consumes them signals lowerLabeled to fence:
   * silently dropping a label would compile `break lbl` wrong. */
  pendingLabels: string[] | null = null;
}
