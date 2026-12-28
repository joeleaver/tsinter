/* `#x in obj` (lowerPrivateIn). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, IrExpr, IrStmt, IrType, STRING, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";
import { PRIMITIVE_ARMS, classUnionInstanceOf } from "../lower-class-unions.js";
import { dynInstanceOfProgramClass } from "./instanceof.js";
import { holdGetterRead, pureReemittable } from "./operands.js";
import { asDynOperand } from "./unary.js";
import { undefThrowGuard } from "./undef-guards.js";
import { privateNameOwner } from "./private-guard.js";

/** `#name in obj` — the ergonomic brand check. In this closed world a
   * brand is held by exactly the instances of the declaring class
   * (subclasses included — construction always runs the declaring class's
   * own initializers), so the test IS `obj instanceof <declaring class>`:
   * statically decided when the receiver's class sits at/below the
   * declarer (true) or in a disjoint subtree (false) — both folds under
   * the instanceof purity rule — and a runtime interval test when the
   * declarer sits strictly BELOW the receiver's static class (the
   * narrowing use; tsc types the true branch at the class, and reads
   * bridge through maybeNarrow's downcast exactly like instanceof). tsc
   * confines the spelling to the declaring class's body and rejects
   * primitive/unknown receivers; a dynamic receiver (`unknown` narrowed to
   * object, or `any`) asks instanceof's run-time test (dynPrivateIn),
   * after Node's in-operator TypeError for a primitive. Timing residue: JS installs
   * brands DURING construction, so a check reachable from a base
   * constructor can observe false mid-construction where this answers
   * true (SEMANTICS.md). */
  export function lowerPrivateIn(L: Lowerer, expr: ts.BinaryExpression, priv: ts.PrivateIdentifier, loc: SrcLoc): IrExpr {
    const pname = priv.text;
    const owner = privateNameOwner(priv);
    const classDecl = owner?.decl ?? null;
    const staticBrand = owner?.isStatic === true;
    // tsc rejects the spelling outside a declaring class body; defensive.
    if (!classDecl) L.unsupported("SC1090", expr, `'${pname} in …' outside a class declaring '${pname}'`);
    if (staticBrand) {
      L.unsupported(
        "SC1090",
        expr,
        `'${pname} in …' brand checks for private STATICS (JS brands the declaring class OBJECT, not instances — compare against the class value directly)`,
      );
    }
    const info =
      L.currentClass?.decl === classDecl
        ? L.currentClass
        : (() => {
            const sym = classDecl.name ? L.checker.getSymbolAtLocation(classDecl.name) : undefined;
            return sym ? L.classBySymbol.get(sym) : undefined;
          })();
    if (!info) {
      L.unsupported(
        "SC1090",
        expr,
        `'${pname} in …' where the declaring class has no lowering (see the class declaration's own diagnostic)`,
      );
    }
    // A GENERIC family: JS has ONE runtime class and ONE brand for every
    // instantiation, while these layouts mint one class per instantiation
    // — a cross-instantiation check would answer false where Node says
    // true, so the family fences rather than silently splitting the brand.
    if (info.generic || info.genericInstance) {
      L.unsupported(
        "SC1090",
        expr,
        `'${pname} in …' inside a generic class (JS shares one brand across every instantiation; these layouts mint one class per instantiation)`,
      );
    }
    return holdGetterRead(L, L.lowerExpr(expr.right), loc, (recv) => {
      if (recv.type.kind !== "union") return brandIn(L, expr, pname, info, recv, loc);
      // A union can hold undefined with no arm for it (S119): no object.
      const guarded = undefThrowGuard(L, recv, `Cannot use 'in' operator to search for '${pname}' in undefined`, loc);
      if (guarded === recv) return brandIn(L, expr, pname, info, recv, loc);
      const after = (check: IrStmt, read: IrExpr): IrExpr =>
        ({ kind: "seqExpr", stmts: [check], result: brandIn(L, expr, pname, info, read, loc), type: BOOL, loc });
      if (pureReemittable(recv)) return after({ kind: "exprStmt", expr: guarded, loc }, recv);
      const held = L.declareHiddenLocal("%privin", recv.type);
      return after({ kind: "varDecl", localId: held.id, init: guarded, loc }, { kind: "varRef", localId: held.id, type: recv.type, loc });
    });
  }

