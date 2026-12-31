/* Operand purity and evaluation order: which IR re-emits or drops
 * safely, binding an operand once, and evaluating arguments first. */
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrStmt, IrType, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { checksNarrowing } from "../../../ir/class-unions.js";
import { holdLengths, isLengthConstant } from "../tuple-length.js";
import { afterStmts, testedNow } from "./carried-tests.js";

/** The names of the helpers that answer a phantom field's read at the type
 * the checker believes in (phantom-read.ts). */
export const PHANTOM_READ = "%phantom.read.";

/** The read in a phantom field's answer, which is all that evaluating the
 * answer does; null for any other expression. */
const phantomReadOf = (e: IrExpr): IrExpr | null => (e.kind === "call" && e.callee.startsWith(PHANTOM_READ) ? e.args[0]! : null);

  /** A static expression whose evaluation is unobservable — safe to DROP
   * (typeof's constant fold: JS evaluates the operand, but when nothing in
   * it can throw, call, write, or allocate observably, folding it away
   * changes nothing). Strictly wider than pureReemittable: numeric
   * arithmetic (f64 ops never throw — division by zero is Infinity),
   * string concatenation, logical/ternary composition, and unit/literal
   * leaves compose; anything with a call, an island op, an index read (can
   * trap), or an unknown kind answers false. It says nothing about
   * READING `e` later: a caller that leaves `e` in place while something
   * with effects runs first passes it through holdLengths. */
  export function droppableStatic(e: IrExpr): boolean {
    switch (e.kind) {
      case "numLit":
      case "strLit":
      case "boolLit":
      case "unitLit":
        return true;
      case "tupleLength":
        return e.dropped === true;
      case "lengthHeld":
        return true;
      case "bin":
        return droppableStatic(e.left) && droppableStatic(e.right);
      case "unary":
        return droppableStatic(e.operand);
      case "logical":
        return droppableStatic(e.left) && droppableStatic(e.right);
      case "ternary":
        return droppableStatic(e.cond) && droppableStatic(e.then) && droppableStatic(e.else_);
      case "strConcat":
        return droppableStatic(e.left) && droppableStatic(e.right);
      case "toBool":
        return droppableStatic(e.operand);
      case "toString":
        return e.operand.type.kind === "string" && droppableStatic(e.operand);
      case "unionIsTag":
        return droppableStatic(e.value);
      case "unionWrap":
        return droppableStatic(e.value);
      // Fresh allocations are unobservable too — only their PIECES can
      // carry effects (a spread re-reads its source: pure; element and
      // field initializers recurse).
      case "arrayLit":
        return e.elems.every(droppableStatic);
      case "recordLit":
        return e.fields.every((f) => droppableStatic(f.value));
      case "closure":
        return true;
      default:
        return pureReemittable(e);
    }
  }

/** Unit U: `f` applied to `e` where `f` reads its operand more than once —
 * a pure read is re-emitted, anything else is evaluated once into a hidden
 * local first. */
export function bindOnce(L: Lowerer, e: IrExpr, loc: SrcLoc, f: (read: IrExpr) => IrExpr): IrExpr {
  if (pureReemittable(e)) return f(e);
  const t = L.declareHiddenLocal("%undef", e.type);
  const read: IrExpr = { kind: "varRef", localId: t.id, type: e.type, loc };
  const result = f(read);
  return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: e, loc }], result, type: result.type, loc };
}

