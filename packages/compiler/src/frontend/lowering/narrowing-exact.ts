/* The exact check an asserted read is owed (docs/design/narrowing-after-calls.md
 * §5.2, "Reads that lose their narrowing to a widened one"; unit N4c). The
 * overlay gives such a read its narrowed type again, and TypeScript derives
 * from all of that type: from a discriminant, a member's type, the class. So
 * the read is lowered only as a checked bridge
 * (narrowing-checked.ts) whose test decides the whole type, whatever member
 * its use asks for.
 *
 * Where the lowering built no such bridge (a read the analysis proves needs
 * no check, a literal or a boolean has no
 * test, part of a union no bridge, nothing tells two members with one layout
 * apart, a path that answers the use without lowering the read), the
 * assertion is dropped and the program lowered again (lowerToIr). */
import * as ts from "../ts7/adapter.js";
import type { IrExpr, IrModule, SrcLoc } from "../../ir/nodes.js";
import { declaredTypeOf, skipParens } from "../narrowing/reads.js";
import { valueSymbolAt } from "../narrowing/syntax.js";
import type { MemberTest } from "../../ir/member-test.js";
import { isPlainClass, memberTest } from "./member-test.js";
import type { NarrowingAssert } from "./narrowing-assert.js";
import type { Lowerer } from "./lowerer.js";

type Bridge = Extract<IrExpr, { kind: "downcast" | "unionNarrow" }>;

const keyOf = (loc: SrcLoc): string => `${loc.file}:${loc.start}:${loc.end}`;

/** One lowering pass' checks of the asserted reads. */
export class ExactChecks {
  /** Each lowered read's bridges, by place; null once one of them did not
   * decide the type. */
  private readonly bridges = new Map<ts.Node, Set<string> | null>();

  constructor(private readonly asserted: ReadonlySet<ts.Node>) {}

  /** Is the read at `node` (parentheses looked through) owed one? */
  owed(node: ts.Node): boolean {
    return this.asserted.size > 0 && this.asserted.has(skipParens(node));
  }

  /** The bridge built at `loc` for the read at `node`: does its test
   * decide the type? */
  note(node: ts.Node, loc: SrcLoc, decides: boolean): void {
    const read = skipParens(node);
    const places = this.bridges.get(read);
    if (!decides || places === null) this.bridges.set(read, null);
    else this.bridges.set(read, (places ?? new Set()).add(keyOf(loc)));
  }

  /** Every bridge built for `read` decided its type, and `has` one. */
  checkedIn(read: ts.Node, has: ReadonlySet<string>): boolean {
    const places = this.bridges.get(read);
    return places !== undefined && places !== null && [...places].every((p) => has.has(p));
  }
}

/** The reads of `asserted` in the code of `module` that it does not check
 * exactly. The module has a read's code when the lowering was told its type
 * (`asked`), or when any of its statement is there: a path that lowers the
 * read without asking for its type leaves it unchecked, too, and what
 * TypeScript derived from that type is asked for elsewhere. */
export function uncheckedAssertions(
  asserted: ReadonlySet<ts.Node>,
  asked: ReadonlySet<ts.Node>,
  checks: NarrowingAssert | null,
  module: IrModule,
): ts.Node[] {
  if (asserted.size === 0) return [];
  const has = new Set<string>();
  const unasked = [...asserted].filter((r) => !asked.has(r)).map((read) => ({ read, at: statementSpan(read) }));
  const there = new Set<ts.Node>(asked);
  const visit = (v: unknown): void => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(visit);
    const n = v as Partial<Bridge>;
    const loc = n.loc;
    if (loc !== undefined) for (const { read, at } of unasked) if (loc.file === at.file && loc.start >= at.start && loc.end <= at.end) there.add(read);
    if ((n.kind === "downcast" || n.kind === "unionNarrow") && n.checked !== undefined && n.loc !== undefined) has.add(keyOf(n.loc));
    Object.values(v).forEach(visit);
  };
  for (const f of module.functions) visit(f.body);
  return [...asserted].filter((r) => there.has(r) && (checks === null || !checks.exact.checkedIn(r, has)));
}

/** The smallest statement (or property) around `read`. */
function statementSpan(read: ts.Node): SrcLoc {
  let at = read;
  while (at.parent !== undefined && !ts.isStatement(at) && !ts.isPropertyDeclaration(at)) at = at.parent;
  const file = read.getSourceFile();
  return { file: file.fileName, start: at.getStart(file), end: at.end };
}

/** The test besides the bridge's own (a class, a tag) that decides the type
 * the checker gives the read at `node`; null when nothing decides it.
 *
 * The types come from the overlay's program, the one whose assertion the
 * answer is for. The declared type is the variable's or member's own
 * (valueSymbolAt: a shorthand's name is also the property it makes, whose
 * type is the asserted one already). A member's is as good as its object's
 * type, so every narrowed read on the way to it must be a proven one or
 * exactly checked itself. */
export function exactTest(L: Lowerer, reads: NarrowingAssert, node: ts.Node, e: Bridge): MemberTest | null {
  const narrowed = L.checker.getTypeAtLocation(node);
  if (e.kind === "downcast") return isPlainClass(L.checker, narrowed) ? { fields: [] } : null;
  const read = skipParens(node);
  if (ts.isPropertyAccessExpression(read) && !holdsItsType(L, reads, read.expression)) return null;
  const declared = declaredTypeOf(L.checker, (n) => valueSymbolAt(L.checker, n), read);
  return declared === undefined ? null : memberTest(L, declared, narrowed, e);
}

/** Does no read in `base` keep a narrowing that N2 checks only for the
 * member asked of it (which another member of the union may answer)? */
function holdsItsType(L: Lowerer, reads: NarrowingAssert, base: ts.Node): boolean {
  const n = skipParens(base);
  if (!reads.isExact(n) && declaredTypeOf(L.checker, (x) => valueSymbolAt(L.checker, x), n) !== L.checker.getTypeAtLocation(n)) return false;
  let all = true;
  n.forEachChild((c) => {
    all &&= holdsItsType(L, reads, c);
  });
  return all;
}
