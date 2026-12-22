/* The expression forms lowerExprInner (exprs/expr-inner.ts) claims first: the
 * Error-family constructor reads, then the object-model forms. */
import * as ts from "../../ts7/adapter.js";
import { isDynClassDecl, lowerDynClass } from "../objmodel/dyn-class.js";
import { lowerBuiltinBox, lowerBuiltinBoxCall } from "../objmodel/builtin-box.js";
import { lowerCodegenSite } from "../objmodel/codegen.js";
import { lowerHasOwnPropertyCall, lowerObjectPrototypeRead, lowerPrimProtoRead } from "../objmodel/statics.js";
import { lowerEs5Ref, lowerObjModelDelete, lowerObjModelInstanceof, lowerObjModelNew } from "../objmodel/operators.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  STRING,
  SrcLoc,
} from "../../../ir/nodes.js";
import { lowerProcessEnvWriteValue } from "../builtins/process-env-write.js";
import { lowerConstructorName } from "../class-views.js";
import { lowerBorrowedArrayCall, lowerBorrowedInitialiser } from "../calls/borrowed-array-method.js";
import { locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { lowerAmbientGlobalUse } from "../ambient-globals.js";
import { ERR_CTOR_CHAIN_KEYS } from "./dispatch.js";
import { refuseDeclaredDynamicClassInstanceof } from "./instanceof.js";

/** The Error-family constructor reads stopped (or answered) before any other
 * form on the one-world lanes without the engine: the prototype read through
 * globalThis, run-time key and reflective reads of the constructors, and their
 * own `name` / `length` / `in` answers. Undefined for any other expression. */
export function lowerErrorFamilyRead(L: Lowerer, expr: ts.Expression): IrExpr | undefined {
  // GH #238 (review): an Error-family prototype read through the global
  // object (`globalThis.Error.prototype`) answered undefined; only the
  // `Error.prototype` spelling is modeled.
  if (L.sharedDynamic && !L.engine && (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr))) {
    const key = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : null;
    let recv = expr.expression;
    while (ts.isParenthesizedExpression(recv)) recv = recv.expression;
    const recvName = ts.isPropertyAccessExpression(recv) ? recv.name.text
      : ts.isElementAccessExpression(recv) && ts.isStringLiteralLike(recv.argumentExpression) ? recv.argumentExpression.text : null;
    const base = ts.isPropertyAccessExpression(recv) || ts.isElementAccessExpression(recv) ? recv.expression : null;
    if ((key === "prototype" || key === "name" || key === "length") && recvName !== null && /^(Error|TypeError|RangeError|SyntaxError|ReferenceError|URIError|EvalError|AggregateError)$/.test(recvName) &&
        base !== null && ts.isIdentifier(base) && stdlibGlobalNameOf(L, base) === "globalThis") {
      L.unsupported("SC1090", expr, `${recvName}.${key} read through the global object (globalThis.${recvName}.${key}; only the plain ${recvName}.${key} spelling is modeled)`);
    }
  }
  // GH #238 (review, round 3): a run-time key read of an Error-family
  // constructor (`Error[k]`) and a reflective read of its own properties
  // (`Object.getOwnPropertyDescriptor(Error, "prototype")`) answered
  // undefined; only `Error.prototype` / `Error["prototype"]` are modeled.
  if (L.sharedDynamic && !L.engine) {
    const errCtor = (e: ts.Expression): string | null => {
      let x = e;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (!ts.isIdentifier(x) || !/^(Error|TypeError|RangeError|SyntaxError|ReferenceError|URIError|EvalError|AggregateError)$/.test(x.text)) return null;
      return L.isStdlibGlobal(x, x.text) ? x.text : null;
    };
    if (ts.isElementAccessExpression(expr) && !ts.isStringLiteralLike(expr.argumentExpression) && !ts.isNumericLiteral(expr.argumentExpression)) {
      const n = errCtor(expr.expression);
      if (n !== null) L.unsupported("SC1090", expr, `a run-time key read of the ${n} constructor's members (${n}[key]; only ${n === "Error" ? "Error.prototype" : n + "'s named members"} is modeled)`);
    }
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.expression) &&
        (expr.expression.expression.text === "Object" || expr.expression.expression.text === "Reflect") &&
        /^(getOwnPropertyDescriptor|getOwnPropertyDescriptors|getOwnPropertyNames|getOwnPropertySymbols|ownKeys|has|hasOwn|keys|values|entries|assign|getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|freeze|isFrozen|seal|isSealed|preventExtensions|isExtensible)$/.test(expr.expression.name.text) &&
        expr.arguments.length >= 1) {
      // (GH #245: any argument position — `Object.assign({}, Error)` reads
      // its own enumerable properties as a source)
      for (const a of expr.arguments) {
        if (ts.isSpreadElement(a)) continue;
        const n = errCtor(a);
        if (n !== null) L.unsupported("SC1090", expr, `${expr.expression.expression.text}.${expr.expression.name.text} over the ${n} constructor (its own properties are not modeled)`);
      }
    }
    // GH #245: the Error-family constructors' own `name` and `length`
    // answer Node's values (they read undefined and the lowering's own
    // function-value length); the other own-property questions — the
    // hasOwnProperty / propertyIsEnumerable methods and `in` — stop by
    // name.
    const memberKey = ts.isPropertyAccessExpression(expr) ? expr.name.text
      : ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : null;
    if ((ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) && (memberKey === "name" || memberKey === "length")) {
      // (review: the bracket spelling and `?.` too — the constructor is
      // never nullish)
      const n = errCtor(expr.expression);
      let up: ts.Node = expr.parent;
      while (ts.isParenthesizedExpression(up)) up = up.parent;
      const written = (ts.isBinaryExpression(up) && up.left === expr && up.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && up.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
        ((ts.isPrefixUnaryExpression(up) || ts.isPostfixUnaryExpression(up)) && (up.operator === ts.SyntaxKind.PlusPlusToken || up.operator === ts.SyntaxKind.MinusMinusToken)) ||
        ts.isDeleteExpression(up);
      if (n !== null && !written) {
        const loc = locOf(expr);
        return memberKey === "name"
          ? { kind: "strLit", value: n, type: STRING, loc }
          : { kind: "numLit", value: n === "AggregateError" ? 2 : 1, type: F64, loc };
      }
    }
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
        /^(hasOwnProperty|propertyIsEnumerable|toString|toLocaleString|valueOf)$/.test(expr.expression.name.text)) {
      const n = errCtor(expr.expression.expression);
      if (n !== null) L.unsupported("SC1090", expr, `${n}.${expr.expression.name.text}(…) (the ${n} constructor's own properties are not modeled)`);
    }
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      const n = errCtor(expr.right);
      if (n !== null) {
        // zod's module load asks `"captureStackTrace" in Error`: the
        // constructors' own data properties (V8: length, name,
        // prototype; Error's captureStackTrace and stackTraceLimit, which
        // the other kinds inherit from Error) answer true, as in Node.
        const k = ts.isStringLiteralLike(expr.left) ? expr.left.text : null;
        if (k !== null && ["length", "name", "prototype", "captureStackTrace", "stackTraceLimit"].includes(k)) {
          return { kind: "boolLit", value: true, type: BOOL, loc: locOf(expr) };
        }
        // A literal key that names nothing on the constructor's chain
        // (its own statics, Function.prototype's and Object.prototype's
        // members) keeps the dynamic value's answer, as before GH #245
        // (U34B-ERR-01's `"nope" in Error` is false, as in Node); the
        // chain's unmodeled names and run-time keys stop by name.
        if (k === null || ERR_CTOR_CHAIN_KEYS.has(k)) {
          L.unsupported("SC1090", expr, `'in' on the ${n} constructor for a key other than its own length, name, prototype, captureStackTrace or stackTraceLimit (its other properties are not modeled)`);
        }
      }
    }
  }
  return undefined;
}

