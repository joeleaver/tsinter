/* Lowerer part: classes: the built-in Error, EventEmitter and stream classes, class
 * shapes and class expressions, the class graph (single inheritance),
 * members, constructors and static initializers, and the declaration-level
 * lowerers (functions, globals, file inits, default exports, main).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import {
  type IrExpr,
  type IrFunction,
  type IrLocal,
  type IrStmt,
  type IrType,
  type SrcLoc,
  RUNTIME_ERROR_CLASSES,
} from "../../../ir/nodes.js";
import { collectGlobals } from "../modules/globals.js";
import { lowerFileInit, lowerDefaultExport } from "../modules/file-init.js";
import { buildMain } from "../modules/main.js";
import { ClassInfo } from "../classes/class-info.js";
import {
  registerBuiltinErrorClasses,
  builtinErrorInfoOf,
  builtinEmitterInfoOf,
  builtinStreamInfoOf,
} from "../classes/builtin-bases.js";
import { classMemberNameOf, lowerClassMembers, lowerClassMethodMember, throwingSetterFn } from "../classes/members.js";
import { classValueRef, exactClassOfReceiver, ctorAbiEquals, lowerStaticFieldInits } from "../classes/statics.js";
import { collectClassShape } from "../classes/shape.js";
import { collectClassShapeInner } from "../classes/shape-inner.js";
import {
  findMethodOn,
  findStaticOn,
  isSubclassOf,
  inHierarchy,
  overrideBelow,
  staticShadowBelow,
  upcastTo,
} from "../classes/hierarchy.js";
import { genericClassInstanceType } from "../classes/generics.js";
import { lowerClassCtor, fieldInitStmts, lowerDerivedCtorBody } from "../classes/constructors.js";
import { lowerClassExpression, lowerClassExpressionInfo } from "../classes/class-expressions.js";
import { superCallStmt } from "../classes/super.js";
import { mixinCallClassInfoOf } from "../lower-mixins.js";
import { lowerFunction } from "../calls/fn-decls.js";
import { THIS_BINDING } from "../fn-ctx.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwClassesPart = {
  registerBuiltinErrorClasses(): void {
    return registerBuiltinErrorClasses(this);
  },

  builtinErrorInfoOf(symbol: ts.Symbol | null | undefined): ClassInfo | null {
    return builtinErrorInfoOf(this, symbol);
  },

  builtinEmitterInfoOf(symbol: ts.Symbol | null | undefined): ClassInfo | null {
    return builtinEmitterInfoOf(this, symbol);
  },

  builtinStreamInfoOf(symbol: ts.Symbol | null | undefined): ClassInfo | null {
    return builtinStreamInfoOf(this, symbol);
  },

  /* ── classes ──────────────────────────────────────────────────────── */

  collectClassShape(decl: ts.ClassDeclaration): void {
    return collectClassShape(this, decl);
  },

  collectClassShapeInner(decl: ts.ClassLikeDeclaration, jsNameOverride?: string,
    inst?: { family: ClassInfo; name: string; bindings: Map<ts.Symbol, IrType>; typeArgsText: string; ordinal: number },
    mixin?: { base: ClassInfo; name: string; call: ts.CallExpression; bindings: Map<ts.Symbol, IrType>; context: string; ordinal: number },): void {
    return collectClassShapeInner(this, decl, jsNameOverride, inst, mixin);
  },

  lowerClassExpressionInfo(expr: ts.ClassExpression): ClassInfo {
    return lowerClassExpressionInfo(this, expr);
  },

  lowerClassExpression(expr: ts.ClassExpression): IrExpr {
    return lowerClassExpression(this, expr);
  },

  /* ── the class graph (single inheritance) ─────────────────────────── */

  findMethodOn(info: ClassInfo | null,
    name: string,): { declarer: ClassInfo; sig: NonNullable<ReturnType<ClassInfo["methods"]["get"]>> } | null {
    return findMethodOn(this, info, name);
  },

  isSubclassOf(sub: string, sup: string): boolean {
    return isSubclassOf(this, sub, sup);
  },

  inHierarchy(info: ClassInfo): boolean {
    return inHierarchy(this, info);
  },

  overrideBelow(info: ClassInfo, name: string, receiver?: ts.Expression): boolean {
    return overrideBelow(this, info, name, receiver);
  },

  upcastTo(expr: IrExpr, className: string): IrExpr {
    return upcastTo(this, expr, className);
  },

  /** True when `className` is the %Error root or any class inside its
   * hierarchy (builtin kinds and user `extends Error` subclasses). */
  errorHierarchyClassOf(className: string): boolean {
    if (className === "%Error" || RUNTIME_ERROR_CLASSES.has(className)) return true;
    for (let c = this.classes.get(className)?.base ?? null; c; c = c.base) {
      if (c.def.name === "%Error") return true;
    }
    return false;
  },

  classValueRef(info: ClassInfo, blame: ts.Node): IrExpr {
    return classValueRef(this, info, blame);
  },

  mixinCallClassInfoOf(call: ts.CallExpression): ClassInfo | null {
    return mixinCallClassInfoOf(this, call);
  },

  genericClassInstanceType(decl: ts.ClassLikeDeclaration, ref: ts.Type): IrType | null {
    return genericClassInstanceType(this, decl, ref);
  },

  findStaticOn(info: ClassInfo | null, name: string): ReturnType<typeof findStaticOn> {
    return findStaticOn(this, info, name);
  },

  staticShadowBelow(info: ClassInfo, name: string): boolean {
    return staticShadowBelow(this, info, name);
  },

  ctorAbiEquals(sub: ClassInfo, sup: ClassInfo): boolean {
    return ctorAbiEquals(this, sub, sup);
  },

  exactClassOfReceiver(expr: ts.Expression): ClassInfo | null {
    return exactClassOfReceiver(this, expr);
  },

  lowerClassMembers(info: ClassInfo): IrFunction[] {
    return lowerClassMembers(this, info);
  },

  lowerStaticFieldInits(info: ClassInfo): IrStmt[] {
    return lowerStaticFieldInits(this, info);
  },

  /** The method-like members (methods and accessors) of a class that have
   * lowerable bodies, with their collected method-map names. */
  *classMethodMembers(
    info: ClassInfo,
  ): Generator<{ mName: string; member: ts.MethodDeclaration | ts.AccessorDeclaration }> {
    if (!info.decl) return; // builtin error classes: runtime-provided bodies
    for (const member of info.decl.members) {
      const fnLike =
        ts.isMethodDeclaration(member) || ts.isGetAccessor(member) || ts.isSetAccessor(member)
          ? member
          : null;
      if (!fnLike) continue;
      // STATIC methods lower separately (`%C.static:m` via staticMethods;
      // accessors stay fenced per site) — and a static member SHARING an
      // instance member's name would match the instance entry in
      // info.methods below and lower a second body under the same %C.name
      // (the duplicate-function ICE, signature 10).
      const mods = ts.canHaveModifiers(fnLike) ? ts.getModifiers(fnLike) : undefined;
      if (mods?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) continue;
      // Computed method names resolve exactly like collection did
      // (classMemberNameOf — folded keys and the sym:iterator slot);
      // unresolvable ones never collected, so they skip here too.
      const baseName = ts.isMethodDeclaration(fnLike)
        ? classMemberNameOf(this, fnLike.name)
        : ts.isIdentifier(fnLike.name) || ts.isPrivateIdentifier(fnLike.name)
          ? fnLike.name.text
          : null;
      if (baseName === null) continue;
      const mName = ts.isMethodDeclaration(fnLike) ? baseName : `${ts.isGetAccessor(fnLike) ? "get" : "set"}:${baseName}`;
      if (!info.methods.get(mName) || !fnLike.body) continue;
      yield { mName, member: fnLike };
    }
  },

  lowerClassCtor(info: ClassInfo): IrFunction {
    return lowerClassCtor(this, info);
  },

  lowerClassMethodMember(info: ClassInfo,
    fnLike: ts.MethodDeclaration | ts.AccessorDeclaration,): IrFunction | null {
    return lowerClassMethodMember(this, info, fnLike);
  },

  throwingSetterFn(info: ClassInfo, prop: string): IrFunction {
    return throwingSetterFn(this, info, prop);
  },

  fieldInitStmts(info: ClassInfo, thisLocal: IrLocal): IrStmt[] {
    return fieldInitStmts(this, info, thisLocal);
  },

  lowerDerivedCtorBody(info: ClassInfo, thisLocal: IrLocal, forward?: IrExpr[]): IrStmt[] {
    return lowerDerivedCtorBody(this, info, thisLocal, forward);
  },

  superCallStmt(info: ClassInfo,
    thisLocal: IrLocal,
    args: IrExpr[],
    loc: SrcLoc,): IrStmt {
    return superCallStmt(this, info, thisLocal, args, loc);
  },

  /** Declares the `this` param local, registered under the THIS_BINDING
   * sentinel so lexical-this capture in arrows uses the normal machinery. */
  declareThis(type: IrType): IrLocal {
    const ctx = this.ctx;
    const local: IrLocal = { id: "this.0", name: "this", type, mutable: false };
    ctx.locals.push(local);
    ctx.scopes[ctx.scopes.length - 1]!.set(THIS_BINDING, local);
    return local;
  },

  lowerFunction(decl: ts.FunctionDeclaration): IrFunction | null {
    return lowerFunction(this, decl);
  },

  collectGlobals(sf: ts.SourceFile, topStmts: ts.Statement[]): void {
    return collectGlobals(this, sf, topStmts);
  },

  lowerFileInit(sf: ts.SourceFile, stmts: ts.Statement[], name: string): IrFunction {
    return lowerFileInit(this, sf, stmts, name);
  },

  lowerDefaultExport(stmt: ts.ExportAssignment): IrStmt | null {
    return lowerDefaultExport(this, stmt);
  },

  buildMain(): IrFunction {
    return buildMain(this);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    registerBuiltinErrorClasses: (typeof lwClassesPart)["registerBuiltinErrorClasses"];
    builtinErrorInfoOf: (typeof lwClassesPart)["builtinErrorInfoOf"];
    builtinEmitterInfoOf: (typeof lwClassesPart)["builtinEmitterInfoOf"];
    builtinStreamInfoOf: (typeof lwClassesPart)["builtinStreamInfoOf"];
    collectClassShape: (typeof lwClassesPart)["collectClassShape"];
    collectClassShapeInner: (typeof lwClassesPart)["collectClassShapeInner"];
    lowerClassExpressionInfo: (typeof lwClassesPart)["lowerClassExpressionInfo"];
    lowerClassExpression: (typeof lwClassesPart)["lowerClassExpression"];
    findMethodOn: (typeof lwClassesPart)["findMethodOn"];
    isSubclassOf: (typeof lwClassesPart)["isSubclassOf"];
    inHierarchy: (typeof lwClassesPart)["inHierarchy"];
    overrideBelow: (typeof lwClassesPart)["overrideBelow"];
    upcastTo: (typeof lwClassesPart)["upcastTo"];
    errorHierarchyClassOf: (typeof lwClassesPart)["errorHierarchyClassOf"];
    classValueRef: (typeof lwClassesPart)["classValueRef"];
    mixinCallClassInfoOf: (typeof lwClassesPart)["mixinCallClassInfoOf"];
    genericClassInstanceType: (typeof lwClassesPart)["genericClassInstanceType"];
    findStaticOn: (typeof lwClassesPart)["findStaticOn"];
    staticShadowBelow: (typeof lwClassesPart)["staticShadowBelow"];
    ctorAbiEquals: (typeof lwClassesPart)["ctorAbiEquals"];
    exactClassOfReceiver: (typeof lwClassesPart)["exactClassOfReceiver"];
    lowerClassMembers: (typeof lwClassesPart)["lowerClassMembers"];
    lowerStaticFieldInits: (typeof lwClassesPart)["lowerStaticFieldInits"];
    classMethodMembers: (typeof lwClassesPart)["classMethodMembers"];
    lowerClassCtor: (typeof lwClassesPart)["lowerClassCtor"];
    lowerClassMethodMember: (typeof lwClassesPart)["lowerClassMethodMember"];
    throwingSetterFn: (typeof lwClassesPart)["throwingSetterFn"];
    fieldInitStmts: (typeof lwClassesPart)["fieldInitStmts"];
    lowerDerivedCtorBody: (typeof lwClassesPart)["lowerDerivedCtorBody"];
    superCallStmt: (typeof lwClassesPart)["superCallStmt"];
    declareThis: (typeof lwClassesPart)["declareThis"];
    lowerFunction: (typeof lwClassesPart)["lowerFunction"];
    collectGlobals: (typeof lwClassesPart)["collectGlobals"];
    lowerFileInit: (typeof lwClassesPart)["lowerFileInit"];
    lowerDefaultExport: (typeof lwClassesPart)["lowerDefaultExport"];
    buildMain: (typeof lwClassesPart)["buildMain"];
  }
}
