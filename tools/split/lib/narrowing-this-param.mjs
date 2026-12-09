/* An explicit `this: <Class>` parameter for each part method that calls a
 * never-returning member of its class as a statement (unit SM1:
 * FunctionLowering's `this.decline(...)` after a null check).
 *
 * In a class body, `if (x === null) this.decline(kind);` narrows `x`
 * after it: decline is declared `: never` and `this` has the class's type.
 * TypeScript narrows on a call only when every name in the callee has an
 * explicit type, and in a part's object literal `this` is typed by the
 * contextual ThisType<Class>, which does not count: the narrowing is lost
 * and tsc reports the value as possibly null. An explicit `this`
 * parameter restores it. It is erased from the emitted JavaScript, so the
 * method's code is unchanged, and callers (`this.m(...)` on an instance)
 * already satisfy it, as with assembler-parts.mjs's withThisParam.
 *
 * Runs on part files method-move-unit.mjs has written. A method that
 * already has a `this` parameter is left as it is, so a re-run changes
 * nothing. Returns the files it changed. */
import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import { applyEdits } from "./assembler-parts.mjs";

/* `files`: the part files. `className`: their class. */
export function addNarrowingThisParams({ tag, files, className }) {
  const parsed = files.map((file) => {
    const text = readFileSync(file, "utf8");
    return { file, text, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS) };
  });
  const methodsOf = (sf) => {
    const out = [];
    for (const s of sf.statements) {
      if (!ts.isVariableStatement(s)) continue;
      for (const d of s.declarationList.declarations) {
        let init = d.initializer;
        if (init && ts.isSatisfiesExpression(init)) init = init.expression;
        if (init && ts.isObjectLiteralExpression(init)) out.push(...init.properties.filter(ts.isMethodDeclaration));
      }
    }
    return out;
  };
  const never = new Set();
  for (const { sf } of parsed) {
    for (const m of methodsOf(sf)) if (m.type?.kind === ts.SyntaxKind.NeverKeyword) never.add(m.name.getText(sf));
  }
  const callsNever = (root) => {
    let found = false;
    const visit = (n) => {
      if (found) return;
      // A non-arrow function or a class binds its own `this`.
      if (n !== root && (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isClassLike(n))) return;
      if (ts.isExpressionStatement(n) && ts.isCallExpression(n.expression)) {
        const callee = n.expression.expression;
        if (ts.isPropertyAccessExpression(callee) && callee.expression.kind === ts.SyntaxKind.ThisKeyword && never.has(callee.name.text)) {
          found = true;
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return found;
  };
  const changed = [];
  for (const { file, text, sf } of parsed) {
    const edits = [];
    for (const m of methodsOf(sf)) {
      if (!m.body || !callsNever(m.body)) continue;
      const first = m.parameters[0];
      if (first && ts.isIdentifier(first.name) && first.name.text === "this") continue;
      const at = first ? first.getStart(sf) : m.parameters.pos;
      edits.push([at, at, first ? `this: ${className}, ` : `this: ${className}`]);
    }
    if (edits.length === 0) continue;
    writeFileSync(file, applyEdits(text, edits, tag));
    changed.push(file);
  }
  return changed;
}
