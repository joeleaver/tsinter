/* Cutting the `switch`es of closures nested in one top-level function
 * (ir/validate.ts's validateFunction: checkExpr, checkStmt) into top-level
 * SEGMENT functions, before lib/module-split-unit.mjs moves them into
 * modules (unit V1). The closures read the host function's parameters
 * and locals; a top-level segment gets them from one CONTEXT object.
 *
 * ROUTING. A segment is a contiguous run of a closure's case clauses
 * (named by its first and last labels), copied verbatim (leading comments
 * included, at their original depth) into a new top-level function with
 * the closure's own parameter, after a context parameter:
 *
 *   function seg(cx: Ctx, e: IrExpr): void {
 *     const { err, expectType } = cx;
 *     switch (e.kind) {
 *       ...the run's clauses...
 *     }
 *   }
 *
 * In the closure the run is replaced, in place, by one clause listing the
 * run's labels in order that calls the segment and returns:
 *
 *   case "a":
 *   case "b":
 *     seg(cx, e);
 *     return;
 *
 * The closure's switch thus still lists every label (an exhaustiveness
 * check in its default still holds), and the default stays.
 *
 * THE CONTEXT. The host gets one new statement, `const cx: Ctx = { ... };`
 * listing every host binding a segment reads, in declaration order, and
 * the file gets `interface Ctx` (member types from the host's parameter
 * annotations or the unit's `types` table; typecheck proves them). A
 * segment destructures what it reads at its start. That reads the very
 * value the closure would have read exactly when the binding can never
 * change after `cx` is built, so the run refuses unless every binding a
 * moved clause references is a host parameter or function declaration
 * that nothing assigns, or a host `const`; a `let` (mutable host state)
 * refuses the clause (it stays in the closure). `cx` goes right after the
 * last such `const`'s declaration, and the run refuses if any statement
 * before it, as it evaluates (not inside a nested function), names a
 * host function or const whose body can reach `cx` (directly, or through
 * other host functions it names): a segment can only run after `cx`
 * exists.
 *
 * WHY ROUTING IS EXACT. The router reads the discriminant (a property of
 * the parameter) and the segment reads it again with nothing run in
 * between, so the same clause matches. A moved clause ends the same way in
 * both places: it may `break` the switch (the segment's switch is the
 * closure's, minus other clauses, and both functions end right after it),
 * `return;`, or throw. So it refuses unless:
 *   - the closure has one parameter, a plain name it never assigns, returns
 *     `void`, and its body is exactly one switch on `<param>.<prop>`
 *     (nothing after it, so a `return` and a `break` both end the call);
 *   - no moved clause declares a `var` (it hoists to the closure), has
 *     a top-level declaration while unbraced (scoped to the whole switch),
 *     returns a value, or has a `continue` or labeled jump that leaves it,
 *     or names `this` or `arguments` outside a nested function;
 *   - the last clause of each run, and every clause before a run, ends in
 *     an unlabeled `break`, a `return` or a `throw` (no fall-through
 *     across a cut), and a run never starts after an empty clause.
 *
 * CHAINS. A routed clause that is one block ending an ordered chain of
 * `if`s on one property of the parameter (`if (e.fn === "x") {...}`, or
 * `e.fn.startsWith("x")`, first operand of any ||/&&) is cut further:
 * each chain segment (named by the key of its first `if`) is a run of the
 * chain's statements, copied verbatim into
 *
 *   function chainSeg(cx: Ctx, e: IrExpr, sig: T): boolean {
 *     const { err } = cx;
 *     switch (e.kind) {
 *       case "libCall": {
 *         ...the run...
 *         return true;
 *       }
 *     }
 *     return false;
 *   }
 *
 * and replaced in the clause by `if (!chainSeg(cx, e, sig)) break;`. The
 * clause's statements before the chain (its prefix) and after it (its
 * tail: the first statement that is not such an `if`) stay. A run falls
 * off its end (true: the clause goes on with the next statement, as in
 * the original) or executes an unlabeled `break` of the switch (false:
 * the clause breaks, as the original did). So a run may not `return`,
 * `continue` or jump to a label outside it, nor declare at its top level.
 * Prefix `const`s a run reads are passed by value (the very value), typed
 * from `chain.types`. The segment re-reads the discriminant after earlier
 * runs ran, so the unit must prove nothing assigns it
 * (refuseAssignedProperty below).
 *
 * Every check is made on the original text; the result is new text only.
 * The unit writes nothing here. */
