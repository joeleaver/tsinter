/* The member test a narrowed read is given (narrowing-member.ts says which
 * reads, member-test.ts what is tested), around the value the read answers:
 * held once in a local, tested, and then the read's value. A value of
 * another member stops the program by name (SEMANTICS.md S122), and so does
 * one that no test can tell from another member's. */
import * as ts from "../ts7/adapter.js";
import { BOOL, isUnitType, type IrExpr } from "../../ir/nodes.js";
import { replacedMember, undecidedMember, type CheckedNarrowing } from "../../ir/checked-narrowing.js";
import { leaves, memberTest, memberTestExpr } from "./member-test.js";
import type { MemberNarrowing } from "./narrowing-member.js";
import type { Lowerer } from "./lowerer.js";

export function memberChecked(L: Lowerer, e: IrExpr, node: ts.Node): IrExpr {
  if (L.memberNarrowings === null) return e;
  if (isUnitType(e.type) || e.type.kind === "void") return e;
  // The value as it is stored, before its bridge: what is remembered.
  e = e.kind === "unionNarrow" ? { ...e, value: L.memberNarrowings.kept.read(L, node, e.value) } : L.memberNarrowings.kept.read(L, node, e);
  if (L.narrowingAssert?.isRaw(node) === true) return e;
  const to = L.memberNarrowings.at(L, node);
  if (to === null) return e;
  const loc = e.loc;
  const checked: CheckedNarrowing = { ref: node.getText(), assumed: L.checker.typeToString(to.narrowed) };
  // The tag comes first, and exactly: the plain cast compares layouts, and
  // two arms' records can have one layout under other names.
  if (e.kind === "unionNarrow") {
    if (to.tagOnly && e.checked === undefined && takesAnyMember(node)) return e.value;
    e = { ...e, checked: e.checked ?? checked };
  }
  if (to.tagOnly) return e;
  const held = L.declareHiddenLocal("%member", e.type);
  const value: IrExpr = { kind: "varRef", localId: held.id, type: e.type, loc };
  const byFields = testOf(L, to, value);
  const test = byFields === "undecided" ? L.memberNarrowings.kept.test(L, node, loc) : byFields === "holds" ? "same" : byFields;
  if (test === "same") return e;
  const stop = (byFields === "undecided" ? undecidedMember : replacedMember)(checked);
  const sf = node.getSourceFile();
  const line = ts.getLineAndCharacterOfPosition(sf, node.getStart(sf)).line + 1;
  // An expression holds no fence statement: the stop is a function of its own.
  const callee = `%fn${L.lambdaCounter++}_memberstop`;
  L.liftedFns.push({
    name: callee,
    params: [],
    returnType: e.type,
    locals: [],
    captures: [],
    body: [{ kind: "runtimeFence", code: "SC1100", message: `${stop} [SC1100 at ${loc.file}:${line}]`, loc }],
    loc,
  });
  const stopped: IrExpr = { kind: "call", callee, args: [], type: e.type, loc };
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: held.id, init: e, loc }],
    result: test === null ? stopped : { kind: "ternary", cond: test, then: value, else_: stopped, type: e.type, loc },
    type: e.type,
    loc,
  };
}

/** Is this use, one that takes the whole union, lowered by the value's own
 * type? Then the union value itself is what it takes, whatever its member.
 * A copy, in contrast, has a variable of the narrowed type. */
function takesAnyMember(node: ts.Node): boolean {
  let n = node;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  return ts.isReturnStatement(n.parent) || (ts.isCallExpression(n.parent) && n.parent.expression !== n);
}

/** Is `value`, a local's read, one of the members `to` kept? Through a union
 * of several, each arm has its own test behind its tag. */
function testOf(L: Lowerer, to: MemberNarrowing, value: IrExpr): IrExpr | "holds" | "undecided" {
  const loc = value.loc;
  if (value.type.kind !== "union") {
    const test = memberTest(L, to.declared, to.narrowed, value.type);
    return test === null ? "undecided" : (memberTestExpr(L, test, value) ?? "holds");
  }
  const { unionId } = value.type;
  let any: IrExpr | null = null;
  let always = true;
  for (const [tag, arm] of (L.unions.get(unionId)?.arms ?? []).entries()) {
    const is: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value, type: BOOL, loc };
    let test: IrExpr | null = null;
    if (arm.kind !== "undefinedT") {
      if (!leaves(to.narrowed).some((t) => keptIn(L, t, arm.kind))) {
        always = false;
        continue;
      }
      if (!isUnitType(arm)) {
        const fields = memberTest(L, to.declared, to.narrowed, arm);
        if (fields === null) return "undecided";
        test = memberTestExpr(L, fields, { kind: "unionNarrow", unionId, tag, value, type: arm, loc });
      }
    }
    if (test !== null) always = false;
    const here: IrExpr = test === null ? is : { kind: "logical", op: "&&", left: is, right: test, type: BOOL, loc };
    any = any === null ? here : { kind: "logical", op: "||", left: any, right: here, type: BOOL, loc };
  }
  return always ? "holds" : (any ?? "undecided");
}

/** May a value of the kept member `t` be in an arm of this kind? */
const keptIn = (L: Lowerer, t: ts.Type, kind: string): boolean => L.mapTypeOf(t)?.kind === kind;
