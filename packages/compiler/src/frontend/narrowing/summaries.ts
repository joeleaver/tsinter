/* Whole-program summaries: for every unit, what calling it may write, its
 * own callees' writes included (design §5.1 "Calls"). A unit's writes of
 * its own variables are left out of what its callers see (each call has its
 * own activation), except where an activation can be resumed later. The
 * call graph is closed by strongly connected components. */
import * as ts from "../ts7/adapter.js";
import type { Calls } from "./calls.js";
import { isClassLike, isCodeFunction } from "./context.js";
import type { Effect, Target } from "./effect.js";
import { isTypeLevel, type Local, understood } from "./local.js";
import type { ProgramIndex } from "./program.js";
import { isIndexName } from "./syntax.js";
import { type Unit, unitRoots } from "./units.js";

/** What running some code may write. */
export interface Writes {
  readonly vars: Set<number>;
  readonly names: Set<string>;
  anyMember: boolean;
  elements: boolean;
  /** Anything may run (resolved per analyzed unit by `Summaries.all`). */
  all: boolean;
}

export function noWrites(): Writes {
  return { vars: new Set(), names: new Set(), anyMember: false, elements: false, all: false };
}

function addInto(into: Writes, from: Writes): void {
  for (const v of from.vars) into.vars.add(v);
  for (const n of from.names) into.names.add(n);
  into.anyMember ||= from.anyMember;
  into.elements ||= from.elements;
  into.all ||= from.all;
}

/** A node of the call graph: a unit or a target that stands for many. */
interface GraphNode {
  readonly own: Writes;
  readonly edges: number[];
}

export class Summaries {
  private readonly nodes: GraphNode[] = [];
  private readonly summary: Writes[] = [];
  private readonly targetNode = new Map<string, number>();
  private readonly owner = new Map<number, Unit | null>();
  /** Writes of variables by units that do not own them. */
  private readonly foreign = new Set<number>();
  /** Each unit's writes of its own variables, a `let` or `const`'s
   * declaration aside: it makes a variable no closure has seen yet. */
  private readonly ownWrites = new Map<Unit, Set<number>>();

  constructor(
    private readonly ix: ProgramIndex,
    private readonly local: Local,
    private readonly calls: Calls,
  ) {
    const units = ix.units.all;
    for (const u of units) this.collect(u);
    for (const u of units) {
      const own = noWrites();
      const edges: number[] = [];
      if (u.unknown) own.all = true;
      for (const v of u.local.vars) {
        if (this.ownerOf(v) !== u) {
          own.vars.add(v);
          this.foreign.add(v);
        }
      }
      for (const n of u.local.names) own.names.add(n);
      own.anyMember = u.local.anyMember;
      own.elements = u.local.elements;
      this.nodes[u.id] = { own, edges };
    }
    for (const u of units) for (const t of u.local.targets) this.nodes[u.id]!.edges.push(this.nodeOf(t));
    this.close();
  }

  private noteOwn(u: Unit, v: number): void {
    if (this.ownerOf(v) !== u) return;
    let s = this.ownWrites.get(u);
    if (s === undefined) this.ownWrites.set(u, (s = new Set()));
    s.add(v);
  }

  /** Pass 1: a unit's own effect, every node of its code in any order. */
  private collect(u: Unit): void {
    const e = u.local;
    const add = (x: Effect): void => {
      e.vars.push(...x.vars);
      e.names.push(...x.names);
      e.anyMember ||= x.anyMember;
      e.elements ||= x.elements;
      e.targets.push(...x.targets);
    };
    for (const root of unitRoots(u)) {
      ts.walkPreorder(root, (n) => {
        if (n !== root && (isCodeFunction(n) || isClassLike(n))) {
          // A nested function runs when called; a class is evaluated here.
          if (isClassLike(n)) add(this.local.effect(n));
          return "skip";
        }
        if (isTypeLevel(n)) return "skip";
        if (!understood(n)) {
          u.unknown = true;
          u.unknownWhy = ts.SyntaxKind[n.kind];
          return "stop";
        }
        const effect = this.local.effect(n);
        add(effect);
        if (!isBlockDeclaration(n)) for (const v of effect.vars) this.noteOwn(u, v);
        return undefined;
      });
      if (u.unknown) return;
    }
    // A derived class without a constructor calls its base's.
    if (u.kind === "construct") {
      const cls = u.node as ts.ClassLikeDeclaration;
      if (!cls.members.some((m) => ts.isConstructorDeclaration(m) && m.body !== undefined)) this.calls.baseConstruct(cls, e);
    }
  }

  /** The unit that owns a variable (its declaring scope's), or null. */
  ownerOf(v: number): Unit | null {
    let o = this.owner.get(v);
    if (o === undefined) {
      const decl = this.ix.cx.declarations(this.ix.cx.symbolOfId(v)).find((d) => !d.getSourceFile().isDeclarationFile);
      o = decl === undefined ? null : (this.ix.units.of(decl) ?? null);
      this.owner.set(v, o);
    }
    return o;
  }

