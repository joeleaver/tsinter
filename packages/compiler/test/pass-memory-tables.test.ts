/* What can outlive a lowering pass: every module-level variable and table in
 * src/frontend/lowering and src/frontend/types is listed here, with the reason
 * why a pass that is left out can't miss it (types/pass-memory.ts). A new one
 * fails this test until somebody has thought about it and added a line.
 *
 * Found by reading the source, so there are no false alarms from constants: a
 * container with contents counts only where its own file writes to it, and a
 * weak table whose key's declared type is an object of one pass (PASS_KEYS)
 * needs no line. NOT found: a container with contents that only another file
 * writes to, one made by a function call, static members of a class, tables in
 * other folders, and new fields of the objects lower-entry.ts hands to every
 * pass (LowererMode). For those the rule in pass-memory.ts is all there is. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript5";
import { describe, expect, test } from "vitest";

const FRONTEND = join(import.meta.dirname, "../src/frontend");
/** Each made anew by every pass, so an entry goes with its pass. */
const PASS_KEYS = new Set(["Lowerer", "FnCtx", "IrExpr", "GenericInstance", "ProtoLiteral", "TypeMapperCtx", "ShapeRegistry"]);

const REASONS = {
  told: "a new entry is told to pass-memory.ts",
  scoped: "what is put in is taken out, or put back, on every way out, a throw included",
  pass: "its keys are objects of one pass (a Lowerer, its IR), under a wider declared type",
  source: "a function of the source and the checker alone, read only through what makes it",
  request: "started anew, or only compared for change, within one question to the type mapper",
  fresh: "written anew before every read, with no lowering between the two",
  check: "belongs to the test hook or to pass-memory.ts itself",
} as const;

const TABLES: Record<string, keyof typeof REASONS> = {
  "lowering/array-extras/live.ts noted": "pass",
  "lowering/big-widen.ts cache": "source",
  "lowering/builtins/env-live.ts defines": "pass",
  "lowering/builtins/env-live.ts envReads": "pass",
  "lowering/builtins/env-live.ts envUses": "pass",
  "lowering/calls/call-early.ts armCallScoped": "scoped",
  "lowering/calls/fn-decls.ts assignedVarsCache": "source",
  "lowering/calls/generic-instances.ts loweringInstance": "scoped",
  "lowering/calls/type-tests.ts inliningPredicates": "scoped",
  "lowering/dyn-arm-async.ts indexes": "source",
  "lowering/dyn-arm-async.ts namespaceEscapes": "source",
  // Its key is the set of sites itself, which doesn't change once a pass has it.
  "lowering/dyn-arm-rooted.ts hasRetSites": "source",
  "lowering/exprs/assign-capture.ts capturedValues": "scoped",
  "lowering/exprs/dispatch.ts boundTargetParts": "scoped",
  "lowering/exprs/dispatch.ts lowerExprDepth": "scoped",
  "lowering/exprs/literal-key.ts fixedLiterals": "source",
  "lowering/exprs/operands.ts checkedNarrowings": "scoped",
  "lowering/exprs/operands.ts getterFields": "scoped",
  "lowering/exprs/operands.ts gettersSpelled": "scoped",
  "lowering/exprs/private-dyn.ts ownedReceivers": "scoped",
  // By the call that holds it (lowerCall); it answers in its own function context only.
  "lowering/exprs/probes.ts heldProbes": "scoped",
  "lowering/exprs/probes.ts lastProbeFences": "fresh",
  "lowering/lower-bigint.ts statNumbersRead": "pass",
  "lowering/lower-iterables.ts iteratorLambdas": "told",
  "lowering/module-tdz-guards.ts INSTANTIATION_WRITES": "pass",
  "lowering/objmodel/operators.ts es5RefGuard": "scoped",
  "lowering/pass-check.ts CLOSE": "check",
  "lowering/pass-check.ts COLON": "check",
  "lowering/pass-check.ts COMMA": "check",
  "lowering/pass-check.ts check": "check",
  "lowering/pass-check.ts identities": "check",
  "lowering/pass-check.ts nextIdentity": "check",
  "lowering/record-attrs/live.ts noted": "pass",
  "lowering/record-attrs/writes.ts exempt": "pass",
  // By the IR node of an Object.assign, and read only in that pass's own module.
  "lowering/record-families.ts assigned": "pass",
  "lowering/record-order/live.ts notes": "pass",
  "lowering/regex/match-crossing.ts crossings": "pass",
  "lowering/regex/match-crossing.ts iteratorNoted": "pass",
  "lowering/regex/match-crossing.ts printLifts": "pass",
  "lowering/regex/match-crossing.ts printing": "scoped",
  "lowering/regex/match-crossing.ts producers": "pass",
  "lowering/regex/match-walks.ts selfWalked": "told",
  "lowering/stmts/evolving-array.ts candidateNames": "source",
  "lowering/thenables/dropped-arguments.ts droppedArgs": "pass",
  "lowering/thenables/dropped-arguments.ts listens": "pass",
  "lowering/thenables/literal.ts thenMethods": "told",
  // Has a checker type the members of an array? The checker alone says.
  "lowering/void-loss/array-like.ts hasThem": "source",
  "types/format.ts formatDepth": "scoped",
  "types/format.ts formatExpansions": "request",
  "types/map-type-callable.ts mappingParameter": "scoped",
  "types/map-type.ts contextResolutions": "request",
  "types/map-type.ts discoverState": "scoped",
  "types/map-type.ts mapRecordBackRefs": "request",
  // Told by mapType: the question that fills it always ends as "exhausted type".
  "types/map-type.ts mapRecordExhausted": "told",
  "types/map-type.ts mapRecordMemo": "request",
  "types/map-type.ts mapRecordStack": "scoped",
  "types/map-type.ts mapTypeBudgetTripped": "request",
  "types/map-type.ts mapTypeDepth": "scoped",
  "types/map-type.ts mapTypeDepthCuts": "request",
  "types/map-type.ts mapTypeExhausted": "told",
  // Set where a top-level question starts; only the walk below it reads it.
  "types/map-type.ts mapTypeRoot": "request",
  "types/map-type.ts mapTypeSteps": "request",
  "types/map-type.ts recursiveGroupsOn": "request",
  "types/pass-memory.ts entries": "check",
  "types/pass-memory.ts last": "check",
  "types/program-dts.ts ownedFileCache": "source",
  "types/record-groups.ts frameHookDepth": "scoped",
  "types/record-groups.ts groupFallback": "told",
  "types/record-groups.ts groupPending": "scoped",
  "types/record-groups.ts hookDepth": "scoped",
  "types/remembered-types.ts contextReads": "request",
  // Moves only with an "exhausted type".
  "types/remembered-types.ts era": "told",
};

