/* An interface type implemented by exactly one program class is that class
 * (SEMANTICS.md S157).
 *
 * An interface maps to a structural record, and a class instance reaches a
 * record slot by COPYING its fields (S125 (b)). That copy cannot hold what
 * a class carries: methods (overloaded or generic ones above all),
 * getters, `#private` state, the instance's identity and its integrity
 * level. So when the program's only implementation of an interface is one
 * class C (with C's subclasses), the interface type maps to C's instance
 * type instead. Calls through it are calls on C (overloads resolve to the
 * implementation signature, generic methods specialise per call site), and
 * identity, `this`, getters, private fields and freezing are the instance's
 * own, exactly as in Node.
 *
 * Which class: the program classes whose `implements` clause names the
 * interface, or an interface that extends it. The ROOTS are those with no
 * ancestor also in that set; exactly one root is the sole class. The index
 * below is whole-program, built once before lowering.
 *
 * When: only where the record copy cannot serve. The sole class must
 * satisfy some member of the interface through a method or an accessor
 * (the copy declines exactly those: lowerer.ts objToRecordPlan); a pure
 * data interface over plain fields keeps its record. And where the program
 * also builds the interface from object literals (a literal whose
 * contextual type is the interface), the record keeps serving them if the
 * interface has a record form at all; the class's conversions then refuse
 * by name as a second implementation (lowering/sole-class-diags.ts).
 *
 * The proof that every value in such a slot is a C instance is not this
 * file's: it is the single conversion check every typed slot goes through
 * (Lowerer.requireExactShape: an object literal or another class converting
 * to C refuses by name at its site), the IR validator's exact store typing
 * behind it, and for dynamic values the class unview, which lets only a C
 * instance through and stops anything else by name. */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import { walkPreorder } from "../ts7/ast.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** Expression kinds that can carry a class instance into a slot typed by
 * the interface (an argument, initializer, return, element, assignment). */
const CONVERSION_SOURCES = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.Identifier,
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.AwaitExpression,
]);

/** The symbols a type is built from: itself, its union arms, and the
 * elements of arrays and tuples (a few levels deep). */
function typeSymbols(checker: ts.TypeChecker, t: ts.Type, depth: number, out: Set<ts.Symbol>): Set<ts.Symbol> {
  if (depth === 0) return out;
  if (t.isUnionType()) {
    for (const a of t.getTypes()) typeSymbols(checker, a, depth - 1, out);
    return out;
  }
  if (checker.isArrayType(t) || checker.isTupleType(t)) {
    for (const a of checker.getTypeArguments(t as ts.TypeReference)) typeSymbols(checker, a, depth - 1, out);
    return out;
  }
  const s = t.getSymbol();
  if (s !== undefined) out.add(s);
  return out;
}

/** Records the interfaces `n` converts an implementing class's instance
 * into: its contextual type names the interface (directly, as a union arm
 * or an array element) and its own type names the class or a subclass. */