  private nodeOf(t: Target): number {
    if (t.kind === "unit") return t.unit.id;
    const key = t.kind === "method" ? `m:${t.name}` : t.kind === "getter" || t.kind === "setter" ? `${t.kind}:${t.name ?? "*"}` : t.kind;
    let id = this.targetNode.get(key);
    if (id !== undefined) return id;
    id = this.nodes.length;
    this.targetNode.set(key, id);
    const own = noWrites();
    const edges: number[] = [];
    this.nodes.push({ own, edges });
    const ix = this.ix;
    const units = (us: readonly Unit[] | undefined): void => {
      for (const u of us ?? []) edges.push(u.id);
    };
    const escaped = (): void => {
      edges.push(this.nodeOf({ kind: "escaped" }));
    };
    switch (t.kind) {
      case "method":
        units(ix.methods.get(t.name));
        units(ix.computedMethods);
        // A loose name, a key the program does not spell, or an element
        // (stored by position: `[w]`, `push(w)`) may hold any escaped one.
        if (ix.looseNames.has(t.name) || ix.dynamicFunctionStores || isIndexName(t.name)) escaped();
        break;
      case "anyMethod":
        for (const us of ix.methods.values()) units(us);
        units(ix.computedMethods);
        escaped();
        break;
      case "getter":
      case "setter": {
        const table = t.kind === "getter" ? ix.getters : ix.setters;
        if (t.name === null) {
          for (const us of table.values()) units(us);
          if (t.kind === "getter") units(ix.symbolGetters);
        } else units(table.get(t.name));
        units(t.kind === "getter" ? ix.anyNameGetters : ix.anyNameSetters);
        break;
      }
      case "escaped":
        units(ix.units.all.filter((u) => u.escaped));
        if (ix.libraryFunctionValues) own.all = true;
        break;
      case "construct":
        units(ix.units.all.filter((u) => u.kind === "construct"));
        break;
      case "toPrimitive":
        units(ix.methods.get("toString"));
        units(ix.methods.get("valueOf"));
        units(ix.computedMethods);
        units(ix.symbolGetters);
        // The library's own conversions read members through their getters:
        // Error's `name` and `message`, RegExp's `source` and `flags`.
        for (const g of ["name", "message", "source", "flags"]) units(ix.getters.get(g));
        units(ix.anyNameGetters);
        if (ix.looseNames.has("toString") || ix.looseNames.has("valueOf") || ix.dynamicFunctionStores) escaped();
        break;
      case "all":
        own.all = true;
        break;
    }
    return id;
  }

  /** Close the graph: each node's summary is its own writes and every
   * reachable node's (Tarjan's components, iteratively). */
  private close(): void {
    const n = this.nodes.length;
    const index = new Int32Array(n).fill(-1);
    const low = new Int32Array(n);
    const onStack = new Uint8Array(n);
    const stack: number[] = [];
    const comp = new Int32Array(n).fill(-1);
    const compWrites: Writes[] = [];
    let counter = 0;
    for (let root = 0; root < n; root++) {
      if (index[root] !== -1) continue;
      const work: [number, number][] = [[root, 0]];
      while (work.length > 0) {
        const top = work[work.length - 1]!;
        const [v, i] = top;
        if (i === 0) {
          index[v] = low[v] = counter++;
          stack.push(v);
          onStack[v] = 1;
        }
        const edges = this.nodes[v]!.edges;
        if (i < edges.length) {
          top[1] = i + 1;
          const w = edges[i]!;
          if (index[w] === -1) work.push([w, 0]);
          else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
          continue;
        }
        work.pop();
        if (work.length > 0) {
          const parent = work[work.length - 1]![0];
          low[parent] = Math.min(low[parent]!, low[v]!);
        }
        if (low[v] === index[v]) {
          // A component, complete: its successors' components are done.
          const c = compWrites.length;
          const w = noWrites();
          const members: number[] = [];
          for (;;) {
            const x = stack.pop()!;
            onStack[x] = 0;
            comp[x] = c;
            members.push(x);
            if (x === v) break;
          }
          compWrites.push(w);
          for (const x of members) {
            addInto(w, this.nodes[x]!.own);
            for (const y of this.nodes[x]!.edges) if (comp[y] !== c) addInto(w, compWrites[comp[y]!]!);
          }
        }
      }
    }
    for (let i = 0; i < n; i++) this.summary[i] = compWrites[comp[i]!]!;
  }

  /** What these targets may write. */
  resolve(targets: readonly Target[], into: Writes): void {
    for (const t of targets) addInto(into, this.summary[this.nodeOf(t)] ?? this.lateSummary(t));
  }

  /** A target first met during the flow (a node the summaries never saw). */
  private lateSummary(t: Target): Writes {
    const id = this.nodeOf(t);
    const w = noWrites();
    const seen = new Set<number>();
    const todo = [id];
    while (todo.length > 0) {
      const x = todo.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      const s = this.summary[x];
      if (s !== undefined) {
        addInto(w, s);
        continue;
      }
      addInto(w, this.nodes[x]!.own);
      todo.push(...this.nodes[x]!.edges);
    }
    this.summary[id] = w;
    return w;
  }

  /** The variables anything may write while `u` runs: every variable a
   * unit writes that it does not own, and the own variables of the other
   * units that can go on meanwhile (another activation of `u` has its own):
   * resumable ones, and, where `u` can be suspended, every one. A function
   * that started `u` runs on from `u`'s first `await`. */
  allVars(u: Unit): Set<number> {
    const out = new Set(this.foreign);
    for (const [r, vs] of this.ownWrites) if (r !== u && (u.resumable || r.resumable)) for (const v of vs) out.add(v);
    return out;
  }

  /** Scope of the variable for the flow: does `u` own it? */
  owns(u: Unit, v: number): boolean {
    return this.ownerOf(v) === u;
  }
}

/** `let x = v`, `const { x } = v`, with the binding elements in them. */
function isBlockDeclaration(n: ts.Node): boolean {
  let d = n;
  while (ts.isBindingElement(d) || ts.isObjectBindingPattern(d) || ts.isArrayBindingPattern(d)) d = d.parent;
  return ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent) && (d.parent.flags & ts.NodeFlags.BlockScoped) !== 0;
}
