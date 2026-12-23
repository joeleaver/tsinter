/* Lowerer part: lowerProgram, the whole-program pass that builds the IR module, the
 * sanitizing of types naming an unregistered class, and whether run()
 * counts skipped declarations.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { settleOtherKeys } from "../exprs/other-key.js";
import { buildErrorViews } from "../class-error-views.js";
import { finishConstructorNames } from "../class-views.js";
import { type IrFunction, type IrModule, type IrType, F64 } from "../../../ir/nodes.js";
import { islandViewPass } from "../island-views/pass.js";
import { finishDroppedReturns } from "../gen-dropped-returns.js";
import { buildViewResults } from "../island-views/view-results.js";
import { dualMemberPass } from "../dual-pass.js";
import { findCopySources, linkCopies, shareIdentity } from "../thenables/copy-origins.js";
import { normalizeUnitSeqs } from "../unit-seq-normalize.js";
import { droppedArgumentsPass } from "../thenables/dropped-arguments.js";
import { lateGivenPass } from "../thenables/late-given.js";
import { noteSettledTypes, settlePointPass } from "../thenables/settle-points.js";
import { buildReturnedNumbers } from "../thenables/number-of-object.js";
import { voidResultsPass } from "../thenables/void-results.js";
import { noteGave } from "../thenables/void-gave.js";
import { gaveChecksPass } from "../thenables/void-gave-checks.js";
import { settleNevers } from "../thenables/void-never.js";
import { finishDrops, noteVoidParameters, voidModeOn } from "../thenables/void-kept.js";
import { verifyVoidResults } from "../thenables/void-verify.js";
import { eraseVoidResults } from "../thenables/void-erase.js";
import { widthCopyPass } from "../width-copies.js";
import { copiesOpaque } from "../width-uses.js";
import { declSymbolOf } from "../modules/file-init.js";
import { analyzeClassDecoration } from "../classes/decorators.js";
import { lowerEmitOverrideSpec } from "../events/emit-overrides.js";
import { analyzeModuleTdz } from "../module-tdz-analysis.js";
import { insertModuleTdzChecks } from "../module-tdz-guards.js";
import { typedIntegrityPass } from "../integrity-writes.js";
import { recordAttrsPass } from "../record-attrs/writes.js";
import { hybridWritePass } from "../record-order/hybrid-writes.js";
import { ENTRY_NAME, type LowerResult } from "../lower-api.js";
import { PoisonError } from "../lower-errors.js";
import { completeAddedKeys } from "../rest-keys.js";
import { lowerProtoMethods, stampProtoMethods } from "../proto-literal/methods.js";
import type { Lowerer } from "../lowerer.js";
import { finishThrownLifts } from "../stmts/throw-value.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwLowerProgramPart = {
  lowerProgram(): LowerResult {
    const parts = this.splitFiles();
    this.collectProgram(parts);
    // Decorated classes analyze AFTER the whole collection pass: a
    // decorator's return type may name a subclass declared below the
    // class, and reference lowering needs each class's rebindability
    // (valueGlobalId) settled before any body lowers.
    for (const info of this.classes.values()) analyzeClassDecoration(this, info);
    this.prepareModuleInits(parts);
    this.moduleTdz = analyzeModuleTdz(this, parts);

    const functions: IrFunction[] = [];
    for (const fp of parts) {
      for (const decl of fp.fnDecls) {
        // Overload signatures / ambient declarations are type-world (no
        // body to lower — and they share the implementation's symbol, so
        // counting them as skips would double-count the declaration).
        if (!decl.body) continue;
        // Generic functions have no body of their own: they are lowered
        // per-instantiation, on demand, from the worklist below.
        const declSymbol = declSymbolOf(this, decl);
        if (declSymbol && this.genericFnsBySymbol.has(declSymbol)) continue;
        // Mixin functions likewise: no signature, no body of their own —
        // calls instantiate the class inside per site (lower-mixins.ts).
        if (this.mixinFnShapes.get(decl)) continue;
        const sig = declSymbol ? this.fnSigsBySymbol.get(declSymbol) : undefined;
        // A body nothing reaches never lowers: its constructs can't fail
        // the build and it leaves no trace in the emitted C.
        if (sig && !this.wantBody(sig.name)) continue;
        const fn = this.lowerFunction(decl);
        if (fn) functions.push(fn);
        else if (this.countsSkips()) this.stats.functionsSkipped++;
      }
      for (const decl of fp.classDecls) {
        const info = this.classes.get(this.classNamer(decl));
        if (info) functions.push(...this.lowerClassMembers(info));
        else if (this.countsSkips()) this.stats.functionsSkipped++;
      }
    }
    // SEMANTICS.md S161: prototype literals' methods (proto-literal/).
    functions.push(...lowerProtoMethods(this, (name) => this.wantBody(name)));

    // Each file's top-level statements form its run-once init function.
    // %main calls only the ENTRY's init: each init's hoisted import header
    // runs its dependencies (npm island loads at their import positions),
    // inline require statements call theirs mid-body, and the guards make
    // revisits cache hits — Node's evaluation order over the WHOLE graph
    // falls out of the nesting. The coverage remainder skips them — they
    // are reachable by definition, already counted by the emit pass.
    if (!this.remainder) {
      for (const fp of parts) {
        functions.push(this.lowerFileInit(fp.sf, fp.topStmts, this.initNameOf.get(fp.sf)!));
      }
      functions.push(this.buildMain());
    }
    // Class EXPRESSIONS collected while the inits lowered: their members
    // lower here, wantBody-gated like declaration members (nested class
    // expressions inside these bodies are fenced, so the list is stable).
    // Monomorphization worklists: every site above queued the generic
    // instances it needs — function instances (calls, pinned values) and
    // class instantiations (type references) — and lowering any instance
    // body can queue more of EITHER kind (generic functions constructing
    // generic classes, generic methods calling generic functions) — the
    // index loops run to the joint fixpoint. Same-key recursion re-uses
    // its own entry; polymorphic recursion is cut off by
    // MAX_GENERIC_DEPTH (calls/generic-instances.ts).
    {
      let ec = 0;
      let gc = 0;
      let gi = 0;
      let es = 0;
      while (
        ec < this.exprClasses.length ||
        gc < this.genericClassInstances.length ||
        gi < this.instantiationQueue.length ||
        es < this.emitSpecQueue.length
      ) {
        while (ec < this.exprClasses.length) {
          functions.push(...this.lowerClassMembers(this.exprClasses[ec++]!));
        }
        while (gc < this.genericClassInstances.length) {
          functions.push(...this.lowerClassMembers(this.genericClassInstances[gc++]!));
        }
        while (gi < this.instantiationQueue.length) {
          const { info, inst } = this.instantiationQueue[gi++]!;
          // A body-level poison outside the per-statement catches (a
          // generic method's this/super fence, a fenced parameter
          // default): the diagnostic is recorded — the instance skips
          // like a signature-blocked function (lowerFunction's rule).
          try {
            functions.push(this.lowerGenericInstance(info, inst));
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
        }
        // Emit-override specializations queued by the emit sites above (a
        // body can queue more — the super-forward chain — and generic
        // instances of its own; the joint fixpoint covers both).
        while (es < this.emitSpecQueue.length) {
          try {
            const fn = lowerEmitOverrideSpec(this, this.emitSpecQueue[es++]!);
            if (fn) functions.push(fn);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
        }
      }
    }
    // Lambdas lifted while lowering any of the above (plus synthetic
    // array-HOF loop functions, which ride the same list), and the
    // implicit-any instances lowered eagerly at their first call sites.
    // Unit H: typed composites cross into the island as VIEWS, and every
    // composite exit not proven fresh refuses (SEMANTICS.md S115).
    // GH #191: the error-mirror helpers (class-views.ts).
    // GH #683: thrown values' lifters, for a program that can run them.
    finishThrownLifts(this, functions);
    const errViews = buildErrorViews(this);
    finishConstructorNames(this);
    // S083: in void mode, every voidResult read is a taught one; then it is
    // the kept type (thenables/void-verify.ts, void-kept.ts, void-erase.ts).
    if (voidModeOn(this)) {
      const lowered = [...functions, ...this.liftedFns, ...this.implicitFns];
      verifyVoidResults(this, lowered);
      noteVoidParameters(this, lowered);
      settleNevers(this, lowered);
      eraseVoidResults(this, [lowered, this.globalsList, this.shapes.shapes, this.unions.unions]);
    }
    // S083: what a `() => void` function really returned, where a promise
    // adopts it. (Before the view pass, which then sees its crossings.)
    findCopySources(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    const dynamicResolve = droppedArgumentsPass(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    // (Round L of a program void mode refused: thenables/void-gave.ts.)
    noteGave(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    let dynamicGiven = voidResultsPass(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    if (voidModeOn(this)) finishDrops(this);
    lateGivenPass(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    const settleChecks = settlePointPass(this, [...functions, ...this.liftedFns, ...this.implicitFns]);
    // GH #713: after the S083 passes, so that it sees the closures they add.
    const viewResults = buildViewResults(this, [...functions, ...this.implicitFns, ...this.liftedFns]);
    islandViewPass(this, [...functions, ...this.implicitFns]);
    // GH #677: the bodies that park a dropped return value, and the
    // written resumes that read one.
    finishDroppedReturns([...functions, ...this.liftedFns, ...this.implicitFns]);
    functions.push(...this.liftedFns);
    functions.push(...this.implicitFns);
    // Dual members (dual-pass.ts): reads and writes of a member an
    // accessor may satisfy dispatch at run time, and its presence tests ask
    // for the accessor first (resolvePresenceTests, below, then settles
    // what is left of them). Before the integrity pass, which then guards
    // the helpers' field writes.
    {
      const liftedBefore = this.liftedFns.length;
      dualMemberPass(this, functions, this.typeCtx.dualMembers?.any === true);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // SEMANTICS.md S160: keyed writes and deletes honor the attributes
    // Object.defineProperty gave an index-signature record.
    {
      const liftedBefore = this.liftedFns.length;
      recordAttrsPass(this, functions);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // SEMANTICS.md S156: writes to a frozen typed representation are guarded.
    {
      const liftedBefore = this.liftedFns.length;
      typedIntegrityPass(this, functions);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // GH #227: keyed writes and deletes keep a hybrid's own-key order.
    {
      const liftedBefore = this.liftedFns.length;
      hybridWritePass(this, functions);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // Module-scope TDZ guards (board #265): every access the analysis
    // could not prove late enough tests its binding's init flag.
    insertModuleTdzChecks(this.moduleTdz, functions, this.globalsList);
    // GH #109 (SEMANTICS.md S125): a width copy the program could tell
    // from the shared object refuses by name.
    {
      settleOtherKeys(this, functions);
      const liftedBefore = this.liftedFns.length;
      completeAddedKeys(this, functions);
      widthCopyPass(this, functions);
      // (Its deferred fences in compiled npm JavaScript intern helpers.)
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // S083: a copy a promise may have to ask points at its original (after
    // S125 judged the copies as they are made).
    if (settleChecks !== null) {
      const liftedBefore = this.liftedFns.length;
      noteSettledTypes(this, functions, settleChecks);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    linkCopies(this, functions);
    const sharedIdentity = copiesOpaque(this);
    if (sharedIdentity) shareIdentity(functions);
    // S083: round L's checks, once nothing judges the program any more.
    {
      const liftedBefore = this.liftedFns.length;
      dynamicGiven = gaveChecksPass(this, functions, dynamicGiven);
      functions.push(...this.liftedFns.slice(liftedBefore));
    }
    // GH #797: a unit value with effects in an effect-only statement or a
    // wrap (unit-seq-normalize.ts). Last, so it sees every pass's IR.
    normalizeUnitSeqs(functions);

    if (this.remainder) {
      // Deferred collection diagnostics nothing flushed — declarations no
      // reference ever made relevant. They belong to the unreached group
      // (collection order keeps them deterministic).
      for (const [symbol, diags] of this.deferredDiags) {
        if (this.alreadyFlushed.has(symbol)) continue;
        for (const d of diags) this.pushDiag(d);
      }
      return {
        module: null,
        diagnostics: this.diags,
        runtimeFences: this.runtimeFences.all(),
        stats: this.stats,
        ...(this.statsByFile.size > 0 ? { statsByFile: this.statsByFile } : {}),
        ...(this.provenanceElided.length > 0 ? { provenanceElided: this.provenanceElided } : {}),
        ...(this.npmBuiltins ? { npmBuiltins: this.npmBuiltins } : {}),
        ...(this.npmLazyTraps ? { npmLazyTraps: this.npmLazyTraps } : {}),
      };
    }

    // Globals typed by a class that never REGISTERED (a JS class whose
    // collection fenced — Symbol-keyed fields, an unsupported base): the
    // declaration statement and every use compiled to runtime fences, but
    // the collection-time global still carries the object type, and the
    // emitter would name a struct that does not exist — invalid C, the
    // compile-C escape family. The storage is dead by construction (the
    // initializing assign never lowered; reads cascade to their own
    // fences), so drop it — guarded by a reference scan, with the
    // validator's registration check as the backstop for anything that
    // does slip through with a live reference.
    const brokenGlobals = this.globalsList.filter((g) => this.typeNamesUnregisteredClass(g.type));
    const brokenLocalFns = functions.filter((fn) =>
      fn.locals.some((l) => this.typeNamesUnregisteredClass(l.type)),
    );
    if (brokenGlobals.length > 0 || brokenLocalFns.length > 0) {
      const referencedIn = (root: unknown): Set<string> => {
        const referenced = new Set<string>();
        const scan = (node: unknown): void => {
          if (node === null || typeof node !== "object") return;
          if (Array.isArray(node)) {
            for (const item of node) scan(item);
            return;
          }
          const rec = node as Record<string, unknown>;
          const id = rec["localId"];
          if (typeof id === "string") referenced.add(id);
          const catchId = rec["catchLocalId"];
          if (typeof catchId === "string") referenced.add(catchId);
          // Closure captures name their source locals as PLAIN STRINGS
          // (captures: string[]) — a captured broken-class local is live.
          if (rec["kind"] === "closure" && Array.isArray(rec["captures"])) {
            for (const c of rec["captures"]) if (typeof c === "string") referenced.add(c);
          }
          for (const key of Object.keys(rec)) scan(rec[key]);
        };
        scan(root);
        return referenced;
      };
      if (brokenGlobals.length > 0) {
        const referenced = referencedIn(functions);
        for (const g of brokenGlobals) {
          if (referenced.has(g.id)) continue; // live reference — validator reports
          const i = this.globalsList.indexOf(g);
          if (i >= 0) this.globalsList.splice(i, 1);
        }
      }
      // LOCALS left behind the same way (`const countdown = new Countdown(...)`
      // inside an init body whose declaration fenced): the emitter declares
      // every local at function top, so an unreferenced one typed by the
      // unregistered class is the identical invalid-C escape.
      for (const fn of brokenLocalFns) {
        // Params and captures list their locals by id too — never prune
        // those out from under them.
        const referenced = referencedIn([fn.body, fn.params, fn.captures ?? []]);
        fn.locals = fn.locals.filter(
          (l) => referenced.has(l.id) || !this.typeNamesUnregisteredClass(l.type),
        );
      }
    }

    // S083: what a returned object with no dynamic form converts to.
    if (voidModeOn(this)) functions.push(...buildReturnedNumbers(this, functions));

    // Board #178: every shape's optional flags are final now.
    this.markCheckedShapesOptional(functions);
    this.resolvePresenceTests(functions);
    this.locateRuntimeFences(functions);
    this.markSloppyWrites(functions);
    this.stampCloneFunctionSources(functions);

    // Computed before the module gate: retention resolves every class name
    // the emitted program references, flushing deferred class diagnostics
    // that a reached type makes relevant.
    const artifacts = this.moduleArtifacts(functions);
    // Types still naming a class that never REGISTERED after retention's
    // flush (JS graphs whose class fences deferred to runtime — the
    // sentence-walker's path params, printer tables whose func-typed
    // fields spell the fenced class): the emitter would name a struct
    // that does not exist — the compile-C escape family. No instance of
    // such a class can ever exist (every construction site fenced), so
    // the slots are inert by construction: rewrite each to the f64 dummy
    // placeholder (boxNewC's uncollected-class stance, applied to unboxed
    // slots), uniformly across params/locals/globals/fields/body types so
    // every producer and consumer agrees. Programs with no unregistered
    // reference are untouched — byte-stability holds.
    if (voidModeOn(this)) eraseVoidResults(this, [functions, this.globalsList, artifacts.classes, artifacts.records, artifacts.unions]);
    if (this.diags.length === 0) {
      this.sanitizeUnregisteredClassTypes([functions, this.globalsList, artifacts.classes, artifacts.records, artifacts.unions]);
    }
    const module: IrModule | null =
      this.diags.length > 0
        ? null
        : {
            irVersion: 3,
            sourceFile: this.entry.fileName,
            functions,
            classes: artifacts.classes,
            records: stampProtoMethods(this, artifacts.records),
            unions: artifacts.unions,
            globals: this.globalsList,
            ...(this.npmEmbedded ? { embedded: this.npmEmbedded } : {}),
            entry: ENTRY_NAME,
            undefSlots: true,
            ...(sharedIdentity ? { sharedIdentity: true as const } : {}),
            ...(this.classUnionChecks ? { classUnionChecks: true as const } : {}),
            ...(this.sharedDynamic ? { sharedDynamic: true as const } : {}),
            ...(this.es5 !== null && this.es5.tsCtors.size > 0 ? { objModel: true as const } : {}),
            ...(errViews !== null ? { errViews } : {}),
            ...(dynamicGiven !== null ? { dynamicGiven } : {}),
            ...(dynamicResolve !== null ? { dynamicResolve } : {}),
            ...(settleChecks !== null ? { settleChecks } : {}),
            ...(viewResults !== null ? { viewResults } : {}),
          };
    return {
      module,
      diagnostics: this.diags,
      runtimeFences: this.runtimeFences.all(),
      stats: this.stats,
      ...(this.statsByFile.size > 0 ? { statsByFile: this.statsByFile } : {}),
      ...(this.provenanceElided.length > 0 ? { provenanceElided: this.provenanceElided } : {}),
      ...(this.npmBuiltins ? { npmBuiltins: this.npmBuiltins } : {}),
      ...(this.npmLazyTraps ? { npmLazyTraps: this.npmLazyTraps } : {}),
    };
  },

  /** The unregistered-class type sweep (run()'s last step before the
   * module assembles): every `{kind:"object"}` TYPE naming a class with
   * no registered ClassInfo is rewritten IN PLACE to the f64 dummy.
   * classval types are exempt (they emit the class-independent
   * `ScrClassObj *` — inert-but-valid storage, the validator's own
   * stance), and only type objects rewrite — node-level classNames
   * (`new`, upcasts) cannot reach here (their lowerings fence without a
   * registered class), so the validator still backstops those. */
  sanitizeUnregisteredClassTypes(roots: unknown[]): void {
    const isUnregisteredObjectType = (v: unknown): boolean =>
      typeof v === "object" && v !== null &&
      (v as { kind?: unknown }).kind === "object" &&
      typeof (v as { className?: unknown }).className === "string" &&
      !this.classes.has((v as { className: string }).className);
    const sweep = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach((item, i) => {
          if (isUnregisteredObjectType(item)) node[i] = F64;
          else sweep(item);
        });
        return;
      }
      const rec = node as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        if (key === "loc") continue;
        const v = rec[key];
        if (isUnregisteredObjectType(v)) rec[key] = F64;
        else sweep(v);
      }
    };
    for (const root of roots) sweep(root);
  },

  /** True when `t` (recursively) names a class instance type with no
   * registered ClassInfo — the shape of a JS class whose collection fenced.
   * Used by run()'s global pruning; shapes/unions recurse with a seen-set
   * (interned ids can nest). */
  typeNamesUnregisteredClass(t: IrType, seen: Set<string> = new Set()): boolean {
    switch (t.kind) {
      case "object":
        return !this.classes.has(t.className);
      case "array":
      case "set":
        return this.typeNamesUnregisteredClass(t.elem, seen);
      case "map":
        return (
          this.typeNamesUnregisteredClass(t.key, seen) ||
          this.typeNamesUnregisteredClass(t.value, seen)
        );
      case "promise":
        return this.typeNamesUnregisteredClass(t.inner, seen);
      case "func":
        return (
          t.params.some((p) => this.typeNamesUnregisteredClass(p, seen)) ||
          this.typeNamesUnregisteredClass(t.ret, seen)
        );
      case "record": {
        if (seen.has(t.shapeId)) return false;
        seen.add(t.shapeId);
        const shape = this.shapes.get(t.shapeId);
        if (!shape) return false;
        if (shape.indexValue && this.typeNamesUnregisteredClass(shape.indexValue, seen)) return true;
        return shape.fields.some((f) => this.typeNamesUnregisteredClass(f.type, seen));
      }
      case "union": {
        if (seen.has(t.unionId)) return false;
        seen.add(t.unionId);
        const def = this.unions.get(t.unionId);
        return !!def && def.arms.some((a) => this.typeNamesUnregisteredClass(a, seen));
      }
      default:
        return false;
    }
  },

  /** Whether run() counts a signature-blocked declaration in
   * stats.functionsSkipped: whole-program passes and the coverage
   * remainder do; the reachability emit pass leaves the counting to the
   * remainder (the declaration was never reached). */
  countsSkips(): boolean {
    return this.reachable === null || this.remainder;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    lowerProgram: (typeof lwLowerProgramPart)["lowerProgram"];
    sanitizeUnregisteredClassTypes: (typeof lwLowerProgramPart)["sanitizeUnregisteredClassTypes"];
    typeNamesUnregisteredClass: (typeof lwLowerProgramPart)["typeNamesUnregisteredClass"];
    countsSkips: (typeof lwLowerProgramPart)["countsSkips"];
  }
}
