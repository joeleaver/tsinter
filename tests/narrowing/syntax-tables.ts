/* What the parser's own node tables say: every node kind, and every child slot that can hold an expression. Read from
 * the declarations of the TypeScript the compiler parses with (docs/design/narrowing-after-calls.md §7.2, §7.3), so
 * syntax a TypeScript upgrade adds shows up as a slot or a kind that nothing accounts for. */
import { join } from "node:path";
import { createRequire } from "node:module";
import type ts from "typescript";

const compilerDir = join(import.meta.dirname, "../../packages/compiler");
// The repository's TypeScript 5: its checker reads the declarations, and its parser checks the generated programs.
export const ts5 = createRequire(join(compilerDir, "package.json"))("typescript5") as typeof ts;

export interface SyntaxTables {
  /** SyntaxKind names of every node the parser can make */
  kinds: string[];
  /** `Kind.slot` of every child that can be an expression */
  slots: string[];
}

export function syntaxTables(): SyntaxTables {
  const file = join(compilerDir, "node_modules/typescript/dist/ast/ast.generated.d.ts");
  const prog = ts5.createProgram([file], {
    module: ts5.ModuleKind.Node16,
    moduleResolution: ts5.ModuleResolutionKind.Node16,
    target: ts5.ScriptTarget.ESNext,
    strict: true,
    skipLibCheck: true,
  });
  const checker = prog.getTypeChecker();
  const source = prog.getSourceFile(file);
  if (source === undefined || prog.getSyntacticDiagnostics(source).length > 0) throw new Error(`cannot read ${file}`);
  const holdsExpression = (t: ts.Type): boolean => {
    if (t.isUnion()) return t.types.some(holdsExpression);
    const list = /^(readonly |NodeArray<)/.test(checker.typeToString(t)) || checker.isArrayType(t);
    if (list) return checker.getTypeArguments(t as ts.TypeReference).some(holdsExpression);
    return t.getProperty("_expressionBrand") !== undefined;
  };
  const kinds: string[] = [];
  const slots: string[] = [];
  for (const decl of source.statements) {
    if (!ts5.isInterfaceDeclaration(decl) || decl.name.text.startsWith("JSDoc")) continue;
    const kind = decl.members.find((m) => m.name !== undefined && m.name.getText() === "kind");
    if (kind === undefined || !ts5.isPropertySignature(kind)) continue;
    const name = kind.type!.getText().match(/^SyntaxKind\.(\w+)$/)?.[1] ?? decl.name.text;
    kinds.push(name);
    for (const prop of checker.getTypeAtLocation(decl).getProperties()) {
      if (prop.name === "parent" || prop.name.startsWith("_")) continue;
      if (holdsExpression(checker.getTypeOfSymbolAtLocation(prop, decl))) slots.push(`${name}.${prop.name}`);
    }
  }
  return { kinds, slots };
}

const kindName = (node: ts.Node): string => {
  for (const [name, value] of Object.entries(ts5.SyntaxKind)) {
    if (value === node.kind && !/^(First|Last)/.test(name)) return name;
  }
  throw new Error(`unknown node kind ${node.kind}`);
};

const parse = (source: string): ts.SourceFile =>
  ts5.createSourceFile("main.ts", source, ts5.ScriptTarget.ESNext, true);

/** Expressions that hand on the value they hold, or a part of it: `(x as any)` in a slot is `x` in that slot. */
const passes = (node: ts.Node): boolean =>
  ts5.isAsExpression(node) ||
  ts5.isTypeAssertionExpression(node) ||
  ts5.isSatisfiesExpression(node) ||
  ts5.isParenthesizedExpression(node) ||
  ts5.isNonNullExpression(node) ||
  ts5.isPropertyAccessExpression(node);

/** Every `Kind.slot` the identifier `x` fills in the code. */
export function slotsOfX(code: string): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts5.isIdentifier(node) && node.text === "x") {
      for (let at: ts.Node = node; at.parent !== undefined; at = at.parent) {
        for (const [slot, child] of Object.entries(at.parent)) {
          if (slot === "parent") continue;
          if (child === at || (Array.isArray(child) && child.includes(at))) found.add(`${kindName(at.parent)}.${slot}`);
        }
        if (!passes(at.parent)) break;
      }
    }
    ts5.forEachChild(node, visit);
  };
  visit(parse(code));
  return found;
}

/** Every node kind in the code. */
export function kindsIn(code: string): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    found.add(kindName(node));
    ts5.forEachChild(node, visit);
  };
  visit(parse(code));
  return found;
}