/** lowerPrivateIn's answer for the lowered receiver `recv`. */
  function brandIn(L: Lowerer, expr: ts.BinaryExpression, pname: string, info: ClassInfo, recv: IrExpr, loc: SrcLoc): IrExpr {
    const declName = info.def.name;
    // A UNION of class instances (`o: Counter | Helper` — the
    // discriminating use): every object arm answers membership STATICALLY
    // (at/below the declarer → true, disjoint subtree → false), so the
    // whole test collapses to runtime TAG tests — the record-shape 'in'
    // discrimination, brand form. An arm ABOVE the declarer answers per
    // VALUE (its slot can hold branded and unbranded instances), and
    // non-object arms have no brand story — both fence.
    if (recv.type.kind === "union") {
      const unionId = recv.type.unionId;
      const arms = L.unions.get(unionId)?.arms ?? [];
      const answers: { tag: number; has: boolean }[] = [];
      let staticAnswers = arms.length > 0;
      for (const arm of arms) {
        const tag = L.armTag(unionId, arm);
        if (tag < 0 || arm.kind !== "object" || L.isSubclassOf(declName, arm.className)) {
          staticAnswers = false;
          break;
        }
        answers.push({ tag, has: arm.className === declName || L.isSubclassOf(arm.className, declName) });
      }
      if (staticAnswers) {
        const pureRecv = recv.kind === "varRef" || recv.kind === "recordGet" || recv.kind === "fieldGet";
        const isTag = (tag: number, negated: boolean): IrExpr => ({
          kind: "unionIsTag",
          unionId,
          tag,
          negated,
          value: recv,
          type: BOOL,
          loc,
        });
        const trues = answers.filter((a) => a.has);
        if (trues.length === answers.length || trues.length === 0) {
          const ans = trues.length !== 0;
          if (pureRecv) return { kind: "boolLit", value: ans, type: BOOL, loc };
          // Constant either way, receiver still evaluates once: one tag
          // test whose branches agree (the record-'in' rule verbatim).
          return {
            kind: "ternary",
            cond: isTag(answers[0]!.tag, false),
            then: { kind: "boolLit", value: ans, type: BOOL, loc },
            else_: { kind: "boolLit", value: ans, type: BOOL, loc },
            type: BOOL,
            loc,
          };
        }
        if (trues.length === 1) return isTag(trues[0]!.tag, false);
        const falses = answers.filter((a) => !a.has);
        if (falses.length === 1) return isTag(falses[0]!.tag, true);
        if (pureRecv) {
          let out: IrExpr = isTag(trues[0]!.tag, false);
          for (const t of trues.slice(1)) {
            out = { kind: "logical", op: "||", left: out, right: isTag(t.tag, false), type: BOOL, loc };
          }
          return out;
        }
        L.unsupported(
          "SC1090",
          expr,
          `statically-decided '${pname} in …' on computed receivers (bind the value to a variable first)`,
        );
      }
    }
    // A dynamic receiver (`o: unknown` narrowed to object, or `any`): the
    // brand is the declaring class's run-time instance test.
    const dynBrand = dynPrivateIn(L, pname, recv, info, loc);
    if (dynBrand !== null) return dynBrand;
    // A mixed union (`#x in v`, v: C | Other | [number, number] | null) or a
    // plain record: instanceof's answer for the declarer.
    const mixed = mixedPrivateIn(L, pname, recv, info, loc);
    if (mixed !== null) return mixed;
    if (recv.type.kind !== "object") {
      L.unsupported(
        "SC1090",
        expr,
        `'${pname} in …' on '${L.fmt(recv.type)}' receivers (only class instances, records and unions of those with arrays and primitives have a static brand answer; narrow first)`,
      );
    }
    const lhsName = recv.type.className;
    const lhsInfo = L.classes.get(lhsName);
    if (!lhsInfo) throw new Error(`lowerer bug: unknown class ${lhsName}`);
    if (L.isSubclassOf(declName, lhsName)) {
      // The narrowing direction: the declarer strictly below the
      // receiver's static class — a strict subclass relation puts both in
      // a hierarchy, so the vtable interval test always exists.
      return { kind: "instanceOf", value: recv, className: declName, type: BOOL, loc };
    }
    const value = lhsName === declName || L.isSubclassOf(lhsName, declName);
    if (recv.kind === "varRef") return { kind: "boolLit", value, type: BOOL, loc };
    L.unsupported(
      "SC1090",
      expr,
      `statically-decided '${pname} in …' on computed operands (bind the value to a variable first)`,
    );
  }

/** `#x in v` on a dynamic value (one-world lanes): the brand is held by
 * exactly the declaring class's instances and its subclasses' (see
 * lowerPrivateIn), so the test is instanceof's run-time test against the
 * declarer — a view of such an instance, or (an Error subclass) an error
 * of that class; a plain object, another class's instance answers false.
 * A primitive there takes Node's TypeError first ("Cannot use 'in' operator
 * to search for '#x' in 5"), whatever the checker says: `any` admits one,
 * and so do `v as object` and a write it does not track. Null where no
 * run-time test answers. */
function dynPrivateIn(L: Lowerer, pname: string, recv: IrExpr, info: ClassInfo, loc: SrcLoc): IrExpr | null {
  if (recv.type.kind !== "dyn" && recv.type.kind !== "jsval") return null;
  const guarded: IrExpr = { kind: "call", callee: inOperandGuard(L, pname, loc), args: [asDynOperand(recv)], type: DYN, loc };
  return dynInstanceOfProgramClass(L, guarded, info, loc);
}

