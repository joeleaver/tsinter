/* The field-level dynamic arm (SEMANTICS.md S115's field-arm amendment,
 * Joe's ruling B1 of 2026-12-11).
 *
 * A record shape that dynamic code views (view-factory.ts) lifts each of
 * its function fields into the island. A field whose function type has a
 * typed-composite parameter (`addOnce(f: PwField, n: number)`) used to be
 * refused there (pass.ts): every dynamic call would COPY its argument into
 * typed storage. U2's per-literal retry (dyn-arm.ts) already gives such a
 * parameter the dynamic arm when the function literal itself crosses into
 * dynamic code; the field arm applies the same retry keyed by the shape and
 * the field:
 *
 * - the view pass records the refused field, and the next arm round puts
 *   every composite parameter of that field's function type on the arm, in
 *   each declaration of the field (an interface or type-literal member)
 *   and in each function literal stored into it (an object literal's
 *   method or arrow/function-expression property of that shape). Their
 *   keys are `fparam:` sites: the parameter lowers as U2's `param:` one
 *   does (it holds the caller's value itself, calls/params.ts), and the
 *   type mapper maps it `any` in every signature that declares it
 *   (map-type.ts), so the field's function type, every literal stored in
 *   it and every typed call of it agree on the parameter being dynamic.
 * - Typed callers then pass the argument through the ordinary lift: a
 *   typed record or array enters as its live VIEW (S115 (a)), so the
 *   callee sees the caller's object and `===` holds on both sides.
 * - A function stored into the field that is not one of those literals (a
 *   named function, a function-typed value) keeps its typed parameter, and
 *   its store into the armed field is the refused copy S115 (d) names (the
 *   adapter would copy each dynamic argument into typed storage).
 *
 * The declarations walked are the program's own: its modules and its
 * ambient declaration files (an engine's `declare interface` the program's
 * literals implement). Where the field has no declaration or literal the
 * program declares (a standard-library or npm package type), nothing is
 * armed and the view's refusal stands. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, JSVAL, type IrExpr, type IrType } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { dynArmKey } from "../dyn-arm.js";
import { PoisonError } from "../lower-errors.js";
import { isTypedComposite } from "./shared.js";

/** The site key of a parameter on the field arm. */
function fieldArmKey(param: ts.ParameterDeclaration): string {
  return `fparam:${dynArmKey(param)}`;
}

/** Is `param` on the field arm this pass? */
export function fieldArmParam(L: Lowerer, param: ts.ParameterDeclaration): boolean {
  return L.dynArmSites.size > 0 && L.dynArmSites.has(fieldArmKey(param));
}

/** The type the mapper gives a parameter on the field arm (the dynamic
 * value: `dyn` in a JavaScript source, `jsval` otherwise), or null. */
export function fieldArmParamType(L: Lowerer, param: ts.ParameterDeclaration): IrType | null {
  if (!fieldArmParam(L, param)) return null;
  return isJsSourceFile(param.getSourceFile()) ? DYN : JSVAL;
}

/** A parameter the arm can hold: a plain name, not rest, not defaulted
 * (U2's own restriction for a literal's parameter). */
function armable(p: ts.ParameterDeclaration | undefined): p is ts.ParameterDeclaration {
  return p !== undefined && ts.isIdentifier(p.name) && p.dotDotDotToken === undefined && p.initializer === undefined;
}

function strip(e: ts.Expression): ts.Expression {
  let cur = e;
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression;
  return cur;
}

/** The member `name`'s parameter list in a type member or object-literal
 * member that declares it as a function, else null. */
function memberParams(m: ts.Node, name: string): ts.NodeArray<ts.ParameterDeclaration> | null {
  const n = (m as { name?: ts.Node }).name;
  if (n === undefined || !(ts.isIdentifier(n) || ts.isStringLiteral(n)) || n.text !== name) return null;
  if (ts.isMethodDeclaration(m)) return m.parameters;
  if (m.kind === ts.SyntaxKind.MethodSignature) return (m as ts.MethodSignature).parameters;
  if (ts.isPropertySignature(m) && m.type !== undefined && ts.isFunctionTypeNode(m.type)) return m.type.parameters;
  if (ts.isPropertyAssignment(m)) {
    const init = strip(m.initializer);
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init.parameters;
  }
  return null;
}

/** A file whose declarations are the program's own: one of its modules, or
 * an ambient declaration file of the project (`declare interface …` that
 * the program's literals implement) — not the standard library's, and not
 * an npm package's. */
function programDeclared(L: Lowerer, sf: ts.SourceFile): boolean {
  if (L.fileTag.has(sf)) return true;
  return sf.isDeclarationFile && !L.isStdlibFile(sf) && !L.isNpmFile(sf) && !sf.fileName.includes("/node_modules/");
}

/** Does `t` map to the record shape `shapeId`? */
function mapsTo(L: Lowerer, t: ts.Type | undefined, shapeId: string): boolean {
  if (t === undefined) return false;
  try {
    const ir = L.mapTypeOf(t);
    return ir !== null && ir.kind === "record" && ir.shapeId === shapeId;
  } catch (e) {
    // A type with no lowering is not the shape: the walk goes on.
    if (e instanceof PoisonError) return false;
    throw e;
  }
}

/** The view pass met `value` — a function-typed field read of a viewed
 * record — whose type `ft` has a typed-composite parameter. Records the
 * field-arm sites of that shape's field for the next arm round; true when
 * any was recorded (the view's refusal then stands only for this pass). */
export function recordFieldArm(L: Lowerer, value: IrExpr, ft: IrType & { kind: "func" }): boolean {
  if (!L.sharedDynamic || value.kind !== "recordGet" || ft.rest === true) return false;
  const { shapeId, field } = value;
  const indices = ft.params.flatMap((p, i) => (isTypedComposite(L, p) ? [i] : []));
  if (indices.length === 0) return false;
  const keys: string[] = [];
  const take = (params: ts.NodeArray<ts.ParameterDeclaration>): void => {
    for (const i of indices) {
      const p = params[i];
      if (armable(p)) keys.push(fieldArmKey(p));
    }
  };
  for (const sf of L.program.getSourceFiles()) {
    if (!programDeclared(L, sf)) continue;
    ts.walkPreorder(sf, (n) => {
      const members =
        ts.isObjectLiteralExpression(n) ? n.properties
        : ts.isInterfaceDeclaration(n) || ts.isTypeLiteralNode(n) ? n.members
        : null;
      if (members === null) return undefined;
      const hit = members.map((m) => memberParams(m, field)).find((ps) => ps !== null);
      if (hit === undefined || hit === null) return undefined;
      const own = L.checker.getTypeAtLocation(ts.isInterfaceDeclaration(n) ? n.name : n);
      const ctx = ts.isObjectLiteralExpression(n) ? L.checker.getContextualType(n) : undefined;
      if (mapsTo(L, own, shapeId) || mapsTo(L, ctx, shapeId)) take(hit);
      return undefined;
    });
  }
  const fresh = keys.filter((k) => !L.dynArmSites.has(k));
  for (const k of fresh) L.dynArmRetry.add(k);
  return fresh.length > 0;
}
