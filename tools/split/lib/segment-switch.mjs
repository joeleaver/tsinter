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
 * emitter.ts (moved by a later step), it does nothing.
 *
 * A VOID METHOD (return type `void`, such as walkExprValue: its clauses
 * end in a bare `return;`, so they cannot report a match) is cut by
 * ROUTING instead (routeSwitchMethod below). The method keeps its
 * statements before the switch (its prologue) and its switch, but each
 * segment's run of clauses is replaced, in place, by one clause listing
 * the run's labels in order that calls the segment and returns:
 *
 *   case "a":
 *   case "b":
 *     this.segA(e);
 *     return;
 *
 * Each segment is a new method with the same parameters and `void`,
 * holding a verbatim copy of the prologue bindings the run references and
 * a switch with the same discriminant over the run's clauses, copied
 * verbatim (leading comments included), with no default. The default
 * clause, and any clause named in `keep` (with the empty clauses of its
 * label group), stay verbatim in the method's own switch. The method's
 * switch thus still lists every label, so an exhaustiveness check in its
 * default (`const rest: never = e`) still holds.
 *
 * A prologue binding that no statement left in the method reads (every
 * clause that read it went to a segment) leaves the method, with its
 * leading comments (a binding is a pure read, see below, so reading it
 * once fewer changes nothing).
 *
 * Statements after the switch (its tail) stay in the method, verbatim:
 * they run when the default clause, which stays too, falls out of the
 * switch, and a routed clause, like the clause it replaces (see below),
 * never does.
 *
 * Routing a label to a segment that switches on it again runs the same
 * clause exactly when the discriminant reads the same twice and the
 * clause never falls out of its segment. So it refuses unless:
 *   - the parameters are plain names, as above;
 *   - the discriminant is a name or a property read, as above;
 *   - every prologue statement either is a `const` binding as above (a
 *     literal or a read off `this`) or declares nothing (no binding,
 *     function, class, enum, namespace or type); a segment copies only
 *     the bindings it uses, and only a binding after every statement of
 *     the other kind (so its copy, evaluated when the segment starts,
 *     reads what the original read); no moved clause references any other
 *     local of the method;
 *   - the labels are distinct string literals, the default clause is the
 *     last clause, and no clause declares a `var` outside a nested
 *     function (as above);
 *   - every other clause is one block, or an unbraced statement list that
 *     declares nothing at its top level (as above), with no
 *     `break`/`continue` that leaves it, whose end cannot be reached: it
 *     ends in a `return` or `throw`, or a block, an `if` with an `else`, a
 *     `try` or a `switch` (with a default and no `break` out of it) whose
 *     ends cannot be reached (so it never falls through to the next
 *     clause, which may be in another segment); or else it is EMPTY, in a
 *     label group, as above;
 *   - every clause but the default is in exactly one segment or kept: a
 *     segment runs from its first label to the next segment's first label,
 *     the next kept group, or the default, whichever comes first, and no
 *     segment starts inside a label group or at a kept clause.
 * On a tree where every segment is routed, it does nothing. */
import ts from "typescript";
import { writeFileSync } from "node:fs";
import { SRC, applyEdits, loadEmitter, memberName } from "./assembler-parts.mjs";

/* `method`: the Assembler method to cut. `segments`: in order, each
 * { name (the new method), first (the string label of its first clause),
 * doc (its doc comment's text, without the opening and closing) }; the
 * first segment's `first` is the switch's first label. `keep` (a void
 * method's only): the labels of clauses that stay in its own switch. */
