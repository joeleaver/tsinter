/* The flow through statements and bindings, and a unit's whole run: loops
 * to a fixed point, `switch` with fallthrough, `try`/`catch`/`finally`,
 * labels and jumps. Any statement kind not handled here gives the unit up. */
import * as ts from "../ts7/adapter.js";
import { isStaticMember, isUsing, skipOuter } from "./context.js";
import { ALL } from "./effect.js";
import { expr, targetParts, withDefault } from "./flow-expr.js";
import { Flow, GiveUp, type JumpTarget, type State } from "./flow.js";
import { isTypeLevel } from "./local.js";
import { type Unit, unitRoots } from "./units.js";

type Loop = ts.WhileStatement | ts.DoStatement | ts.ForStatement | ts.ForOfStatement | ts.ForInStatement;

function isLoop(n: ts.Node): n is Loop {
  return ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n);
}

const K = ts.SyntaxKind;
/** A loop that has not settled after this many rounds gives the unit up
 * (levels only rise, so a settled loop needs at most a few). */
const MAX_ROUNDS = 64;

/** Run the flow over a unit's code, from its entry. */
export function runUnit(f: Flow, u: Unit): void {
  const fnTarget = f.pushTarget("function");
  if (u.kind === "function") {
    const fn = u.node as ts.FunctionLikeDeclaration;
    parameters(f, fn.parameters);
    if (fn.body !== undefined) {
      if (ts.isBlock(fn.body)) stmt(f, fn.body);
      else expr(f, fn.body);
    }
  } else if (u.kind === "file") {
    statements(f, (u.node as ts.SourceFile).statements);
  } else if (u.kind === "classEval") {
    for (const r of unitRoots(u)) {
      if (ts.isBlock(r)) stmt(f, r);
      else expr(f, r);
    }
  } else construct(f, u.node as ts.ClassLikeDeclaration);
  f.popTarget(fnTarget);
}

/** A class' construction: a base class runs its field initializers, then
 * its constructor; a derived class runs them when `super()` returns, so
 * their reads are judged from a state where everything may be replaced, and
 * their effects are applied at every `super()` call. */
function construct(f: Flow, cls: ts.ClassLikeDeclaration): void {
  const derived = cls.heritageClauses?.some((h) => h.token === K.ExtendsKeyword) ?? false;
  const fields = cls.members.filter((m): m is ts.PropertyDeclaration => ts.isPropertyDeclaration(m) && !isStaticMember(m) && m.initializer !== undefined);
  const ctor = cls.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && m.body !== undefined);
  if (derived && fields.length > 0) {
    const entry = f.snapshot();
    f.state = new Uint8Array(f.keys.length).fill(2);
    f.recording = [];
    for (const m of fields) expr(f, m.initializer!);
    f.fieldEffects = f.recording;
    f.recording = null;
    f.state = entry;
  } else for (const m of fields) expr(f, m.initializer!);
  if (ctor !== undefined) {
    parameters(f, ctor.parameters);
    stmt(f, ctor.body!);
  }
}

function parameters(f: Flow, params: readonly ts.ParameterDeclaration[]): void {
  for (const p of params) {
    if (p.initializer !== undefined) withDefault(f, p.initializer);
    binding(f, p, p.name, [p]);
  }
}

/** A declaration's binding of a value already evaluated (by `value`, which
 * with the declaration itself, its initializer and pattern defaults, is
 * what the names are narrowed by): a pattern's computed keys and defaults,
 * its getters, iteration and writes. */
function binding(f: Flow, decl: ts.Node, name: ts.BindingName, value: readonly ts.Node[]): void {
  if (ts.isIdentifier(name)) {
    f.effectOf(decl);
    f.assign(name, value);
    return;
  }
  f.effectOf(decl);
  bindingParts(f, name);
  f.effectOf(decl);
  assignBinding(f, name, value);
}

function bindingParts(f: Flow, name: ts.BindingName): void {
  if (ts.isIdentifier(name)) return;
  for (const el of name.elements) {
    if (!ts.isBindingElement(el)) continue;
    if (el.propertyName !== undefined && ts.isComputedPropertyName(el.propertyName)) expr(f, el.propertyName.expression);
    if (el.initializer !== undefined) withDefault(f, el.initializer);
    if (el.name !== undefined) bindingParts(f, el.name);
  }
}

function assignBinding(f: Flow, name: ts.BindingName, value: readonly ts.Node[]): void {
  if (ts.isIdentifier(name)) {
    f.assign(name, value);
    return;
  }
  for (const el of name.elements) if (ts.isBindingElement(el) && el.name !== undefined) assignBinding(f, el.name, value);
}

function statements(f: Flow, list: readonly ts.Statement[]): void {
  for (const s of list) stmt(f, s);
}