/** GH #117: operations that take a LIST of values and only then turn them
 * into text. Node evaluates every argument of a console method or
 * util.format before it formats any (formatWithOptions runs over the
 * finished list), so `console.log(a, a.reverse())` prints the reversed
 * array twice; `a + f()` evaluates both operands before ToPrimitive of
 * either; String.raw receives its substitution values before it
 * stringifies them. This tier converts a value where it stands in the
 * list, which is the same thing only when nothing after it can write.
 * So: when a value whose TEXT depends on the heap (anything but a number,
 * string, boolean or unit — an array, record, Map, class instance, dyn
 * value...) precedes the last value that may have an effect, every
 * non-literal value up to that one is evaluated into a hidden local
 * first, in source order, and the conversion reads the locals. A
 * unit-typed value keeps only its effect (no local holds a bare unit) and
 * converts as its literal. Pure reads and literals cost nothing:
 * `console.log(a, b)` and `console.log(a, i)` are unchanged. `force`
 * binds whenever some value may have an effect (util.format's `%c`
 * consumes an argument it never converts, but Node still evaluates it).
 * `deferred` replaces the heap test for an operation whose conversion
 * copies only some kinds (Object.assign's dyn pack copies a static
 * source, never a dyn one). The returned statements run, in order, before the operation
 * (afterArgs). */
export function evaluateArgsFirst(L: Lowerer, values: IrExpr[], loc: SrcLoc, force = false, deferred?: (t: IrType) => boolean): { stmts: IrStmt[]; values: IrExpr[] } {
  let last = -1;
  for (let i = values.length - 1; i >= 0; i--) {
    if (!droppableStatic(values[i]!)) {
      last = i;
      break;
    }
  }
  const textOfHeap = (t: IrType): boolean =>
    !(t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "void" || isUnitType(t));
  // A fresh literal of literals (`{ k: 1 }`, `[10, 20]`) is out of every
  // later argument's reach: converting it early is unobservable. So is a
  // tuple's length: a number once it is read, and it is read in its place.
  const constLit = (v: IrExpr): boolean =>
    v.kind === "numLit" || v.kind === "strLit" || v.kind === "boolLit" || v.kind === "unitLit" || isLengthConstant(v) ||
    (v.kind === "arrayLit" && v.elems.every(constLit)) ||
    (v.kind === "recordLit" && v.fields.every((f) => constLit(f.value)));
  const needed = last >= 0 && (force || values.slice(0, last).some((v) => !constLit(v) && (deferred ?? textOfHeap)(v.type)));
  if (!needed) return { stmts: [], values };
  const stmts: IrStmt[] = [];
  const out = values.map((v, i): IrExpr => {
    if (i > last) return v;
    if (v.kind === "numLit" || v.kind === "strLit" || v.kind === "boolLit" || v.kind === "unitLit") return testedNow(v, stmts);
    if (isLengthConstant(v)) return holdLengths(L, v, stmts, loc);
    if (isUnitType(v.type)) {
      stmts.push({ kind: "exprStmt", expr: v, loc });
      return { kind: "unitLit", unit: v.type.kind === "nullT" ? "null" : "undefined", type: v.type, loc };
    }
    const t = L.declareHiddenLocal("%argfirst", v.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: v, loc });
    return { kind: "varRef", localId: t.id, type: v.type, loc };
  });
  return { stmts, values: out };
}

/** `result` after `stmts` (evaluateArgsFirst's bound values). */
export function afterArgs(stmts: IrStmt[], result: IrExpr, loc: SrcLoc): IrExpr {
  return afterStmts(stmts, result, loc);
}

/** Where narrowings are checked, a union's arms by id: set for the run of
 * a Lowerer in LowererMode.classUnionChecks (by withCheckedNarrowings), a
 * program whose class unions the emitter checks (GH #171, SEMANTICS.md
 * S122). There a write the checker did not track can leave a narrowed
 * class-union binding holding another member, and only evaluating its
 * narrowing finds out. Null, every narrowing is the trust-the-checker read
 * main always made. */
let checkedNarrowings: ((unionId: string) => readonly IrType[] | undefined) | null = null;

/** `f()` with checkedNarrowings set to `armsOf`, restored after. */
export function withCheckedNarrowings<T>(armsOf: ((unionId: string) => readonly IrType[] | undefined) | null, f: () => T): T {
  const outer = checkedNarrowings;
  checkedNarrowings = armsOf;
  try {
    return f();
  } finally {
    checkedNarrowings = outer;
  }
}

