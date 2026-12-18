/* The check a read is owed that the overlay could not place, or put back
 * because of code it widened besides the read (overlay/placing.ts,
 * docs/design/narrowing-after-calls.md §5.2, "Where the assignment goes").
 * Such a read keeps its narrowing, and TypeScript derives from all of it: a
 * literal decides a key, a class a member. So the value is tested against
 * the whole narrowed type, whatever its use asks for, and one of another
 * type stops the program (SC1100, S122) at the read:
 *
 *   a class                    the checked bridge's class test
 *   members of a union         their tags, where no member left out has one
 *                              of them
 *   literals, alone or in one  their values
 *   a dynamic value            its kind, for string, number, boolean, null
 *                              and undefined, each whole
 *
 * Nothing here can tell apart two object types with one layout, or with two
 * type arguments. A program with such a read in the code it runs is refused
 * (uncheckedReads). */
import * as ts from "../ts7/adapter.js";
import { BOOL, DYN, type IrExpr, type IrModule, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { replacedMessage } from "../../ir/checked-narrowing.js";
import { locOf } from "../program.js";
import { declaredMembers, hasDeclaredType } from "../narrowing/reads.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import type { Lowerer } from "./lowerer.js";

type LiteralValue = string | number | boolean;

const leaves = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
const bridgeKey = (kind: string, loc: SrcLoc): string => `${kind}:${loc.file}:${loc.start}:${loc.end}`;
const callKey = (callee: string): string => `call:${callee}`;

/** One lowering pass' owed checks. */
export class OwedChecks {
  /** What each read's check is in the module (see `uncheckedReads`). */
  readonly built = new Map<ts.Node, string[]>();

  constructor(readonly reads: ReadonlySet<ts.Node>) {}

  owes(node: ts.Node): boolean {
    return this.reads.size > 0 && this.reads.has(node);
  }

  note(read: ts.Node, key: string): void {
    const keys = this.built.get(read);
    if (keys === undefined) this.built.set(read, [key]);
    else keys.push(key);
  }
}

/** `value`, the read at `node` as its variable is represented, tested
 * against its narrowed type; as it is where the bridge maybeNarrow builds
 * over it is that test, and where there is none (uncheckedReads refuses). */
export function owedCheck(L: Lowerer, owed: OwedChecks, node: ts.Node, value: IrExpr): IrExpr {
  const symbolAt = (n: ts.Node): ts.Symbol | undefined => valueSymbolAt(L.checker, n);
  if (hasDeclaredType(L.checker, symbolAt, node)) return value;
  const narrowed = L.checker.getTypeAtLocation(node);
  if (value.type.kind === "object") {
    const to = L.mapTypeOf(narrowed);
    if (to?.kind === "object" && to.className !== value.type.className && isPlainClass(L.checker, narrowed)) owed.note(node, bridgeKey("downcast", value.loc));
    return value;
  }
  const x: IrExpr = { kind: "varRef", localId: "x.0", type: value.type, loc: value.loc };
  const is = testOf(L, x, leaves(narrowed), declaredMembers(L.checker, symbolAt, node));
  if (is === null) return value;
  const name = checkFunction(L, node, value.type, x, is);
  owed.note(node, callKey(name));
  return { kind: "call", callee: name, args: [value], type: value.type, loc: value.loc };
}

/** Is `x` one of `kept`, given that it is one of `declared`? Null when
 * nothing decides it. */
function testOf(L: Lowerer, x: IrExpr, kept: readonly ts.Type[], declared: ReadonlySet<ts.Type> | undefined): IrExpr | null {
  const { type, loc } = x;
  if (type.kind === "dyn" || type.kind === "jsval") return kindTest(type.kind === "dyn" ? x : { kind: "dynFromJsval", value: x, type: DYN, loc }, kept);
  if (type.kind !== "union") return valueTest(x, kept.map(literalOf));
  const arms = L.unions.get(type.unionId)?.arms ?? [];
  const tagOf = (t: ts.Type): number => {
    const unit = (t.flags & ts.TypeFlags.Null) !== 0 ? "nullT" : (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0 ? "undefinedT" : null;
    if (unit !== null) return arms.findIndex((a) => a.kind === unit);
    const ir = L.mapTypeOf(t);
    return ir === null ? -1 : L.armTag(type.unionId, ir);
  };
  const byTag = new Map<number, ts.Type[]>();
  for (const t of kept) byTag.set(tagOf(t), [...(byTag.get(tagOf(t)) ?? []), t]);
  if (byTag.has(-1) || declared === undefined) return null;
  const dropped = new Set([...declared].filter((t) => !kept.includes(t)).map(tagOf));
  if (dropped.has(-1)) return null;
  const tests: IrExpr[] = [];
  for (const [tag, types] of byTag) {
    const is: IrExpr = { kind: "unionIsTag", unionId: type.unionId, tag, negated: false, value: x, type: BOOL, loc };
    if (!dropped.has(tag)) {
      tests.push(is);
      continue;
    }
    const arm = arms[tag] as IrType;
    const values = valueTest({ kind: "unionNarrow", unionId: type.unionId, tag, value: x, type: arm, loc }, types.map(literalOf));
    if (values === null) return null;
    tests.push({ kind: "logical", op: "&&", left: is, right: values, type: BOOL, loc });
  }
  return anyOf(tests);
}

/** Is the dynamic `x` of one of the types `kept`? Null when one is not a
 * whole primitive type. */
function kindTest(x: IrExpr, kept: readonly ts.Type[]): IrExpr | null {
  const tests: IrExpr[] = [];
  for (const t of kept) {
    const test = KINDS.find(([flag]) => (t.flags & flag) !== 0)?.[1];
    if (test !== undefined) tests.push({ kind: "dynTest", test, value: x, type: BOOL, loc: x.loc });
    // `boolean` is the union of its two literals.
    else if (!(t.isBooleanLiteralType() && kept.filter((k) => k.isBooleanLiteralType()).length === 2)) return null;
    else if (literalOf(t) === true) tests.push({ kind: "dynTest", test: "boolean", value: x, type: BOOL, loc: x.loc });
  }
  return tests.length === 0 ? null : anyOf(tests);
}

const KINDS = [
  [ts.TypeFlags.String, "string"],
  [ts.TypeFlags.Number, "number"],
  [ts.TypeFlags.Boolean, "boolean"],
  [ts.TypeFlags.Null, "null"],
  [ts.TypeFlags.Undefined, "undefined"],
] as const;

/** Does the primitive `x` hold one of `values`? Null when one of them is no
 * literal, or of another type than `x`. */
function valueTest(x: IrExpr, values: readonly (LiteralValue | undefined)[]): IrExpr | null {
  const { type, loc } = x;
  const tests: IrExpr[] = [];
  for (const v of values) {
    if (typeof v === "string" && type.kind === "string") {
      tests.push({ kind: "strEq", negated: false, left: x, right: { kind: "strLit", value: v, type, loc }, type: BOOL, loc });
    } else if (typeof v === "number" && type.kind === "f64") {
      tests.push({ kind: "bin", op: "===", left: x, right: { kind: "numLit", value: v, type, loc }, type: BOOL, loc });
    } else if (typeof v === "boolean" && type.kind === "bool") {
      tests.push(v ? x : { kind: "unary", op: "!", operand: x, type: BOOL, loc });
    } else {
      return null;
    }
  }
  return tests.length === 0 ? null : anyOf(tests);
}

const anyOf = (tests: readonly IrExpr[]): IrExpr => tests.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc: left.loc }));

