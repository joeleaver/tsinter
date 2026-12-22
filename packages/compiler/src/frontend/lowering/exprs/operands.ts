/* Operand purity and evaluation order: which IR re-emits or drops
 * safely, binding an operand once, and evaluating arguments first. */
import type { Lowerer } from "../lowerer.js";
import { IrExpr, IrStmt, IrType, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { checksNarrowing } from "../../../ir/class-unions.js";
import { holdLengths, isLengthConstant } from "../tuple-length.js";

/** Safe to EMIT twice: plain reads with no side effects — local/global
   * reads and record/class field reads over such (accessor properties
   * lower to getter CALLS, so they never appear as field reads). Used by
   * the two-unit-arm `== null` composition, the union `typeof` forms, and
   * the union-switch desugar, whose operands ride several tests. */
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
    if (v.kind === "numLit" || v.kind === "strLit" || v.kind === "boolLit" || v.kind === "unitLit") return v;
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
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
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

/** Can `e` be evaluated again, or not at all, with nothing observable
 * changed? What every fold asks of an operand it drops (the leaves of
 * droppableStatic), and every rewrite of a value it reads twice. */
export function pureReemittable(e: IrExpr): boolean {
    if (e.kind === "varRef") return true;
    if (e.kind === "recordGet" || e.kind === "fieldGet") return pureReemittable(e.obj);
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