export function stmt(f: Flow, n: ts.Node): void {
  if (f.state === null) return;
  if (isTypeLevel(n)) return;
  switch (n.kind) {
    case K.Block:
      statements(f, (n as ts.Block).statements);
      return;
    case K.EmptyStatement:
    case K.DebuggerStatement:
    case K.FunctionDeclaration:
    case K.InterfaceDeclaration:
    case K.TypeAliasDeclaration:
    case K.ImportDeclaration:
    case K.ExportDeclaration:
    case K.MissingDeclaration:
    case K.NotEmittedStatement:
      return;
    case K.VariableStatement:
      variableList(f, (n as ts.VariableStatement).declarationList);
      return;
    case K.ExpressionStatement:
      expr(f, (n as ts.ExpressionStatement).expression);
      return;
    case K.ExportAssignment:
      expr(f, (n as ts.ExportAssignment).expression);
      return;
    case K.ClassDeclaration: {
      f.effectOf(n);
      const name = (n as ts.ClassDeclaration).name;
      if (name !== undefined) f.assign(name, []);
      return;
    }
    case K.EnumDeclaration: {
      const e = n as ts.EnumDeclaration;
      for (const m of e.members) if (m.initializer !== undefined) expr(f, m.initializer);
      f.effectOf(e);
      f.assign(e.name, []);
      return;
    }
    case K.ImportEqualsDeclaration: {
      const d = n as ts.ImportEqualsDeclaration;
      if (ts.isExternalModuleReference(d.moduleReference)) f.apply({ vars: [], names: [], anyMember: false, elements: false, targets: [ALL] });
      return;
    }
    case K.IfStatement: {
      const s = n as ts.IfStatement;
      expr(f, s.expression);
      const before = f.snapshot();
      stmt(f, s.thenStatement);
      const after = f.snapshot();
      f.state = before;
      if (s.elseStatement !== undefined) stmt(f, s.elseStatement);
      f.joinIn(after);
      return;
    }
    case K.ReturnStatement: {
      const e = (n as ts.ReturnStatement).expression;
      if (e !== undefined) expr(f, e);
      f.jump("return", undefined);
      return;
    }
    case K.ThrowStatement:
      expr(f, (n as ts.ThrowStatement).expression);
      f.throwHere();
      return;
    case K.BreakStatement:
    case K.ContinueStatement: {
      const s = n as ts.BreakStatement;
      f.jump(n.kind === K.BreakStatement ? "break" : "continue", s.label?.text);
      return;
    }
    case K.LabeledStatement:
      labeled(f, n as ts.LabeledStatement, []);
      return;
    case K.WhileStatement:
    case K.DoStatement:
    case K.ForStatement:
    case K.ForOfStatement:
    case K.ForInStatement:
      loop(f, n as Loop, []);
      return;
    case K.SwitchStatement:
      switchStmt(f, n as ts.SwitchStatement, []);
      return;
    case K.TryStatement:
      tryStmt(f, n as ts.TryStatement);
      return;
    default:
      throw new GiveUp(`statement kind ${ts.SyntaxKind[n.kind]}`);
  }
}

function variableList(f: Flow, list: ts.VariableDeclarationList): void {
  if (isUsing(list)) throw new GiveUp("`using`");
  for (const d of list.declarations) {
    if (d.initializer !== undefined) {
      expr(f, d.initializer);
      binding(f, d, d.name, [d]);
    } else if (ts.isIdentifier(d.name)) {
      f.effectOf(d);
      f.assign(d.name, []);
    }
  }
}

/** A labeled statement: a loop or switch takes the labels as its own; any
 * other statement is a block `break label` leaves. */
function labeled(f: Flow, s: ts.LabeledStatement, outer: string[]): void {
  const labels = [...outer, s.label.text];
  const body = s.statement;
  if (ts.isLabeledStatement(body)) labeled(f, body, labels);
  else if (isLoop(body)) loop(f, body, labels);
  else if (ts.isSwitchStatement(body)) switchStmt(f, body, labels);
  else {
    const t = f.pushTarget("label", labels);
    stmt(f, body);
    f.popTarget(t);
    f.joinIn(t.breaks);
  }
}

/** A loop to a fixed point. Each round runs from the join of the entry and
 * every way back to the top; the loop is left by its test, a `break`, or
 * (for `for…of/in`) the iteration's end. */
