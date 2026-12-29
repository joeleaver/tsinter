/* Per-function validation: validateFunction, its context and its closures
 * (checkExpr and checkStmt route most of their cases to the segments in
 * expr-*.ts and stmt-*.ts). */
import {
  type IrClassDef,
  type IrExpr,
  type IrFunction,
  type IrGlobal,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type IrUnionDef,
  type SrcLoc,
  BOOL,
  isUnitType,
  RUNTIME_EMITTER_CLASS,
  typeEquals,
  typeKey,
  VOID,
} from "../nodes.js";
import type { CheckCx } from "./context.js";
import { checkAsyncJsExprs } from "./expr-async-js.js";
import { checkCallClassExprs } from "./expr-calls-classes.js";
import { checkChainStringExprs } from "./expr-chains-strings.js";
import { checkCollectionExprs } from "./expr-collections.js";
import { checkLibCallExpr } from "./expr-libcall.js";
import { checkOperatorExprs } from "./expr-operators.js";
import { checkRecordDynUnionExprs } from "./expr-records-dyn-unions.js";
import { alwaysReturns } from "./helpers.js";
import type { IrValidationError } from "./module.js";
import { voidChecksOk } from "./module.js";
import { checkStoreStmts } from "./stmt-stores.js";

/** What a closed slot's function type may be the type of. */
const GIVES_SOLE: ReadonlySet<IrExpr["kind"]> = new Set(["closure", "recordGet", "varRef", "call", "callValue"]);