function noteConversion(
  checker: ts.TypeChecker,
  implementers: Map<ts.Symbol, ts.ClassLikeDeclaration[]>,
  n: ts.Expression,
  converted: Set<ts.Symbol>,
  edges: Map<ts.Symbol, Set<ts.Symbol>>,
): void {
  // A name (a declaration's, or the member in `a.b`) is no value, and
  // `x satisfies I` checks x against I without converting it.
  const p = n.parent;
  if (n.kind === ts.SyntaxKind.Identifier && (p as { name?: ts.Node }).name === n) return;
  let outer: ts.Node = n;
  while (outer.parent.kind === ts.SyntaxKind.ParenthesizedExpression) outer = outer.parent;
  if (outer.parent.kind === ts.SyntaxKind.SatisfiesExpression) return;
  const ct = checker.getContextualType(n);
  if (ct === undefined) return;
  const targets = [...typeSymbols(checker, ct, 4, new Set())].filter((s) => implementers.has(s) && !converted.has(s));
  if (targets.length === 0) return;
  const classes: ts.ClassLikeDeclaration[] = [];
  for (const s of typeSymbols(checker, checker.getTypeAtLocation(n), 4, new Set())) {
    // A value of another implemented interface converts a class instance
    // exactly when that interface itself holds one (resolved afterwards).
    if (implementers.has(s)) {
      for (const t of targets) if (t !== s) edges.set(s, (edges.get(s) ?? new Set()).add(t));
      continue;
    }
    if ((s.flags & ts.SymbolFlags.Class) === 0) continue;
    const d = checker.valueDeclarationOf(s);
    if (d !== undefined && (ts.isClassDeclaration(d) || ts.isClassExpression(d))) classes.push(d);
  }
  for (const iface of targets) {
    const impls = implementers.get(iface)!;
    const hit = classes.some((c) => {
      for (let k: ts.ClassLikeDeclaration | undefined = c; k !== undefined; k = baseClass(checker, k)) if (impls.includes(k)) return true;
      return false;
    });
    if (hit) converted.add(iface);
  }
}

/** What the program says implements one interface. */
export interface IfaceImplementations {
  /** The root implementing classes (no ancestor implements it too), in
   * source order. */
  roots: ts.ClassLikeDeclaration[];
  /** Object literals whose contextual type is the interface (or one that
   * extends it). */
  literals: ts.ObjectLiteralExpression[];
  /** Whether the program converts an implementing class's instance (or
   * a subclass's) into the interface somewhere: an argument, initializer,
   * return, element or assignment whose contextual type is the interface.
   * Without one, an interface that has a record form keeps it, so
   * programs that only ever hold records in it are unchanged. */
  converted: boolean;
}

/** The whole-program index (Lowerer construction builds it). */
export interface SoleClassIndex {
  /** Undefined for an interface no program class implements. */
  of(iface: ts.Symbol): IfaceImplementations | undefined;
  /** IR class name → the interfaces mapped to it, for the conversion
   * diagnostics, the unview message and overload narrowing. Filled as
   * mapType decides, so a reader sees an interface only once its type has
   * been mapped: every reader asks about a value already typed by it (a
   * call's receiver, a slot's expected type), which mapping came first. */
  readonly represented: Map<string, Set<ts.Symbol>>;
  /** Record shapeId → the interface whose record it is while a class also
   * implements it with methods or accessors (the mixed case). */
  readonly mixedShapes: Map<string, ts.Symbol>;
}

const aliased = (checker: ts.TypeChecker, s: ts.Symbol | undefined): ts.Symbol | undefined =>
  s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s;

/** The symbols a heritage clause of `token` names (`implements`, or an
 * interface's `extends`). */
function heritage(checker: ts.TypeChecker, decl: ts.ClassLikeDeclaration | ts.InterfaceDeclaration, token: ts.SyntaxKind): ts.Symbol[] {
  const out: ts.Symbol[] = [];
  for (const h of decl.heritageClauses ?? []) {
    if (h.token !== token) continue;
    for (const t of h.types) {
      const s = aliased(checker, checker.getSymbolAtLocation(t.expression));
      if (s !== undefined) out.push(s);
    }
  }
  return out;
}

/** `iface` and every interface it extends, transitively. */
function withBases(checker: ts.TypeChecker, iface: ts.Symbol, out: Set<ts.Symbol>): Set<ts.Symbol> {
  if (out.has(iface) || (iface.flags & ts.SymbolFlags.Interface) === 0) return out;
  out.add(iface);
  for (const d of checker.rawDeclarationsOf(iface)) {
    if (ts.isInterfaceDeclaration(d)) for (const b of heritage(checker, d, ts.SyntaxKind.ExtendsKeyword)) withBases(checker, b, out);
  }
  return out;
}