function loop(f: Flow, s: Loop, labels: string[]): void {
  let forOfEffect: ReturnType<Flow["local"]["effect"]> | null = null;
  if (ts.isForStatement(s) && s.initializer !== undefined) {
    if (ts.isVariableDeclarationList(s.initializer)) variableList(f, s.initializer);
    else expr(f, s.initializer);
  }
  if (ts.isForOfStatement(s) || ts.isForInStatement(s)) {
    expr(f, s.expression);
    if (ts.isForOfStatement(s)) {
      forOfEffect = f.local.effect(s);
      // Only an iteration that runs the program's code needs closing.
      if (forOfEffect.targets.length === 0) forOfEffect = null;
    }
  }
  let head: State | null = f.snapshot();
  let exit: State | null = null;
  let t: JumpTarget | null = null;
  for (let round = 0; ; round++) {
    if (round > MAX_ROUNDS) throw new GiveUp("a loop that does not settle");
    f.state = head === null ? null : head.slice();
    exit = null;
    t = f.pushTarget("loop", labels, forOfEffect);
    if (ts.isWhileStatement(s) || ts.isForStatement(s)) {
      const cond = ts.isWhileStatement(s) ? s.expression : s.condition;
      if (cond !== undefined) expr(f, cond);
      if (cond === undefined || !alwaysTrue(cond)) exit = f.snapshot();
      stmt(f, s.statement);
      f.joinIn(t.continues);
      if (ts.isForStatement(s) && s.incrementor !== undefined) expr(f, s.incrementor);
    } else if (ts.isDoStatement(s)) {
      stmt(f, s.statement);
      f.joinIn(t.continues);
      expr(f, s.expression);
      if (!alwaysTrue(s.expression)) exit = f.snapshot();
    } else {
      const each = s as ts.ForOfStatement | ts.ForInStatement;
      f.effectOf(each);
      exit = f.snapshot();
      if (ts.isVariableDeclarationList(each.initializer)) {
        // Each element's type is the iterated value's: narrowed by it.
        for (const d of each.initializer.declarations) binding(f, d, d.name, [d, each.expression]);
      } else {
        targetParts(f, each.initializer);
        f.assign(skipOuter(each.initializer), [each.initializer, each.expression]);
      }
      stmt(f, s.statement);
      f.joinIn(t.continues);
    }
    f.popTarget(t);
    const next = Flow.join(head, f.state);
    if (Flow.same(next, head)) break;
    head = next;
  }
  f.state = Flow.join(exit, t!.breaks);
}

/** `while (true)`, `for (;;)`: no exit through the test. */
function alwaysTrue(e: ts.Expression): boolean {
  return skipOuter(e).kind === K.TrueKeyword;
}

/** `switch`: the case tests run in order until one matches (strict
 * equality: no conversion); bodies fall through; `default` is entered when
 * none matched, wherever it stands. */
function switchStmt(f: Flow, s: ts.SwitchStatement, labels: string[]): void {
  expr(f, s.expression);
  const t = f.pushTarget("switch", labels);
  const clauses = s.caseBlock.clauses;
  const entries: (State | null)[] = [];
  let testing = f.snapshot();
  for (const c of clauses) {
    if (ts.isCaseClause(c)) {
      f.state = testing;
      expr(f, c.expression);
      // The switch's value is narrowed by the case's, and the case's by it.
      f.compared([s.expression, c.expression]);
      testing = f.snapshot();
      entries.push(testing);
    } else entries.push(null);
  }
  const noMatch = testing;
  const hasDefault = clauses.some((c) => ts.isDefaultClause(c));
  let fall: State | null = null;
  clauses.forEach((c, i) => {
    f.state = Flow.join(fall, ts.isDefaultClause(c) ? noMatch : entries[i]!);
    statements(f, c.statements);
    fall = f.snapshot();
  });
  f.popTarget(t);
  f.state = Flow.join(Flow.join(fall, t.breaks), hasDefault ? null : noMatch);
}

/** `try`: the `catch` is entered from the state at any point the block may
 * throw from; the `finally` from every way out of the block and the
 * handler (normal, jump or throw), and each way then goes on. */
function tryStmt(f: Flow, s: ts.TryStatement): void {
  const fin = s.finallyBlock !== undefined ? f.pushTarget("finally") : null;
  const finSink = fin !== null ? f.pushSink() : null;
  const catchSink = s.catchClause !== undefined ? f.pushSink() : null;
  stmt(f, s.tryBlock);
  let normal = f.snapshot();
  if (catchSink !== null) {
    f.popSink(catchSink);
    f.state = catchSink.state;
    const c = s.catchClause!;
    if (c.variableDeclaration !== undefined) binding(f, c.variableDeclaration, c.variableDeclaration.name, [c.variableDeclaration]);
    stmt(f, c.block);
    normal = Flow.join(normal, f.state);
  }
  if (fin === null || finSink === null) {
    f.state = normal;
    return;
  }
  f.popSink(finSink);
  f.popTarget(fin);
  const threw = finSink.state;
  f.state = Flow.join(Flow.join(normal, fin.entry), threw);
  stmt(f, s.finallyBlock!);
  const out = f.snapshot();
  if (out === null) return;
  if (threw !== null) {
    // The exception goes on from the end of the `finally`.
    f.state = out.slice();
    f.toSink();
  }
  for (const p of fin.pending) {
    f.state = out.slice();
    f.jumpTo(p.target, p.isContinue);
  }
  f.state = normal === null ? null : out;
}