export function validateFunction(
  fn: IrFunction,
  functions: Map<string, IrFunction>,
  classes: Map<string, IrClassDef>,
  records: Map<string, IrRecordShape>,
  unions: Map<string, IrUnionDef>,
  globals: Map<string, IrGlobal>,
  errors: IrValidationError[],
  undefSlots = false,
): void {
  const locals = new Map(fn.locals.map((l) => [l.id, l]));
  const err = (message: string, loc: SrcLoc) =>
    errors.push({ message: `in ${fn.name}: ${message}`, loc });

  const asyncCaches = [
    ["asyncCacheGlobal", fn.asyncCacheGlobal],
    ["asyncCycleCacheGlobal", fn.asyncCycleCacheGlobal],
  ] as const;
  for (const [field, cacheId] of asyncCaches) {
    if (cacheId === undefined) continue;
    if (fn.async !== true) {
      err(`an ${field} is only valid on an async function`, fn.loc);
    }
    if (fn.params.length !== 0 || (fn.captures?.length ?? 0) !== 0) {
      err("a cached async function must have no parameters or captures", fn.loc);
    }
    const cache = globals.get(cacheId);
    if (cache === undefined) {
      err(`async cache names undeclared global "${cacheId}"`, fn.loc);
    } else {
      const expected: IrType = { kind: "promise", inner: fn.returnType };
      if (!typeEquals(cache.type, expected)) {
        err(
          `async cache global "${cacheId}" has type ${typeKey(cache.type)}, expected ${typeKey(expected)}`,
          fn.loc,
        );
      }
      if (!cache.mutable) {
        err(`async cache global "${cacheId}" is immutable`, fn.loc);
      }
    }
  }
  if (fn.asyncCycleCacheGlobal !== undefined && fn.asyncCacheGlobal === undefined) {
    err("an asyncCycleCacheGlobal requires a module asyncCacheGlobal", fn.loc);
  }

  // The class graph's two questions (upcast/downcast/instanceOf/virtualCall
  // legality): strict-descendant tests over the base links, and hierarchy
  // membership (a class that extends or is extended).
  const isStrictSubclass = (sub: string, sup: string): boolean => {
    for (
      let c = classes.get(sub);
      c?.base !== undefined;
      c = classes.get(c.base)
    ) {
      if (c.base === sup) return true;
    }
    return false;
  };
  const hierarchy = new Set<string>();
  for (const c of classes.values()) {
    if (c.base !== undefined) {
      hierarchy.add(c.name);
      hierarchy.add(c.base);
    }
    // The runtime emitter class is ALWAYS a hierarchy member: ScrEmitter
    // carries its vtable word even with no subclass in the program.
    if (c.name === RUNTIME_EMITTER_CLASS) hierarchy.add(c.name);
  }

  // Unit kinds live only inside unions: a bare-unit local, param, or
  // return type is frontend breakage (mapType never produces them).
  for (const l of fn.locals) {
    if (isUnitType(l.type)) err(`local "${l.name}" has bare unit type ${l.type.kind}`, fn.loc);
  }
  if (isUnitType(fn.returnType)) {
    err(`return type is bare unit type ${fn.returnType.kind}`, fn.loc);
  }
  // Caught (catch-binding) values are local-only by construction: they can
  // never be parameters, returns, or captures (the frontend fences every
  // escape; a caught anywhere else is frontend breakage).
  if (fn.returnType.kind === "caught") err("return type is caught", fn.loc);
  for (const p of fn.params) {
    if (!locals.has(p.localId)) {
      err(`param "${p.name}" has no local entry "${p.localId}"`, fn.loc);
    }
    if (p.type.kind === "caught") err(`param "${p.name}" is caught-typed`, fn.loc);
  }
  for (const c of fn.captures ?? []) {
    const local = locals.get(c.localId);
    if (!local) err(`capture "${c.name}" has no local entry "${c.localId}"`, fn.loc);
    else if (!local.boxed) err(`capture local "${c.localId}" is not boxed`, fn.loc);
    if (c.type.kind === "caught") err(`capture "${c.name}" is caught-typed`, fn.loc);
  }

  const expectType = (expr: IrExpr, want: IrType, what: string) => {
    if (!typeEquals(expr.type, want)) {
      // Same-kind mismatches (func vs func, record vs record) would be
      // unreadable as bare kinds — the structural keys show WHERE the two
      // types diverge.
      const detail =
        want.kind === expr.type.kind ? ` (expected ${typeKey(want)}, got ${typeKey(expr.type)})` : "";
      err(`${what}: expected ${want.kind}, got ${expr.type.kind}${detail}`, expr.loc);
    }
  };

  /** Union arms a truthiness helper can answer: units (false), scalars and
   * strings (per-value), ref kinds (always true), jsval (the engine
   * answers). dyn/caught arms have no ToBoolean — the frontend fences them
   * before emitting toBool/logical over the union. */
  const checkTruthyUnion = (unionId: string, loc: SrcLoc) => {
    const def = unions.get(unionId);
    if (!def) {
      err(`truthiness of unknown union ${unionId}`, loc);
      return;
    }
    for (const arm of def.arms) {
      if (arm.kind === "dyn" || arm.kind === "caught" || arm.kind === "void") {
        err(`truthiness of union with ${arm.kind} arm`, loc);
      }
    }
  };

  // Optional chains open a binding scope: chainRecv is valid only inside
  // the body of the optChain whose id it names.
  const activeChains = new Map<string, IrType>();

  // Everything the check segments read of this function's bindings (CheckCx).
  const cx: CheckCx = {
    fn,
    functions,
    classes,
    records,
    unions,
    globals,
    undefSlots,
    locals,
    err,
    isStrictSubclass,
    hierarchy,
    expectType,
    checkTruthyUnion,
    activeChains,
    checkExpr,
    checkStmt,
  };

  /** The `return` value being checked: the one place an asyncDelegate may stand. */
  let returned: IrExpr | null = null;

  function checkExpr(e: IrExpr): void {
    if (e.kind === "asyncDelegate" && (e !== returned || fn.async !== true)) err("asyncDelegate must be the whole value of an async function's return", e.loc);
    // A closed slot's function (SEMANTICS.md S173) comes from its own closure,
    // a field that has the slot, a local that holds a copy of one, or a call
    // of a function with that result (the getter of an overloaded member),
    // whose own `return` is held to the same: no conversion or check makes one.
    if (e.type.kind === "func" && e.type.sole !== undefined && !GIVES_SOLE.has(e.kind)) {
      err(`${e.kind} gives a closed slot's function type`, e.loc);
    }
    switch (e.kind) {
      case "numLit":
      case "strLit":
      case "boolLit":
      case "unitLit":
      case "slotUndef":
      case "arrHasUndef":
      case "isUndef":
      case "varRef":
      case "bin":
      case "unary":
      case "incDec":
      case "fieldIncDec":
      case "assignExpr":
      case "seqExpr":
      case "dynDestrCheck":
      case "dynIterN":
      case "present":
      case "toBool":
      case "logical":
      case "unionEq":
      case "strConcat":
      case "strEq":
      case "strCmp":
      case "ternary":
        checkOperatorExprs(cx, e);
        return;
      case "optChain":
      case "chainRecv":
      case "nullish":
      case "orDefault":
      case "toString":
      case "strIntrinsic":
      case "regexLit":
      case "tplStringsDyn":
      case "templateStrings":
      case "regexIntrinsic":
      case "arrayLit":
      case "arrayNewLen":
      case "arrayGet":
        checkChainStringExprs(cx, e);
        return;
      case "bytesNew":
      case "bytesIntrinsic":
      case "arrIntrinsic":
      case "mapNew":
      case "mapIntrinsic":
      case "setNew":
      case "setIntrinsic":
        checkCollectionExprs(cx, e);
        return;
      case "call":
      case "hostCall":
      case "closure":
      case "closureCapture":
      case "callValue":
      case "selfRef":
      case "new":
      case "fieldGet":
      case "promiseVoidWiden":
      case "arityWiden":
      case "upcast":
      case "downcast":
      case "classRef":
      case "newValue":
      case "instanceOfValue":
      case "instanceOf":
      case "virtualCall":
        checkCallClassExprs(cx, e);
        return;
      case "tupleOpen":
      case "tupleLength":
      case "lengthHeld":
      case "tupleCheck":
      case "recordLit":
      case "recordGet":
      case "recordKeyGet":
      case "recordOrder":
      case "typedIntegrity":
      case "typedLevel":
      case "arrExtras":
      case "typedDefined":
      case "recordProto":
      case "copyOrigin":
      case "recordOvfKeys":
      case "dynFrom":
      case "dynFromJsval":
      case "dynCall":
      case "dynInvoke":
      case "dynObjLit":
      case "dynArrLit":
      case "unionWrap":
      case "dynTest":
      case "dynKeyGet":
      case "dynHasKey":
      case "dynScalarEq":
      case "caughtTest":
      case "caughtCheck":
      case "caughtToDyn":
      case "caughtNarrow":
      case "unionNarrow":
      case "unionDisc":
      case "unionKeyGet":
      case "unionIsTag":
      case "intrinsic":
        checkRecordDynUnionExprs(cx, e);
        return;
      case "libCall":
        checkLibCallExpr(cx, e);
        return;
      case "jsonStringify":
      case "dynCheck":
      case "awaitExpr":
      case "yieldExpr":
      case "genResume":
      case "awaitUnionExpr":
      case "newPromise":
      case "asyncDelegate":
      case "voidResolve":
      case "promiseWithResolvers":
      case "jsMarshal":
      case "jsOp":
      case "jsExit":
      case "jsView":
      case "jsFits":
      case "jsUnview":
      case "jsViewOfClass":
      case "jsHoldsPromise":
      case "jsBridgePromise":
        checkAsyncJsExprs(cx, e);
        return;
      default: {
        const _exhaustive: never = e;
        void _exhaustive;
      }
    }
  }

  // `continue` needs an enclosing loop; `break` an enclosing loop OR switch.
  let loopDepth = 0;
  let breakableDepth = 0;
  // Labeled jump targets, innermost last: every loop/switch/labeled-block
  // enters with its labels (possibly none) so `break lbl`/`continue lbl`
  // can resolve to an enclosing entry — and so the finally backstop can
  // compare the TARGET's position, not just the innermost depth.
  const labelTargets: { kind: "loop" | "switch" | "block"; labels: string[] }[] = [];
  // Active try-with-finally regions: break/continue may not cross one, and
  // NO jump may leave a finally BODY (the frontend fences both; this is the
  // backstop). `return` crossing a region is modeled now (the backend's
  // pending-return path), so returns are legal in tryBody/catchBody but
  // still rejected inside finallyBody (they would replace a pending
  // completion). Each entry records the loop/switch depths (and the label
  // stack length) at region entry: a break whose target is at or below
  // them would cross the finally.
  const finallyRegions: { loopDepth: number; breakableDepth: number; labelLen: number }[] = [];
  let finallyBlockDepth = 0;

  function checkStmts(stmts: IrStmt[]): void {
    for (const s of stmts) checkStmt(s);
  }

  function checkLoopBody(stmts: IrStmt[], labels: string[] | undefined): void {
    loopDepth++;
    breakableDepth++;
    labelTargets.push({ kind: "loop", labels: labels ?? [] });
    checkStmts(stmts);
    labelTargets.pop();
    breakableDepth--;
    loopDepth--;
  }

  /** The innermost enclosing target carrying `label`, or null — plus its
   * index for the finally-region crossing check. */
  function labelTargetOf(label: string): { entry: (typeof labelTargets)[number]; index: number } | null {
    for (let i = labelTargets.length - 1; i >= 0; i--) {
      if (labelTargets[i]!.labels.includes(label)) return { entry: labelTargets[i]!, index: i };
    }
    return null;
  }

  function checkStmt(s: IrStmt): void {
    switch (s.kind) {
      case "varDecl": {
        const local = locals.get(s.localId);
        if (!local) err(`varDecl of undeclared local "${s.localId}"`, s.loc);
        // Catch bindings are introduced by tryCatch alone.
        if (local?.type.kind === "caught") err(`varDecl of caught-typed local "${s.localId}"`, s.loc);
        if (s.init === null) {
          // Declared, uninitialized (IrStmt varDecl says what a read before
          // the first assign answers); an immutable one is nonsense —
          // EXCEPT a TDZ const (forward-captured): its box is allocated
          // empty at scope entry and the source declaration assigns once.
          if (local && !local.mutable && !local.tdz) {
            err(`varDecl "${local.name}" has no init but is immutable`, s.loc);
          }
          break;
        }
        checkExpr(s.init);
        if (local) expectType(s.init, local.type, `varDecl "${local.name}" init`);
        break;
      }
      case "assign": {
        const binding = locals.get(s.localId) ?? globals.get(s.localId);
        if (!binding) err(`assign to undeclared local/global "${s.localId}"`, s.loc);
        // Global initialization happens via assign inside %init functions,
        // so a const global legitimately receives exactly one assign there;
        // tsc rejects user reassignment of consts, and the lowerer only
        // emits the init-time one. Locals keep the strict check — except a
        // TDZ const, whose source declaration IS an assign into the
        // scope-entry box (tsc rejects user reassignment there too).
        else if (!binding.mutable && locals.has(s.localId) && !("tdz" in binding && binding.tdz)) {
          err(`assign to immutable local "${binding.name}"`, s.loc);
        }
        if (binding?.type.kind === "caught") {
          err(`assign to catch binding "${binding.name}" (frontend must reject)`, s.loc);
        }
        checkExpr(s.value);
        if (binding) expectType(s.value, binding.type, `assign "${binding.name}"`);
        break;
      }
      case "exprStmt":
        checkExpr(s.expr);
        if (s.checked === true && !(voidChecksOk && (s.expr.type.kind === "dyn" || s.expr.type.kind === "jsval"))) {
          err("a checked expression statement needs a dynamic value and a module that checks voids", s.loc);
        }
        break;
      case "if":
        checkExpr(s.cond);
        expectType(s.cond, BOOL, "if condition");
        checkStmts(s.then);
        if (s.else_) checkStmts(s.else_);
        break;
      case "while":
        checkExpr(s.cond);
        expectType(s.cond, BOOL, "while condition");
        checkLoopBody(s.body, s.labels);
        break;
      case "doWhile":
        checkExpr(s.cond);
        expectType(s.cond, BOOL, "do-while condition");
        checkLoopBody(s.body, s.labels);
        break;
      case "switch": {
        checkExpr(s.disc);
        const dk = s.disc.type.kind;
        if (dk !== "f64" && dk !== "string" && dk !== "bool") {
          err(`switch discriminant must be f64|string|bool, got ${dk}`, s.loc);
        }
        let defaults = 0;
        for (const c of s.cases) {
          if (c.test === null) {
            defaults++;
          } else {
            checkExpr(c.test);
            expectType(c.test, s.disc.type, "switch case test");
          }
          // Case bodies: `break` binds here, `continue` does not.
          breakableDepth++;
          labelTargets.push({ kind: "switch", labels: s.labels ?? [] });
          checkStmts(c.body);
          labelTargets.pop();
          breakableDepth--;
        }
        if (defaults > 1) err(`switch has ${defaults} default clauses`, s.loc);
        break;
      }
      case "for":
        if (s.init) checkStmt(s.init);
        if (s.cond) {
          checkExpr(s.cond);
          expectType(s.cond, BOOL, "for condition");
        }
        if (s.update) checkStmt(s.update);
        checkLoopBody(s.body, s.labels);
        break;
      case "arraySet":
      case "bytesSet":
      case "fieldSet":
      case "recordSet":
      case "recordOrderSet":
      case "recordKeyDelete":
      case "recordKeySet":
        checkStoreStmts(cx, s);
        return;
      case "forOf": {
        const local = locals.get(s.localId);
        if (!local) err(`forOf with undeclared local "${s.localId}"`, s.loc);
        checkExpr(s.iterable);
        if (s.iterable.type.kind !== "array") {
          err(`forOf over non-array ${s.iterable.type.kind}`, s.loc);
        } else if (local && !typeEquals(local.type, s.iterable.type.elem)) {
          err(
            `forOf local "${local.name}" type ${local.type.kind} != element ${s.iterable.type.elem.kind}`,
            s.loc,
          );
        }
        checkLoopBody(s.body, s.labels);
        break;
      }
      case "block":
        if (s.labels !== undefined) {
          // A labeled block is a break-only jump target.
          labelTargets.push({ kind: "block", labels: s.labels });
          checkStmts(s.body);
          labelTargets.pop();
        } else {
          checkStmts(s.body);
        }
        break;
      case "throw":
        checkExpr(s.value);
        // dyn throws are allowed: the dyn node rides the REF cell arm by
        // reference (the JS-lane `throw err` of a dyn argument).
        if (s.value.type.kind === "void" || s.value.type.kind === "caught") {
          err(`throw of a ${s.value.type.kind} value`, s.loc);
        }
        break;
      case "runtimeFence":
        // The deferred JS compile fence: carries only its message/code.
        if (s.message.length === 0) err(`runtimeFence with an empty message`, s.loc);
        if (s.line !== undefined) {
          checkExpr(s.line);
          if (s.line.type.kind !== "f64") err(`runtimeFence whose line is a ${s.line.type.kind}, not a number`, s.loc);
        }
        if (s.parts !== undefined) {
          const held = s.parts.filter((p) => typeof p !== "string");
          for (const p of held) {
            checkExpr(p.held);
            if (p.held.type.kind !== "string") err(`runtimeFence whose held piece is a ${p.held.type.kind}, not a string`, s.loc);
          }
          const text = s.parts.map((p) => (typeof p === "string" ? p : p.text)).join("");
          if (s.line === undefined || held.length > 1 || text !== s.message) {
            err(`runtimeFence whose parts are not its message's pieces (with at most one held), or that has no line`, s.loc);
          }
        }
        break;
      case "rethrow": {
        // `throw e` of a catch binding: re-raises the saved snapshot.
        const local = locals.get(s.localId);
        if (!local) err(`rethrow of undeclared local "${s.localId}"`, s.loc);
        else if (local.type.kind !== "caught") {
          err(`rethrow of non-caught local "${s.localId}" (${local.type.kind})`, s.loc);
        }
        break;
      }
      case "tryCatch": {
        if (s.catchBody === null && s.finallyBody === null) {
          err(`tryCatch with neither catch nor finally`, s.loc);
        }
        if (s.catchLocalId !== null) {
          const cl = locals.get(s.catchLocalId);
          if (!cl) err(`tryCatch catch binding "${s.catchLocalId}" has no local entry`, s.loc);
          else if (cl.type.kind !== "caught") {
            err(`tryCatch catch binding "${s.catchLocalId}" is ${cl.type.kind}, not caught`, s.loc);
          }
          if (s.catchBody === null) {
            err(`tryCatch catch binding without a catch body`, s.loc);
          }
        }
        const guarded = s.finallyBody !== null;
        if (guarded) finallyRegions.push({ loopDepth, breakableDepth, labelLen: labelTargets.length });
        checkStmts(s.tryBody);
        if (s.catchBody) checkStmts(s.catchBody);
        if (s.finallyBody) {
          finallyBlockDepth++;
          checkStmts(s.finallyBody);
          finallyBlockDepth--;
        }
        if (guarded) finallyRegions.pop();
        break;
      }
      case "break": {
        const region = finallyRegions[finallyRegions.length - 1];
        if (s.label !== undefined) {
          const target = labelTargetOf(s.label);
          if (!target) err(`break to unknown label "${s.label}"`, s.loc);
          else if (region && target.index < region.labelLen) {
            err(`labeled break crossing a finally block (frontend must reject)`, s.loc);
          }
          break;
        }
        if (breakableDepth === 0) err(`break outside a loop or switch`, s.loc);
        if (region && breakableDepth <= region.breakableDepth) {
          err(`break crossing a finally block (frontend must reject)`, s.loc);
        }
        break;
      }
      case "continue": {
        const region = finallyRegions[finallyRegions.length - 1];
        if (s.label !== undefined) {
          const target = labelTargetOf(s.label);
          if (!target) err(`continue to unknown label "${s.label}"`, s.loc);
          else if (target.entry.kind !== "loop") {
            err(`continue to non-loop label "${s.label}"`, s.loc);
          } else if (region && target.index < region.labelLen) {
            err(`labeled continue crossing a finally block (frontend must reject)`, s.loc);
          }
          break;
        }
        if (loopDepth === 0) err(`continue outside a loop`, s.loc);
        if (region && loopDepth <= region.loopDepth) {
          err(`continue crossing a finally block (frontend must reject)`, s.loc);
        }
        break;
      }
      case "return":
        // Crossing OUT of a try/catch body guarded by a finally is modeled
        // (the backend's pending-return path); a return inside the finally
        // BODY itself is not (it would replace a pending completion).
        if (finallyBlockDepth > 0) {
          err(`return inside a finally body (frontend must reject)`, s.loc);
        }
        if (s.value) {
          returned = s.value;
          checkExpr(s.value);
          expectType(s.value, fn.returnType, "return value");
        } else if (!typeEquals(fn.returnType, VOID)) {
          err(`bare return in non-void function`, s.loc);
        }
        break;
      default: {
        const _exhaustive: never = s;
        void _exhaustive;
      }
    }
  }

  checkStmts(fn.body);

  if (!typeEquals(fn.returnType, VOID) && !alwaysReturns(fn.body, unions)) {
    err(`non-void function may complete without returning`, fn.loc);
  }
}