/** The class a class declaration extends, when it is a program class. */
function baseClass(checker: ts.TypeChecker, decl: ts.ClassLikeDeclaration): ts.ClassLikeDeclaration | undefined {
  const [ext] = heritage(checker, decl, ts.SyntaxKind.ExtendsKeyword);
  const d = ext === undefined ? undefined : checker.valueDeclarationOf(ext);
  return d !== undefined && (ts.isClassDeclaration(d) || ts.isClassExpression(d)) ? d : undefined;
}

/** Builds the index over the program's source files. */
export function buildSoleClassIndex(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): SoleClassIndex {
  const implementers = new Map<ts.Symbol, ts.ClassLikeDeclaration[]>();
  const literals = new Map<ts.Symbol, ts.ObjectLiteralExpression[]>();
  const sources = files.filter((sf) => !sf.isDeclarationFile);
  for (const sf of sources) {
    walkPreorder(sf, (n) => {
      if (!ts.isClassDeclaration(n) && !ts.isClassExpression(n)) return;
      for (const i of heritage(checker, n, ts.SyntaxKind.ImplementsKeyword)) {
        for (const iface of withBases(checker, i, new Set())) {
          const list = implementers.get(iface) ?? [];
          if (!list.includes(n)) list.push(n);
          implementers.set(iface, list);
        }
      }
    });
  }
  const converted = new Set<ts.Symbol>();
  const edges = new Map<ts.Symbol, Set<ts.Symbol>>();
  if (implementers.size > 0) {
    for (const sf of sources) {
      walkPreorder(sf, (n) => {
        if (CONVERSION_SOURCES.has(n.kind)) noteConversion(checker, implementers, n as ts.Expression, converted, edges);
        if (!ts.isObjectLiteralExpression(n)) return;
        const ct = checker.getContextualType(n);
        if (ct === undefined) return;
        for (const part of ct.isUnionType() ? ct.getTypes() : [ct]) {
          const s = part.getSymbol();
          if (s === undefined || (s.flags & ts.SymbolFlags.Interface) === 0) continue;
          for (const iface of withBases(checker, s, new Set())) {
            if (!implementers.has(iface)) continue;
            const list = literals.get(iface) ?? [];
            list.push(n);
            literals.set(iface, list);
          }
        }
      });
    }
  }
  // Close over interface-to-interface conversions: J receives a class
  // instance when an I value flows into it and I holds one.
  const work = [...converted];
  for (let s = work.pop(); s !== undefined; s = work.pop()) {
    for (const t of edges.get(s) ?? []) {
      if (converted.has(t)) continue;
      converted.add(t);
      work.push(t);
    }
  }
  const memo = new Map<ts.Symbol, IfaceImplementations>();
  return {
    of(iface) {
      const hit = memo.get(iface);
      if (hit !== undefined) return hit;
      const all = implementers.get(iface);
      if (all === undefined) return undefined;
      const set = new Set(all);
      const roots = all.filter((c) => {
        for (let b = baseClass(checker, c); b !== undefined; b = baseClass(checker, b)) if (set.has(b)) return false;
        return true;
      });
      const answer = { roots, literals: literals.get(iface) ?? [], converted: converted.has(iface) };
      memo.set(iface, answer);
      return answer;
    },
    represented: new Map(),
    mixedShapes: new Map(),
  };
}

/** Does `classType` satisfy some member of `iface` through a method or an
 * accessor (what the record copy cannot project)? */
function carriesBehavior(checker: ts.TypeChecker, iface: ts.Type, classType: ts.Type): boolean {
  return checker.getPropertiesOfType(iface).some((p) => {
    const cp = checker.getPropertyOfType(classType, p.name);
    return cp !== undefined && checker.declarationsOf(cp).some((d) => ts.isMethodDeclaration(d) || ts.isGetAccessorDeclaration(d) || ts.isSetAccessorDeclaration(d));
  });
}

/** The interfaces this program types by a sole class: a program interface
 * (every declaration an interface outside the standard library and npm
 * packages, none generic) with at least one implementing class. */
