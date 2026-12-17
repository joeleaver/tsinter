/* The exact check an asserted read is owed (docs/design/narrowing-after-calls.md
 * §5.2, "Reads that lose their narrowing to a widened one"; unit N4c). The
 * overlay gives such a read its narrowed type again, and TypeScript derives
 * from all of that type: from a discriminant, a member's type, the class. So
 * the read is lowered only as a checked bridge (narrowing-checked.ts) whose
 * test decides the whole type, whatever member its use asks for.
 *
 * Where the lowering built no such bridge (a literal or a boolean has no
 * test, part of a union no bridge, two members with one layout share a
 * tag, a path that answers the use without lowering the read), the
 * assertion is dropped and the program lowered again (lowerToIr). */
import * as ts from "../ts7/adapter.js";
import type { IrExpr, IrModule, SrcLoc } from "../../ir/nodes.js";
import { skipParens } from "../narrowing/reads.js";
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

/** The reads of `asserted` whose type the lowering was told (`asked`) and
 * `module` does not check exactly. A read nothing asked about is in code
 * the module does not have. */
export function uncheckedAssertions(
  asserted: ReadonlySet<ts.Node>,
  asked: ReadonlySet<ts.Node>,
  checks: NarrowingAssert | null,
  module: IrModule,
): ts.Node[] {
  const told = [...asserted].filter((r) => asked.has(r));
  if (told.length === 0) return [];
  const has = new Set<string>();
  const visit = (v: unknown): void => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(visit);
    const n = v as Partial<Bridge>;
    if ((n.kind === "downcast" || n.kind === "unionNarrow") && n.checked !== undefined && n.loc !== undefined) has.add(keyOf(n.loc));
    Object.values(v).forEach(visit);
  };
  for (const f of module.functions) visit(f.body);
  return told.filter((r) => checks === null || !checks.exact.checkedIn(r, has));
}

/** Does the run-time test of `e`, the bridge over the read at `node`,
 * decide the type the checker gives the read? A class test does for a class
 * without type parameters. A tag does when the type is whole members of the
 * declared union, and no other member has the tag. */
export function decidesType(L: Lowerer, node: ts.Node, e: Bridge): boolean {
  const narrowed = L.checker.getTypeAtLocation(node);
  if (e.kind === "downcast") {
    const s = narrowed.getSymbol();
    return (
      s !== undefined &&
      (s.flags & ts.SymbolFlags.Class) !== 0 &&
      L.checker.getDeclaredTypeOfSymbol(s) === narrowed &&
      L.checker.declarationsOf(s).every((d) => !(ts.isClassDeclaration(d) || ts.isClassExpression(d) || ts.isInterfaceDeclaration(d)) || d.typeParameters === undefined)
    );
  }
  const read = skipParens(node);
  const at = ts.isPropertyAccessExpression(read) ? read.name : ts.isIdentifier(read) ? read : null;
  const symbol = at === null ? undefined : L.checker.getSymbolAtLocation(at);
  if (symbol === undefined) return false;
  const text = (t: ts.Type): string => L.checker.typeToString(t, node, ts.NodeBuilderFlags.NoTruncation);
  const members = (t: ts.Type): ts.Type[] => (t.isUnionType() ? [...t.getTypes()] : [t]);
  const declared = members(L.checker.getTypeOfSymbol(symbol)).map((t) => ({ t, text: text(t) }));
  const kept = new Set(members(narrowed).map(text));
  if (![...kept].every((k) => declared.some((d) => d.text === k))) return false;
  return declared.every((d) => {
    if (kept.has(d.text)) return true;
    const ir = L.mapTypeOf(d.t);
    // A unit member (null, undefined) maps to no arm of its own here.
    if (ir === null) return (d.t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0;
    return L.armTag(e.unionId, ir) !== e.tag;
  });
}
