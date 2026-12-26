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
 * A data interface is its sole class too where the program asks a value
 * of it `x instanceof C` (or a relative of C): a record cannot answer for
 * the instance it was copied from. Where an object literal, a value of
 * another type or a dynamic one is seen converting into the interface, it
 * keeps the record, and the class's conversions are then judged as copies
 * whose class is asked (S125). Seen here means in the source, before
 * lowering, and that cannot be every way a value enters an interface, so
 * the lowering proves it (TestedInterfaces): a value of another type that
 * converts into such an interface is a conflict, and the program is lowered
 * once more with that interface kept as its record.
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
import { forgetRememberedTypes, noteContextRead } from "./remembered-types.js";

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
 * elements of arrays and tuples (a few levels deep). With `calls`, a
 * function type is what its calls take and return. */
function typeSymbols(checker: ts.TypeChecker, t: ts.Type, depth: number, out: Set<ts.Symbol>, calls = false): Set<ts.Symbol> {
  if (depth === 0) return out;
  if (t.isUnionType()) {
    for (const a of t.getTypes()) typeSymbols(checker, a, depth - 1, out, calls);
    return out;
  }
  if (checker.isArrayType(t) || checker.isTupleType(t)) {
    for (const a of checker.getTypeArguments(t as ts.TypeReference)) typeSymbols(checker, a, depth - 1, out, calls);
    return out;
  }
  const signatures = calls ? checker.getCallSignatures(t) : [];
  if (signatures.length > 0) {
    for (const sig of signatures) {
      typeSymbols(checker, checker.getReturnTypeOfSignature(sig), depth - 1, out, calls);
      for (const p of sig.getParameters()) typeSymbols(checker, checker.getTypeOfSymbol(p), depth - 1, out, calls);
    }
    return out;
  }
  const s = t.getSymbol();
  if (s !== undefined) out.add(s);
  return out;
}

/** What the program asks and stores of the interfaces it tests with
 * `instanceof`: the classes named on the right, per interface on the left,
 * and the interfaces something other than an implementing class's instance
 * converts into. */
interface ClassTests {
  asked: Map<ts.Symbol, ts.ClassLikeDeclaration[]>;
  foreign: Set<ts.Symbol>;
}

/** Records `x instanceof C` for each implemented interface in x's type. */
function noteClassTest(checker: ts.TypeChecker, implementers: Map<ts.Symbol, ts.ClassLikeDeclaration[]>, n: ts.BinaryExpression, asked: ClassTests["asked"]): void {
  const rhs = ts.isPropertyAccessExpression(n.right) ? n.right.name : n.right;
  const cs = aliased(checker, checker.getSymbolAtLocation(rhs));
  const d = cs === undefined ? undefined : checker.valueDeclarationOf(cs);
  if (d === undefined || (!ts.isClassDeclaration(d) && !ts.isClassExpression(d))) return;
  const t = checker.getTypeAtLocation(n.left);
  for (const part of t.isUnionType() ? t.getTypes() : [t]) {
    const s = part.getSymbol();
    if (s === undefined || !implementers.has(s)) continue;
    asked.set(s, [...(asked.get(s) ?? []), d]);
  }
}

/** Records the tested interfaces `source` converts something else into: a
 * dynamic value, an object type, another interface or a class outside the
 * interface's implementations, that no other part of the contextual type
 * accounts for. */
function noteForeign(checker: ts.TypeChecker, implementers: Map<ts.Symbol, ts.ClassLikeDeclaration[]>, context: Set<ts.Symbol>, targets: readonly ts.Symbol[], source: ts.Type, foreign: Set<ts.Symbol>): void {
  const implementsOne = (c: ts.Symbol, iface: ts.Symbol): boolean => {
    const impls = implementers.get(iface) ?? [];
    const d = checker.valueDeclarationOf(c);
    for (let k = d !== undefined && (ts.isClassDeclaration(d) || ts.isClassExpression(d)) ? d : undefined; k !== undefined; k = baseClass(checker, k)) if (impls.includes(k)) return true;
    return false;
  };
  // Another interface with the very same implementing classes holds their
  // instances as this one does.
  const sameClasses = (a: ts.Symbol, b: ts.Symbol): boolean => {
    const x = implementers.get(a);
    const y = implementers.get(b);
    return x !== undefined && y !== undefined && x.every((c) => y.includes(c));
  };
  const belongs = (s: ts.Symbol): boolean => context.has(s) || [...context].some((t) => implementsOne(s, t) || sameClasses(s, t));
  const objectType = ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeLiteral | ts.SymbolFlags.ObjectLiteral;
  const outside = holdsDynamic(checker, source, 4) ||
    [...typeSymbols(checker, source, 4, new Set(), true)].some((s) => (s.flags & objectType) !== 0 && !belongs(s));
  if (outside) for (const t of targets) foreign.add(t);
}

