/* The return() of an iterator held as a class: where its instances have one,
 * and the call an early close makes. The class itself may have none while a
 * subclass declares one, or it may be a field that holds a function. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "./class-info.js";
import { BOOL, STRING, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { omittedArgFor } from "../calls/params.js";
import { asDynOperand } from "../exprs/unary.js";
import { concatAll, throwTypeError } from "../lower-dyn-walks.js";
import { accessorCall, findMethodOn } from "./hierarchy.js";

/** The class to test the iterator for, and the call of its return(): null
 * for one that takes an argument nothing can stand in for. */
interface Closer {
  info: ClassInfo;
  call: ((it: IrExpr, loc: SrcLoc) => IrExpr) | null;
}

function closerOf(L: Lowerer, info: ClassInfo): Closer | null {
  const className = info.def.name;
  const method = findMethodOn(L, info, "return");
  if (method !== null && method.sig.abstract !== true) {
    // (A generator method called and dropped runs nothing.)
    if (method.sig.gen !== undefined) return null;
    const { params, ret } = method.sig;
    const filled = (loc: SrcLoc): (IrExpr | null)[] => params.map((p) => (p.mode === "omittable" || p.type.kind === "dyn" ? omittedArgFor(L, p.type, loc) : null));
    if (filled(info.def.loc).includes(null)) return onlyBuildsResult(method.declarer) ? null : { info, call: null };
    return { info, call: (it, loc) => accessorCall(L, className, "return", it, filled(loc) as IrExpr[], ret, loc) };
  }
  const field = info.fields.get("return");
  if (field?.kind !== "func") return null;
  const filled = (loc: SrcLoc): (IrExpr | null)[] => field.params.map((p) => omittedArgFor(L, p, loc));
  if (filled(info.def.loc).includes(null)) return { info, call: null };
  return {
    info,
    call: (it, loc) => ({ kind: "callValue", callee: { kind: "fieldGet", obj: it, className, field: "return", type: field, loc }, args: filled(loc) as IrExpr[], type: field.ret, loc }),
  };
}

/** Is the class's return() nothing but `return { ... }` of names and
 * literals? Then not calling it cannot be seen. */
function onlyBuildsResult(info: ClassInfo): boolean {
  const m = info.decl?.members.find((x): x is ts.MethodDeclaration => ts.isMethodDeclaration(x) && ts.isIdentifier(x.name) && x.name.text === "return" && x.body !== undefined);
  const only = m?.body?.statements.length === 1 ? m.body.statements[0]! : undefined;
  if (only === undefined || !ts.isReturnStatement(only) || only.expression === undefined || !ts.isObjectLiteralExpression(only.expression)) return false;
  return m!.parameters.every((p) => p.initializer === undefined && ts.isIdentifier(p.name)) && only.expression.properties.every((p) =>
    ts.isShorthandPropertyAssignment(p) ||
    (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) &&
      (ts.isIdentifier(p.initializer) || ts.isNumericLiteral(p.initializer) || ts.isStringLiteralLike(p.initializer) ||
        p.initializer.kind === ts.SyntaxKind.TrueKeyword || p.initializer.kind === ts.SyntaxKind.FalseKeyword)));
}

/** The classes at and below `info` whose instances have a return(), each
 * the first on its chain. */
function closersOf(L: Lowerer, info: ClassInfo): Closer[] {
  const own = closerOf(L, info);
  return own !== null ? [own] : info.subclasses.flatMap((s) => closersOf(L, s));
}

/** Can an iterator of the class `info` have a return() that shows? */
export const mayHaveReturn = (L: Lowerer, info: ClassInfo): boolean => closersOf(L, info).length > 0;

/** Is `v` undefined? Null when its type cannot hold undefined in a way a
 * test sees. */
export function undefinedTest(L: Lowerer, v: IrExpr, loc: SrcLoc): IrExpr | null {
  if (v.type.kind === "undefinedT") return { kind: "boolLit", value: true, type: BOOL, loc };
  if (v.type.kind === "dyn" || v.type.kind === "jsval") return { kind: "dynTest", test: "undefined", value: asDynOperand(v), type: BOOL, loc };
  if (v.type.kind !== "union") return null;
  const unionId = v.type.unionId;
  const tag = (L.unions.get(unionId)?.arms ?? []).findIndex((a) => a.kind === "undefinedT");
  return tag < 0 ? null : { kind: "unionIsTag", unionId, tag, negated: false, value: v, type: BOOL, loc };
}

const text = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

/** Node's TypeError for a return() whose answer is no object. */
const noObject = (shown: IrExpr, loc: SrcLoc): IrStmt =>
  throwTypeError(concatAll([text("Iterator result ", loc), shown, text(" is not an object", loc)], loc), loc);

/** That TypeError when `answer`, of a type that can hold undefined, does. */
export function throwIfUndefined(L: Lowerer, answer: IrExpr, loc: SrcLoc): IrStmt | null {
  const cond = undefinedTest(L, answer, loc);
  return cond === null ? null : { kind: "if", cond, then: [noObject(text("undefined", loc), loc)], else_: null, loc };
}

/** The call of a return() whose answer nothing else reads. */
export const dropAnswer = (L: Lowerer, call: IrExpr, loc: SrcLoc): IrStmt => throwIfUndefined(L, call, loc) ?? { kind: "exprStmt", expr: call, loc };

/** The call of a return(): `made` says what to do with one that may answer
 * an object, the rest throw. */
function checkedCall(call: IrExpr, made: (call: IrExpr) => IrStmt[], loc: SrcLoc): IrStmt[] {
  switch (call.type.kind) {
    case "void":
    case "undefinedT":
      return [{ kind: "exprStmt", expr: call, loc }, noObject(text("undefined", loc), loc)];
    case "string":
      return [noObject(call, loc)];
    case "f64":
    case "bool":
      return [noObject({ kind: "toString", operand: call, type: STRING, loc }, loc)];
    default:
      return made(call);
  }
}

/** IteratorClose of `it`, an instance of `info`: calls the return() it has,
 * each call as `made` says. One that takes an argument the protocol does
 * not pass, and whose type has no undefined, stops the program there by
 * name. */
export function closeIterator(L: Lowerer, info: ClassInfo, it: () => IrExpr, made: (call: IrExpr) => IrStmt[], loc: SrcLoc): IrStmt[] {
  return closersOf(L, info).map((c): IrStmt => {
    const className = c.info.def.name;
    const same = c.info === info;
    const recv: IrExpr = same ? it() : { kind: "downcast", value: it(), type: { kind: "object", className }, loc };
    const then: IrStmt[] = c.call !== null ? checkedCall(c.call(recv, loc), made, loc) : [{
      kind: "runtimeFence",
      code: "SC1090",
      message: `closing an iterator of class '${className}', whose return() takes a parameter that cannot be undefined, is not supported yet [SC1090 at for-of]`,
      loc,
    }];
    if (same) return { kind: "block", body: then, loc };
    return { kind: "if", cond: { kind: "instanceOf", value: it(), className, type: BOOL, loc }, then, else_: null, loc };
  });
}
