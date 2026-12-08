/* Cutting one case clause of an Assembler method's switch, a clause that
 * is an ordered chain of statements too long for a part file of its own
 * (walkExprValue's `case "libCall":`, an if-chain over `e.fn`), into
 * ordered segment methods (unit E10b). Run on emitter.ts before
 * lib/method-move-unit.mjs moves the segments into parts.
 *
 * The method returns `void` and its body ends with a `switch`. The clause
 * (named by its string label) is an unbraced statement list: statements
 * kept before the chain, the chain, and the TAIL, the statements that run
 * when no statement of the chain returned (walkExprValue's refusal). Each
 * segment is a contiguous run of the chain's statements, copied verbatim
 * (leading comments included), in the original order, into a new method:
 *
 *   segA(e: WExpr, code: Code): false | undefined {
 *     switch (e.kind) {
 *       case "libCall":
 *         if (e.fn === "a") { ...; return; }
 *         if (e.fn === "b") { ...; return; }
 *     }
 *     return false;
 *   }
 *
 * The run sits under a verbatim copy of the method's `switch (...) {` head
 * and the clause's own label, at its original depth, so TypeScript
 * narrows the parameters inside it as it did in the clause. In the clause,
 * the runs are replaced, in place, by one statement per segment:
 *
 *   case "libCall":
 *     if (this.segA(e, code) !== false) return;
 *     if (this.segB(e, code) !== false) return;
 *     this.refuse(`libCall:${e.fn}`, e.loc);   (the tail, verbatim)
 *     ...
 *
 * A segment's parameters are the method's own, then every binding of the
 * method's prologue (the statements before its switch) that any run uses,
 * PASSED BY VALUE: the segment reads the very value the clause would have
 * read, whatever ran in earlier segments (a re-read such as a copy of
 * `const code = this.fn.code;` would be evaluated later, after earlier
 * segments ran, so it is not used here). A segment returns `false` when
 * control falls off its run (no statement of it returned, so the chain
 * goes on with the next segment, exactly as control fell to the next
 * statement in the clause) and `undefined` when a statement of its run
 * executed `return;` (the clause returned, so the method returns). A
 * throw propagates through both. Equivalence therefore needs that a run
 * leaves only by falling off its end, a bare `return;`, or a throw, that
 * the clause's discriminant reads the same in the segment as in the
 * method, and that a run sees the same bindings. So it refuses unless:
 *   - the method's return type is `void`, its parameters are plain typed
 *     names that no statement of the method assigns, and its body ends
 *     with a `switch` whose discriminant is a property read off a
 *     parameter (`e.kind`). The segment reads it again, after earlier
 *     segments ran, so no file under backend/ may assign a property of
 *     that name (`.kind =`, compound or not): the parameter is never
 *     assigned, and the node it holds never changes its discriminant;
 *   - the clause is one case clause with that label, an unbraced statement
 *     list that declares nothing at its top level (a declaration there is
 *     scoped to the whole switch, so a run could not take it along) and
 *     no `var` outside a nested function (it hoists to the method);
 *   - no `break` or `continue` leaves the clause (one would end the
 *     segment's switch and fall to `return false`, where the original
 *     ended the method's switch), and every `return` in it, outside a
 *     nested function, is a bare `return;` (a `return x;` could hand back
 *     `false` and be taken for a fall-off);
 *   - each segment starts at a statement (named by a prefix of its text,
 *     whitespace collapsed, matching exactly one statement of the clause),
 *     the segments start in order and run up to the next segment or the
 *     tail, which starts after the last segment;
 *   - the end of each run's last statement can be reached (otherwise the
 *     run would not need, and could not reach, its `return false;`), and
 *     no comment follows it on its line (it would move with the next
 *     statement's leading trivia);
 *   - a run uses no local of the method declared outside the run but the
 *     method's parameters and its prologue's single-name `const`
 *     bindings, each with an annotation or a type name the caller gives
 *     (`types`) that emitter.ts declares or imports, written as the
 *     segment parameter's annotation (erased: the typecheck proves it).
 * Narrowing that TypeScript performs across the chain (an earlier `if`
 * that returned excludes its case from later statements) does not carry
 * into a later segment; a run that relied on it fails the typecheck, which
 * is part of the proof, and is cut elsewhere.
 *
 * On a tree where the clause already dispatches to every segment, or the
 * method is no longer in emitter.ts, it does nothing. */
