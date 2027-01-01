/* Which class instances can hold a function (tuple-spread.ts): the class's
 * own members, and those of any class that may extend it.
 *
 * A lowering registers a class expression, a mixin's class or a generic
 * class's instance when it first meets it, so its own class tables answer
 * differently early and late. The index here reads the program's source and
 * the checker's types only: its answer is the same at the first call and at
 * the last. It is built when it is first asked. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { declaredMemberTypeOf } from "../../dts-bridge.js";

type ClassDecl = ts.ClassLikeDeclaration;

/** What the `extends` clause of a class names: a class of the program, one
 * of the standard library, or something only a run can tell (a mixin's
 * parameter, a call, a variable). */
type Base = { program: ClassDecl } | { library: ts.Symbol } | "unknown";

interface ClassIndex {
  /** The classes that extend a class of the program by name. */
  extending: Map<ClassDecl, ClassDecl[]>;
  /** The classes that extend one of the standard library. */
  library: { decl: ClassDecl; base: ts.Symbol }[];
  /** The classes whose base is unknown: they may extend any class. */
  unknown: ClassDecl[];
}

const indexes = new WeakMap<Lowerer, ClassIndex>();

/** Types nested deeper than this count as holding a function. */
const MAX_DEPTH = 16;

function indexOf(L: Lowerer): ClassIndex {
  let index = indexes.get(L);
  if (index === undefined) indexes.set(L, (index = buildIndex(L)));
  return index;
}

function buildIndex(L: Lowerer): ClassIndex {
  const index: ClassIndex = { extending: new Map(), library: [], unknown: [] };
  for (const sf of L.moduleOrder.length > 0 ? L.moduleOrder : [L.entry]) {
    if (sf.isDeclarationFile) continue;
    ts.walkPreorder(sf, (n) => {
      if (!ts.isClassDeclaration(n) && !ts.isClassExpression(n)) return;
      const named = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
      if (named === undefined) return;
      const base = baseOf(L, named.expression);
      if (base === "unknown") index.unknown.push(n);
      else if ("library" in base) index.library.push({ decl: n, base: base.library });
      else index.extending.set(base.program, [...(index.extending.get(base.program) ?? []), n]);
    });
  }
  return index;
}

function baseOf(L: Lowerer, written: ts.Expression): Base {
  let e = written;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isClassExpression(e)) return { program: e };
  if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return "unknown";
  let symbol = L.checker.getSymbolAtLocation(ts.isIdentifier(e) ? e : e.name);
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = L.checker.getAliasedSymbol(symbol);
  const d = symbol === undefined ? undefined : L.checker.valueDeclarationOf(symbol);
  if (symbol === undefined || d === undefined) return "unknown";
  if (L.isStdlibFile(d.getSourceFile())) return { library: symbol };
  if (d.getSourceFile().isDeclarationFile) return "unknown";
  if (ts.isClassDeclaration(d) || ts.isClassExpression(d)) return { program: d };
  // `const C = class … {}`
  const constant = ts.isVariableDeclaration(d) && d.type === undefined && (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0;
  let value = constant && ts.isIdentifier(d.name) ? d.initializer : undefined;
  while (value !== undefined && ts.isParenthesizedExpression(value)) value = value.expression;
  return value !== undefined && ts.isClassExpression(value) ? { program: value } : "unknown";
}

/** Can an instance of a class that extends `info` hold a function, or one of
 * `info` itself where it stands for every instance of a generic class?
 * (What `info` holds otherwise, its fields' and getters' types tell.) */
export function extensionHoldsFunction(L: Lowerer, info: ClassInfo): boolean {
  const asked: Asked = { types: new Set(), classes: new Set() };
  if (info.generic !== undefined && declarationHolds(L, info.generic.decl, asked, 0)) return true;
  return extendingHolds(L, info.decl ?? info, asked, 0);
}

/** What one question has looked at already. */
interface Asked {
  types: Set<ts.Type>;
  classes: Set<ClassDecl | ClassInfo>;
}

/** Can an instance of a class that may extend `base` hold a function?
 * `base` is a class of the program, or the library class of a ClassInfo. */
function extendingHolds(L: Lowerer, base: ClassDecl | ClassInfo, asked: Asked, depth: number): boolean {
  if (asked.classes.has(base)) return false;
  asked.classes.add(base);
  const index = indexOf(L);
  const direct = "def" in base
    ? index.library.filter((c) => mayBe(L, c.base, base)).map((c) => c.decl)
    : (index.extending.get(base) ?? []);
  return [...direct, ...index.unknown].some((c) => declarationHolds(L, c, asked, depth) || extendingHolds(L, c, asked, depth));
}

/** The library class that `symbol` declares, where the compiler has one. */
function libraryClass(L: Lowerer, symbol: ts.Symbol): ClassInfo | undefined {
  const t = L.mapTypeOf(L.checker.getDeclaredTypeOfSymbol(symbol));
  const info = t?.kind === "object" ? L.classes.get(t.className) : undefined;
  return info?.decl === null ? info : undefined;
}

/** Is the library class `symbol` declares `info`, or one that extends it?
 * One the compiler does not know may be. */