/** The object-model forms (SEMANTICS.md S132, units U3 + U4): codegen sites,
 * builtin boxes, ES5 references, ambient globals off the global object, dynamic
 * classes, Object.prototype reads, `x.constructor.name`, and the object model's
 * delete, new and instanceof. Undefined for any other expression. */
export function lowerObjModelForm(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  // SEMANTICS.md S132 and units U3 + U4 (objmodel/).
  if (ts.isIdentifier(expr) || ts.isNewExpression(expr) || ts.isCallExpression(expr) || ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
    const cg = lowerCodegenSite(L, expr);
    if (cg !== null) return cg;
  }
  const initialiser = lowerBorrowedInitialiser(L, expr);
  if (initialiser !== null) return initialiser;
  if (ts.isCallExpression(expr)) {
    const hop = lowerHasOwnPropertyCall(L, expr);
    if (hop !== null) return hop;
    // `[].slice.call(x)`: before the refusal of `call` on a library function.
    const borrowed = lowerBorrowedArrayCall(L, expr);
    if (borrowed !== null) return borrowed;
    const bc = lowerBuiltinBoxCall(L, expr);
    if (bc !== null) return bc;
  }
  if (ts.isIdentifier(expr)) {
    const box = lowerBuiltinBox(L, expr);
    if (box !== null) return box;
    const ref = lowerEs5Ref(L, expr);
    if (ref !== null) return ref;
  }
  // An ambient global read (or called) off the global object.
  if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr) || ts.isCallExpression(expr)) {
    const amb = lowerAmbientGlobalUse(L, expr);
    if (amb !== null) return amb;
  }
  if (ts.isClassExpression(expr) && isDynClassDecl(L, expr)) return lowerDynClass(L, expr);
  if (ts.isPropertyAccessExpression(expr)) {
    const op = lowerObjectPrototypeRead(L, expr);
    if (op !== null) return op;
  }
  const pp = lowerPrimProtoRead(L, expr);
  if (pp !== null) return pp;
  // `x.constructor.name` over a typed program-class instance: the run-time
  // class's name (class-views.ts).
  if (
    ts.isPropertyAccessExpression(expr) && !expr.questionDotToken && expr.name.text === "name" &&
    ts.isPropertyAccessExpression(expr.expression) && !expr.expression.questionDotToken && expr.expression.name.text === "constructor"
  ) {
    const cn = lowerConstructorName(L, expr.expression.expression, loc);
    if (cn !== null) return cn;
  }
  // GH #864: every write of `process.env.X`, in value position.
  const envWrite = lowerProcessEnvWriteValue(L, expr);
  if (envWrite !== null) return envWrite;
  if (ts.isDeleteExpression(expr)) {
    const del = lowerObjModelDelete(L, expr);
    if (del !== null) return del;
  }
  if (ts.isNewExpression(expr)) {
    const nw = lowerObjModelNew(L, expr);
    if (nw !== null) return nw;
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) {
    refuseDeclaredDynamicClassInstanceof(L, expr);
    const io = lowerObjModelInstanceof(L, expr);
    if (io !== null) return io;
  }
  return undefined;
}