import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import { SRC, applyEdits, loadEmitter, memberName, walk } from "./assembler-parts.mjs";
import {
  collectSymbols,
  endsAbruptly,
  indentOf,
  isPureRead,
  refuseLeaving,
  refuseTopDecls,
  refuseVar,
} from "./segment-switch.mjs";

/* Assembler method `method` of emitter.ts (a void method with plain typed
 * parameters it never assigns, whose body ends with a switch on a name or
 * property read), that switch and its case clause `label`; null when the
 * method is not in emitter.ts. */
export function loadSwitchClause(tag, method, label) {
  const { text, checker, psf } = loadEmitter();
  const cls = psf.statements.find((s) => ts.isClassDeclaration(s) && s.name?.text === "Assembler");
  if (!cls) throw new Error(`${tag}: emitter.ts has no class Assembler`);
  const members = cls.members.filter((m) => memberName(m) === method);
  if (members.length === 0) return null;
  if (members.length !== 1 || !ts.isMethodDeclaration(members[0]) || !members[0].body) {
    throw new Error(`${tag}: Assembler.${method} is not one method with a body`);
  }
  const m = members[0];
  if (m.type?.kind !== ts.SyntaxKind.VoidKeyword) throw new Error(`${tag}: ${method} does not return void`);
  if (m.typeParameters || m.modifiers?.length || m.asteriskToken) throw new Error(`${tag}: ${method} has type parameters, modifiers or is a generator`);
  for (const p of m.parameters) {
    if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken || p.questionToken || !p.type) {
      throw new Error(`${tag}: ${method}: parameter ${p.getText(psf)} is not a plain typed name`);
    }
  }
  const sw = m.body.statements.at(-1);
  if (!sw || !ts.isSwitchStatement(sw)) throw new Error(`${tag}: ${method}'s body does not end with a switch`);
  if (!isPureRead(sw.expression)) throw new Error(`${tag}: ${method}: the discriminant ${sw.expression.getText(psf)} is not a name or property read`);
  const found = sw.caseBlock.clauses.filter((c) => ts.isCaseClause(c) && ts.isStringLiteral(c.expression) && c.expression.text === label);
  if (found.length !== 1) throw new Error(`${tag}: ${method}'s switch has ${found.length} case ${label} clauses, not one`);
  const clause = found[0];
  if (clause.statements.length === 0) throw new Error(`${tag}: ${method} case ${label} is empty`);
  refuseParamWrites(m, checker, psf, tag, method);
  return { text, checker, psf, cls, m, sw, clause };
}

/* `method`, `label`: the method and the label of its clause to cut.
 * `segments`: in order, each { name (the new method), first (a prefix of
 * its first statement's text, whitespace collapsed), doc (its doc
 * comment's text, without the opening and closing) }. `tail`: a prefix of
 * the tail's first statement, likewise. `types`: binding name → the type
 * name annotating it as a segment parameter, for a passed prologue
 * binding without an annotation of its own. */