import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { oneFileHost } from "./assembler-parts.mjs";
import { indentOf, refuseTopDecls, refuseVar } from "./segment-switch.mjs";

/* A one-file type checker over `text` (as `file`). */
export function loadText(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [file],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  return { checker: program.getTypeChecker(), psf: program.getSourceFile(file) };
}

/* Refuses any assignment (plain, compound, ++/--, destructuring target) to
 * a property named `prop` in a .ts file under `dir`. */
export function refuseAssignedProperty(dir, prop, tag) {
  const files = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) files.push(p);
    }
  };
  walk(dir);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (n) => {
      if (isWriteTarget(n) && (ts.isPropertyAccessExpression(n) ? n.name.text === prop
        : ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === prop)) {
        throw new Error(`${tag}: ${file} assigns .${prop} (${n.getText(sf)}); the discriminant could change between reads`);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return files.length;
}

function isWriteTarget(n) {
  const p = n.parent;
  if (!p) return false;
  if (ts.isBinaryExpression(p) && p.left === n) {
    const k = p.operatorToken.kind;
    return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
  }
  if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
  if (ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadElement(p)) {
    let q = p;
    while (q && (ts.isObjectLiteralExpression(q) || ts.isArrayLiteralExpression(q) || ts.isPropertyAssignment(q) ||
      ts.isShorthandPropertyAssignment(q) || ts.isSpreadElement(q) || ts.isParenthesizedExpression(q))) {
      const up = q.parent;
      if (up && ts.isBinaryExpression(up) && up.left === q && up.operatorToken.kind === ts.SyntaxKind.EqualsToken) return true;
      if (up && (ts.isForOfStatement(up) || ts.isForInStatement(up)) && up.initializer === q) return true;
      q = up;
    }
  }
  return false;
}

const symbolOf = (checker, id) =>
  ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
    ? checker.getShorthandAssignmentValueSymbol(id.parent)
    : checker.getSymbolAtLocation(id);

/* The host's bindings: name → { kind: "param" | "func" | "const" | "let",
 * decl, stmt (its statement in the host body; none for a parameter),
 * index (declaration order) }. */
function hostScope(host, tag) {
  const scope = new Map();
  let index = 0;
  for (const p of host.parameters) {
    if (!ts.isIdentifier(p.name) || p.dotDotDotToken) throw new Error(`${tag}: host parameter ${p.name.getText()} is not a plain name`);
    scope.set(p.name.text, { kind: "param", decl: p, index: index++ });
  }
  for (const s of host.body.statements) {
    if (ts.isFunctionDeclaration(s)) scope.set(s.name.text, { kind: "func", decl: s, stmt: s, index: index++ });
    else if (ts.isVariableStatement(s)) {
      const kind = s.declarationList.flags & ts.NodeFlags.Const ? "const" : s.declarationList.flags & ts.NodeFlags.Let ? "let" : "var";
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) throw new Error(`${tag}: host binding ${d.name.getText()} is a pattern`);
        scope.set(d.name.text, { kind, decl: d, stmt: s, index: index++ });
      }
    } else if (ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) {
      throw new Error(`${tag}: host declares ${s.name?.text}; not handled`);
    }
  }
  return scope;
}