function mayBe(L: Lowerer, symbol: ts.Symbol, info: ClassInfo): boolean {
  const known = libraryClass(L, symbol);
  if (known === undefined) return true;
  for (let c: ClassInfo | null = known; c !== null; c = c.base) if (c === info) return true;
  return false;
}

/** Can an instance of exactly the class `decl` hold a function? */
function declarationHolds(L: Lowerer, decl: ClassDecl, asked: Asked, depth: number): boolean {
  const symbol = L.checker.getTypeAtLocation(decl).getSymbol();
  return symbol === undefined || membersHold(L, L.checker.getDeclaredTypeOfSymbol(symbol), asked, depth);
}

/** Can a member of `t` that is no method hold a function? */
function membersHold(L: Lowerer, t: ts.Type, asked: Asked, depth: number): boolean {
  const owner = t.getSymbol();
  return L.checker.getPropertiesOfType(t).some((p) => {
    if (isMethod(L, p)) return false;
    if ((p.flags & ts.SymbolFlags.Accessor) === ts.SymbolFlags.SetAccessor) return false;
    let type: ts.Type | undefined = L.checker.getTypeOfSymbol(p);
    // A JavaScript field its class's shipped declarations type (S133).
    if ((type.flags & ts.TypeFlags.Any) !== 0 && owner !== undefined) type = declaredMemberTypeOf(owner, p.name) ?? type;
    return typeHolds(L, type, asked, depth + 1);
  });
}

/** Is `p` a method of a class, or of a type of the standard library? One of
 * an object type is a field that holds a function. */
function isMethod(L: Lowerer, p: ts.Symbol): boolean {
  if ((p.flags & ts.SymbolFlags.Method) === 0) return false;
  const declared = L.checker.declarationsOf(p);
  return declared.length > 0 && declared.every((d) =>
    L.isStdlibFile(d.getSourceFile()) ||
    (ts.isMethodDeclaration(d) && (ts.isClassDeclaration(d.parent) || ts.isClassExpression(d.parent))));
}

/** Can a value of type `t` be, or hold, a function? One typed `any`,
 * `unknown` or `object` does not count: a function loses its name where it
 * is stored there, not where it is read. */
function typeHolds(L: Lowerer, t: ts.Type, asked: Asked, depth: number): boolean {
  if ((t.flags & (ts.TypeFlags.AnyOrUnknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Primitive | ts.TypeFlags.Never)) !== 0) return false;
  if (asked.types.has(t)) return false;
  asked.types.add(t);
  if (depth > MAX_DEPTH) return true;
  const { checker } = L;
  const go = (u: ts.Type): boolean => typeHolds(L, u, asked, depth + 1);
  if (t.isUnionType() || t.isIntersectionType()) return t.getTypes().some(go);
  const symbol = t.getSymbol();
  const isClass = symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0;
  // (`this` as a type is a type parameter that names its class.)
  if ((t.flags & ts.TypeFlags.Instantiable) !== 0 && !isClass) return !boundToPrimitive(L, symbol);
  if (checker.isArrayType(t) || checker.isTupleType(t)) return checker.getTypeArguments(t as ts.TypeReference).some(go);
  if (checker.getCallSignatures(t).length > 0) return true;
  if (symbol !== undefined && checker.declarationsOf(symbol).some((d) => L.isStdlibFile(d.getSourceFile()))) {
    if (symbol.name === "Function") return true;
    if (checker.getTypeArguments(t as ts.TypeReference).some(go)) return true;
    const info = indexOf(L).library.length + indexOf(L).unknown.length > 0 ? libraryClass(L, symbol) : undefined;
    if (info !== undefined && extendingHolds(L, info, asked, depth + 1)) return true;
    return !isClass && membersHold(L, t, asked, depth);
  }
  if (membersHold(L, isClass && (t.flags & ts.TypeFlags.Instantiable) !== 0 ? checker.getDeclaredTypeOfSymbol(symbol) : t, asked, depth)) return true;
  if (checker.getIndexInfosOfType(t).some((i) => go(i.valueType))) return true;
  if (symbol === undefined) return false;
  if (isClass) {
    const d = checker.valueDeclarationOf(symbol);
    return d === undefined || !(ts.isClassDeclaration(d) || ts.isClassExpression(d)) || extendingHolds(L, d, asked, depth + 1);
  }
  // An interface may stand for the class that implements it (S157).
  return (L.typeCtx.soleClass?.of(symbol)?.roots ?? []).some((c) => declarationHolds(L, c, asked, depth + 1) || extendingHolds(L, c, asked, depth + 1));
}

/** Is the type parameter `symbol` declares bound to primitive values? Any
 * other may stand for a type with a function in it. */
function boundToPrimitive(L: Lowerer, symbol: ts.Symbol | undefined): boolean {
  const d = symbol === undefined ? undefined : L.checker.declarationsOf(symbol).find((x) => ts.isTypeParameterDeclaration(x));
  if (d === undefined || !ts.isTypeParameterDeclaration(d) || d.constraint === undefined) return false;
  const bound = L.checker.getTypeFromTypeNode(d.constraint);
  return (bound.isUnionType() ? bound.getTypes() : [bound]).every((u) => (u.flags & ts.TypeFlags.Primitive) !== 0);
}
