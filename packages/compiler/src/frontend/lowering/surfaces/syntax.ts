/* Syntax tables of the lowerer: the statement and expression kinds
 * rejected wholesale with their diagnostics (UNSUPPORTED_STMT,
 * UNSUPPORTED_EXPR), the narrow-first hint every union fence shares, and
 * the compound-assignment operator table. */
import * as ts from "../../ts7/adapter.js";
import { UNSUPPORTED } from "../../../diagnostics/registry/unsupported.js";

/** Statement-level constructs rejected wholesale, keyed by syntax kind. */
export const UNSUPPORTED_STMT: Partial<Record<ts.SyntaxKind, { code: keyof typeof UNSUPPORTED; feature?: string }>> = {
  // Top-level ClassDeclarations are supported (collected in run()); one
  // reaching lowerStmt is nested inside a function.
  [ts.SyntaxKind.ClassDeclaration]: { code: "SC1090", feature: "class declarations inside functions" },
  // DoStatement / SwitchStatement are supported; handled in lowerStmt.
  // ForOfStatement is supported (arrays); handled in lowerStmt.
  // ThrowStatement / TryStatement are supported (exceptions); handled in
  // lowerStmt (catch bindings and jumps crossing a finally stay rejected).
  // ForInStatement is supported (records/index-signature shapes via the
  // Object.keys walk, arrays via index strings, globalThis empty) —
  // handled in lowerStmt via lowerForIn; tuple/class/other receivers keep
  // named SC1052 fences there.
  // LabeledStatement is supported (labels on loops/switches directly, a
  // labeled block wrapper for everything else) — handled in lowerStmt via
  // lowerLabeled; what remains fenced is labeled jumps naming a loop whose
  // lowering is a label-free desugar (SC1050 at the jump site).
  // EnumDeclaration is supported (constant members fold; computed members
  // fence) — handled in lowerStmt via lower-enums.ts.
  [ts.SyntaxKind.ModuleDeclaration]: { code: "SC1090", feature: "namespaces" },
  [ts.SyntaxKind.DebuggerStatement]: { code: "SC1090", feature: "debugger statements" },
  // `with` blocks rewrite identifier resolution at runtime — statically
  // uncompilable by design, and already an error in strict-mode JS.
  [ts.SyntaxKind.WithStatement]: {
    code: "SC1090",
    feature: "'with' statements (runtime scope injection has no static resolution — bind the object to a variable and read members through it)",
  },
};

export const UNSUPPORTED_EXPR: Partial<Record<ts.SyntaxKind, { code: keyof typeof UNSUPPORTED; feature?: string }>> = {
  // ArrowFunction / FunctionExpression are supported (closures); handled in
  // lowerExpr before this table.
  [ts.SyntaxKind.ClassExpression]: { code: "SC1020" },
  // ObjectLiteralExpression is supported (records); handled in lowerExpr.
  // ArrayLiteralExpression / ElementAccessExpression are supported (arrays);
  // handled in lowerExpr.
  // PropertyAccessExpression rejections are per-site in lowerExpr (the
  // receiver lowers first — its blocker wins — and the residue names the
  // property and receiver type; never a generic "property access").
  // NewExpression / ThisKeyword are supported (classes); handled in lowerExpr.
  // YieldExpression is supported (generators); handled in lowerExpr via
  // lowerYield (value-position yield* and non-generator contexts keep
  // their SC1071 fences there).
  // TaggedTemplateExpression is supported (an interned per-site strings
  // object + an ordinary call); handled in lowerExpr via lowerTaggedTemplate.
  [ts.SyntaxKind.TypeOfExpression]: { code: "SC1090", feature: "typeof expressions" },
  [ts.SyntaxKind.DeleteExpression]: { code: "SC1090", feature: "delete expressions" },
  // RegularExpressionLiteral is supported (regex); handled in lowerExpr.
  [ts.SyntaxKind.SpreadElement]: { code: "SC1090", feature: "spread arguments" },
  // PostfixUnaryExpression is supported (expression-position ++/-- over
  // f64 locals/globals — lowerIncDec); field/element receivers fence there.
};

/** The narrow-first hint every union fence shares — how to get from a
 * union-typed value to the single arm the static compiler can use. One
 * string so the fences speak with one voice (and match SC2003's hint). */
export const NARROW_FIRST =
  "narrow first: check a discriminant field, or compare with '!== undefined'/'!== null' for unit arms";

export type CompoundOp = "+" | "-" | "*" | "/" | "%" | "**" | "&" | "|" | "^" | "<<" | ">>" | ">>>";

export const COMPOUND_ASSIGN_OPS: Partial<Record<ts.SyntaxKind, CompoundOp>> = {
  [ts.SyntaxKind.PlusEqualsToken]: "+",
  [ts.SyntaxKind.MinusEqualsToken]: "-",
  [ts.SyntaxKind.AsteriskEqualsToken]: "*",
  [ts.SyntaxKind.SlashEqualsToken]: "/",
  [ts.SyntaxKind.AmpersandEqualsToken]: "&",
  [ts.SyntaxKind.BarEqualsToken]: "|",
  [ts.SyntaxKind.CaretEqualsToken]: "^",
  [ts.SyntaxKind.LessThanLessThanEqualsToken]: "<<",
  [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: ">>",
  [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken]: ">>>",
  [ts.SyntaxKind.PercentEqualsToken]: "%",
  [ts.SyntaxKind.AsteriskAsteriskEqualsToken]: "**",
};
