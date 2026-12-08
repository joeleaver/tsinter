/* Cutting one Assembler method that is an ordered `switch` over string
 * labels, too long for a part file of its own, into contiguous segments
 * (the plan's "ordered if-chains" approach). Run on emitter.ts before
 * lib/method-move-unit.mjs moves the segments into parts.
 *
 * The method's body must be some `const` bindings (the prelude) followed
 * by one `switch` that ends it. Each segment is a new method with the
 * same parameters and return type holding a contiguous run of the
 * switch's case clauses, copied verbatim (leading comments included), in
 * the original order, behind a verbatim copy of the prelude bindings the
 * run references. Every segment but the last ends with
 * `default: return false;`; the last keeps the original default clause.
 * The method's body becomes a dispatcher that calls the segments in order
 * and returns the first `true`:
 *
 *   return this.segA(e) || this.segB(e) || this.segLast(e);
 *
 * This is equivalent to the original switch exactly when a segment that
 * matches no label does nothing and returns false, and a segment that
 * matches one always returns true. So it refuses unless:
 *   - every prelude binding is a `const` of a plain name whose initializer
 *     is a literal or a property read off `this` (no call, nothing that
 *     can throw or change state; it is evaluated once per segment);
 *   - the discriminant is a name or a property read (likewise);
 *   - the parameters are plain names (no default, rest or pattern) and the
 *     return type is `boolean`;
 *   - the labels are distinct string literals, and the default clause is
 *     the last clause;
 *   - no clause, the default included, declares a `var` outside a nested
 *     function (nested blocks included): a `var` hoists to the method's
 *     scope, which every clause shares;
 *   - every other clause is one block, or an unbraced statement list that
 *     declares nothing of any kind (a binding, function, class, enum,
 *     namespace or type) at its top level (a declaration there is scoped
 *     to the whole switch), whose last statement is `return true;`, with no
 *     other `return` than `return true;` and no `break`/`continue` that
 *     leaves it (so it never falls through, and never ends the switch to
 *     run what follows it, of which there is nothing); or else it is
 *     EMPTY, in a label group: a run of empty clauses falling directly
 *     into a clause that meets the rule above (`case "a": case "b":
 *     {...}`). An empty clause may not be the last before the default;
 *   - the segments cover the clauses in order, each starting at a label,
 *     and no segment starts inside a label group (after an empty clause),
 *     so a group's labels always reach their block in the same segment.
 *
 * On a tree where the method is already the dispatcher, or is no longer in
 * emitter.ts (moved by a later step), it does nothing. */
import ts from "typescript";
import { writeFileSync } from "node:fs";
import { SRC, applyEdits, loadEmitter, memberName } from "./assembler-parts.mjs";

/* `method`: the Assembler method to cut. `segments`: in order, each
 * { name (the new method), first (the string label of its first clause),
 * doc (its doc comment's text, without the opening and closing) }; the
 * first segment's `first` is the switch's first label. */