/** The value of a unit literal type (an enum member's included). */
function literalOf(t: ts.Type): LiteralValue | undefined {
  if (t.isBooleanLiteralType()) return typeof t.value === "boolean" ? t.value : undefined;
  if (t.isStringLiteralType() || t.isNumberLiteralType()) return t.value;
  return undefined;
}

/** A class of the program with no type parameter in scope: being an
 * instance of it is all its type says. */
function isPlainClass(checker: ts.TypeChecker, t: ts.Type): boolean {
  const s = t.getSymbol();
  if (s === undefined || (s.flags & ts.SymbolFlags.Class) === 0 || checker.getDeclaredTypeOfSymbol(s) !== t) return false;
  return checker.declarationsOf(s).every((d) => {
    for (let n: ts.Node | undefined = d; n !== undefined; n = n.parent) {
      if (((n as { typeParameters?: readonly ts.Node[] }).typeParameters?.length ?? 0) > 0) return false;
    }
    return true;
  });
}

/** The function that answers its argument when `is` (of its parameter `x`)
 * holds, and stops the program otherwise. */
function checkFunction(L: Lowerer, node: ts.Node, type: IrType, x: IrExpr, is: IrExpr): string {
  const loc = locOf(node);
  const key = `owed:${loc.file}:${loc.start}:${L.fmt(type)}`;
  const done = L.retagHelpers.get(key);
  if (done !== undefined) return done;
  const name = `%narrow.owed.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const message = replacedMessage({ ref: node.getText(), assumed: L.checker.typeToString(L.checker.getTypeAtLocation(node)) });
  const body: IrStmt[] = [
    { kind: "if", cond: is, then: [{ kind: "return", value: x, loc }], else_: null, loc },
    { kind: "runtimeFence", code: "SC1100", message, loc },
    { kind: "return", value: x, loc },
  ];
  L.liftedFns.push({ name, params: [{ localId: "x.0", name: "x", type }], returnType: type, locals: [{ id: "x.0", name: "x", type, mutable: false }], body, loc });
  return name;
}

/** The owed reads in the code of `module` that it does not check: none was
 * possible, or the lowering answered the use from the narrowed type alone.
 * A read is in the code when anything of its statement is. */
export function uncheckedReads(L: Lowerer, module: IrModule): ts.Node[] {
  const owed = L.narrowingAssert?.owed;
  if (owed === undefined || owed.reads.size === 0) return [];
  const symbolAt = (n: ts.Node): ts.Symbol | undefined => valueSymbolAt(L.checker, n);
  const open = [...owed.reads].filter((r) => !hasDeclaredType(L.checker, symbolAt, r)).map((read) => ({ read, at: statementSpan(read) }));
  if (open.length === 0) return [];
  const has = new Set<string>();
  const there = new Set<ts.Node>();
  const seen = new Set<object>();
  const visit = (v: unknown): void => {
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) return v.forEach(visit);
    const n = v as { kind?: string; loc?: SrcLoc; callee?: unknown; checked?: unknown };
    const loc = n.loc;
    if (loc !== undefined) {
      for (const { read, at } of open) if (loc.file === at.file && loc.start >= at.start && loc.end <= at.end) there.add(read);
      if (n.kind === "downcast" && n.checked !== undefined) has.add(bridgeKey(n.kind, loc));
    }
    if (n.kind === "call" && typeof n.callee === "string") has.add(callKey(n.callee));
    Object.values(v).forEach(visit);
  };
  // A check's own function is not the read's code.
  for (const f of module.functions) if (!f.name.startsWith("%narrow.owed.")) visit(f.body);
  return open.map((o) => o.read).filter((r) => there.has(r) && !(owed.built.get(r)?.every((k) => has.has(k)) ?? false));
}

/** The smallest statement (or property) around `read`. */
function statementSpan(read: ts.Node): SrcLoc {
  let at = read;
  while (at.parent !== undefined && !ts.isStatement(at) && !ts.isPropertyDeclaration(at)) at = at.parent;
  return locOf(at);
}