export function segmentSwitchMethod({ tag, method, segments, keep }) {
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
  if (m.type?.kind === ts.SyntaxKind.VoidKeyword) {
    routeSwitchMethod({ tag, method, segments, keep: keep ?? [], m, params, existing, text, checker, psf });
    return;
  }
  if (keep !== undefined) throw new Error(`${tag}: ${method}: keep is only for a void method`);
  const dispatcher =dispatcherBody(names, params, indentOf(text, m.getStart(psf)));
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

/* A void method cut by routing (the header's VOID METHOD), with what
 * segmentSwitchMethod has already read: `m` the method, `params` its
 * parameter names, `existing` the segment names the class already has. */
function routeSwitchMethod({ tag, method, segments, keep, m, params, existing, text, checker, psf }) {
  const names = segments.map((s) => s.name);
  const args = params.join(", ");
  // The prologue, the switch (the body's last top-level switch), and the
  // tail after it (unit E12: walkStmt's), which stays where it is.
  const bodyStmts = [...m.body.statements];
  const swAt = bodyStmts.findLastIndex((s) => ts.isSwitchStatement(s));
  if (swAt < 0) throw new Error(`${tag}: ${method}'s body has no switch`);
  const stmts = bodyStmts.slice(0, swAt);
  const sw = bodyStmts[swAt];
  const clauses = [...sw.caseBlock.clauses];

  // Already routed: the switch has, for every segment, a clause that only
  // calls it and returns.
  const routed = new Set(clauses.map((c) => routeTarget(c, args, psf)).filter((n) => names.includes(n)));
  if (routed.size === names.length) {
    console.log(`${tag}: Assembler.${method} already routes to its segments; nothing to do`);
    return;
  }
  if (routed.size > 0) throw new Error(`${tag}: ${method} routes to ${[...routed].join(", ")} but not to every segment: start from a fresh checkout`);
  if (existing.length > 0) throw new Error(`${tag}: Assembler already has ${existing.join(", ")}: start from a fresh checkout`);
  if (m.typeParameters || m.modifiers?.length || m.asteriskToken) throw new Error(`${tag}: ${method} has type parameters, modifiers or is a generator`);
  if (!isPureRead(sw.expression)) throw new Error(`${tag}: ${method}: the discriminant ${sw.expression.getText(psf)} is not a name or property read`);

  // The prologue: pure const bindings, and statements that declare
  // nothing. A segment may copy a binding after the last of the latter.
  const isPureConst = (s) => {
    if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const) || s.declarationList.declarations.length !== 1) return false;
    const d = s.declarationList.declarations[0];
    return ts.isIdentifier(d.name) && !!d.initializer && !d.type && isPureInit(d.initializer);
  };
  let lastOther = -1;
  stmts.forEach((s, i) => {
    if (isPureConst(s)) return;
    let d = s;
    while (ts.isLabeledStatement(d)) d = d.statement;
    if (ts.isVariableStatement(d) || ts.isDeclarationStatement(d)) {
      throw new Error(`${tag}: ${method}: prologue statement ${s.getText(psf).slice(0, 60)} declares something other than a const bound to a literal or a read off this`);
    }
    lastOther = i;
  });
  const prelude = stmts
    .filter((s, i) => i > lastOther && isPureConst(s))
    .map((s) => ({ stmt: s, symbol: checker.getSymbolAtLocation(s.declarationList.declarations[0].name) }));
  const copyable = new Set(prelude.map((p) => p.symbol));

  // The clauses.
  const def = clauses.at(-1);
  if (!def || !ts.isDefaultClause(def) || clauses.filter(ts.isDefaultClause).length !== 1) {
    throw new Error(`${tag}: ${method}: the switch's one default clause is not its last`);
  }
  const defIdx = clauses.length - 1;
  const labels = new Map(); // label → clause index
  clauses.slice(0, -1).forEach((c, i) => {
    if (!ts.isStringLiteral(c.expression)) throw new Error(`${tag}: ${method}: case ${c.expression.getText(psf)} is not a string literal`);
    if (labels.has(c.expression.text)) throw new Error(`${tag}: ${method}: case ${c.expression.text} appears twice`);
    labels.set(c.expression.text, i);
    if (c.statements.length === 0) {
      if (i + 1 === defIdx) throw new Error(`${tag}: ${method}: empty case ${c.expression.text} falls into the default clause`);
      return;
    }
    checkRouteClause(c, `${method} case ${c.expression.text}`, psf, tag);
  });
  refuseVar(def, `${method}'s default clause`, psf, tag);

  // The kept groups: a kept clause and the empty clauses falling into it.
  const kept = new Set();
  for (const label of keep) {
    if (!labels.has(label)) throw new Error(`${tag}: keep: ${method} has no case ${label}`);
    let i = labels.get(label);
    if (clauses[i].statements.length === 0) throw new Error(`${tag}: keep: case ${label} is an empty clause of a label group; name the clause it falls into`);
    kept.add(i);
    while (i > 0 && clauses[i - 1].statements.length === 0) kept.add(--i);
  }

  // The segments' clause ranges [from, to).
  const starts = segments.map(({ name, first }) => {
    if (!labels.has(first)) throw new Error(`${tag}: segment ${name}: ${method} has no case ${first}`);
    const i = labels.get(first);
    if (kept.has(i)) throw new Error(`${tag}: segment ${name} starts at kept case ${first}`);
    if (i > 0 && clauses[i - 1].statements.length === 0) {
      throw new Error(`${tag}: segment ${name} starts inside a label group (after empty case ${clauses[i - 1].expression.text})`);
    }
    return i;
  });
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] <= starts[i - 1]) throw new Error(`${tag}: segment ${names[i]} does not start after segment ${names[i - 1]}`);
  }
  const runs = starts.map((from, k) => {
    const limit = k + 1 < starts.length ? starts[k + 1] : defIdx;
    let to = from;
    while (to < limit && !kept.has(to)) to++;
    return [from, to];
  });
  const covered = new Set(kept);
  for (const [from, to] of runs) for (let i = from; i < to; i++) covered.add(i);
  for (let i = 0; i < defIdx; i++) {
    if (!covered.has(i)) throw new Error(`${tag}: ${method} case ${clauses[i].expression.text} is in no segment and not kept`);
  }

  const indent = indentOf(text, m.getStart(psf));
  const clauseIndent = indentOf(text, clauses[0].getStart(psf));
  const sig = `(${m.parameters.map((p) => p.getText(psf)).join(", ")}): ${m.type.getText(psf)}`;
  const switchHead = text.slice(sw.getStart(psf), sw.caseBlock.getStart(psf) + 1); // `switch (x) {`
  const switchTail = text.slice(def.end, sw.end); // the close of the case block and of the switch
  const edits = [];
  const out = runs.map(([from, to], k) => {
    const seg = segments[k];
    const run = clauses.slice(from, to);
    const used = new Set();
    for (const c of run) collectSymbols(c, checker, used);
    collectSymbols(sw.expression, checker, used);
    // No local of the method but its parameters and the bindings a
    // segment copies may reach the run from outside it. The method itself
    // is a class member, not a local (a clause that recurses, as
    // walkStmt's do through `this.walkStmt`, names it).
    for (const s of used) {
      for (const d of s.declarations ?? []) {
        if (d === m) continue;
        const inMethod = d.pos >= m.pos && d.end <= m.end;
        const inRun = d.pos >= run[0].pos && d.end <= run.at(-1).end;
        if (inMethod && !inRun && !m.parameters.includes(d) && !copyable.has(s)) {
          throw new Error(`${tag}: segment ${seg.name}: ${method}'s local ${s.name} is used in it but declared outside it, and is not a binding a segment can copy`);
        }
      }
    }
    const lead = prelude.filter((p) => used.has(p.symbol)).map((p) => text.slice(p.stmt.getFullStart(), p.stmt.end));
    const body = text.slice(run[0].getFullStart(), run.at(-1).end);
    const doc = `${indent}/** ${seg.doc.split("\n").join(`\n${indent} * `)} */`;
    const route = run.map((c) => `${clauseIndent}case ${c.expression.getText(psf)}:`).join("\n");
    edits.push([run[0].getFullStart(), run.at(-1).end, `${from === 0 ? "\n" : "\n\n"}${route}\n${clauseIndent}  this.${seg.name}(${args});\n${clauseIndent}  return;`]);
    return `\n\n${doc}\n${indent}${seg.name}${sig} {${lead.join("")}\n${indent}  ${switchHead}${body}${switchTail}\n${indent}}`;
  });
  // A prologue binding the method itself no longer reads (every clause
  // that read it went to a segment, which copies it) leaves the method
  // (unit E12: walkStmt's `code`): it is a pure read, as above, so reading
  // it once fewer changes nothing, and a binding nothing reads fails lint.
  const stays = [...stmts, sw.expression, ...clauses.filter((c, i) => kept.has(i) || i === defIdx), ...bodyStmts.slice(swAt + 1)];
  for (const p of prelude) {
    const read = new Set();
    for (const n of stays) if (n !== p.stmt) collectSymbols(n, checker, read);
    if (read.has(p.symbol)) continue;
    if (ts.getTrailingCommentRanges(text, p.stmt.end)?.length) throw new Error(`${tag}: ${method}: a comment trails ${p.stmt.getText(psf)}`);
    edits.push([p.stmt.getFullStart(), p.stmt.end, ""]);
  }
  edits.push([m.end, m.end, out.join("")]);
  writeFileSync(SRC, applyEdits(text, edits, tag));
  console.log(`${tag}: Assembler.${method} routes to ${names.join(", ")}`);
}

