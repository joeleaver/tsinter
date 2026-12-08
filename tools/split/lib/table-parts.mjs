/* Splitting one top-level table (a `const` whose initializer is an object
 * literal of string-keyed entries) into PART modules spread back together
 * in order (unit V1: ir/validate.ts's LIB_FN_SIGS):
 *
 *   // part file (new): its entries, verbatim, with their comments
 *   export const LIB_FN_SIGS_BASICS = {
 *     "island.eval": { ... },
 *     ...
 *   } satisfies Partial<Record<IrLibFn, Sig>>;
 *
 *   // the table, in the original file
 *   export const LIB_FN_SIGS: Record<IrLibFn, Sig> = {
 *     ...LIB_FN_SIGS_BASICS,
 *     ...
 *   };
 *
 * WHY THE OBJECT IS THE SAME. Spreading copies each part's own enumerable
 * string-keyed properties in their creation order, as data properties of
 * a fresh ordinary object: the same keys, in the same order, with the same
 * attributes, as the literal created. It holds when:
 *   - every entry is `"key": value` (no computed key, shorthand, method,
 *     accessor or spread), keys are distinct (no part overwrites another)
 *     and none is `__proto__` (special in a literal, plain in a spread) or
 *     an array index (ordered first in both, but refused for plainness);
 *   - the values are the same values: each part is evaluated once, when its
 *     module evaluates, before the table's (it imports the part), so a value
 *     may read only imports (never the file's own declarations, which would
 *     now sit in another module) and call only `pureCalls`, functions that
 *     build a fresh value from their arguments and change nothing; no `new`,
 *     property read (a getter could run), assignment or other effect.
 * The `satisfies` clause keeps each part's keys checked against the
 * table's key type; the table's own annotation (kept) checks it is
 * complete. Types are erased at run time.
 *
 * Returns the file's new text, the part files ([path, text]), and the
 * import specifiers the file now uses for them (as it writes them). */
import ts from "typescript";
import { join } from "node:path";
import { collect, importLines, makeRefs, spec } from "./assembler-parts.mjs";
import { loadText } from "./closure-switch.mjs";

