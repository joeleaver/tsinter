/* `typeof x` (lowerExprInner, exprs/expr-inner.ts, dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  IrExpr,
  IrStmt,
  STRING,
  SrcLoc,
} from "../../../ir/nodes.js";
import { isNodeEsmFile } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { isTimerHandleTyped } from "../builtins/timers-console.js";
import { lowerAmbientGlobalTypeof } from "../ambient-globals.js";
import { droppableStatic, bindOnce } from "./operands.js";
import { probeLower } from "./probes.js";
import { typeofAnswer } from "./typeof.js";
import { mayHoldSlotUndef, isUndefExpr } from "./undef-values.js";
import { inPlaceOf, testsAhead } from "./carried-tests.js";
import { besideNull } from "./null-stores.js";
import { onlyEvaluated } from "./null-places.js";

/** `typeof x`. Undefined for any other expression. */
export function lowerTypeofExpr(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrExpr | undefined {
  if (ts.isTypeOfExpression(expr)) {
    const ambTypeof = lowerAmbientGlobalTypeof(L, expr);
    if (ambTypeof !== null) return ambTypeof;
    // `typeof queueMicrotask` / `typeof DOMException` on a STDLIB global
    // whose declared type is callable or constructable: folds to
    // "function" BEFORE the operand lowers — the identity-token story
    // (JS files) deliberately represents these values as strings, and
    // the TS-file fence would name a value the program never needs; an
    // identifier read has no side effects to preserve. Node's answer for
    // every function and constructor global is "function" (the harness's
    // `typeof queueMicrotask === 'function'` probes). Shadowing locals
    // have non-stdlib symbols and keep the ordinary path.
    if (ts.isIdentifier(expr.expression)) {
      // The CommonJS module globals in a file Node loads as an ES
      // module (.mjs, ESM syntax, or a package.json "type": "module"
      // scope — board #281): never defined there, and `typeof` of an
      // unbound name is "undefined" (no ReferenceError).
      const name = expr.expression.text;
      if (
        (name === "require" || name === "__filename" || name === "__dirname") &&
        L.isStdlibGlobal(expr.expression, name) &&
        isNodeEsmFile(expr.getSourceFile())
      ) {
        return { kind: "strLit", value: "undefined", type: STRING, loc };
      }
      const sym = L.checker.getSymbolAtLocation(expr.expression);
      if (L.isStdlibSymbol(sym)) {
        const t = L.typeOf(expr.expression);
        if (
          L.checker.getCallSignatures(t).length > 0 ||
          L.checker.getConstructSignatures(t).length > 0
        ) {
          return { kind: "strLit", value: "function", type: STRING, loc };
        }
      }
    }
    // `typeof Math` / `typeof process` / `typeof globalThis.console`
    // (any spelling of a stdlib global, aliases included) whose declared
    // type is a non-callable OBJECT type: "object", before the operand
    // lowers — a JavaScript source's operand would otherwise be the
    // identity token's string carrier and answer "string" (GH #74).
    {
      let target: ts.Expression = expr.expression;
      while (ts.isParenthesizedExpression(target)) target = target.expression;
      if (stdlibGlobalNameOf(L, target) !== null) {
        const t = L.typeOf(target);
        if (L.checker.getCallSignatures(t).length > 0 || L.checker.getConstructSignatures(t).length > 0) {
          return { kind: "strLit", value: "function", type: STRING, loc };
        }
        if ((t.flags & ts.TypeFlags.Object) !== 0) {
          return { kind: "strLit", value: "object", type: STRING, loc };
        }
      }
      // `typeof process.cwd`: a stdlib global's own non-optional METHOD
      // member is a function in Node; the member itself has no value
      // form here (its calls lower at call sites only).
      if (
        ts.isPropertyAccessExpression(target) &&
        !target.questionDotToken &&
        stdlibGlobalNameOf(L, target.expression) !== null &&
        L.isStdlibMember(target) &&
        L.checker.getCallSignatures(L.typeOf(target)).length > 0
      ) {
        return { kind: "strLit", value: "function", type: STRING, loc };
      }
      // `typeof process.getuid` / `getgid`: @types/node types them
      // optional (`getuid?: () => number`, absent on Windows), but on
      // every POSIX host the builds target they are methods: "function".
      if (
        ts.isPropertyAccessExpression(target) &&
        !target.questionDotToken &&
        (target.name.text === "getuid" || target.name.text === "getgid") &&
        stdlibGlobalNameOf(L, target.expression) === "process" &&
        L.isStdlibMember(target)
      ) {
        return { kind: "strLit", value: "function", type: STRING, loc };
      }
    }
    // A Timeout/Immediate handle is an OBJECT in Node (`typeof timer ===
    // "object"` is the defensive unref probe); the numeric timer id is
    // only scriptc's representation of it, so the f64 fold below would
    // answer "number". The operand still evaluates.
    // Only where the value IS the numeric handle (a traced call typed
    // Immediate may lower to something else: S092's undefined answer).
    if (
      (isTimerHandleTyped(L, expr.expression, "Timeout") || isTimerHandleTyped(L, expr.expression, "Immediate")) &&
      probeLower(L, expr.expression)?.type.kind === "f64"
    ) {
      const handle = L.lowerExpr(expr.expression);
      const obj: IrExpr = { kind: "strLit", value: "object", type: STRING, loc };
      if (mayHoldSlotUndef(handle)) {
        return bindOnce(L, handle, loc, (read) => ({
          kind: "ternary",
          cond: isUndefExpr(read, false, loc),
          then: { kind: "strLit", value: "undefined", type: STRING, loc },
          else_: obj,
          type: STRING,
          loc,
        }));
      }
      return droppableStatic(handle) ? inPlaceOf(handle, obj) : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: handle, loc }], result: obj, type: STRING, loc };
    }
    // Island values ask the engine; static primitives constant-fold to
    // the JS answer (the operand still evaluates — JS evaluates typeof
    // operands too — but primitives here are side-effect-free varRefs/
    // literals after lowering, so folding away the value is safe only
    // when the operand is trivial; otherwise keep it simple and reject).
    const value = L.lowerExpr(expr.expression);
    if (!onlyEvaluated(L, expr)) return typeofValue(L, expr, value, loc);
    return besideNull(value, (operand) => typeofValue(L, expr, operand, loc), { kind: "strLit", value: "object", type: STRING, loc });
  }
  return undefined;
}