export function segmentIfChain({ tag, method, label, segments, tail, types = {} }) {
  const loaded = loadSwitchClause(tag, method, label);
  if (loaded === null) {
    console.log(`${tag}: Assembler.${method} is no longer in emitter.ts; nothing to cut`);
    return;
  }
  const { text, checker, psf, cls, m, sw, clause } = loaded;
  const what = `${method} case ${label}`;
  const names = segments.map((s) => s.name);
  const stmts = [...clause.statements];

  // Already cut: the clause dispatches to every segment.
  const dispatched = new Set(stmts.map(dispatchTarget).filter((n) => names.includes(n)));
  if (dispatched.size === names.length) {
    console.log(`${tag}: ${what} already dispatches to its segments; nothing to do`);
    return;
  }
  if (dispatched.size > 0) throw new Error(`${tag}: ${what} dispatches to ${[...dispatched].join(", ")} but not to every segment: start from a fresh checkout`);
  const existing = names.filter((n) => cls.members.some((x) => memberName(x) === n));
  if (existing.length > 0) throw new Error(`${tag}: Assembler already has ${existing.join(", ")}: start from a fresh checkout`);

  // The discriminant, read again in each segment.
  refuseDiscriminantWrites(sw.expression, m, checker, psf, tag, method);

  // The clause.
  if (stmts.length === 1 && ts.isBlock(stmts[0])) throw new Error(`${tag}: ${what} is one block; only an unbraced statement list is cut`);
  refuseTopDecls(clause, what, psf, tag);
  refuseVar(clause, what, psf, tag);
  refuseLeaving(clause, what, psf, tag, (r) => {
    if (r.expression) throw new Error(`${tag}: ${what}: ${r.getText(psf).slice(0, 60)} returns a value; only a bare return is dispatched`);
  });

  // The runs [from, to).
  const at = (prefix, who) => {
    const hits = stmts.flatMap((s, i) => (collapse(s.getText(psf)).startsWith(prefix) ? [i] : []));
    if (hits.length !== 1) throw new Error(`${tag}: ${who}: ${hits.length} statements of ${what} start with ${prefix}, not one`);
    return hits[0];
  };
  const starts = segments.map((s) => at(s.first, `segment ${s.name}`));
  const tailAt = at(tail, "tail");
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] <= starts[i - 1]) throw new Error(`${tag}: segment ${names[i]} does not start after segment ${names[i - 1]}`);
  }
  if (tailAt <= starts.at(-1)) throw new Error(`${tag}: the tail does not start after segment ${names.at(-1)}`);
  const runs = starts.map((from, k) => [from, k + 1 < starts.length ? starts[k + 1] : tailAt]);

  // The prologue bindings a run may use (passed by value), and the
  // locals each run uses.
  const prologue = new Map(); // symbol → its declaration
  for (const s of m.body.statements.slice(0, -1)) {
    if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const d of s.declarationList.declarations) {
      if (ts.isIdentifier(d.name)) prologue.set(checker.getSymbolAtLocation(d.name), d);
    }
  }
  const paramSyms = new Set(m.parameters.map((p) => checker.getSymbolAtLocation(p.name)));
  const passed = new Set();
  for (const [k, [from, to]] of runs.entries()) {
    const used = new Set();
    for (let i = from; i < to; i++) collectSymbols(stmts[i], checker, used);
    for (const s of used) {
      for (const d of s.declarations ?? []) {
        const inMethod = d.pos >= m.pos && d.end <= m.end;
        const inRun = d.pos >= stmts[from].pos && d.end <= stmts[to - 1].end;
        if (!inMethod || inRun || paramSyms.has(s)) continue;
        if (!prologue.has(s)) {
          throw new Error(`${tag}: segment ${names[k]}: ${method}'s local ${s.name} is used in it but declared outside it, and is not a const of the method's prologue`);
        }
        passed.add(s);
      }
    }
    const last = stmts[to - 1];
    if (endsAbruptly(last)) throw new Error(`${tag}: segment ${names[k]}: the end of its last statement cannot be reached`);
    const restOfLine = text.slice(last.end, text.indexOf("\n", last.end));
    if (restOfLine.trim() !== "") throw new Error(`${tag}: segment ${names[k]}: a comment follows its last statement on the line (${restOfLine.trim()})`);
  }
  const extra = [...prologue.keys()].filter((s) => passed.has(s)).map((s) => {
    const d = prologue.get(s);
    return { name: s.name, type: typeName(d, m, types, checker, psf, tag, method) };
  });

  // The segments, and the clause's dispatch.
  const indent = indentOf(text, m.getStart(psf));
  const swIndent = indentOf(text, sw.getStart(psf));
  const stmtIndent = indentOf(text, stmts[0].getStart(psf));
  const params = [...m.parameters.map((p) => p.getText(psf)), ...extra.map((x) => `${x.name}: ${x.type}`)].join(", ");
  const args = [...m.parameters.map((p) => p.name.text), ...extra.map((x) => x.name)].join(", ");
  const switchHead = text.slice(sw.getStart(psf), sw.caseBlock.getStart(psf) + 1); // `switch (x) {`
  const caseHead = text.slice(clause.getStart(psf), stmts[0].getFullStart()); // `case "a":`
  const out = runs.map(([from, to], k) => {
    const body = text.slice(stmts[from].getFullStart(), stmts[to - 1].end);
    const doc = `${indent}/** ${segments[k].doc.split("\n").join(`\n${indent} * `)} */`;
    return (
      `\n\n${doc}\n${indent}${names[k]}(${params}): false | undefined {\n` +
      `${swIndent}${switchHead}\n${indentOf(text, clause.getStart(psf))}${caseHead}${body}\n${swIndent}}\n` +
      `${indent}  return false;\n${indent}}`
    );
  });
  const dispatch = names.map((n) => `\n${stmtIndent}if (this.${n}(${args}) !== false) return;`).join("");
  const edits = [
    [stmts[runs[0][0]].getFullStart(), stmts[tailAt - 1].end, dispatch],
    [m.end, m.end, out.join("")],
  ];
  writeFileSync(SRC, applyEdits(text, edits, tag));
  console.log(`${tag}: ${what} cut into ${names.join(", ")}`);
}