/** Is `t`, a union arm or an element of it, `any`, `unknown` or `object`? */
function holdsDynamic(checker: ts.TypeChecker, t: ts.Type, depth: number): boolean {
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0) return true;
  if (depth === 0) return false;
  if (t.isUnionType()) return t.getTypes().some((a) => holdsDynamic(checker, a, depth - 1));
  return (checker.isArrayType(t) || checker.isTupleType(t)) &&
    checker.getTypeArguments(t as ts.TypeReference).some((a) => holdsDynamic(checker, a, depth - 1));
}

/** A type guard `(x: T) => x is I` takes a T for an I. */
function noteGuard(checker: ts.TypeChecker, implementers: Map<ts.Symbol, ts.ClassLikeDeclaration[]>, n: ts.TypePredicateNode, tests: ClassTests): void {
  if (n.type === undefined || !ts.isIdentifier(n.parameterName)) return;
  const context = typeSymbols(checker, checker.getTypeFromTypeNode(n.type), 4, new Set());
  const tested = [...context].filter((s) => tests.asked.has(s));
  const param = checker.getSymbolAtLocation(n.parameterName);
  if (tested.length > 0 && param !== undefined) noteForeign(checker, implementers, context, tested, checker.getTypeOfSymbol(param), tests.foreign);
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
  tests: ClassTests,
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
  const context = typeSymbols(checker, ct, 4, new Set());
  if (tests.asked.size > 0) {
    const reached = typeSymbols(checker, ct, 4, new Set(), true);
    const tested = [...reached].filter((s) => tests.asked.has(s) && !tests.foreign.has(s));
    if (tested.length > 0) noteForeign(checker, implementers, reached, tested, checker.getTypeAtLocation(n), tests.foreign);
  }
  const targets = [...context].filter((s) => implementers.has(s) && !converted.has(s));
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
  /** The classes the program asks values of the interface `instanceof`. */
  asked: readonly ts.ClassLikeDeclaration[];
  /** Whether something else than an implementing class's instance (or an
   * object literal, listed above) converts into a tested interface. */
  foreign: boolean;
}

/** The data interfaces stored as their one class because the program asks
 * their values for it (classTested), for one lowering: every Lowerer of it
 * shares this (LowererMode.testedInterfaces). Which interfaces those are is
 * decided from the source before anything is lowered; the lowering then
 * proves it. A value of another type converting into one of them, a record
 * or another class statically (lowering/sole-class-diags.ts) or a dynamic
 * value (lowering/class-views.ts classUnview), is a conflict
 * (SoleClassIndex.conflicts), and lowerToIr lowers the program once more
 * with those interfaces kept as records. The kept set only grows, so that
 * ends. */
export class TestedInterfaces {
  /** ifaceKey → name: the conflicts of the lowering's emit pass, the one
   * whose result it returns (lower-entry.ts lowerSetUp). Discovery and the
   * passes before it lower without the arms later passes give values, so
   * what they see converting is not what the program does. */
  readonly conflicts = new Map<string, string>();

  constructor(
    /** The interfaces (ifaceKey) an earlier lowering's conflicts keep as
     * records. */
    readonly keptAsRecords: ReadonlySet<string> = new Set(),
  ) {}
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
  /** The shapes two such interfaces share: mixedShapes names the one
   * mapped last. */
  readonly sharedMixedShapes: Set<string>;
  /** The interfaces represented as their class only because the program
   * asks their values for it: what a conflict can still keep as records. */
  readonly storedByTest: Set<ts.Symbol>;
  /** May a data interface the program asks for its class be stored as it,
   * or did a conflict keep it as its record? */
  takesClass(iface: ts.Symbol): boolean;
  /** A value of another type converts into these interfaces: those stored
   * as their class only for the test are conflicts. */
  noteConflict(ifaces: Iterable<ts.Symbol>): void;
  /** ifaceKey → name: this Lowerer's conflicts (TestedInterfaces). */
  readonly conflicts: Map<string, string>;
}

/** What names an interface in every lowering (each has its own checker):
 * where it is declared. */