const WRITES = new Set(["set", "add", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "fill", "sort", "reverse"]);

function unwrapped(e: ts.Expression): ts.Expression {
  while (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

/** Does `file` write to the contents of its variable `name`? */
function writesTo(file: ts.SourceFile, name: string): boolean {
  const isIt = (e: ts.Expression): boolean => ts.isIdentifier(unwrapped(e)) && (unwrapped(e) as ts.Identifier).text === name;
  const member = (e: ts.Expression): boolean => (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) && isIt(e.expression);
  const visit = (n: ts.Node): boolean =>
    (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && isIt(n.expression.expression) && WRITES.has(n.expression.name.text)) ||
    (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && member(n.left)) ||
    ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && member(n.operand) && n.operator !== ts.SyntaxKind.MinusToken && n.operator !== ts.SyntaxKind.ExclamationToken && n.operator !== ts.SyntaxKind.PlusToken && n.operator !== ts.SyntaxKind.TildeToken) ||
    (ts.isDeleteExpression(n) && member(n.expression)) ||
    (ts.forEachChild(n, visit) ?? false);
  return visit(file);
}

/** The module-level variables and tables of one file that need a line. */
function tablesOf(text: string): string[] {
  const file = ts.createSourceFile("f.ts", text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const s of file.statements) {
    if (!ts.isVariableStatement(s) || s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) continue;
    const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
    for (const d of s.declarationList.declarations) {
      const name = d.name.getText(file);
      const init = d.initializer === undefined ? undefined : unwrapped(d.initializer);
      if (!isConst) out.push(name);
      else if (init === undefined) continue;
      else if (ts.isNewExpression(init)) {
        const made = init.expression.getText(file);
        const key = (init.typeArguments ?? (d.type !== undefined && ts.isTypeReferenceNode(d.type) ? d.type.typeArguments : undefined))?.[0]?.getText(file);
        if (/^Weak(Map|Set)$/.test(made) && key !== undefined && PASS_KEYS.has(key)) continue;
        const filled = /^(Map|Set)$/.test(made) && (init.arguments?.length ?? 0) > 0;
        if (!filled && made !== "RegExp" || writesTo(file, name)) out.push(name);
      } else if (ts.isArrayLiteralExpression(init) ? init.elements.length === 0 : ts.isObjectLiteralExpression(init) && init.properties.length === 0) out.push(name);
      else if (writesTo(file, name)) out.push(name);
    }
  }
  return out;
}

describe("what outlives a lowering pass is listed", () => {
  test("PT-LIST the module-level tables of lowering/ and types/", () => {
    const found: string[] = [];
    for (const folder of ["lowering", "types"]) {
      for (const f of readdirSync(join(FRONTEND, folder), { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".ts")) continue;
        const path = join(FRONTEND, folder, f);
        const at = relative(FRONTEND, path).replaceAll("\\", "/");
        found.push(...tablesOf(readFileSync(path, "utf8")).map((name) => `${at} ${name}`));
      }
    }
    const listed = Object.keys(TABLES);
    expect(found.filter((t) => !listed.includes(t)), "new: read types/pass-memory.ts, then add a line with its reason").toEqual([]);
    expect(listed.filter((t) => !found.includes(t)), "gone or renamed: take its line out").toEqual([]);
  });

  test("PT-FINDS what counts, and what doesn't", () => {
    expect(tablesOf(`let a = 0;
export const b = new Map<ts.Node, IrExpr>();
const c: string[] = [], d = {} as Record<string, number>;
const e = new WeakMap<object, number>(), f = new Set(["x"]), g = { n: 0 }, h = new Cache();
function add() { f.add("y"); g.n++; }`)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(tablesOf(`const a = new WeakMap<Lowerer, Map<string, string>>();
const b = new Set(["x"]), c = [1, 2], d = { n: 1 }, e = /x/g, f = 3, h = arrayOf(F64);
const g = (): number => { let n = 0; const m = new Map(); m.set(n, n); return n + d.n + c[0]!; };
declare const i: number;`)).toEqual([]);
  });
});