/* The host bindings (names) referenced under `root`, skipping `skip`. */
function hostRefs(root, scope, checker, skip = new Set()) {
  const byDecl = new Map([...scope].map(([n, b]) => [b.decl, n]));
  const out = new Set();
  const visit = (n) => {
    if (skip.has(n)) return;
    if (ts.isIdentifier(n)) {
      for (const d of symbolOf(checker, n)?.declarations ?? []) if (byDecl.has(d)) out.add(byDecl.get(d));
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
}

/* Refuses an assignment to a host parameter or function anywhere in it. */
function refuseHostAssignments(host, scope, checker, tag) {
  const fixed = new Map([...scope].filter(([, b]) => b.kind === "param" || b.kind === "func").map(([n, b]) => [b.decl, n]));
  const visit = (n) => {
    if (ts.isIdentifier(n) && isWriteTarget(n)) {
      for (const d of symbolOf(checker, n)?.declarations ?? []) {
        if (fixed.has(d)) throw new Error(`${tag}: ${fixed.get(d)} is assigned (${n.parent.getText().slice(0, 60)})`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(host.body);
}

/* Refuses, outside nested functions: `this`/`arguments` (outside a nested
 * non-arrow function), a `continue` or labeled jump leaving `node`, and a
 * `return` with a value (or any `return` when `noReturn`). An unlabeled
 * `break` is allowed: one not inside a loop or switch of `node` breaks the
 * switch `node` belongs to, which the segment reproduces. */
function refuseJumps(node, what, sf, tag, { noReturn = false } = {}) {
  // inFn: inside any nested function (its returns and jumps are its own);
  // inThisFn: inside a nested non-arrow function (its own this/arguments).
  const visit = (n, labels, inLoop, inFn, inThisFn) => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) {
      const arrow = ts.isArrowFunction(n);
      ts.forEachChild(n, (k) => visit(k, labels, inLoop, true, inThisFn || !arrow));
      return;
    }
    if (!inThisFn && (n.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(n) && n.text === "arguments"))) {
      throw new Error(`${tag}: ${what} reads ${n.getText(sf)}`);
    }
    if (!inFn && ts.isReturnStatement(n) && (noReturn || n.expression)) {
      throw new Error(`${tag}: ${what}: ${n.getText(sf).slice(0, 60)} (a return here is not handled)`);
    }
    if (!inFn && (ts.isBreakStatement(n) || ts.isContinueStatement(n))) {
      const ok = n.label ? labels.has(n.label.text) : ts.isBreakStatement(n) ? true : inLoop;
      if (!ok) throw new Error(`${tag}: ${what}: ${n.getText(sf)} leaves it`);
    }
    const nextLabels = ts.isLabeledStatement(n) ? new Set([...labels, n.label.text]) : labels;
    ts.forEachChild(n, (k) => visit(k, nextLabels, inLoop || ts.isIterationStatement(n, false), inFn, inThisFn));
  };
  visit(node, new Set(), false, false, false);
}

/* Whether a statement list ends in an unlabeled `break`, a `return` or a
 * `throw` (directly, or as the last statement of a final block). */
function endsInExit(stmts) {
  const last = stmts.at(-1);
  if (!last) return false;
  if (ts.isBreakStatement(last)) return !last.label;
  if (ts.isReturnStatement(last) || ts.isThrowStatement(last)) return true;
  return ts.isBlock(last) && endsInExit(last.statements);
}

/* `node`'s text from the start of its leading comments' first line (the
 * line after the previous code) to its end. */
function withLead(text, node, psf) {
  const full = node.getFullStart();
  const start = node.getStart(psf);
  const lead = text.slice(full, start);
  const nl = lead.indexOf("\n");
  if (nl < 0) throw new Error(`segment: ${text.slice(start, start + 40)}… starts on the line of the previous code`);
  const from = full + nl + 1 + (lead.slice(nl + 1).match(/^([ \t]*\n)*/)[0].length);
  return { cut: full + nl, from, end: node.end };
}

function labelOf(c) {
  return ts.isCaseClause(c) && ts.isStringLiteral(c.expression) ? c.expression.text : null;
}

/* The key of a chain `if`: `<param>.<prop> === "k"` or
 * `<param>.<prop>.startsWith("k")`, as the leftmost operand of ||/&&. */
function chainKey(s, param, prop) {
  if (!ts.isIfStatement(s)) return null;
  let c = s.expression;
  for (;;) {
    while (ts.isParenthesizedExpression(c)) c = c.expression;
    if (ts.isBinaryExpression(c) && (c.operatorToken.kind === ts.SyntaxKind.BarBarToken || c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)) c = c.left;
    else break;
  }
  const isRead = (x) => ts.isPropertyAccessExpression(x) && x.name.text === prop && ts.isIdentifier(x.expression) && x.expression.text === param;
  if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && isRead(c.left) && ts.isStringLiteral(c.right)) return c.right.text;
  if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === "startsWith" &&
    isRead(c.expression.expression) && c.arguments.length === 1 && ts.isStringLiteral(c.arguments[0])) return c.arguments[0].text;
  return null;
}

const docComment = (doc) => `/** ${doc.split("\n").join("\n * ")} */`;


/* Host names under `node` that run when it runs (nested functions skipped). */
function evalRefs(node, scope, checker) {
  const skip = new Set();
  const mark = (n) => {
    if (n !== node && ts.isFunctionLike(n)) skip.add(n);
    else ts.forEachChild(n, mark);
  };
  mark(node);
  return hostRefs(node, scope, checker, skip);
}

/* The host's functions and function-valued consts that can reach one of
 * `roots` (by naming it, or naming another that can). */
function reaching(roots, scope, checker) {
  const callables = [...scope].filter(([, b]) => b.kind === "func" ||
    (b.kind === "const" && b.decl.initializer && (ts.isArrowFunction(b.decl.initializer) || ts.isFunctionExpression(b.decl.initializer))));
  const reach = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const [n, b] of callables) {
      if (reach.has(n)) continue;
      const body = b.kind === "func" ? b.decl.body : b.decl.initializer;
      if ([...hostRefs(body, scope, checker)].some((r) => reach.has(r))) {
        reach.add(n);
        grew = true;
      }
    }
  }
  return reach;
}