export function segmentSwitchMethod({ tag, method, segments }) {
  const { text, checker, psf } = loadEmitter();
  const cls = psf.statements.find((s) => ts.isClassDeclaration(s) && s.name?.text === "Assembler");
  if (!cls) throw new Error(`${tag}: emitter.ts has no class Assembler`);
  const members = cls.members.filter((m) => memberName(m) === method);
  const names = segments.map((s) => s.name);
  const existing = names.filter((n) => cls.members.some((m) => memberName(m) === n));
  if (members.length === 0) {
    console.log(`${tag}: Assembler.${method} is no longer in emitter.ts; nothing to segment`);
    return;
  }
  if (members.length !== 1 || !ts.isMethodDeclaration(members[0]) || !members[0].body) {
    throw new Error(`${tag}: Assembler.${method} is not one method with a body`);
  }
  const m = members[0];
  const params = m.parameters.map((p) => {
    if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken || p.questionToken || !p.type) {
      throw new Error(`${tag}: ${method}: parameter ${p.getText(psf)} is not a plain typed name`);
    }
    return p.name.text;
  });
  const dispatcher = dispatcherBody(names, params, indentOf(text, m.getStart(psf)));
  if (text.slice(m.body.getStart(psf), m.body.end) === dispatcher) {
    if (existing.length !== names.length) throw new Error(`${tag}: ${method} is the dispatcher, but segments are missing: start from a fresh checkout`);
    console.log(`${tag}: Assembler.${method} is already segmented; nothing to do`);
    return;
  }
  if (existing.length > 0) throw new Error(`${tag}: Assembler already has ${existing.join(", ")}: start from a fresh checkout`);
  if (m.type?.kind !== ts.SyntaxKind.BooleanKeyword) throw new Error(`${tag}: ${method} does not return boolean`);
  if (m.typeParameters || m.modifiers?.length || m.asteriskToken) throw new Error(`${tag}: ${method} has type parameters, modifiers or is a generator`);

  // The prelude and the switch.
  const stmts = [...m.body.statements];
  const sw = stmts.pop();
  if (!sw || !ts.isSwitchStatement(sw)) throw new Error(`${tag}: ${method}'s body does not end with a switch`);
  if (!isPureRead(sw.expression)) throw new Error(`${tag}: ${method}: the discriminant ${sw.expression.getText(psf)} is not a name or property read`);
  const prelude = stmts.map((s) => {
    if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const) || s.declarationList.declarations.length !== 1) {
      throw new Error(`${tag}: ${method}: prelude statement ${s.getText(psf).slice(0, 60)} is not one const binding`);
    }
    const d = s.declarationList.declarations[0];
    if (!ts.isIdentifier(d.name) || !d.initializer || d.type || !isPureInit(d.initializer)) {
      throw new Error(`${tag}: ${method}: prelude binding ${d.getText(psf).slice(0, 60)} is not a plain name bound to a literal or a read off this`);
    }
    return { stmt: s, symbol: checker.getSymbolAtLocation(d.name) };
  });

  // The clauses.
  const clauses = [...sw.caseBlock.clauses];
  const def = clauses.at(-1);
  if (!def || !ts.isDefaultClause(def) || clauses.filter(ts.isDefaultClause).length !== 1) {
    throw new Error(`${tag}: ${method}: the switch's one default clause is not its last`);
  }
  const labels = new Map(); // label → clause index
  clauses.slice(0, -1).forEach((c, i) => {
    if (!ts.isStringLiteral(c.expression)) throw new Error(`${tag}: ${method}: case ${c.expression.getText(psf)} is not a string literal`);
    if (labels.has(c.expression.text)) throw new Error(`${tag}: ${method}: case ${c.expression.text} appears twice`);
    labels.set(c.expression.text, i);
    if (c.statements.length === 0) {
      // A label group: it falls into the next clause, which must be a
      // case clause (checked as one block when the loop reaches it).
      if (ts.isDefaultClause(clauses[i + 1])) {
        throw new Error(`${tag}: ${method}: empty case ${c.expression.text} falls into the default clause`);
      }
      return;
    }
    checkClause(c, `${method} case ${c.expression.text}`, psf, tag);
  });
  refuseVar(def, `${method}'s default clause`, psf, tag);

  // The segments' clause ranges [from, to).
  const starts = segments.map(({ name, first }) => {
    if (!labels.has(first)) throw new Error(`${tag}: segment ${name}: ${method} has no case ${first}`);
    return labels.get(first);
  });
  if (starts[0] !== 0) throw new Error(`${tag}: segment ${names[0]} does not start at ${method}'s first case`);
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] <= starts[i - 1]) throw new Error(`${tag}: segment ${names[i]} does not start after segment ${names[i - 1]}`);
    if (clauses[starts[i] - 1].statements.length === 0) {
      throw new Error(`${tag}: segment ${names[i]} starts inside a label group (after empty case ${clauses[starts[i] - 1].expression.text})`);
    }
  }

  const indent = indentOf(text, m.getStart(psf));
  const clauseIndent = indentOf(text, clauses[0].getStart(psf));
  const sig = `(${m.parameters.map((p) => p.getText(psf)).join(", ")}): ${m.type.getText(psf)}`;
  const switchHead = text.slice(sw.getStart(psf), sw.caseBlock.getStart(psf) + 1); // `switch (x) {`
  const switchTail = text.slice(def.end, sw.end); // the close of the case block and of the switch
  const out = segments.map((seg, i) => {
    const last = i === segments.length - 1;
    const from = starts[i];
    const to = last ? clauses.length : starts[i + 1];
    const run = clauses.slice(from, to);
    const used = new Set();
    for (const c of run) collectSymbols(c, checker, used);
    collectSymbols(sw.expression, checker, used);
    // A prelude binding the run uses, and the ones those use.
    for (let k = prelude.length - 1; k >= 0; k--) {
      if (used.has(prelude[k].symbol)) collectSymbols(prelude[k].stmt.declarationList.declarations[0].initializer, checker, used);
    }
    const lead = prelude.filter((p) => used.has(p.symbol)).map((p) => text.slice(p.stmt.getFullStart(), p.stmt.end));
    let body = text.slice(run[0].getFullStart(), run.at(-1).end);
    if (!last) body += `\n${clauseIndent}default:\n${clauseIndent}  return false;`;
    const doc = `${indent}/** ${seg.doc.split("\n").join(`\n${indent} * `)} */`;
    return `\n\n${doc}\n${indent}${seg.name}${sig} {${lead.join("")}\n${indent}  ${switchHead}${body}${switchTail}\n${indent}}`;
  });

  const edits = [[m.body.getStart(psf), m.end, dispatcher + out.join("")]];
  writeFileSync(SRC, applyEdits(text, edits, tag));
  console.log(`${tag}: Assembler.${method} cut into ${names.join(", ")}`);
}