/** Which record fields a getter may answer: the DUAL members
 * (types/dual-members.ts), set for the run of a Lowerer (withGetterFields)
 * whose program has one. The read of such a field is a plain recordGet
 * until the dual pass (dual-pass.ts) makes it call the getter, so a fold
 * made before then must know it for the call it will be. Null, no field
 * has a getter: every other accessor lowers to a call in the first place. */
let getterFields: ((shapeId: string, field: string) => boolean) | null = null;

/** Whether the program spells a getter of any kind (types/dual-members.ts
 * spellsGetter), set with getterFields. */
let gettersSpelled = false;

/** `f()` with getterFields set to `isGetter` and gettersSpelled to
 * `spelled`, restored after. */
export function withGetterFields<T>(isGetter: ((shapeId: string, field: string) => boolean) | null, spelled: boolean, f: () => T): T {
  const outer = getterFields;
  const outerSpelled = gettersSpelled;
  getterFields = isGetter;
  gettersSpelled = spelled;
  try {
    return f();
  } finally {
    getterFields = outer;
    gettersSpelled = outerSpelled;
  }
}

/** Does the program spell a getter? Where it does not, no member read runs
 * code, and a lowering need not look for one. */
export function programSpellsGetter(): boolean {
  return gettersSpelled;
}

/** The kinds whose evaluation runs no program code of its own; their
 * operands may. */
const INERT = new Set<IrExpr["kind"]>([
  "numLit", "strLit", "boolLit", "unitLit", "varRef", "closure", "bin", "unary", "logical", "ternary", "nullish", "strConcat",
  "toBool", "isUndef", "unionIsTag", "unionWrap", "unionNarrow", "downcast", "upcast", "present", "arrayLit", "recordLit", "recordGet",
  "fieldGet", "arrayGet", "tupleLength", "lengthHeld",
]);

/** May evaluating the lowered `e` run a getter, however the source spells
 * the read? Decided from what the read lowered to: a dual member's or an
 * accessor slot's recordGet, or anything outside INERT (a class getter is
 * a call, a dynamic read may be one). False in a program with no getter. */
export function mayReachGetter(e: IrExpr): boolean {
  return gettersSpelled && !inert(e);
}

/** May evaluating the lowered `e` run program code, or write a variable: a
 * call, an assignment, a getter? One that droppableStatic takes does not. */
export function mayRunCode(e: IrExpr): boolean {
  return !droppableStatic(e) && !inert(e);
}

/** Is every node of `n` one of INERT, reading no getter's member? */
function inert(n: unknown): boolean {
  if (n === null || typeof n !== "object") return true;
  if (Array.isArray(n)) return n.every(inert);
  const r = n as Record<string, unknown>;
  if (typeof r["kind"] === "string") {
    if (r["kind"] === "toString") {
      const operand = r["operand"] as IrExpr;
      return (operand.type.kind === "string" || operand.type.kind === "f64") && inert(operand);
    }
    const phantom = phantomReadOf(n as IrExpr);
    if (phantom !== null) return inert(phantom);
    if (!INERT.has(r["kind"] as IrExpr["kind"])) return false;
    if (r["kind"] === "recordGet") {
      const g = n as IrExpr & { kind: "recordGet" };
      if (g.field.startsWith("%get:") || getterFields?.(g.shapeId, g.field) === true) return false;
    }
  }
  return Object.keys(r).every((k) => k === "type" || k === "loc" || inert(r[k]));
}

/** Is `e` a chain of field reads that may run a getter on the way (`x.v`,
 * or the `x.v` of `x.v.w`)? It is evaluated once, and never dropped. */
export function mayRunGetter(e: IrExpr): boolean {
  if (getterFields === null) return false;
  if (e.kind === "recordGet") return getterFields(e.shapeId, e.field) || mayRunGetter(e.obj);
  if (e.kind === "fieldGet") return mayRunGetter(e.obj);
  if (e.kind === "unionNarrow" || e.kind === "downcast") return mayRunGetter(e.value);
  return false;
}