/** `typeof` the lowered `value`, the operand of `expr`. */
function typeofValue(L: Lowerer, expr: ts.Expression, value: IrExpr, loc: SrcLoc): IrExpr {
  let operand = value;
  if (operand.type.kind === "jsval") {
    return { kind: "jsOp", op: "typeof", args: [operand], type: STRING, loc };
  }
  // (GH #245 review) a read that lowered to the bare undefined / null
  // unit (an absent member of a JavaScript literal: `typeof o.stack`)
  // has no side effect: its typeof folds (it was an internal compiler
  // error).
  {
    // (through the pass-through wrappers a slot coercion may add, and a
    // sequence whose statements run first — Unit U's undefined-receiver
    // guard: `typeof o.missing`)
    const stmts: IrStmt[] = [];
    let u0: IrExpr = operand;
    for (;;) {
      if (u0.kind === "upcast" || u0.kind === "downcast" || u0.kind === "unionWrap") u0 = (u0 as unknown as { value: IrExpr }).value;
      else if (u0.kind === "seqExpr") {
        stmts.push(...(u0 as IrExpr & { kind: "seqExpr" }).stmts);
        u0 = (u0 as IrExpr & { kind: "seqExpr" }).result;
      } else break;
    }
    if (u0.kind === "unitLit") {
      const lit: IrExpr = { kind: "strLit", value: u0.unit === "null" ? "object" : "undefined", type: STRING, loc };
      return stmts.length === 0 ? inPlaceOf(operand, lit) : { kind: "seqExpr", stmts: [...testsAhead(operand), ...stmts], result: inPlaceOf(u0, lit), type: STRING, loc };
    }
  }
  // A checker-narrowed dyn read arrives as a VALIDATED extraction
  // (maybeNarrow's dynCheck bridge). typeof needs no extraction — the
  // dyn kind table answers the question directly, and answers it even
  // where the flow type lied (the extraction would throw instead) —
  // so unwrap back to the dyn value and take the dyn.typeof path.
  if (operand.kind === "dynCheck" && operand.value.type.kind === "dyn") {
    operand = operand.value;
  }
  const FOLD: Partial<Record<string, string>> = {
    f64: "number", string: "string", bool: "boolean", func: "function",
    array: "object", object: "object", record: "object",
    symbol: "symbol", bigint: "bigint",
    map: "object", set: "object", promise: "object", bytes: "object",
    regexp: "object", generator: "object", classval: "function",
    undefinedT: "undefined", nullT: "object",
  };
  // GH #142: a function-with-properties hybrid (`(() => T) & { a }`,
  // types.ts's chalk shape) is a record carrying its callable in the
  // reserved `%call` slot — but the JS value is the function.
  const folded = L.hybridCallUnwrap(operand) !== operand ? "function" : FOLD[operand.type.kind];
  if (folded && mayHoldSlotUndef(operand)) {
    // Unit U (SEMANTICS.md S119): a plain-typed value may still hold
    // undefined on the WasmGC lanes — ask it at run time.
    return bindOnce(L, operand, loc, (read) => ({
      kind: "ternary",
      cond: isUndefExpr(read, false, loc),
      then: { kind: "strLit", value: "undefined", type: STRING, loc },
      else_: { kind: "strLit", value: folded, type: STRING, loc },
      type: STRING,
      loc,
    }));
  }
  if (folded && droppableStatic(operand)) {
    return inPlaceOf(operand, { kind: "strLit", value: folded, type: STRING, loc });
  }
  // An operand with effects (a host read such as a stat field or a
  // FileHandle's fd): it evaluates once, as JS evaluates typeof's
  // operand, and the answer is its type's.
  if (folded) {
    const lit: IrExpr = { kind: "strLit", value: folded, type: STRING, loc };
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: operand, loc }], result: lit, type: STRING, loc };
  }
  // A union operand: every arm's typeof answer is static, so the value
  // form is a ternary chain over runtime TAG tests (arms grouped by
  // answer; the last group needs no test). The operand rides several
  // tests: an effectful one is read once, into a hidden local. Arms that
  // all agree need no test at all.
  if (operand.type.kind === "union") {
    const { unionId } = operand.type;
    const def = L.unions.get(unionId);
    const answers = def?.arms.map((a) => typeofAnswer(L, a));
    if (def && answers && answers.every((s): s is string => s !== null)) {
      const groups = new Map<string, number[]>();
      answers.forEach((s, i) => groups.set(s, [...(groups.get(s) ?? []), i]));
      const ordered = [...groups.entries()];
      return bindOnce(L, operand, loc, (read) => {
        const isTag = (tag: number): IrExpr => ({ kind: "unionIsTag", unionId, tag, negated: false, value: read, type: BOOL, loc });
        let result: IrExpr = { kind: "strLit", value: ordered[ordered.length - 1]![0], type: STRING, loc };
        for (const [answer, tags] of ordered.slice(0, -1).reverse()) {
          const test = tags.map(isTag).reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
          result = { kind: "ternary", cond: test, then: { kind: "strLit", value: answer, type: STRING, loc }, else_: result, type: STRING, loc };
        }
        // Unit U (SEMANTICS.md S119): a union with no undefined arm
        // still holds undefined on the WasmGC lanes (its reserved tag,
        // which no arm test above matches).
        if (!def.arms.some((a) => a.kind === "undefinedT")) {
          result = { kind: "ternary", cond: isUndefExpr(read, false, loc), then: { kind: "strLit", value: "undefined", type: STRING, loc }, else_: result, type: STRING, loc };
        }
        return result;
      });
    }
  }
  if (operand.type.kind === "dyn") {
    // Bare typeof on a dyn value: the runtime's kind→string table
    // (null answers "object", boxed closures "function" — JS-exact
    // for every dyn kind; "bigint"/"symbol" have no producers).
    return { kind: "libCall", fn: "dyn.typeof", args: [operand], type: STRING, loc };
  }
  L.unsupported("SC1090", expr, "typeof expressions on statically-typed values");
}