/** `#x in v` over a union or a record: the brand is the declaring class's
 * (lowerPrivateIn), so the arms answer as they do `instanceof` it
 * (lower-class-unions.ts), a record built as one holding none. tsc keeps
 * the primitives out by narrowing, which a write it does not track can
 * undo: those arms take Node's TypeError. Null where no arm test answers. */
function mixedPrivateIn(L: Lowerer, pname: string, recv: IrExpr, info: ClassInfo, loc: SrcLoc): IrExpr | null {
  if (recv.type.kind !== "record" && recv.type.kind !== "union") return null;
  L.answeredClassQuestion = true;
  if (recv.type.kind === "record") return classUnionInstanceOf(L, recv, info, loc);
  const arms = L.unions.get(recv.type.unionId)?.arms ?? [];
  if (arms.some((a) => a.kind === "symbol")) return null;
  const primitives = arms.flatMap((arm, tag) => (PRIMITIVE_ARMS.has(arm.kind) ? [{ arm, tag }] : []));
  const operand: IrExpr = primitives.length === 0 ? recv
    : { kind: "call", callee: unionInGuard(L, pname, recv.type, primitives, loc), args: [recv], type: recv.type, loc };
  return classUnionInstanceOf(L, operand, info, loc);
}

/** `Cannot use 'in' operator to search for '#x' in <text>`, thrown. */
function throwNoObject(pname: string, text: IrExpr, loc: SrcLoc): IrStmt {
  const message: IrExpr = {
    kind: "strConcat",
    left: { kind: "strLit", value: `Cannot use 'in' operator to search for '${pname}' in `, type: STRING, loc },
    right: text,
    type: STRING,
    loc,
  };
  return { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc };
}

/** `%privin.guard.<n>(x: U): U` — `x`, or Node's TypeError at one of U's
 * primitive arms (`#x in v`, and `"k" in v`). */
export function unionInGuard(L: Lowerer, pname: string, type: IrType & { kind: "union" }, primitives: readonly { arm: IrType; tag: number }[], loc: SrcLoc): string {
  const key = `privin:${pname}:${type.unionId}`;
  let name = L.retagHelpers.get(key);
  if (name) return name;
  name = `%privin.guard.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const { unionId } = type;
  const x: IrExpr = { kind: "varRef", localId: "x.0", type, loc };
  const body: IrStmt[] = primitives.map(({ arm, tag }): IrStmt => {
    const payload: IrExpr = { kind: "unionNarrow", unionId, tag, value: x, type: arm, loc };
    const text: IrExpr = isUnitType(arm) ? { kind: "strLit", value: arm.kind === "nullT" ? "null" : "undefined", type: STRING, loc }
      : arm.kind === "string" ? payload
      : arm.kind === "symbol" ? { kind: "libCall", fn: "sym.toString", args: [payload], type: STRING, loc }
      : { kind: "toString", operand: payload, type: STRING, loc };
    return { kind: "if", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: x, type: BOOL, loc }, then: [throwNoObject(pname, text, loc)], else_: null, loc };
  });
  body.push({ kind: "return", value: x, loc });
  L.liftedFns.push({ name, params: [{ localId: "x.0", name: "x", type }], returnType: type, locals: [{ id: "x.0", name: "x", type, mutable: false }], body, loc });
  return name;
}

/** `%privin.guard.<n>(x: dyn): dyn` — `x`, or Node's TypeError when it is
 * no object (or function) to search for `pname` in. */
function inOperandGuard(L: Lowerer, pname: string, loc: SrcLoc): string {
  const key = `privin:${pname}`;
  let name = L.retagHelpers.get(key);
  if (name) return name;
  name = `%privin.guard.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const x: IrExpr = { kind: "varRef", localId: "x.0", type: DYN, loc };
  const isObj: IrExpr = {
    kind: "logical",
    op: "||",
    // typeof null is "object", but null is no object to search.
    left: {
      kind: "logical",
      op: "&&",
      left: { kind: "dynTest", test: "object", value: x, type: BOOL, loc },
      right: { kind: "dynTest", test: "null", negated: true, value: x, type: BOOL, loc },
      type: BOOL,
      loc,
    },
    right: { kind: "dynTest", test: "function", value: x, type: BOOL, loc },
    type: BOOL,
    loc,
  };
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: { kind: "unary", op: "!", operand: isObj, type: BOOL, loc } as IrExpr,
      // String(x), as Node words it: a symbol has a text there.
      then: [throwNoObject(pname, { kind: "toString", operand: x, stringCall: true, type: STRING, loc }, loc)],
      else_: null,
      loc,
    },
    { kind: "return", value: x, loc },
  ];
  L.liftedFns.push({ name, params: [{ localId: "x.0", name: "x", type: DYN }], returnType: DYN, locals: [{ id: "x.0", name: "x", type: DYN, mutable: false }], body, loc });
  return name;
}
