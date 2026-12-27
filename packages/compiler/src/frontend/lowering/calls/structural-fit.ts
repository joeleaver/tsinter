/* Does a class instance fit a parameter that names only its structure
 * (`(o: { get(f: string): number }) => …`), and does the function use the
 * parameter only in ways an instance lowered over the class serves
 * (GH #1137, SEMANTICS.md S125 (a); calls/structural-class.ts makes the
 * instance)?
 *
 * TypeScript found the class assignable to the structure, but it compares
 * methods bivariantly, and of an overloaded one only some overload has to
 * fit. So a method need not have the structure's signature. What is asked
 * here is that a call through the structure is a call the class's method can
 * take: its arguments are then converted to the implementation's parameters
 * as in any call, and its result to what the structure promises
 * (structuralResult), each refused or checked by name where it does not fit.
 *
 * Inside the function the checker goes on typing the parameter, and whatever
 * is derived from it, by the structure. So the uses are a positive list, each
 * of a type that does not depend on which of the two it is. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrType, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import type { ClassInfo } from "../classes/class-info.js";
import { exactInstanceClassOf, findGenericMethodOn } from "../classes/hierarchy.js";
import type { FailureText } from "../arm-failures.js";
import { stripParens } from "../dyn-arm.js";
import { PoisonError } from "../lower-errors.js";
import type { GenericFnInfo } from "./generic-instances.js";
import { isThisParameter, type ParamShape } from "./params.js";

/** A parameter bound to the class of its argument: the parameter's symbol,
 * the class as the checker and the IR type it. */
export interface StructuralBinding {
  sym: ts.Symbol;
  type: ts.Type;
  ir: IrType & { kind: "object" };
}

/** An argument whose parameter `sym` was bound to its class `cls`, where the
 * parameter's type is the record `shapeId`, and the methods of it that a
 * subclass was known to override at the first such call. */
export interface StructuralArg {
  arg: ts.Expression;
  sym: ts.Symbol;
  cls: ClassInfo;
  shapeId: string;
  overridden: ReadonlySet<string>;
}

type ObjectType = IrType & { kind: "object" };
type FuncType = IrType & { kind: "func" };

/** The binding of `param` (its declared shape `shape`) to the class of `arg`;
 * a reason where such an argument does not fit; null for any argument that
 * is not a program class's instance at a record it cannot be copied into. */
export function structuralBinding(L: Lowerer, fn: GenericFnInfo["decl"], param: ts.ParameterDeclaration, arg: ts.Expression | undefined, shape: ParamShape): StructuralBinding | FailureText | null {
  if (!L.refusalLifts.lifted("class instance as its structure") || arg === undefined || shape.type.kind !== "record") return null;
  if (isJsSourceFile(fn.getSourceFile()) || isJsSourceFile(arg.getSourceFile())) return null;
  const a = stripParens(arg);
  if (ts.isObjectLiteralExpression(a) || ts.isSpreadElement(a)) return null;
  const shapeId = shape.type.shapeId;
  const at = L.typeOf(arg);
  const ir = mapped(L, at);
  if (ir?.kind !== "object") return null;
  const cls = L.classes.get(ir.className);
  if (cls === undefined || cls.def.runtime || L.objToRecordPlan(ir.className, shapeId) !== null) return null;
  if (shape.mode !== "required" || !ts.isIdentifier(param.name) || param.dotDotDotToken || param.questionToken || param.initializer || isThisParameter(param)) {
    return { text: "only a required parameter with a name can hold the instance itself" };
  }
  const sym = L.checker.getSymbolAtLocation(param.name);
  if (sym === undefined) return null;
  const type = closedType(L, at, ir, cls);
  if (type === null) return { text: `the argument's type '${L.fmt(ir)}' depends on a type parameter of the caller` };
  const misfit = classMisfit(L, cls, shapeId) ?? useMisfit(L, fn, param, sym, cls, shapeId);
  if (misfit !== null) return misfit;
  // (The function's instance over the class is lowered at its first call.)
  const overridden = L.structuralArgs.find((b) => b.sym === sym && b.cls === cls && b.shapeId === shapeId)?.overridden
    ?? new Set((L.shapes.get(shapeId)?.fields ?? []).map((f) => f.name).filter((m) => L.overrideBelow(cls, m)));
  L.structuralArgs.push({ arg, sym, cls, shapeId, overridden });
  return { sym, type, ir };
}

export const isMisfit = (b: StructuralBinding | FailureText): b is FailureText => "text" in b;

function mapped(L: Lowerer, t: ts.Type): IrType | null {
  try {
    return L.mapTypeOf(t);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    return null;
  }
}

/** The class `ir` as a type that means the same in the called function, where
 * the caller's type parameters and `this` have no meaning, or another. */