/* The method a routing clause calls: a case clause whose statements are
 * exactly `this.<name>(<args>);` and `return;`; null for any other clause. */
export function routeTarget(c, args, sf) {
  if (!ts.isCaseClause(c) || c.statements.length !== 2) return null;
  const [call, ret] = c.statements;
  if (!ts.isReturnStatement(ret) || ret.expression) return null;
  if (!ts.isExpressionStatement(call) || !ts.isCallExpression(call.expression)) return null;
  const callee = call.expression.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.expression.kind !== ts.SyntaxKind.ThisKeyword || !ts.isIdentifier(callee.name)) return null;
  if (call.expression.arguments.map((a) => a.getText(sf)).join(", ") !== args) return null;
  return callee.name.text;
}

/* A routed (void) case clause: one block, or an unbraced statement list
 * that declares nothing at its top level; no `break`/`continue` leaves it
 * and no `var` hoists out of it (as checkClause), and its end cannot be
 * reached, so it never falls through to the next clause. */
export function checkRouteClause(c, what, sf, tag) {
  const braced = c.statements.length === 1 && ts.isBlock(c.statements[0]);
  if (!braced) refuseTopDecls(c, what, sf, tag);
  refuseLeaving(c, what, sf, tag, () => {});
  refuseVar(c, what, sf, tag);
  if (!listEndsAbruptly(c.statements)) throw new Error(`${tag}: ${what} can reach its end, falling through to the next clause`);
}