function applyEdits(text, from, to, edits, tag) {
  let out = text.slice(from, to);
  let last = Infinity;
  for (const [a, b, rep] of [...edits].sort((x, y) => y[0] - x[0])) {
    if (a < from || b > to || b > last) throw new Error(`${tag}: overlapping or misplaced edits`);
    out = out.slice(0, a - from) + rep + out.slice(b - from);
    last = a;
  }
  return out;
}

const destructure = (names, ctx) => {
  if (names.length === 0) return "";
  const one = `  const { ${names.join(", ")} } = ${ctx};\n`;
  return one.length <= 101 ? one : `  const {\n${names.map((n) => `    ${n},\n`).join("")}  } = ${ctx};\n`;
};

/* Cuts the chain of block clause `c` (see the header); returns the edits
 * (absolute, inside the clause), the chain segments' texts, the host
 * names they read, and their statements (to skip in the clause's refs). */
function cutChain({ c, chain, param, paramText, swHead, ctx, scope, checker, psf, text, tag }) {
  const what = (k) => `chain segment ${chain.segments[k].name}`;
  if (c.statements.length !== 1 || !ts.isBlock(c.statements[0])) throw new Error(`${tag}: case "${chain.label}" is not one block`);
  const stmts = c.statements[0].statements;
  const key = (s) => chainKey(s, param, chain.prop);
  const starts = chain.segments.map((cs) => {
    const i = stmts.findIndex((s) => key(s) === cs.from);
    if (i < 0) throw new Error(`${tag}: no chain if on ${param}.${chain.prop} "${cs.from}" in case "${chain.label}"`);
    return i;
  });
  starts.forEach((s, k) => {
    if (k > 0 && s <= starts[k - 1]) throw new Error(`${tag}: chain segment ${chain.segments[k].name} starts before the previous one`);
  });
  let end = starts[0];
  while (end < stmts.length && key(stmts[end]) !== null) end++;
  if (starts.at(-1) >= end) throw new Error(`${tag}: chain segment ${chain.segments.at(-1).name} starts after the chain ends`);
  const prefix = new Map();
  for (const s of stmts.slice(0, starts[0])) {
    if (!ts.isVariableStatement(s)) continue;
    const isConst = Boolean(s.declarationList.flags & ts.NodeFlags.Const);
    for (const d of s.declarationList.declarations) {
      if (!ts.isIdentifier(d.name)) throw new Error(`${tag}: case "${chain.label}" prefix binds a pattern`);
      prefix.set(d, { name: d.name.text, isConst });
    }
  }
  const caseIndent = indentOf(text, c.getStart(psf));
  const stmtIndent = indentOf(text, stmts[starts[0]].getStart(psf));
  const caseHead = `case ${c.expression.getText(psf)}: {`;
  const edits = [];
  const decls = [];
  const used = new Set();
  const skip = new Set();
  chain.segments.forEach((cs, k) => {
    const run = stmts.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : end);
    const args = new Map();
    const refs = new Set();
    for (const s of run) {
      skip.add(s);
      refuseVar(s, what(k), psf, tag);
      refuseJumps(s, what(k), psf, tag, { noReturn: true });
      for (const r of hostRefs(s, scope, checker)) refs.add(r);
      const visit = (n) => {
        if (ts.isIdentifier(n)) {
          for (const d of symbolOf(checker, n)?.declarations ?? []) {
            const b = prefix.get(d);
            if (!b) continue;
            if (!b.isConst) throw new Error(`${tag}: ${what(k)} reads the prefix let ${b.name}`);
            if (!chain.types[b.name]) throw new Error(`${tag}: ${what(k)} reads ${b.name}; no type for it in chain.types`);
            args.set(b.name, d);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(s);
    }
    for (const r of refs) {
      if (scope.get(r).kind !== "const" && scope.get(r).kind !== "param" && scope.get(r).kind !== "func") {
        throw new Error(`${tag}: ${what(k)} reads the host ${scope.get(r).kind} ${r}`);
      }
      used.add(r);
    }
    const argNames = [...args.entries()].sort((a, b) => a[1].pos - b[1].pos).map(([n]) => n);
    const first = withLead(text, run[0], psf);
    const body = text.slice(first.from, run.at(-1).end);
    const names = [...refs].sort((a, b) => scope.get(a).index - scope.get(b).index);
    const params = [`${ctx.name}: ${ctx.type}`, paramText, ...argNames.map((n) => `${n}: ${chain.types[n]}`)].join(", ");
    decls.push(`${docComment(cs.doc)}\nfunction ${cs.name}(${params}): boolean {\n${destructure(names, ctx.name)}` +
      `  ${swHead}\n${caseIndent}${caseHead}\n${body}\n${stmtIndent}return true;\n${caseIndent}}\n  }\n  return false;\n}`);
    edits.push([first.cut, run.at(-1).end, `\n${stmtIndent}if (!${cs.name}(${[ctx.name, param, ...argNames].join(", ")})) break;`]);
  });
  return { edits, decls, used, skip };
}

/* The unit's entry: `text` (the host file's) → its new text. `host`: the
 * host function's name; `ctx`: { name, type, doc, comment, types } (the
 * context parameter and interface names, the interface's doc, the comment
 * above `cx`, and member types not annotated on a host parameter);
 * `closures`: [{ name, segments: [{ name, from, to, doc, chain? }] }],
 * chain: { label, prop, types, segments: [{ name, from, doc }] }. */
export function segmentClosureSwitches({ tag, file, text, host: hostName, ctx, closures }) {
  const { checker, psf } = loadText(file, text);
  const host = psf.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === hostName);
  if (!host?.body) throw new Error(`${tag}: no function ${hostName}`);
  const scope = hostScope(host, tag);
  refuseHostAssignments(host, scope, checker, tag);
  const edits = [];
  const decls = [];
  const used = new Set();
  for (const cl of closures) {
    const fnDecl = host.body.statements.find((s) => ts.isFunctionDeclaration(s) && s.name.text === cl.name);
    if (!fnDecl?.body) throw new Error(`${tag}: no closure ${cl.name} in ${hostName}`);
    const [p, ...more] = fnDecl.parameters;
    if (!p || more.length || !ts.isIdentifier(p.name) || !p.type || p.initializer || p.dotDotDotToken) {
      throw new Error(`${tag}: ${cl.name} must take one plain typed parameter`);
    }
    if (fnDecl.type?.getText(psf) !== "void") throw new Error(`${tag}: ${cl.name} must return void`);
    const sw = fnDecl.body.statements[0];
    if (fnDecl.body.statements.length !== 1 || !ts.isSwitchStatement(sw)) throw new Error(`${tag}: ${cl.name}'s body must be exactly one switch`);
    const disc = sw.expression;
    if (!ts.isPropertyAccessExpression(disc) || !ts.isIdentifier(disc.expression) || disc.expression.text !== p.name.text) {
      throw new Error(`${tag}: ${cl.name} must switch on a property of ${p.name.text}`);
    }
    const visit = (n) => {
      if (ts.isIdentifier(n) && isWriteTarget(n) && symbolOf(checker, n)?.declarations?.includes(p)) {
        throw new Error(`${tag}: ${cl.name} assigns its parameter`);
      }
      ts.forEachChild(n, visit);
    };
    visit(fnDecl.body);
    const param = p.name.text;
    const paramText = `${param}: ${p.type.getText(psf)}`;
    const swHead = `switch (${disc.getText(psf)}) {`;
    const clauses = sw.caseBlock.clauses;
    let prevEnd = -1;
    for (const seg of cl.segments) {
      const i = clauses.findIndex((c) => labelOf(c) === seg.from);
      const j = clauses.findIndex((c) => labelOf(c) === seg.to);
      if (i < 0 || j < 0) throw new Error(`${tag}: ${cl.name} has no case "${i < 0 ? seg.from : seg.to}"`);
      if (j < i || i <= prevEnd) throw new Error(`${tag}: segment ${seg.name} is out of order or overlaps`);
      prevEnd = j;
      if (i > 0 && (clauses[i - 1].statements.length === 0 || !endsInExit(clauses[i - 1].statements))) {
        throw new Error(`${tag}: the clause before ${seg.name} falls into it`);
      }
      if (!endsInExit(clauses[j].statements)) throw new Error(`${tag}: ${seg.name}'s last clause can fall through`);
      const run = clauses.slice(i, j + 1);
      let chainCut = { edits: [], decls: [], used: new Set(), skip: new Set() };
      if (seg.chain) {
        const c = run.find((x) => labelOf(x) === seg.chain.label);
        if (!c) throw new Error(`${tag}: segment ${seg.name} has no case "${seg.chain.label}"`);
        chainCut = cutChain({ c, chain: seg.chain, param, paramText, swHead, ctx, scope, checker, psf, text, tag });
      }
      const refs = new Set();
      for (const c of run) {
        if (!labelOf(c)) throw new Error(`${tag}: segment ${seg.name} holds a clause without a string label`);
        const what = `${cl.name} case "${labelOf(c)}"`;
        refuseVar(c, what, psf, tag);
        if (!(c.statements.length === 1 && ts.isBlock(c.statements[0]))) refuseTopDecls(c, what, psf, tag);
        refuseJumps(c, what, psf, tag);
        for (const r of hostRefs(c, scope, checker, chainCut.skip)) {
          const kind = scope.get(r).kind;
          if (kind !== "const" && kind !== "param" && kind !== "func") throw new Error(`${tag}: ${what} reads the host ${kind} ${r}`);
          refs.add(r);
        }
      }
      for (const r of [...refs, ...chainCut.used]) used.add(r);
      const first = withLead(text, run[0], psf);
      const body = applyEdits(text, first.from, run.at(-1).end, chainCut.edits, tag);
      const names = [...refs].sort((a, b) => scope.get(a).index - scope.get(b).index);
      decls.push(`${docComment(seg.doc)}\nfunction ${seg.name}(${ctx.name}: ${ctx.type}, ${paramText}): void {\n` +
        `${destructure(names, ctx.name)}  ${swHead}\n${body}\n  }\n}`, ...chainCut.decls);
      const ci = indentOf(text, run[0].getStart(psf));
      const labels = run.map((c) => `${ci}case ${c.expression.getText(psf)}:`).join("\n");
      edits.push([first.cut, run.at(-1).end, `\n${labels}\n${ci}  ${seg.name}(${ctx.name}, ${param});\n${ci}  return;`]);
    }
  }

  // The context: its interface, and `cx` after the last const it lists.
  const members = [...used].sort((a, b) => scope.get(a).index - scope.get(b).index);
  const typeOf = (n) => {
    const b = scope.get(n);
    const t = ctx.types[n] ?? (b.kind === "param" ? b.decl.type?.getText(psf) : undefined);
    if (!t) throw new Error(`${tag}: no type for context member ${n}`);
    return t;
  };
  const consts = members.filter((n) => scope.get(n).kind === "const");
  const after = consts.length ? scope.get(consts.at(-1)).stmt : null;
  const at = after ? after.end : host.body.statements[0].getFullStart();
  const reach = reaching(closures.map((c) => c.name), scope, checker);
  for (const s of host.body.statements) {
    if (s.pos >= at) break;
    for (const r of evalRefs(s, scope, checker)) {
      if (reach.has(r)) throw new Error(`${tag}: ${r} can reach ${ctx.name} and runs before it exists`);
    }
  }
  const nl = text.indexOf("\n", at);
  if (after && text.slice(at, nl).trim() !== "") throw new Error(`${tag}: code trails the statement before ${ctx.name}`);
  edits.push([nl, nl, `\n\n  // ${ctx.comment.split("\n").join("\n  // ")}\n  const ${ctx.name}: ${ctx.type} = {\n` +
    members.map((n) => `    ${n},\n`).join("") + "  };"]);
  const iface = `${docComment(ctx.doc)}\ninterface ${ctx.type} {\n${members.map((n) => `  ${n}: ${typeOf(n)};\n`).join("")}}\n\n`;
  const hostFrom = withLead(text, host, psf).from;
  edits.push([hostFrom, hostFrom, iface]);
  edits.push([host.end, host.end, `\n\n${decls.join("\n\n")}`]);
  return applyEdits(text, 0, text.length, edits, tag);
}