/* The segment a dispatch statement calls: exactly
 * `if (this.<name>(...) !== false) return;`; null for any other. */
function dispatchTarget(s) {
  if (!ts.isIfStatement(s) || s.elseStatement) return null;
  const ret = s.thenStatement;
  if (!ts.isReturnStatement(ret) || ret.expression) return null;
  const c = s.expression;
  if (!ts.isBinaryExpression(c) || c.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return null;
  if (c.right.kind !== ts.SyntaxKind.FalseKeyword || !ts.isCallExpression(c.left)) return null;
  const callee = c.left.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.expression.kind !== ts.SyntaxKind.ThisKeyword) return null;
  return callee.name.text;
}

/* The annotation for a passed prologue binding: its own annotation, or
 * else the caller's `types[name]`, which must be a name emitter.ts
 * declares or imports (the one-file program cannot infer the binding's
 * type; the typecheck proves the annotation, and an annotation is erased,
 * so it never changes what runs). */
function typeName(d, m, types, checker, sf, tag, method) {
  if (d.type) return d.type.getText(sf);
  const name = Object.hasOwn(types, d.name.text) ? types[d.name.text] : undefined;
  if (name === undefined) throw new Error(`${tag}: ${method}: prologue binding ${d.name.text} has no annotation; name its type in \`types\``);
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || !checker.resolveName(name, m, ts.SymbolFlags.Type | ts.SymbolFlags.Alias, false)) {
    throw new Error(`${tag}: ${method}: ${d.name.text}'s type ${name} is not a type name emitter.ts declares or imports`);
  }
  return name;
}

/* Refuses a write to one of method `m`'s parameters anywhere in it: an
 * assignment, a compound assignment, an increment or decrement, or a
 * destructuring or for-in/of assignment target. */
function refuseParamWrites(m, checker, sf, tag, method) {
  const params = new Set(m.parameters.map((p) => checker.getSymbolAtLocation(p.name)));
  const isParam = (n) => ts.isIdentifier(n) && params.has(checker.getSymbolAtLocation(n));
  const refuse = (n) => {
    throw new Error(`${tag}: ${method}: ${n.getText(sf).slice(0, 60)} writes one of its parameters`);
  };
  const targets = (n, onName) => {
    if (ts.isParenthesizedExpression(n)) return targets(n.expression, onName);
    if (ts.isIdentifier(n)) return onName(n);
    if (ts.isArrayLiteralExpression(n) || ts.isObjectLiteralExpression(n)) ts.forEachChild(n, (k) => targets(k, onName));
    else if (ts.isSpreadElement(n) || ts.isSpreadAssignment(n)) targets(n.expression, onName);
    else if (ts.isShorthandPropertyAssignment(n)) onName(n.name);
    else if (ts.isPropertyAssignment(n)) targets(n.initializer, onName);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) targets(n.left, onName);
  };
  const visit = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      targets(n.left, (id) => isParam(id) && refuse(n));
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) {
      if (isParam(n.operand)) refuse(n);
    }
    if ((ts.isForInStatement(n) || ts.isForOfStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) {
      targets(n.initializer, (id) => isParam(id) && refuse(n));
    }
    ts.forEachChild(n, visit);
  };
  visit(m.body);
}

/* Refuses a discriminant other than `<parameter>.<name>`, and any file
 * under backend/ that assigns a property `<name>` (so the node a segment
 * re-reads still has the discriminant the method's switch matched). */
function refuseDiscriminantWrites(d, m, checker, sf, tag, method) {
  const ok = ts.isPropertyAccessExpression(d) && ts.isIdentifier(d.expression) && ts.isIdentifier(d.name)
    && m.parameters.some((p) => checker.getSymbolAtLocation(p.name) === checker.getSymbolAtLocation(d.expression));
  if (!ok) throw new Error(`${tag}: ${method}: the discriminant ${d.getText(sf)} is not a property read off a parameter`);
  const write = new RegExp(`\\.${d.name.text}\\s*([-+*/%&|^]|\\*\\*|<<|>>>?|&&|\\|\\||\\?\\?)?=(?!=)`);
  for (const file of walk("packages/compiler/src/backend")) {
    const hit = readFileSync(file, "utf8").split("\n").findIndex((l) => write.test(l));
    if (hit >= 0) throw new Error(`${tag}: ${file}:${hit + 1} assigns a property ${d.name.text}, which a segment re-reads as its discriminant`);
  }
}

function collapse(s) {
  return s.replace(/\s+/g, " ");
}