function programInterface(widened: ts.Type, ctx: TypeMapperCtx): ts.Symbol | undefined {
  const sym = widened.getSymbol();
  if (sym === undefined || (sym.flags & ts.SymbolFlags.Interface) === 0 || widened.getAliasSymbol() !== undefined) return undefined;
  const decls = ctx.checker.rawDeclarationsOf(sym);
  if (decls.length === 0) return undefined;
  const ok = decls.every((d) => {
    if (!ts.isInterfaceDeclaration(d) || d.typeParameters !== undefined) return false;
    const sf = d.getSourceFile();
    return !ctx.isStdlibFile(sf) && !ctx.isNpmFile(sf);
  });
  return ok ? sym : undefined;
}

/** mapType's interface rule (map-type-callable.ts, before the record mapping):
 * C's instance type when the interface is represented by its sole class,
 * the interface's record in the mixed case (noting its shape), or
 * undefined to continue with the ordinary mapping. `mapRecord` is the
 * record mapping, `mapClass` the instance-type mapping of the class. */
export function soleClassInterfaceType(
  widened: ts.Type,
  ctx: TypeMapperCtx,
  mapRecord: (t: ts.Type) => IrType | null,
  mapClass: (t: ts.Type) => IrType | null,
): IrType | null | undefined {
  const index = ctx.soleClass;
  if (index === undefined) return undefined;
  const iface = programInterface(widened, ctx);
  if (iface === undefined) return undefined;
  const impls = index.of(iface);
  if (impls === undefined) return undefined;
  const checker = ctx.checker;
  const behaving = impls.roots.filter((c) => {
    const s = c.name === undefined ? undefined : checker.getSymbolAtLocation(c.name);
    return s !== undefined && carriesBehavior(checker, widened, checker.getDeclaredTypeOfSymbol(s));
  });
  if (behaving.length === 0) return undefined;
  // No class instance ever enters the interface: where a record can hold
  // it, the interface stays the record it always was.
  if (!impls.converted && mapRecord(widened) !== null) return undefined;
  const mixed = (): IrType | null | undefined => {
    const rec = mapRecord(widened);
    if (rec !== null && rec.kind === "record") index.mixedShapes.set(rec.shapeId, iface);
    return rec ?? undefined;
  };
  if (impls.roots.length !== 1) return mixed();
  const c = impls.roots[0]!;
  if (c.typeParameters !== undefined || c.getSourceFile().isDeclarationFile) return mixed();
  // A literal source keeps the record where the interface has one.
  if (impls.literals.length > 0) {
    const rec = mapRecord(widened);
    if (rec !== null) {
      if (rec.kind === "record") index.mixedShapes.set(rec.shapeId, iface);
      return rec;
    }
  }
  const cs = c.name === undefined ? undefined : checker.getSymbolAtLocation(c.name);
  const mapped = cs === undefined ? null : mapClass(checker.getDeclaredTypeOfSymbol(cs));
  if (mapped === null || mapped.kind !== "object") return mixed();
  const set = index.represented.get(mapped.className) ?? new Set();
  set.add(iface);
  index.represented.set(mapped.className, set);
  return mapped;
}

/** True when `decl` is a method signature of an interface that this build
 * represents by its one implementing class. A call resolved to one of
 * its overloads runs the class's implementation, whose declared return
 * covers every overload, so the call site narrows the result to the
 * resolved overload's return the same way a call through the class does
 * (reconcileOverloadReturn, calls/call.ts). */
export function soleClassMethodSignature(index: SoleClassIndex | undefined, checker: ts.TypeChecker, decl: ts.Node): boolean {
  if (index === undefined || decl.kind !== ts.SyntaxKind.MethodSignature || !ts.isInterfaceDeclaration(decl.parent)) return false;
  const iface = checker.getSymbolAtLocation(decl.parent.name);
  if (iface === undefined) return false;
  for (const set of index.represented.values()) if (set.has(iface)) return true;
  return false;
}
