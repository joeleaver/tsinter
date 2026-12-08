/* Cutting the switch nested in one case clause of an Assembler method's
 * switch (walkExprValue's `case "jsOp": { const op = e.op; switch (op)
 * {...} }`), too long for a part file of its own, into segments by
 * ROUTING (unit E10b), as lib/segment-switch.mjs routes a void method's
 * own switch. Run on emitter.ts before lib/method-move-unit.mjs moves the
 * segments into parts.
 *
 * The clause stays where it is, with its prologue and its inner switch,
 * but each segment's run of the inner switch's clauses is replaced, in
 * place, by one clause that lists the run's labels in order, calls the
 * segment and returns:
 *
 *   case "jsOp": {
 *     const op = e.op;
 *     switch (op) {
 *       case "a":
 *       case "b":
 *         this.segA(e);
 *         return;
 *       ...
 *       default: { const rest: never = op; ... }   (verbatim)
 *     }
 *   }
 *
 * The inner default clause stays verbatim, and the inner switch still
 * lists every label, so its exhaustiveness check still holds. Each
 * segment is a new method with the method's parameters and `void`, that
 * nests its run exactly as the clause did, every wrapper a verbatim copy:
 *
 *   segA(e: WExpr): void {
 *     const code = this.fn.code;        (the method prologue's, if used)
 *     switch (e.kind) {
 *       case "jsOp": {
 *         const op = e.op;              (the clause's prologue)
 *         switch (op) {
 *           case "a": {...}             (the run, verbatim)
 *           case "b": {...}
 *         }
 *       }
 *     }
 *   }
 *
 * so TypeScript narrows inside the run as it did in the clause, at the
 * same depth. Routing a label there runs the same clause exactly when the
 * outer and inner discriminants read the same again and the clause never
 * falls out of its segment. So it refuses unless:
 *   - the method is as lib/segment-if-chain.mjs's loadSwitchClause needs
 *     (void, plain typed parameters never assigned, its body ending with a
 *     switch on a name or property read), and its outer switch's last
 *     clause is its default;
 *   - the clause is one block: `const` bindings of a plain name (the
 *     clause prologue), each bound to a literal or a property read off
 *     `this` or a parameter, and then the inner switch, whose discriminant
 *     is a name or a property read. The segment copies every clause
 *     prologue binding verbatim; nothing has run between the original's
 *     reads and the copy's but these reads and the two switches' label
 *     tests, so they read the same values;
 *   - every method prologue statement either is a `const` bound to a
 *     literal or a read off `this`, or declares nothing; a segment copies
 *     the bindings it uses, and only ones after every statement of the
 *     other kind (lib/segment-switch.mjs's rule for a routed method);
 *   - the inner labels are distinct string literals, the inner default is
 *     the last clause, no clause declares a `var` outside a nested
 *     function, and every other clause is one block or an unbraced list
 *     that declares nothing at its top level, with no `break`/`continue`
 *     that leaves it, whose end cannot be reached (segment-switch's
 *     checkRouteClause), or is empty, in a label group not falling into
 *     the default;
 *   - the segments cover every inner clause but the default, in order, each
 *     from its first label to the next segment's, none starting inside a
 *     label group;
 *   - no run uses a local of the method declared outside it but the
 *     parameters and the bindings the segment copies.
 * On a tree where every segment is routed, or the method is no longer in
 * emitter.ts, it does nothing. */
import ts from "typescript";
import { writeFileSync } from "node:fs";
import { SRC, applyEdits, memberName } from "./assembler-parts.mjs";
import { loadSwitchClause } from "./segment-if-chain.mjs";
import {
  checkRouteClause,
  collectSymbols,
  indentOf,
  isPureInit,
  isPureRead,
  refuseVar,
  routeTarget,
} from "./segment-switch.mjs";

/* `method`, `label`: the method and the label of the clause whose inner
 * switch is cut. `segments`: in order, each { name (the new method),
 * first (the string label of its first inner clause), doc (its doc
 * comment's text, without the opening and closing) }; the first segment's
 * `first` is the inner switch's first label. */