/* Whether the end of a statement list cannot be reached: its last
 * statement's cannot. Conservative: false when unsure. */
export function listEndsAbruptly(stmts) {
  return stmts.length > 0 && endsAbruptly(stmts.at(-1));
}

/* Whether the end of statement `s` cannot be reached (it always returns or
 * throws, or jumps elsewhere). Conservative: false when unsure (a loop, a
 * labeled statement, a `break`, a call that never returns). */
export function endsAbruptly(s) {
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s)) return true;
  if (ts.isBlock(s)) return listEndsAbruptly(s.statements);
  if (ts.isIfStatement(s)) return !!s.elseStatement && endsAbruptly(s.thenStatement) && endsAbruptly(s.elseStatement);
  if (ts.isTryStatement(s)) {
    if (s.finallyBlock && endsAbruptly(s.finallyBlock)) return true;
    return endsAbruptly(s.tryBlock) && (!s.catchClause || endsAbruptly(s.catchClause.block));
  }
  if (ts.isSwitchStatement(s)) {
    // Each clause ends abruptly or falls into the next, so the last decides,
    // when no label is left unmatched (a default) and nothing breaks out.
    const cs = s.caseBlock.clauses;
    return cs.some(ts.isDefaultClause) && !jumpsOut(s.caseBlock) && listEndsAbruptly(cs.at(-1).statements);
  }
  return false;
}

