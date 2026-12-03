/* The call graph's nodes. A unit is code that runs as one: a function body,
 * a class' construction (its constructor with its instance field
 * initializers), a class' evaluation (static fields and blocks, computed
 * member names, decorators, the `extends` expression), or a file's top
 * level. Every variable belongs to the unit whose scope declares it. */
import * as ts from "../ts7/adapter.js";
import { isCodeFunction, isStaticMember, scopeOf } from "./context.js";
import { emptyEffect, type Effect } from "./effect.js";

export type UnitKind = "function" | "construct" | "classEval" | "file";

export interface Unit {
  readonly id: number;
  readonly kind: UnitKind;
  /** The function, the class, or the source file. */
  readonly node: ts.Node;
  /** Can a running activation be suspended and resumed later (an async
   * function or generator, a file with top-level await)? Its own
   * variables can then change while code outside it runs. */
  resumable: boolean;
  /** What its own code writes and calls (nested functions excluded). */
  readonly local: Effect;
  /** It contains code the analysis does not understand: calling it may do
   * anything, and its reads are all stale. */
  unknown: boolean;
  /** The syntax kind the analysis does not know, when `unknown`. */
  unknownWhy?: string;
  /** Its function value escaped: a call through a value may reach it. */
  escaped: boolean;
}

export class Units {
  readonly all: Unit[] = [];
  private readonly byNode = new Map<ts.Node, Unit>();
  private readonly constructOf = new Map<ts.Node, Unit>();
  private readonly evalOf = new Map<ts.Node, Unit>();

  constructor(files: readonly ts.SourceFile[]) {
    for (const sf of files) {
      this.add("file", sf);
      ts.walkPreorder(sf, (n) => {
        if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
          this.constructOf.set(n, this.add("construct", n));
          this.evalOf.set(n, this.add("classEval", n));
        } else if (isCodeFunction(n) && !ts.isConstructorDeclaration(n)) {
          const u = this.add("function", n);
          u.resumable = isResumable(n);
        }
        return undefined;
      });
    }
  }

  private add(kind: UnitKind, node: ts.Node): Unit {
    const u: Unit = { id: this.all.length, kind, node, resumable: false, local: emptyEffect(), unknown: false, escaped: false };
    this.all.push(u);
    if (kind !== "construct" && kind !== "classEval") this.byNode.set(node, u);
    return u;
  }

  /** A function's unit (a constructor's is its class' construction). */
  ofFunction(fn: ts.Node): Unit | undefined {
    if (ts.isConstructorDeclaration(fn)) return this.constructOf.get(fn.parent);
    return this.byNode.get(fn);
  }

  construct(cls: ts.Node): Unit | undefined {
    return this.constructOf.get(cls);
  }

  classEval(cls: ts.Node): Unit | undefined {
    return this.evalOf.get(cls);
  }

  /** The unit a scope (scopeOf's answer) runs in. */
  ofScope(scope: ts.Node): Unit | undefined {
    if (ts.isSourceFile(scope)) return this.byNode.get(scope);
    if (ts.isClassStaticBlockDeclaration(scope)) return this.evalOf.get(scope.parent);
    if (ts.isPropertyDeclaration(scope)) {
      return isStaticMember(scope) ? this.evalOf.get(scope.parent) : this.constructOf.get(scope.parent);
    }
    return this.ofFunction(scope);
  }

  /** The unit the code at a node runs in. */
  of(node: ts.Node): Unit | undefined {
    return this.ofScope(scopeOf(node));
  }
}

function isResumable(fn: ts.FunctionLikeDeclaration): boolean {
  if (fn.asteriskToken !== undefined) return true;
  return (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

/** The code a unit runs, in source order: the nodes whose evaluation is
 * the unit's (a nested function's or class' body is its own unit). */
export function unitRoots(u: Unit): ts.Node[] {
  const n = u.node;
  if (u.kind === "file") return [...(n as ts.SourceFile).statements];
  if (u.kind === "function") {
    const fn = n as ts.FunctionLikeDeclaration;
    return [...fn.parameters, ...(fn.body !== undefined ? [fn.body] : [])];
  }
  const cls = n as ts.ClassLikeDeclaration;
  const out: ts.Node[] = [];
  if (u.kind === "construct") {
    for (const m of cls.members) {
      if (ts.isPropertyDeclaration(m) && !isStaticMember(m) && m.initializer !== undefined) out.push(m.initializer);
    }
    const ctor = cls.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && m.body !== undefined);
    if (ctor !== undefined) out.push(...ctor.parameters, ctor.body!);
    return out;
  }
  // The class' evaluation: decorators, `extends`, computed names, then the
  // static fields and blocks in order.
  for (const d of ts.getModifiers(cls) ?? []) if (ts.isDecorator(d)) out.push(d);
  for (const h of cls.heritageClauses ?? []) {
    if (h.token === ts.SyntaxKind.ExtendsKeyword) for (const t of h.types) out.push(t.expression);
  }
  for (const m of cls.members) {
    for (const d of ts.canHaveModifiers(m) ? (ts.getModifiers(m) ?? []) : []) if (ts.isDecorator(d)) out.push(d);
    const name = (m as { name?: ts.Node }).name;
    if (name !== undefined && ts.isComputedPropertyName(name)) out.push(name.expression);
  }
  for (const m of cls.members) {
    if (ts.isPropertyDeclaration(m) && isStaticMember(m) && m.initializer !== undefined) out.push(m.initializer);
    if (ts.isClassStaticBlockDeclaration(m)) out.push(m.body);
  }
  return out;
}