function closedType(L: Lowerer, at: ts.Type, ir: ObjectType, cls: ClassInfo): ts.Type | null {
  const saved = [L.typeParamBindings, L.typeParamTsBindings] as const;
  L.typeParamBindings = null;
  L.typeParamTsBindings = null;
  try {
    const candidates = cls.decl !== null && ts.isClassDeclaration(cls.decl) && !cls.genericInstance ? [L.checker.getTypeAtLocation(cls.decl)] : [];
    if ((at.flags & ts.TypeFlags.TypeParameter) === 0) candidates.push(at);
    for (const t of candidates) {
      const m = mapped(L, t);
      if (m !== null && typeEquals(m, ir)) return t;
    }
    return null;
  } finally {
    [L.typeParamBindings, L.typeParamTsBindings] = saved;
  }
}

/** The function type of a structure's member that is a method, or a method
 * that may be missing (`get?(…)`); null for data. */
function methodType(L: Lowerer, t: IrType): FuncType | null {
  if (t.kind === "func") return t;
  if (t.kind !== "union") return null;
  const arms = (L.unions.get(t.unionId)?.arms ?? []).filter((a) => a.kind !== "undefinedT");
  return arms.length === 1 && arms[0]!.kind === "func" ? arms[0]! : null;
}

type Method = NonNullable<ReturnType<Lowerer["findMethodOn"]>>["sig"];

const hasAccessor = (cls: ClassInfo, m: string): boolean => cls.methods.has(`get:${m}`) || cls.methods.has(`set:${m}`);

/** The method an instance of `cls` itself has under the name `m`, or null. An
 * accessor of the name in a class nearer than the method hides it. (A field
 * or a generic method that would is refused with its class, shape-fields.ts
 * and shape-methods.ts.) */
export function methodAt(cls: ClassInfo, m: string): Method | null {
  for (let c: ClassInfo | null = cls; c !== null; c = c.base) {
    if (hasAccessor(c, m)) return null;
    const sig = c.methods.get(m);
    if (sig !== undefined) return sig;
  }
  return null;
}

/** Does a subclass of `cls` put an accessor under the name `m` of a method?
 * TypeScript rejects that (TS2423), so only one under `@ts-ignore` does.
 * In a JavaScript class it rejects nothing. (Fields and generic methods: see
 * methodAt.) */
function hiddenBelow(cls: ClassInfo, m: string): boolean {
  return cls.subclasses.some((s) => hasAccessor(s, m) || hiddenBelow(s, m));
}

const hiddenText = (cls: ClassInfo, m: string): string => `a subclass of '${cls.def.jsName ?? cls.def.name}' replaces its method '${m}' by an accessor`;

/** Why a bound argument does not fit after all, asked once all bodies are
 * lowered, or null. An instantiation of a generic subclass is only known once a
 * body names it. If that is after the first call, the function's instance calls
 * the methods of `cls` as if no such subclass had its own, as any call does
 * (GH #962). That is right for a `new` of the class itself. */
export function lateMisfit(L: Lowerer, { arg, cls, shapeId, overridden }: StructuralArg): FailureText | null {
  if (exactInstanceClassOf(L, arg) === cls) return null;
  for (const f of L.shapes.get(shapeId)?.fields ?? []) {
    if (f.added === true || methodAt(cls, f.name) === null) continue;
    if (hiddenBelow(cls, f.name)) return { text: hiddenText(cls, f.name) };
    if (!overridden.has(f.name) && L.overrideBelow(cls, f.name)) {
      return { text: `a generic subclass of '${cls.def.jsName ?? cls.def.name}' overrides '${f.name}', and its instantiation is first met after the first such call` };
    }
  }
  return null;
}

/** Why class `cls` cannot stand for the structure `shapeId`, or null. */
function classMisfit(L: Lowerer, cls: ClassInfo, shapeId: string): FailureText | null {
  const shape = L.shapes.get(shapeId);
  const name = cls.def.jsName ?? cls.def.name;
  if (shape === undefined || shape.tuple || shape.indexValue || shape.fields.some((f) => f.name.startsWith("%"))) {
    return { text: "the parameter's type is not a plain list of members" };
  }
  for (const f of shape.fields) {
    // (A key other code adds, GH #307, which the parameter's type lacks.)
    if (f.added === true) continue;
    const fn = methodType(L, f.type);
    const sig = methodAt(cls, f.name);
    if (sig === null) {
      if (findGenericMethodOn(L, cls, f.name)) return { text: `the implementation of '${name}.${f.name}' is generic` };
      if (L.findMethodOn(cls, `get:${f.name}`)) return { text: `'${name}.${f.name}' is a getter` };
      const field = cls.fields.get(f.name);
      if (field === undefined) return { text: `'${name}' declares no '${f.name}' (a subclass may)` };
      if (!typeEquals(field, f.type)) return { text: `the field '${name}.${f.name}' has type '${L.fmt(field)}', the parameter's type '${L.fmt(f.type)}'` };
      continue;
    }
    if (fn === null) return { text: `'${name}.${f.name}' is a method, the parameter's member is not` };
    if (sig.abstract === true) return { text: `'${name}.${f.name}' is abstract` };
    if (sig.async === true || sig.gen !== undefined) return { text: `'${name}.${f.name}' is async or a generator` };
    if (fn.rest === true || sig.params.some((p) => p.mode !== "required" && p.mode !== "omittable")) return { text: `'${name}.${f.name}' or the parameter's member takes a rest parameter` };
    if (fn.params.length > sig.params.length) return { text: `'${name}.${f.name}' has fewer parameters than the parameter's member` };
    // (No type error in a JavaScript class with JSDoc types, or under `@ts-ignore`.)
    if (sig.params.slice(fn.params.length).some((p) => p.mode !== "omittable")) return { text: `'${name}.${f.name}' needs more arguments than the parameter's member` };
    if (hiddenBelow(cls, f.name)) return { text: hiddenText(cls, f.name) };
  }
  return null;
}