/** Is running a getter the only effect evaluating `e` may have: would
 * `effectFree` take it, were each field it reads plain data? A lowering
 * that refuses an operand with effects evaluates such an `e` once in its
 * place instead, if no operand beside it is narrowed (holdsNarrowing). */
export function onlyRunsGetters(e: IrExpr, effectFree: (e: IrExpr) => boolean = pureReemittable): boolean {
  if (getterFields === null || effectFree(e)) return false;
  const outer = getterFields;
  getterFields = null;
  try {
    return effectFree(e);
  } finally {
    getterFields = outer;
  }
}

/** Does the lowered `n` read a value as one member of its union, or as a
 * subclass, on the checker's word? A getter may answer another member the
 * second time, or write the variable that was tested, and a narrowing to a
 * member of the same layout then reads the wrong slot with no diagnostic
 * (GH #301). A lowering that would newly run a getter among its operands
 * (onlyRunsGetters) refuses them all where one is narrowed. */
export function holdsNarrowing(n: unknown): boolean {
  if (n === null || typeof n !== "object") return false;
  if (Array.isArray(n)) return n.some(holdsNarrowing);
  const r = n as Record<string, unknown>;
  if (r["kind"] === "unionNarrow" || r["kind"] === "downcast") return true;
  return Object.keys(r).some((k) => k !== "type" && k !== "loc" && holdsNarrowing(r[k]));
}

/** `f(e)`, where `f` drops or repeats a field read it is given: a read that
 * may run a getter is evaluated once into a hidden local first, and `f`
 * takes the local. Any other `e` goes to `f` as it is. */
export function holdGetterRead<T extends IrExpr | null>(L: Lowerer, e: IrExpr, loc: SrcLoc, f: (read: IrExpr) => T): IrExpr | T {
  if (!mayRunGetter(e)) return f(e);
  const t = L.declareHiddenLocal("%getter", e.type);
  const result = f({ kind: "varRef", localId: t.id, type: e.type, loc });
  return result === null ? result : { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: e, loc }], result, type: result.type, loc };
}

/** Can `e` be evaluated again, or not at all, with nothing observable
 * changed? What every fold asks of an operand it drops (the leaves of
 * droppableStatic), and every rewrite of a value it reads twice. Local and
 * global reads, and record and class field reads over them that no getter
 * may answer (mayRunGetter). */
export function pureReemittable(e: IrExpr): boolean {
    if (e.kind === "varRef") return true;
    const phantom = phantomReadOf(e);
    if (phantom !== null) return pureReemittable(phantom);
    if (e.kind === "recordGet" || e.kind === "fieldGet") return !mayRunGetter(e) && pureReemittable(e.obj);
    // The trust-the-checker narrowing bridges over a pure read: extraction
    // and downcast are reads too (the +1 on ref payloads is RC bookkeeping,
    // not an observable effect — each emission owns its own copy). Where
    // class unions are checked, a narrowing the emitter checks (the one
    // predicate both ask, checksNarrowing) IS the check: an answer its type
    // decides (`h === null` is false for an `h` narrowed to a class) is
    // right only once it has run. So no fold drops it: each keeps it in
    // front of its constant, as it keeps a call's effects, and a constant
    // that could stand for a stale narrowing never reaches a fold. Every
    // other narrowing (an ordinary union's) stays the pure read it is on
    // main, so ordinary code beside a class union lowers as main lowers it.
    // Narrowing assert mode's mark on a proven read (narrowingAssert)
    // changes nothing here: the mode lowers as main lowers, and only adds
    // the check to each read it emits (a fold that drops a read drops its
    // check: NarrowingAssertStats). The checked residual (`checked`, unit N2)
    // is a check like a class union's: no fold drops it.
    if (e.kind === "unionNarrow" || e.kind === "downcast") {
      if (e.checked !== undefined) return false;
      return !(checkedNarrowings !== null && checksNarrowing(e, checkedNarrowings)) && pureReemittable(e.value);
    }
    return false;
  }