function dispatcherBody(names, params, indent) {
  const args = params.join(", ");
  const calls = names.map((n) => `${indent}    this.${n}(${args})`).join(" ||\n");
  return `{\n${indent}  return (\n${calls}\n${indent}  );\n${indent}}`;
}

function indentOf(text, pos) {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const ws = text.slice(lineStart, pos);
  if (!/^[ ]*$/.test(ws)) throw new Error(`segment-switch: position ${pos} does not start a line`);
  return ws;
}

/* A name, or a chain of property reads off a name or `this`. */
function isPureRead(e) {
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword) return true;
  return ts.isPropertyAccessExpression(e) && !e.questionDotToken && ts.isIdentifier(e.name) && isPureRead(e.expression);
}

/* A string, number or no-substitution template literal, or a property
 * read off `this`. */
function isPureInit(e) {
  if (ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  let x = e;
  while (ts.isPropertyAccessExpression(x) && !x.questionDotToken) x = x.expression;
  return x !== e && x.kind === ts.SyntaxKind.ThisKeyword;
}

/* A case clause that always ends in `return true;` and returns nothing
 * else, never falling through or leaving the switch otherwise. It is one
 * block, or an unbraced statement list that declares nothing at its top
 * level (a declaration there, of any kind: a binding, a function, a class,
 * an enum, a namespace, a type, is scoped to the whole switch, so other
 * clauses could see it). It declares no `var` anywhere outside a nested
 * function, nested blocks included: a `var` hoists to the method's scope,
 * which every clause shares, so it could cross a segment boundary. */
function checkClause(c, what, sf, tag) {
  const braced = c.statements.length === 1 && ts.isBlock(c.statements[0]);
  const stmts = braced ? c.statements[0].statements : c.statements;
  if (!braced) {
    for (const s of c.statements) {
      let d = s;
      while (ts.isLabeledStatement(d)) d = d.statement;
      if (ts.isVariableStatement(d) || ts.isDeclarationStatement(d)) {
        throw new Error(`${tag}: ${what} is not one block and declares ${d.getText(sf).slice(0, 60)} at the switch's scope`);
      }
    }
  }
  const lastStmt = stmts.at(-1);
  if (!lastStmt || !isReturnTrue(lastStmt)) throw new Error(`${tag}: ${what} does not end with return true`);
  const visit = (n, labels, inLoop, inSwitch) => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isReturnStatement(n) && !isReturnTrue(n)) throw new Error(`${tag}: ${what}: ${n.getText(sf)} returns other than true`);
    if (ts.isBreakStatement(n) || ts.isContinueStatement(n)) {
      const ok = n.label ? labels.has(n.label.text) : ts.isBreakStatement(n) ? inLoop || inSwitch : inLoop;
      if (!ok) throw new Error(`${tag}: ${what}: ${n.getText(sf)} leaves the clause`);
    }
    const nextLabels = ts.isLabeledStatement(n) ? new Set([...labels, n.label.text]) : labels;
    const loop = inLoop || ts.isIterationStatement(n, false);
    const sw = inSwitch || ts.isSwitchStatement(n);
    ts.forEachChild(n, (k) => visit(k, nextLabels, loop, sw));
  };
  for (const s of c.statements) visit(s, new Set(), false, false);
  refuseVar(c, what, sf, tag);
}

/* Refuses a `var` anywhere in `node` outside a nested function or class
 * (those scope their own): it hoists to the method's scope, which every
 * clause of the switch shares, so a segment cut could separate it from a
 * clause that uses it. */
function refuseVar(node, what, sf, tag) {
  const visit = (n) => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.BlockScoped) === 0) {
      throw new Error(`${tag}: ${what}: ${n.getText(sf).slice(0, 60)} declares a var, which hoists to the whole switch`);
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
}

function isReturnTrue(s) {
  return ts.isReturnStatement(s) && s.expression?.kind === ts.SyntaxKind.TrueKeyword;
}

function collectSymbols(node, checker, out) {
  const visit = (n) => {
    if (ts.isIdentifier(n)) {
      const s = checker.getSymbolAtLocation(n);
      if (s) out.add(s);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
}