/** The first use of the parameter `sym` in `fn` outside the list, or null. */
function useMisfit(L: Lowerer, fn: GenericFnInfo["decl"], param: ts.ParameterDeclaration, sym: ts.Symbol, cls: ClassInfo, shapeId: string): FailureText | null {
  let misfit: FailureText | null = null;
  ts.walkPreorder(fn, (n) => {
    if (misfit !== null) return "stop";
    if (!ts.isIdentifier(n) || n.text !== sym.name || n === param.name) return undefined;
    const p = n.parent;
    const at = ts.isShorthandPropertyAssignment(p) && p.name === n ? L.checker.getShorthandAssignmentValueSymbol(p) : L.checker.getSymbolAtLocation(n);
    if (at !== sym) return undefined;
    const text = useOf(L, n, cls, shapeId);
    if (text === null) return undefined;
    const sf = fn.getSourceFile();
    misfit = { text, at: { file: locOf(n).file, line: ts.getLineAndCharacterOfPosition(sf, n.getStart()).line + 1 } };
    return "stop";
  });
  return misfit;
}

/** Why the use `n` of the parameter is not on the list, or null. */
function useOf(L: Lowerer, n: ts.Identifier, cls: ClassInfo, shapeId: string): string | null {
  const p = n.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === n) return memberUse(L, p, cls, shapeId);
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return null;
  }
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== n && p.arguments?.includes(n) === true) return argumentUse(L, p, n.text, shapeId);
  return `'${n.text}' is used there other than by its members, '===' or as an argument`;
}

function memberUse(L: Lowerer, access: ts.PropertyAccessExpression, cls: ClassInfo, shapeId: string): string | null {
  const m = access.name.text;
  const text = access.getText();
  if (access.questionDotToken || !ts.isIdentifier(access.name)) return `'${text}' is not a plain member access`;
  if (!L.shapes.get(shapeId)!.fields.some((f) => f.name === m && f.added !== true)) return `'${m}' is not a member of the parameter's type`;
  const sig = methodAt(cls, m);
  const p = access.parent;
  if (sig === null) return ts.isDeleteExpression(p) ? `'${text}' is deleted there` : null;
  if (!ts.isCallExpression(p) || p.expression !== access) return `the method '${text}' is used there as a value`;
  if (p.typeArguments !== undefined || p.arguments.some((a) => ts.isSpreadElement(a))) return `'${text}' is called there with a spread or type arguments`;
  // (Type arguments and surplus ones are type errors: reached under `@ts-ignore`.)
  if (p.arguments.length > sig.params.length) return `'${text}' is called there with more arguments than the method has parameters`;
  return null;
}

/** An argument of a call: what comes back must not be typed by the structure
 * while it is the instance (`Object.freeze(o)`). A function of the program
 * answers for its own result: it is lowered to the type it declares. */
function argumentUse(L: Lowerer, call: ts.CallExpression | ts.NewExpression, name: string, shapeId: string): string | null {
  if (ts.isExpressionStatement(call.parent)) return null;
  const sig = L.checker.getResolvedSignature(call);
  const decl = sig === undefined ? undefined : L.checker.signatureDeclaration(sig);
  if (decl !== undefined && !decl.getSourceFile().isDeclarationFile) return null;
  const t = mapped(L, L.typeOf(call));
  if (t !== null && !holdsShape(L, t, shapeId)) return null;
  return `'${name}' is an argument there of a call whose result may hold it`;
}

/** Does `t` have the record `shapeId` anywhere in it? */
function holdsShape(L: Lowerer, t: IrType, shapeId: string, seen = new Set<string>()): boolean {
  if (isUnitType(t)) return false;
  if (t.kind === "record") {
    if (t.shapeId === shapeId) return true;
    if (seen.has(`r:${t.shapeId}`)) return false;
    seen.add(`r:${t.shapeId}`);
    const s = L.shapes.get(t.shapeId);
    return s === undefined || s.fields.some((f) => holdsShape(L, f.type, shapeId, seen)) || (s.indexValue !== undefined && holdsShape(L, s.indexValue, shapeId, seen));
  }
  if (t.kind === "union") {
    if (seen.has(`u:${t.unionId}`)) return false;
    seen.add(`u:${t.unionId}`);
    return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsShape(L, a, shapeId, seen));
  }
  const parts = (Object.values(t) as unknown[]).flat().filter((v): v is IrType => typeof v === "object" && v !== null && "kind" in v);
  return parts.some((v) => holdsShape(L, v, shapeId, seen));
}