export function splitTable({ tag, file, text, base, out, name, parts, pureCalls }) {
  const { checker, psf } = loadText(file, text);
  const { imports, importDecls, decls } = collect(psf, tag, { requireClass: false });
  const refsOf = makeRefs(checker, psf, imports, new Map(decls.map((d) => [d.node, d])));
  const stmt = psf.statements.find((s) => ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText(psf) === name));
  if (!stmt || stmt.declarationList.declarations.length !== 1 || !(stmt.declarationList.flags & ts.NodeFlags.Const)) {
    throw new Error(`${tag}: ${name} is not one top-level const`);
  }
  const decl = stmt.declarationList.declarations[0];
  const init = decl.initializer;
  if (!decl.type || !init || !ts.isObjectLiteralExpression(init)) throw new Error(`${tag}: ${name} is not an annotated object literal`);
  const props = init.properties;
  const keys = new Set();
  for (const p of props) {
    if (!ts.isPropertyAssignment(p) || !ts.isStringLiteral(p.name)) throw new Error(`${tag}: ${name} entry ${p.getText(psf).slice(0, 40)} is not "key": value`);
    const k = p.name.text;
    if (keys.has(k)) throw new Error(`${tag}: ${name} repeats "${k}"`);
    if (k === "__proto__" || /^(0|[1-9]\d*)$/.test(k)) throw new Error(`${tag}: ${name} key "${k}" is not handled`);
    keys.add(k);
    refusEffects(p.initializer, pureCalls, imports, checker, psf, tag);
  }
  const at = (k) => {
    const i = props.findIndex((p) => p.name.text === k);
    if (i < 0) throw new Error(`${tag}: ${name} has no entry "${k}"`);
    return i;
  };
  const starts = parts.map((p) => at(p.from));
  if (starts[0] !== 0) throw new Error(`${tag}: the first part must start at "${props[0].name.text}"`);
  starts.forEach((s, k) => {
    if (k > 0 && s <= starts[k - 1]) throw new Error(`${tag}: part ${parts[k].exportName} starts before the previous one`);
  });
  const lineEnd = (pos) => {
    const nl = text.indexOf("\n", pos);
    const rest = text.slice(pos, nl);
    if (rest.trim() !== "" && !/^\s*\/\/.*$/.test(rest)) throw new Error(`${tag}: code follows an entry of ${name} on its line`);
    return nl;
  };
  if (text.slice(init.getStart(psf) + 1, text.indexOf("\n", init.getStart(psf))).trim() !== "") {
    throw new Error(`${tag}: something follows ${name}'s opening brace on its line`);
  }
  const lastEnd = props.at(-1).end + (text[props.at(-1).end] === "," ? 1 : 0);
  if (text.slice(lastEnd, init.end - 1).replace(/^[^\n]*\n/, "").trim() !== "" || text.slice(lastEnd, init.end - 1).split("\n")[0].trim() !== "") {
    throw new Error(`${tag}: something follows ${name}'s last entry`);
  }
  const files = [];
  const specs = [];
  const typeText = decl.type.getText(psf);
  parts.forEach((part, k) => {
    const run = props.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : props.length);
    const firstLine = text.lastIndexOf("\n", ts.getLeadingCommentRanges(text, run[0].getFullStart())?.[0]?.pos ?? run[0].getStart(psf)) + 1;
    const last = run.at(-1);
    if (text[last.end] !== "," && last !== props.at(-1)) throw new Error(`${tag}: no comma after "${last.name.text}"`);
    const body = text.slice(firstLine, lineEnd(last.end + (text[last.end] === "," ? 1 : 0)));
    const users = [refsOf(decl.type, null), ...run.map((p) => refsOf(p, null))];
    if (users.some((u) => u.locals.size)) throw new Error(`${tag}: part ${part.exportName} reads a declaration of ${file}`);
    const lines = importLines(users, imports, importDecls, out, null, new Map(), new Map(), tag, { base, out });
    const doc = `/** ${name}'s entries "${run[0].name.text}" … "${last.name.text}", in order (${part.spreadBy}\n * spreads the parts in order). */`;
    files.push([join(out, `${part.file}.ts`),
      `/* ${part.header} */\n${lines.join("\n")}\n\n${doc}\nexport const ${part.exportName} = {\n${body}\n} satisfies Partial<${typeText}>;\n`]);
    specs.push(spec(base, join(out, `${part.file}.ts`)));
  });
  const spread = `{\n${parts.map((p) => `  ...${p.exportName},`).join("\n")}\n}`;
  let next = text.slice(0, init.getStart(psf)) + spread + text.slice(init.end);
  const lastImport = psf.statements.filter(ts.isImportDeclaration).at(-1);
  const importText = parts.map((p, k) => `\nimport { ${p.exportName} } from "${specs[k]}";`).join("");
  next = next.slice(0, lastImport.end) + importText + next.slice(lastImport.end);
  return { text: next, files, specs };
}

/* Refuses anything in `value` that could observe or cause an effect, or
 * read other than an import (see the header). */
function refusEffects(value, pureCalls, imports, checker, psf, tag) {
  const importNodes = new Set([...imports.values()].map((i) => i.node));
  const visit = (n) => {
    if (ts.isTypeNode(n)) return;
    if (ts.isCallExpression(n)) {
      if (!ts.isIdentifier(n.expression) || !pureCalls.includes(n.expression.text)) throw new Error(`${tag}: call ${n.getText(psf).slice(0, 40)} in a table value`);
    } else if (ts.isNewExpression(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isTaggedTemplateExpression(n) ||
      ts.isFunctionLike(n) || ts.isSpreadAssignment(n) || ts.isSpreadElement(n) || ts.isAwaitExpression(n) || ts.isDeleteExpression(n) ||
      (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
      ts.isPrefixUnaryExpression(n) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) ||
      ts.isPostfixUnaryExpression(n)) {
      throw new Error(`${tag}: ${ts.SyntaxKind[n.kind]} ${n.getText(psf).slice(0, 40)} in a table value`);
    }
    if (ts.isIdentifier(n) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) {
      const decls = checker.getSymbolAtLocation(n)?.declarations ?? [];
      if (!decls.some((d) => importNodes.has(d))) throw new Error(`${tag}: ${n.text} in a table value is not an import`);
    }
    ts.forEachChild(n, visit);
  };
  visit(value);
}
