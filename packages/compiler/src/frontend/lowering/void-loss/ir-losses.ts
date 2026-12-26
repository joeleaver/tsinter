/* The void check's reading of the finished module: the values other than
 * undefined that the lowering itself drops, whatever the source said. A
 * function of the compiler's own around one that returns something (L2), a
 * promise retyped to one of nothing (L7), a returned value no type explains
 * (G8), and a function whose void parameter the type mapping removed, put
 * where an argument reaches it: a promise's `resolve` (G4, resolvers.ts), one
 * of the program's functions or a thenable's reaction (G5, reactions.ts). */
import { type IrExpr, type IrFunction, type IrModule, type IrStmt, type IrType, typeKey } from "../../../ir/nodes.js";
import { eachNode } from "../thenables/settle-points.js";
import { adaptedTypes, leavesOut, lostReactions } from "./reactions.js";
import { followedResolves, mayBeResolve, RESOLVE } from "./resolvers.js";
import { locKey, type SourceLosses, type VoidLoss } from "./source-losses.js";
import { Sources } from "./sources.js";

const isNothing = (t: IrType): boolean => t.kind === "void" || t.kind === "undefinedT";
const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";
const isVoidPromise = (t: IrType): boolean => t.kind === "promise" && isNothing(t.inner);

/** The functions that show a typed value to dynamic code, and take one back.
 * Each has the place of the code that first needed it, which can be all of a
 * function of the program. */
const VIEW_HELPER = /^%(?:view|viewret|jsin(?:\.[a-z]+)*)\.\d+(?:\.|$)/;

const AS_RESOLVE = "an argument would be lost: this may be the 'resolve' of a promise of nothing, called with a value";

/** The module's losses, and what to check when the program runs: the dropped
 * dynamic values (`checks`), and the functions called without an argument
 * that JavaScript passes them (`given`). */