function ifaceKey(checker: ts.TypeChecker, iface: ts.Symbol): string {
  const d = checker.rawDeclarationsOf(iface)[0]!;
  return `${d.getSourceFile().fileName}:${d.pos}`;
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
export function buildSoleClassIndex(checker: ts.TypeChecker, files: readonly ts.SourceFile[], tested: TestedInterfaces): SoleClassIndex {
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
  const tests: ClassTests = { asked: new Map(), foreign: new Set() };
  if (implementers.size > 0) {
    for (const sf of sources) {
      walkPreorder(sf, (n) => {
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) noteClassTest(checker, implementers, n, tests.asked);
      });
    }
    for (const sf of sources) {
      walkPreorder(sf, (n) => {
        if (ts.isTypePredicateNode(n)) noteGuard(checker, implementers, n, tests);
        if (CONVERSION_SOURCES.has(n.kind)) noteConversion(checker, implementers, n as ts.Expression, converted, edges, tests);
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
  const storedByTest = new Set<ts.Symbol>();
  const conflicts = new Map<string, string>();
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
      const answer = { roots, literals: literals.get(iface) ?? [], converted: converted.has(iface), asked: tests.asked.get(iface) ?? [], foreign: tests.foreign.has(iface) };
      memo.set(iface, answer);
      return answer;
    },
    represented: new Map(),
    mixedShapes: new Map(),
    sharedMixedShapes: new Set(),
    storedByTest,
    takesClass(iface) {
      return !tested.keptAsRecords.has(ifaceKey(checker, iface));
    },
    noteConflict(ifaces) {
      for (const iface of ifaces) if (storedByTest.has(iface)) conflicts.set(ifaceKey(checker, iface), iface.name);
    },
    conflicts,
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

/** Is a data interface its sole class because the program asks its values
 * `instanceof` of that class, a subclass or an ancestor (the file header)?
 * Any other class is no relative: its answer needs no instance. */
function classTested(checker: ts.TypeChecker, impls: IfaceImplementations): boolean {
  const [root] = impls.roots;
  if (root === undefined || impls.roots.length !== 1) return false;
  if (root.typeParameters !== undefined || root.getSourceFile().isDeclarationFile) return false;
  const below = (sub: ts.ClassLikeDeclaration, sup: ts.ClassLikeDeclaration): boolean => {
    for (let k: ts.ClassLikeDeclaration | undefined = sub; k !== undefined; k = baseClass(checker, k)) if (k === sup) return true;
    return false;
  };
  return impls.asked.some((c) => below(c, root) || below(root, c)) && impls.literals.length === 0 && !impls.foreign;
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

/** `iface` maps to the record `shapeId` in the mixed case. Where another
 * interface has the same record, the last one mapped is the one a refusal
 * names, so neither's mapping is remembered (remembered-types.ts). */
export function noteMixedShape(index: SoleClassIndex, shapeId: string, iface: ts.Symbol): void {
  const before = index.mixedShapes.get(shapeId);
  if (before !== undefined && before !== iface && !index.sharedMixedShapes.has(shapeId)) {
    index.sharedMixedShapes.add(shapeId);
    forgetRememberedTypes();
  }
  if (index.sharedMixedShapes.has(shapeId)) noteContextRead();
  index.mixedShapes.set(shapeId, iface);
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
  const tested = classTested(checker, impls) && index.takesClass(iface);
  if (behaving.length === 0 && !tested) return undefined;
  // No class instance ever enters the interface: where a record can hold
  // it, the interface stays the record it always was. (A test asks for
  // instances, which may also come from dynamic code.)
  if (!tested && !impls.converted && mapRecord(widened) !== null) return undefined;
  const mixed = (): IrType | null | undefined => {
    const rec = mapRecord(widened);
    if (rec !== null && rec.kind === "record") noteMixedShape(index, rec.shapeId, iface);
    return rec ?? undefined;
  };
  if (impls.roots.length !== 1) return mixed();
  const c = impls.roots[0]!;
  if (c.typeParameters !== undefined || c.getSourceFile().isDeclarationFile) return mixed();
  // A literal source keeps the record where the interface has one.
  if (impls.literals.length > 0) {
    const rec = mapRecord(widened);
    if (rec !== null) {
      if (rec.kind === "record") noteMixedShape(index, rec.shapeId, iface);
      return rec;
    }
  }
  const cs = c.name === undefined ? undefined : checker.getSymbolAtLocation(c.name);
  const mapped = cs === undefined ? null : mapClass(checker.getDeclaredTypeOfSymbol(cs));
  if (mapped === null || mapped.kind !== "object") return behaving.length === 0 ? undefined : mixed();
  const set = index.represented.get(mapped.className) ?? new Set();
  set.add(iface);
  index.represented.set(mapped.className, set);
  // Without the test, the record would serve (the rule above).
  if (tested && (behaving.length === 0 || (!impls.converted && mapRecord(widened) !== null))) index.storedByTest.add(iface);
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