/* Whether a `break`/`continue` in `node` (outside a nested function or
 * class) jumps out of it: unlabeled and not inside a loop (or, for a
 * `break`, a switch) within it, or to a label not declared within it. */
function jumpsOut(node) {
  let out = false;
  const visit = (n, labels, inLoop, inSwitch) => {
    if (out || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isBreakStatement(n) || ts.isContinueStatement(n)) {
      const inside = n.label ? labels.has(n.label.text) : ts.isBreakStatement(n) ? inLoop || inSwitch : inLoop;
      if (!inside) out = true;
    }
    const nextLabels = ts.isLabeledStatement(n) ? new Set([...labels, n.label.text]) : labels;
    const loop = inLoop || ts.isIterationStatement(n, false);
    const sw = inSwitch || ts.isSwitchStatement(n);
    ts.forEachChild(n, (k) => visit(k, nextLabels, loop, sw));
  };
  ts.forEachChild(node, (k) => visit(k, new Set(), false, false));
  return out;
}

function dispatcherBody(names, params, indent) {
  const args = params.join(", ");
  const calls = names.map((n) => `${indent}    this.${n}(${args})`).join(" ||\n");
  return `{\n${indent}  return (\n${calls}\n${indent}  );\n${indent}}`;
}

export function indentOf(text, pos) {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  const ws = text.slice(lineStart, pos);
  if (!/^[ ]*$/.test(ws)) throw new Error(`segment-switch: position ${pos} does not start a line`);
  return ws;
}

/* A name, or a chain of property reads off a name or `this`. */
export function isPureRead(e) {
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword) return true;
  return ts.isPropertyAccessExpression(e) && !e.questionDotToken && ts.isIdentifier(e.name) && isPureRead(e.expression);
}

/* A string, number or no-substitution template literal, or a property
 * read off `this`. */
export function isPureInit(e) {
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
  if (!braced) refuseTopDecls(c, what, sf, tag);
  const lastStmt = stmts.at(-1);
  if (!lastStmt || !isReturnTrue(lastStmt)) throw new Error(`${tag}: ${what} does not end with return true`);
  refuseLeaving(c, what, sf, tag, (n) => {
    if (!isReturnTrue(n)) throw new Error(`${tag}: ${what}: ${n.getText(sf)} returns other than true`);
  });
  refuseVar(c, what, sf, tag);
}

/* Refuses a declaration of any kind at the top level of unbraced clause
 * `c`: it is scoped to the whole switch, so other clauses could see it. */
export function refuseTopDecls(c, what, sf, tag) {
  for (const s of c.statements) {
    let d = s;
    while (ts.isLabeledStatement(d)) d = d.statement;
    if (ts.isVariableStatement(d) || ts.isDeclarationStatement(d)) {
      throw new Error(`${tag}: ${what} is not one block and declares ${d.getText(sf).slice(0, 60)} at the switch's scope`);
    }
  }
}

/* Refuses a `break`/`continue` in clause `c` (outside a nested function or
 * class) that leaves it, and calls `onReturn` on each `return` there. */
export function refuseLeaving(c, what, sf, tag, onReturn) {
  const visit = (n, labels, inLoop, inSwitch) => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isReturnStatement(n)) onReturn(n);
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
}

/* Refuses a `var` anywhere in `node` outside a nested function or class
 * (those scope their own): it hoists to the method's scope, which every
 * clause of the switch shares, so a segment cut could separate it from a
 * clause that uses it. */
export function refuseVar(node, what, sf, tag) {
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

export function collectSymbols(node, checker, out) {
  const visit = (n) => {
    if (ts.isIdentifier(n)) {
      const s = checker.getSymbolAtLocation(n);
      if (s) out.add(s);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
}