export function irLosses(mod: IrModule, source: Pick<SourceLosses, "excused" | "declared">): { losses: VoidLoss[]; checks: (IrStmt & { kind: "exprStmt" })[]; given: (IrExpr & { kind: "callValue" })[] } {
  const losses: VoidLoss[] = [];
  const checks: (IrStmt & { kind: "exprStmt" })[] = [];
  const given: (IrExpr & { kind: "callValue" })[] = [];
  const functions = new Map(mod.functions.map((f) => [f.name, f]));
  const records = new Map((mod.records ?? []).map((r) => [r.id, r]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u]));
  const classes = new Map((mod.classes ?? []).map((c) => [c.name, c]));
  const declaredBy = (f: IrFunction): number | undefined => (f.synthesized === true || VIEW_HELPER.test(f.name) ? undefined : source.declared.get(locKey(f.loc)));
  const isOwn = (f: IrFunction): boolean => declaredBy(f) !== undefined;

  /** Whether `at` answers yes for `t` or a type a value of it holds. */
  const holds = (t: IrType, at: (t: IrType) => boolean, seen = new Set<string>()): boolean => {
    if (at(t)) return true;
    const key = typeKey(t);
    if (seen.has(key)) return false;
    seen.add(key);
    const inner: (IrType | undefined)[] = [];
    if (t.kind === "record") inner.push(...(records.get(t.shapeId)?.fields ?? []).map((f) => f.type), records.get(t.shapeId)?.indexValue);
    else if (t.kind === "union") inner.push(...(unions.get(t.unionId)?.arms ?? []));
    else if (t.kind === "object") inner.push(...(classes.get(t.className)?.fields ?? []).map((f) => f.type));
    else if (t.kind === "array" || t.kind === "set") inner.push(t.elem);
    else if (t.kind === "map") inner.push(t.key, t.value);
    else if (t.kind === "promise") inner.push(t.inner);
    else if (t.kind === "func") inner.push(t.ret);
    return inner.some((i) => i !== undefined && holds(i, at, seen));
  };

  /** A function of the program that declares more parameters than it kept:
   * the others are void. */
  const lostParameter = (name: string): boolean => {
    const f = functions.get(name);
    const params = f === undefined ? undefined : declaredBy(f);
    return f !== undefined && params !== undefined && params > f.params.filter((p) => p.name !== "this").length;
  };

  // The types of the functions an argument can be lost in, and the closures
  // the bindings that are never written again hold.
  const takers = new Map<string, "G4" | "G5">();
  const held = new Map<string, IrExpr>();
  const promises: (IrExpr & { kind: "newPromise" })[] = [];
  const constant = new Set((mod.globals ?? []).filter((g) => !g.mutable).map((g) => g.id));
  for (const fn of mod.functions) {
    const locals = new Set(fn.locals.filter((l) => !l.mutable).map((l) => l.id));
    eachNode(fn.body, (n) => {
      const e = n as unknown as IrExpr | IrStmt;
      if (e.kind === "closure" && lostParameter(e.fnName)) takers.set(typeKey(e.type), "G5");
      if (e.kind === "newPromise" && isVoidPromise(e.type)) promises.push(e);
      if (e.kind === "promiseWithResolvers" && holds(e.type, isVoidPromise)) takers.set(RESOLVE, "G4");
      if (e.kind === "varDecl" && e.init !== null && locals.has(e.localId)) held.set(`${fn.name} ${e.localId}`, e.init);
      if (e.kind === "assign" && constant.has(e.localId)) held.set(e.localId, e.value);
    });
  }
  if (takers.get(RESOLVE) !== "G4" && !followedResolves(mod, promises)) takers.set(RESOLVE, "G4");
  const sources = new Sources(mod);
  for (const e of lostReactions(mod, sources)) losses.push({ rule: "G5", loc: e.loc, reason: "an argument would be lost: this may be the function a thenable's 'then' gets, called with a value" });
  const isResolve = mayBeResolve(promises, sources);
  // The types a `resolve` can have where it is called.
  const makes = promises.length > 0 || takers.get(RESOLVE) === "G4";
  const resolveTypes = makes ? adaptedTypes(functions, () => false, new Set([RESOLVE])) : new Set<string>();
  /** The rule by which `f`, given an argument its type does not have, may
   * lose it; undefined where it is known to lose nothing. */
  const loses = (f: IrExpr, fn: IrFunction): "G4" | "G5" | undefined => {
    const from = f.kind === "varRef" ? (held.get(f.localId) ?? held.get(`${fn.name} ${f.localId}`) ?? f) : f;
    // A listener's guard against undefined: the listener, or Node's throw.
    if (from.kind === "ternary") return loses(from.then, fn) ?? loses(from.else_, fn);
    if (from.kind === "libCall" && from.fn.startsWith("error.")) return undefined;
    if (from.kind === "closure") return lostParameter(from.fnName) ? "G5" : undefined;
    return takers.get(typeKey(f.type));
  };

  for (const fn of mod.functions) {
    const lose = (rule: VoidLoss["rule"], at: IrExpr | IrStmt, reason: string): void => void losses.push({ rule, loc: at.loc, reason });
    const own = isOwn(fn);
    const captured = new Set((fn.captures ?? []).map((c) => c.localId));

    const dropped = (s: IrStmt & { kind: "exprStmt" }): void => {
      const { expr } = s;
      if (isNothing(expr.type) || s.drops === "job") return;
      const wraps = !own && fn.returnType.kind === "void" && captured.size > 0 && (expr.kind === "dynCall" || (expr.kind === "callValue" && expr.callee.kind === "varRef" && captured.has(expr.callee.localId)));
      if (wraps) lose("L2", s, "a function that returns something is used where '=> void' is expected, and its result would be lost");
      else if (s.gives !== true || source.excused.has(locKey(fn.loc))) return;
      else if (isDynamic(expr.type)) checks.push(s);
      else lose("G8", s, "a value returned here would be lost: the function's type says it returns nothing");
    };
    /** `f` goes where it is called with an argument its type does not have. */
    const passed = (f: IrExpr): void => {
      const rule = f.type.kind === "func" ? loses(f, fn) : undefined;
      if (rule !== undefined) lose(rule, f, rule === "G4" ? AS_RESOLVE : "an argument would be lost: the parameter's type is void");
    };
    const intoDynamic = (e: IrExpr, value: IrExpr): void => {
      if (isDynamic(value.type)) return;
      if (value.type.kind === "func") passed(value);
      else {
        let rule: "G4" | "G5" | undefined;
        holds(value.type, (t) => t.kind === "func" && (rule ??= takers.get(typeKey(t))) !== undefined);
        if (rule !== undefined) lose(rule, e, "a function that would lose an argument goes into dynamic code");
      }
    };

    const visit = (e: IrExpr): void => {
      switch (e.kind) {
        case "promiseVoidWiden":
          if (!isVoidPromise(e.value.type)) lose("L7", e, "a promise of a value is used as a promise of nothing");
          return;
        case "jsBridgePromise":
          if (isVoidPromise(e.type)) lose("L7", e, "a dynamic promise is used as a promise of nothing");
          return;
        case "awaitExpr":
          if (isNothing(e.type) && !isVoidPromise(e.value.type)) lose("L7", e, "a promise of a value is awaited as one of nothing");
          return;
        case "dynCheck":
          if (holds(e.type, isVoidPromise)) lose("L7", e, "a dynamic value is used as a promise of nothing");
          return;
        case "arityWiden":
          return passed(e.value);
        case "callValue":
          if (resolveTypes.has(typeKey(e.callee.type)) && leavesOut(fn, e)) {
            const answer = isResolve(fn, e.callee);
            if (answer === "yes") lose("G4", e.callee, AS_RESOLVE);
            // (A thenable's helpers settle their own promises: reactions.ts.)
            else if (answer === "unknown" && fn.synthesized !== true) given.push(e);
          }
          return;
        case "dynFrom":
        case "jsMarshal":
        case "jsView":
        case "jsViewOfClass":
          return intoDynamic(e, e.value);
        // The runtime calls a timer's callback with nothing; any other
        // library function may pass it something.
        case "libCall":
          if (!e.fn.startsWith("timers.")) e.args.forEach(passed);
          return;
        // Kinds whose result is what their type says: a void one is a call
        // of a void function (its own body is looked at here; a host import
        // is outside the claim) or takes its value from its parts.
        case "strIntrinsic": case "regexLit": case "templateStrings": case "tplStringsDyn": case "regexIntrinsic":
        case "arrayLit": case "arrayNewLen": case "arrayGet": case "arrIntrinsic": case "bytesNew": case "bytesIntrinsic":
        case "mapNew": case "mapIntrinsic": case "setNew": case "setIntrinsic": case "hostCall":
        case "closure": case "call": case "selfRef": case "yieldExpr": case "genResume": case "awaitUnionExpr":
        case "newPromise": case "asyncDelegate": case "promiseWithResolvers": case "tupleOpen": case "tupleLength":
        case "lengthHeld": case "tupleCheck": case "new": case "classRef": case "newValue": case "instanceOfValue":
        case "upcast": case "downcast": case "instanceOf": case "virtualCall": case "typedIntegrity": case "typedLevel":
        case "recordProto": case "copyOrigin": case "voidResolve": case "typedDefined": case "arrExtras":
        case "fieldGet": case "recordLit": case "recordGet": case "recordKeyGet": case "dynFromJsval": case "dynCall":
        case "dynInvoke": case "dynArrLit": case "dynObjLit": case "dynTest": case "dynKeyGet": case "dynHasKey":
        case "dynScalarEq": case "seqExpr": case "dynDestrCheck": case "dynIterN": case "recordOvfKeys":
        case "recordOrder": case "intrinsic": case "jsonStringify": case "jsOp": case "jsExit": case "jsUnview":
        case "jsHoldsPromise": case "jsFits": case "numLit": case "strLit": case "boolLit": case "unitLit":
        case "slotUndef": case "isUndef": case "arrHasUndef": case "varRef": case "bin": case "unary": case "incDec":
        case "fieldIncDec": case "assignExpr": case "toBool": case "logical": case "strConcat": case "strEq":
        case "strCmp": case "toString": case "ternary": case "nullish": case "orDefault": case "optChain":
        case "chainRecv": case "unionWrap": case "caughtTest": case "caughtNarrow": case "caughtCheck": case "caughtToDyn":
        case "unionNarrow": case "unionDisc": case "unionKeyGet": case "unionIsTag": case "unionEq":
          return;
      }
      // A new kind does not compile until it is placed above.
      e satisfies never;
      lose("G8", e, "a construct the void check does not know");
    };
    eachNode(fn.body, (n) => {
      if (n["kind"] === "exprStmt") dropped(n as unknown as IrStmt & { kind: "exprStmt" });
      else if ("type" in n) visit(n as unknown as IrExpr);
    });
  }
  return { losses, checks, given };
}
