/* Lowerer part: collecting the program: the per-file statistics, the file split,
 * the module inits and their require statements, npm and JSON imports,
 * run(), and reachability (discovery, the edges it records, the module
 * artifacts).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { isRelativeSpecifier } from "../../shared.js";
import * as ts from "../../ts7/adapter.js";
import { noteErrorViewEdges } from "../class-error-views.js";
import {
  type IrClassDef,
  type IrFunction,
  type IrRecordShape,
  type IrStmt,
  type IrUnionDef,
  BOOL,
  VOID,
} from "../../../ir/nodes.js";
import { provenanceActive } from "../../provenance-registry.js";
import { isNodeEsmFile, locOf, orderedImportsOf, npmStaticDepSf7, resolveImport } from "../../program.js";
import { FileParts, splitFiles } from "../modules/files.js";
import { collectProgram } from "../modules/collect-program.js";
import { collectNpmImports } from "../modules/npm-imports.js";
import { collectJsonImports } from "../modules/json-imports.js";
import { moduleArtifacts } from "../modules/artifacts.js";
import { declSymbolOf } from "../modules/file-init.js";
import { ClassInfo } from "../classes/class-info.js";
import { bodiesBelow, noteBelow } from "../classes/late-classes.js";
import { analyzeClassDecoration } from "../classes/decorators.js";
import { lowerStaticMethod } from "../classes/members.js";
import { protoMethodUnits } from "../proto-literal/methods.js";
import { lowerEmitOverrideSpec } from "../events/emit-overrides.js";
import { isDualMember } from "../dual-shape.js";
import { noteRefusedUses } from "../opened-types.js";
import { withCheckedNarrowings, withGetterFields } from "../exprs/operands.js";
import { checksNarrowing, type Narrowing } from "../../../ir/class-unions.js";
import type { IrType } from "../../../ir/nodes.js";
import { spellsGetter } from "../../types/dual-members.js";
import type { LowerResult } from "../lower-api.js";
import { PoisonError } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwProgramPart = {
  /** Bumps the per-file attribution counter (no-op unless provenance is
   * active and this is the emit/discovery lane — mirror the CALLER's
   * suppressStats guard, this method only gates remainder). */
  bumpFileStat(file: string, kind: "total" | "failed" | "island"): void {
    if (this.remainder || !provenanceActive()) return;
    let s = this.statsByFile.get(file);
    if (!s) this.statsByFile.set(file, (s = { total: 0, failed: 0, island: 0 }));
    s[kind]++;
  },

  splitFiles(): FileParts[] {
    return splitFiles(this);
  },

  collectProgram(parts: FileParts[]): void {
    return collectProgram(this, parts);
  },

  /** Names every file's %init and registers the run-once guard globals
   * (EVERY module, the entry included: an admissible import cycle can
   * close back on the entry, whose init call must be the cache hit Node's
   * revisit is — not a recursion) BEFORE any body lowers: function bodies
   * and init bodies alike may contain require statements that lower to
   * calls of these names. Runs in every pass so the ids are
   * deterministic. */
  prepareModuleInits(parts: FileParts[]): void {
    parts.forEach((fp, i) => this.initNameOf.set(fp.sf, `%init.${i}`));
    for (const fp of parts) {
      const rawTag = this.fileTag.get(fp.sf) ?? "";
      const tag = rawTag === "" ? "e." : rawTag.replace(/^%/, "");
      // '%' cannot appear in a user identifier, so the id can never
      // collide with a collected module global of the same file.
      const id = `%g.${tag}%loaded`;
      this.moduleGuardOf.set(fp.sf, id);
      this.globalsList.push({ id, name: "%loaded", type: BOOL, mutable: true });
    }

    // A module is intrinsically async when an await/for-await occurs
    // outside every nested function-like boundary. Then propagate that
    // status backwards through STATIC ESM edges: Node does not start an
    // importer's body until each async dependency has completed. CJS
    // import/require edges deliberately do not propagate — Node refuses
    // require(esm) when the graph contains top-level await, and the call
    // sites below keep that as a named unsupported boundary.
    for (const fp of parts) {
      let found = false;
      ts.walkPreorder(fp.sf, (node) => {
        if (node !== fp.sf && ts.isFunctionLike(node)) return "skip";
        if (
          ts.isAwaitExpression(node) ||
          (ts.isForOfStatement(node) && node.awaitModifier !== undefined)
        ) {
          found = true;
          return "stop";
        }
        return undefined;
      });
      if (found) this.asyncInitFiles.add(fp.sf);
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const fp of parts) {
        if (this.asyncInitFiles.has(fp.sf) || !isNodeEsmFile(fp.sf)) continue;
        if (orderedImportsOf(this.program, fp.sf).some(({ dep }) => dep !== null && this.asyncInitFiles.has(dep))) {
          this.asyncInitFiles.add(fp.sf);
          changed = true;
        }
      }
    }
    for (const fp of parts) {
      if (!this.asyncInitFiles.has(fp.sf)) continue;
      const rawTag = this.fileTag.get(fp.sf) ?? "";
      const tag = rawTag === "" ? "e." : rawTag.replace(/^%/, "");
      const id = `%g.${tag}%initPromise`;
      this.modulePromiseOf.set(fp.sf, id);
      this.globalsList.push({
        id,
        name: "%initPromise",
        type: { kind: "promise", inner: VOID },
        mutable: true,
      });
    }

    const orderIndex = new Map(parts.map((fp, i) => [fp.sf, i] as const));
    const partSet = new Set(parts.map((fp) => fp.sf));
    const staticDeps = (sf: ts.SourceFile): ts.SourceFile[] =>
      orderedImportsOf(this.program, sf)
        .map(({ dep }) => dep)
        .filter((dep): dep is ts.SourceFile => dep !== null && dep !== sf && partSet.has(dep));

    // Tarjan SCCs over the same static graph. The last postorder member is
    // a deterministic COMPONENT representative for internal-edge tests
    // and global naming. The runtime evaluation root can differ: a cycle
    // reached only through import() starts at whichever member is actually
    // requested first, not whichever import() site preflight discovered
    // first. The shared cycle-promise slot below is filled by the emitted
    // spawn wrappers so it records that runtime choice.
    let nextIndex = 0;
    const indexOf = new Map<ts.SourceFile, number>();
    const lowOf = new Map<ts.SourceFile, number>();
    const stack: ts.SourceFile[] = [];
    const onStack = new Set<ts.SourceFile>();
    const visit = (sf: ts.SourceFile): void => {
      const at = nextIndex++;
      indexOf.set(sf, at);
      lowOf.set(sf, at);
      stack.push(sf);
      onStack.add(sf);
      for (const dep of staticDeps(sf)) {
        if (!indexOf.has(dep)) {
          visit(dep);
          lowOf.set(sf, Math.min(lowOf.get(sf)!, lowOf.get(dep)!));
        } else if (onStack.has(dep)) {
          lowOf.set(sf, Math.min(lowOf.get(sf)!, indexOf.get(dep)!));
        }
      }
      if (lowOf.get(sf) !== indexOf.get(sf)) return;
      const component: ts.SourceFile[] = [];
      for (;;) {
        const member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
        if (member === sf) break;
      }
      if (component.length < 2 || !component.some((member) => this.asyncInitFiles.has(member))) return;
      const root = component.reduce((a, b) => orderIndex.get(a)! > orderIndex.get(b)! ? a : b);
      const rawTag = this.fileTag.get(root) ?? "";
      const tag = rawTag === "" ? "e." : rawTag.replace(/^%/, "");
      const cyclePromiseId = `%g.${tag}%cyclePromise`;
      this.globalsList.push({
        id: cyclePromiseId,
        name: "%cyclePromise",
        type: { kind: "promise", inner: VOID },
        mutable: true,
      });
      for (const member of component) {
        if (this.asyncInitFiles.has(member)) {
          this.asyncCycleRepresentativeOf.set(member, root);
          this.asyncCyclePromiseOf.set(member, cyclePromiseId);
        }
      }
    };
    for (const fp of parts) if (!indexOf.has(fp.sf)) visit(fp.sf);
  },

  /** The lowering of a CommonJS `require("./local")` occurrence: a call of
   * the required module's run-once %init at exactly this statement's
   * position — Node's inline evaluation, with the guard supplying the
   * cache-hit behavior for every require after the first. Bare specifiers
   * naming an opted-in --npm-static package resolve to that package's
   * program entry (the same edge preflight admitted — bundle dists require
   * their external dependencies by name). Null for everything else
   * (builtins load nothing; the rest kept its preflight fence). */
  requireInitStmt(this: Lowerer, spec: string, node: ts.Node): IrStmt | null {
    // Relative requires resolve within the program; a BARE require can be
    // a program-module edge too when it names an opted-in --npm-static
    // package (one package requiring another — the resolution answered
    // its shipped JS, the file is in the module order, and the reads
    // alias its globals). Without the guarded %init call at this position
    // those globals stay uninitialized: the dep's module body would never
    // run.
    const dep = isRelativeSpecifier(spec)
      ? resolveImport(this.program, node.getSourceFile(), spec)
      : npmStaticDepSf7(this.program, node.getSourceFile(), spec, "require");
    if (!dep || dep.fileName.endsWith(".json")) return null;
    if (this.asyncInitFiles.has(dep)) {
      this.unsupported(
        "SC1090",
        node,
        `require() of '${spec}' (its ES-module graph uses top-level await; use import() instead)`,
      );
    }
    const initName = this.initNameOf.get(dep);
    if (initName === undefined) return null;
    const loc = locOf(node);
    return {
      kind: "exprStmt",
      expr: { kind: "call", callee: initName, args: [], type: VOID, loc },
      loc,
    };
  },

  /** True when this body should lower: everything with no reachable set
   * (discovery), the marked bodies in the emit pass, and exactly the
   * UNMARKED bodies in the coverage remainder. */
  wantBody(name: string): boolean {
    if (this.reachable === null) return true;
    return this.remainder ? !this.reachable.has(name) : this.reachable.has(name);
  },

  collectNpmImports(parts: FileParts[]): void {
    return collectNpmImports(this, parts);
  },

  collectJsonImports(parts: FileParts[]): void {
    return collectJsonImports(this, parts);
  },

  run(): LowerResult {
    const isGetter = (shapeId: string, field: string): boolean => {
      const shape = this.shapes.get(shapeId);
      return shape !== undefined && isDualMember(shape, field);
    };
    const armsOf = (id: string): readonly IrType[] | undefined => this.unions.get(id)?.arms;
    const checks = (e: Narrowing): boolean =>
      (this.classUnionChecks && checksNarrowing(e, armsOf)) || (e.kind === "unionNarrow" && this.shapes.opened?.isIn(armsOf(e.unionId) ?? []) === true);
    const r = withGetterFields(this.typeCtx.dualMembers?.any === true ? isGetter : null, spellsGetter(this.moduleOrder.length > 0 ? this.moduleOrder : [this.entry]), () =>
      withCheckedNarrowings(this.classUnionChecks || this.shapes.opened !== null ? checks : null, () => this.lowerProgram()));
    if (r.module === null) noteRefusedUses(this);
    // Assert mode's counts (the instance that marks); the overlay alone
    // reports its own (LowerResult.narrowingOverlay).
    const na = this.narrowingAssert;
    return na === null || !na.marksBridges ? r : { ...r, narrowingAssert: na.stats() };
  },

  /* ── reachability ─────────────────────────────────────────────────── */

  /** The discovery pass: computes the set of body names the program's entry
   * reaches. Seeds are the per-file init bodies (top-level statements always
   * run); edges fire from RESOLUTION sites while a body lowers (noteEdge /
   * noteVirtualEdge) — direct calls, closure creation (a taken closure may
   * be called indirectly), `new`, super calls, accessor invocations, and
   * virtual dispatch. Recording at resolution time (not off the produced
   * IR) keeps edges from statements that later poison, so the callee's own
   * diagnostics still surface — the collect-everything invariant. Generic
   * instances ride the existing monomorphization queue (already
   * demand-driven) and lifted lambdas lower inline with their enclosing
   * body; both fire edges through the same hooks and are not units
   * themselves. */
  discover(extraRoots?: readonly string[]): Set<string> {
    const parts = this.splitFiles();
    this.collectProgram(parts);
    // Decorated classes analyze post-collection here too: the %init seeds
    // lower the decoration calls, whose edges (decorator bodies, construct
    // thunks) the emit pass must see.
    for (const info of this.classes.values()) analyzeClassDecoration(this, info);
    this.prepareModuleInits(parts);

    // Every lowerable body, by emitted-function name. The names double as
    // the reachable-set keys the emit pass gates on — deterministic across
    // Lowerer instances by construction (qualified declaration names).
    const units = new Map<string, () => IrFunction | null>();
    for (const fp of parts) {
      for (const decl of fp.fnDecls) {
        // Overload signatures share the implementation's symbol (and so
        // its FnSig): only the with-body declaration is the unit, or the
        // signature's closure would shadow the implementation's.
        if (!decl.body) continue;
        const declSymbol = declSymbolOf(this, decl);
        if (!declSymbol || this.genericFnsBySymbol.has(declSymbol)) continue;
        const sig = this.fnSigsBySymbol.get(declSymbol);
        if (sig) units.set(sig.name, () => this.lowerFunction(decl));
      }
    }
    for (const info of this.classes.values()) {
      if (info.builtinError) continue; // runtime-provided; nothing lowers
      // Generic-class INSTANTIATIONS (and mixin instantiations) are
      // demand-driven, not units: their members lower unconditionally in
      // the instance drain below — the generic-fn instance rule.
      if (info.genericInstance || info.mixinInstance) continue;
      const cName = info.def.name;
      // A FAMILY has no constructor function and no instance members —
      // only its statics are units.
      if (!info.generic) {
        units.set(`%${cName}.constructor`, () => this.lowerClassCtor(info));
        for (const { mName, member } of this.classMethodMembers(info)) {
          units.set(`%${cName}.${mName}`, () => this.lowerClassMethodMember(info, member));
        }
        for (const prop of info.throwingSetters) {
          units.set(`%${cName}.set:${prop}`, () => this.throwingSetterFn(info, prop));
        }
      }
      for (const name of info.staticMethods?.keys() ?? []) {
        units.set(`%${cName}.static:${name}`, () => lowerStaticMethod(this, info, name));
      }
    }
    // SEMANTICS.md S161: prototype literals' methods (proto-literal/).
    protoMethodUnits(this, units);

    const reachable = new Set<string>();
    const queue: string[] = [];
    this.onEdge = (name: string): void => {
      if (reachable.has(name)) return;
      reachable.add(name);
      if (units.has(name)) queue.push(name);
    };
    // Class EXPRESSIONS collect while init bodies lower (below): their
    // member units register the moment collection finishes — before any
    // edge to them can fire (references require the collected class).
    this.onExprClassCollected = (info: ClassInfo): void => {
      const cName = info.def.name;
      units.set(`%${cName}.constructor`, () => this.lowerClassCtor(info));
      for (const { mName, member } of this.classMethodMembers(info)) {
        units.set(`%${cName}.${mName}`, () => this.lowerClassMethodMember(info, member));
      }
      for (const name of info.staticMethods?.keys() ?? []) {
        units.set(`%${cName}.static:${name}`, () => lowerStaticMethod(this, info, name));
      }
      for (const prop of info.throwingSetters) {
        units.set(`%${cName}.set:${prop}`, () => this.throwingSetterFn(info, prop));
      }
    };
    // Generic instances queued by the bodies above lower here (an instance
    // body fires edges of its own and can queue further instances of
    // either kind — function instances and class instantiations drain to
    // the joint fixpoint).
    let instLowered = 0;
    let clsInstLowered = 0;
    let specLowered = 0;
    const drainInstances = (): void => {
      while (
        instLowered < this.instantiationQueue.length ||
        clsInstLowered < this.genericClassInstances.length ||
        specLowered < this.emitSpecQueue.length
      ) {
        while (instLowered < this.instantiationQueue.length) {
          const { info, inst } = this.instantiationQueue[instLowered++]!;
          // Body-level poisons skip the instance here too (the emit pass
          // re-records the diagnostic; discovery only needs the edges the
          // body fired before poisoning).
          try {
            this.lowerGenericInstance(info, inst);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
        }
        while (clsInstLowered < this.genericClassInstances.length) {
          this.lowerClassMembers(this.genericClassInstances[clsInstLowered++]!);
        }
        // Emit-override specialization bodies fire edges of their own
        // (the super-forward chain, closures, generic calls) — lower them
        // for discovery exactly like generic instances.
        while (specLowered < this.emitSpecQueue.length) {
          try {
            lowerEmitOverrideSpec(this, this.emitSpecQueue[specLowered++]!);
          } catch (e) {
            if (!(e instanceof PoisonError)) throw e;
          }
        }
      }
    };

    parts.forEach((fp) => {
      this.lowerFileInit(fp.sf, fp.topStmts, this.initNameOf.get(fp.sf)!);
      drainInstances();
    });
    // LIBRARY mode's extra reachability roots (LowerOptions.libRoots): the
    // profile-mapped exports are called from outside the graph, so they
    // seed the worklist beside the init bodies. Unknown names are inert
    // (the export-map resolution reports them as SC4002 later).
    for (const root of extraRoots ?? []) this.onEdge?.(root);
    const drainQueue = (): void => {
      while (queue.length > 0) {
        // A body-level poison outside the per-statement catches (a fenced
        // constructor/method parameter default lowered by declareParams):
        // discovery only needs the edges the body fired before poisoning —
        // the emit pass re-records the diagnostic and skips the member.
        try {
          units.get(queue.shift()!)!();
        } catch (e) {
          if (!(e instanceof PoisonError)) throw e;
        }
        drainInstances();
      }
    };
    drainQueue();
    // GH #191: the error-mirror helpers call the members of every mirrored
    // class constructed (a pass: those bodies can construct more).
    for (let before = -1; before !== reachable.size;) {
      before = reachable.size;
      noteErrorViewEdges(this, reachable);
      drainQueue();
    }
    return reachable;
  },

  /** Discovery hook (see discover): fires when lowering resolves a
   * reference to a lowerable body. In the emit pass it records a body the
   * discovery pass did not reach (missedEdges). */
  noteEdge(name: string): void {
    if (this.onEdge) this.onEdge(name);
    else if (this.recordsMissedEdges() && !this.reachable!.has(name)) this.missedEdges.add(name);
  },

  /** An emit pass over a reachable set (not discovery, not the coverage
   * remainder, whose bodies are by definition outside it). */
  recordsMissedEdges(): boolean {
    return this.reachable !== null && !this.remainder;
  },

  /** Discovery hook for virtual dispatch: a virtualCall on `info`'s static
   * class reaches the nearest declaration at/above it plus every override
   * on a STRICT descendant (receivers of sibling branches can't flow into
   * this call site; a virtualCall through their own static classes marks
   * them). `receiver`: the call's, where it has one. */
  noteVirtualEdge(info: ClassInfo, method: string, receiver?: ts.Expression): void {
    noteBelow(this, info, `a body of its own for '${method}'`, () => bodiesBelow(info, method), receiver);
    if (!this.onEdge && !this.recordsMissedEdges()) return;
    const above = this.findMethodOn(info, method);
    if (above) this.noteEdge(`%${above.declarer.def.name}.${method}`);
    const below = (c: ClassInfo): void => {
      for (const s of c.subclasses) {
        if (s.methods.has(method)) this.noteEdge(`%${s.def.name}.${method}`);
        below(s);
      }
    };
    below(info);
  },

  moduleArtifacts(functions: IrFunction[]): {
    classes: IrClassDef[];
    records: IrRecordShape[];
    unions: IrUnionDef[];
  } {
    return moduleArtifacts(this, functions);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    bumpFileStat: (typeof lwProgramPart)["bumpFileStat"];
    splitFiles: (typeof lwProgramPart)["splitFiles"];
    collectProgram: (typeof lwProgramPart)["collectProgram"];
    prepareModuleInits: (typeof lwProgramPart)["prepareModuleInits"];
    requireInitStmt: (typeof lwProgramPart)["requireInitStmt"];
    wantBody: (typeof lwProgramPart)["wantBody"];
    collectNpmImports: (typeof lwProgramPart)["collectNpmImports"];
    collectJsonImports: (typeof lwProgramPart)["collectJsonImports"];
    run: (typeof lwProgramPart)["run"];
    discover: (typeof lwProgramPart)["discover"];
    noteEdge: (typeof lwProgramPart)["noteEdge"];
    recordsMissedEdges: (typeof lwProgramPart)["recordsMissedEdges"];
    noteVirtualEdge: (typeof lwProgramPart)["noteVirtualEdge"];
    moduleArtifacts: (typeof lwProgramPart)["moduleArtifacts"];
  }
}