export function segmentInnerSwitch({ tag, method, label, segments }) {
  const loaded = loadSwitchClause(tag, method, label);
  if (loaded === null) {
    console.log(`${tag}: Assembler.${method} is no longer in emitter.ts; nothing to cut`);
    return;
  }
  const { text, checker, psf, cls, m, sw, clause } = loaded;
  const what = `${method} case ${label}`;
  const names = segments.map((s) => s.name);
  const args = m.parameters.map((p) => p.name.text).join(", ");

  // The clause: one block, its prologue, then the inner switch.
  if (clause.statements.length !== 1 || !ts.isBlock(clause.statements[0])) throw new Error(`${tag}: ${what} is not one block`);
  const block = clause.statements[0];
  const inner = block.statements.at(-1);
  if (!inner || !ts.isSwitchStatement(inner)) throw new Error(`${tag}: ${what}'s block does not end with a switch`);
  const clauses = [...inner.caseBlock.clauses];

  // Already routed.
  const routed = new Set(clauses.map((c) => routeTarget(c, args, psf)).filter((n) => names.includes(n)));
  if (routed.size === names.length) {
    console.log(`${tag}: ${what}'s inner switch already routes to its segments; nothing to do`);
    return;
  }
  if (routed.size > 0) throw new Error(`${tag}: ${what} routes to ${[...routed].join(", ")} but not to every segment: start from a fresh checkout`);
  const existing = names.filter((n) => cls.members.some((x) => memberName(x) === n));
  if (existing.length > 0) throw new Error(`${tag}: Assembler already has ${existing.join(", ")}: start from a fresh checkout`);
  if (!isPureRead(inner.expression)) throw new Error(`${tag}: ${what}: the inner discriminant ${inner.expression.getText(psf)} is not a name or property read`);
  const outerDef = sw.caseBlock.clauses.at(-1);
  if (!ts.isDefaultClause(outerDef)) throw new Error(`${tag}: ${method}'s switch does not end with its default clause`);

  // The clause prologue: pure const bindings, all copied.
  const params = new Set(m.parameters.map((p) => checker.getSymbolAtLocation(p.name)));
  const clauseLead = block.statements.slice(0, -1).map((s) => {
    const d = pureConst(s, (root) => ts.isIdentifier(root) && params.has(checker.getSymbolAtLocation(root)));
    if (!d) throw new Error(`${tag}: ${what}: ${s.getText(psf).slice(0, 60)} is not a const bound to a literal or a read off this or a parameter`);
    return { stmt: s, symbol: checker.getSymbolAtLocation(d.name) };
  });

  // The method prologue: pure consts after every statement that declares
  // nothing may be copied (segment-switch's routed-method rule).
  const stmts = m.body.statements.slice(0, -1);
  let lastOther = -1;
  stmts.forEach((s, i) => {
    if (pureConst(s, () => false)) return;
    let d = s;
    while (ts.isLabeledStatement(d)) d = d.statement;
    if (ts.isVariableStatement(d) || ts.isDeclarationStatement(d)) {
      throw new Error(`${tag}: ${method}: prologue statement ${s.getText(psf).slice(0, 60)} declares something other than a const bound to a literal or a read off this`);
    }
    lastOther = i;
  });
  const methodLead = stmts
    .filter((s, i) => i > lastOther && pureConst(s, () => false))
    .map((s) => ({ stmt: s, symbol: checker.getSymbolAtLocation(s.declarationList.declarations[0].name) }));
  const copyable = new Set([...clauseLead, ...methodLead].map((p) => p.symbol));

  // The inner clauses.
  const def = clauses.at(-1);
  if (!def || !ts.isDefaultClause(def) || clauses.filter(ts.isDefaultClause).length !== 1) {
    throw new Error(`${tag}: ${what}: the inner switch's one default clause is not its last`);
  }
  const defIdx = clauses.length - 1;
  const labels = new Map(); // label → clause index
  clauses.slice(0, -1).forEach((c, i) => {
    if (!ts.isStringLiteral(c.expression)) throw new Error(`${tag}: ${what}: case ${c.expression.getText(psf)} is not a string literal`);
    if (labels.has(c.expression.text)) throw new Error(`${tag}: ${what}: case ${c.expression.text} appears twice`);
    labels.set(c.expression.text, i);
    if (c.statements.length === 0) {
      if (i + 1 === defIdx) throw new Error(`${tag}: ${what}: empty case ${c.expression.text} falls into the default clause`);
      return;
    }
    checkRouteClause(c, `${what} case ${c.expression.text}`, psf, tag);
  });
  refuseVar(def, `${what}'s inner default clause`, psf, tag);

  // The runs [from, to).
  const starts = segments.map(({ name, first }) => {
    if (!labels.has(first)) throw new Error(`${tag}: segment ${name}: ${what} has no inner case ${first}`);
    const i = labels.get(first);
    if (i > 0 && clauses[i - 1].statements.length === 0) {
      throw new Error(`${tag}: segment ${name} starts inside a label group (after empty case ${clauses[i - 1].expression.text})`);
    }
    return i;
  });
  if (starts[0] !== 0) throw new Error(`${tag}: segment ${names[0]} does not start at ${what}'s first inner case`);
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] <= starts[i - 1]) throw new Error(`${tag}: segment ${names[i]} does not start after segment ${names[i - 1]}`);
  }
  const runs = starts.map((from, k) => [from, k + 1 < starts.length ? starts[k + 1] : defIdx]);

  // The segments, and the routing clauses.
  const indent = indentOf(text, m.getStart(psf));
  const swIndent = indentOf(text, sw.getStart(psf));
  const caseIndent = indentOf(text, clause.getStart(psf));
  const innerIndent = indentOf(text, inner.getStart(psf));
  const clauseIndent = indentOf(text, clauses[0].getStart(psf));
  const sig = `(${m.parameters.map((p) => p.getText(psf)).join(", ")}): ${m.type.getText(psf)}`;
  const switchHead = text.slice(sw.getStart(psf), sw.caseBlock.getStart(psf) + 1); // `switch (e.kind) {`
  const switchTail = text.slice(outerDef.end, sw.end); // the outer switch's close
  const caseHead = text.slice(clause.getStart(psf), block.getStart(psf) + 1); // `case "a": {`
  const innerHead = text.slice(inner.getStart(psf), inner.caseBlock.getStart(psf) + 1); // `switch (op) {`
  const innerTail = text.slice(def.end, inner.end); // the inner switch's close
  const blockTail = text.slice(inner.end, block.end); // the clause block's close
  const edits = [];
  const out = runs.map(([from, to], k) => {
    const seg = segments[k];
    const run = clauses.slice(from, to);
    const used = new Set();
    for (const c of run) collectSymbols(c, checker, used);
    collectSymbols(inner.expression, checker, used);
    for (const p of clauseLead) collectSymbols(p.stmt, checker, used);
    collectSymbols(sw.expression, checker, used);
    for (const s of used) {
      for (const d of s.declarations ?? []) {
        const inMethod = d.pos >= m.pos && d.end <= m.end;
        const inRun = d.pos >= run[0].pos && d.end <= run.at(-1).end;
        if (inMethod && !inRun && !m.parameters.includes(d) && !copyable.has(s)) {
          throw new Error(`${tag}: segment ${seg.name}: ${method}'s local ${s.name} is used in it but declared outside it, and is not a binding a segment can copy`);
        }
      }
    }
    const lead = methodLead.filter((p) => used.has(p.symbol)).map((p) => text.slice(p.stmt.getFullStart(), p.stmt.end));
    const clauseCopy = clauseLead.map((p) => text.slice(p.stmt.getFullStart(), p.stmt.end)).join("");
    const body = text.slice(run[0].getFullStart(), run.at(-1).end);
    const doc = `${indent}/** ${seg.doc.split("\n").join(`\n${indent} * `)} */`;
    const route = run.map((c) => `${clauseIndent}case ${c.expression.getText(psf)}:`).join("\n");
    edits.push([run[0].getFullStart(), run.at(-1).end, `${from === 0 ? "\n" : "\n\n"}${route}\n${clauseIndent}  this.${seg.name}(${args});\n${clauseIndent}  return;`]);
    return (
      `\n\n${doc}\n${indent}${seg.name}${sig} {${lead.join("")}\n` +
      `${swIndent}${switchHead}\n${caseIndent}${caseHead}${clauseCopy}\n${innerIndent}${innerHead}${body}${innerTail}${blockTail}${switchTail}\n` +
      `${indent}}`
    );
  });
  edits.push([m.end, m.end, out.join("")]);
  writeFileSync(SRC, applyEdits(text, edits, tag));
  console.log(`${tag}: ${what}'s inner switch routes to ${names.join(", ")}`);
}

/* `s`'s declaration when it is a `const` of one plain name, unannotated,
 * bound to a literal or a read off `this` (segment-switch's isPureInit),
 * or to a chain of plain property reads off a name `isRoot` accepts. */
function pureConst(s, isRoot) {
  if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const) || s.declarationList.declarations.length !== 1) return null;
  const d = s.declarationList.declarations[0];
  if (!ts.isIdentifier(d.name) || !d.initializer || d.type) return null;
  if (isPureInit(d.initializer)) return d;
  let x = d.initializer;
  while (ts.isPropertyAccessExpression(x) && !x.questionDotToken && ts.isIdentifier(x.name)) x = x.expression;
  return x !== d.initializer && isRoot(x) ? d : null;
}
