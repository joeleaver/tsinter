/* switch statements: clause TDZ, hoisted function declarations in
 * clauses, the discriminant, and the union switch. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { boundIdentifiersOf } from "../fn-ctx.js";
import { BOOL, DYN, F64, IrExpr, IrLocal, IrStmt, IrType, STRING, SrcLoc, VOID } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { mayRunGetter, pureReemittable } from "../exprs/operands.js";
import { sameUnionEquality } from "../exprs/union-equality.js";
import { isLengthConstant } from "../tuple-length.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";
import { readVoid } from "../thenables/void-narrow.js";

/** JS-exact switch (see docs/ir.md): one shared lexical scope for all case
   * bodies, lazy source-order test evaluation, fall-through. tsc has already
   * checked case-test comparability (TS2678) — the kind check below is the
   * backstop for cases tsc lets through (e.g. `unknown as` casts). */
/** The switch-block temporal dead zone (GH #22's sibling, GH #49). The
   * case clauses of a switch share ONE block scope, and a case label is
   * the one same-function jump that can land PAST a lexical declaration
   * still inside its scope: `case 0: let x = 1; ... case 1: x = 5;` —
   * entering at `case 1` leaves `x` uninitialized, and Node throws
   * "ReferenceError: Cannot access 'x' before initialization" on any read
   * or write. (Uses textually after the declaration in the SAME clause
   * always run after it; uses before it are tsc's TS2448.)
   *
   * Every let/const declared directly in a clause and referenced from a
   * DIFFERENT clause (its statements or a later case test) gets a BOOL
   * init flag — declared false ahead of the switch, set true right after
   * the binding's own varDecl — and each such access is guarded with
   * `global.tdzCheck(flag, name)` in module-TDZ order (reads, updates and
   * typeof test first; a plain write's RHS evaluates first, Node's
   * PutValue order). A cross-clause reference the rewrite cannot cover
   * (one inside a nested function — the flag is not a capture — a read
   * lowering folded away, a class declaration) refuses by name instead of
   * running unguarded. Returns the statements to run before the switch
   * (empty when no binding crosses a clause: such switches cost nothing). */
  function switchClauseTdz(
    L: Lowerer,
    stmt: ts.SwitchStatement,
    frame: Map<ts.Symbol, IrLocal>,
    bodies: { body: IrStmt[]; tests: IrExpr[] }[],
  ): IrStmt[] {
    const clauses = stmt.caseBlock.clauses;
    const declClause = new Map<ts.Symbol, { clause: number; name: ts.Identifier; isClass: boolean }>();
    clauses.forEach((clause, ci) => {
      for (const s of clause.statements) {
        if (ts.isVariableStatement(s) && (ts.getCombinedNodeFlags(s.declarationList) & ts.NodeFlags.BlockScoped) !== 0) {
          for (const d of s.declarationList.declarations) {
            for (const id of boundIdentifiersOf(d.name)) {
              const sym = L.checker.getSymbolAtLocation(id);
              if (sym) declClause.set(sym, { clause: ci, name: id, isClass: false });
            }
          }
        } else if (ts.isClassDeclaration(s) && s.name) {
          const sym = L.checker.getSymbolAtLocation(s.name);
          if (sym) declClause.set(sym, { clause: ci, name: s.name, isClass: true });
        }
      }
    });
    if (declClause.size === 0) return [];
    // Cross-clause source references, by binding.
    const refs = new Map<ts.Symbol, ts.Identifier[]>();
    const visit = (n: ts.Node, ci: number, inFn: boolean): void => {
      let ident: ts.Identifier | null = null;
      let sym: ts.Symbol | undefined;
      if (ts.isShorthandPropertyAssignment(n)) {
        ident = n.name as ts.Identifier;
        sym = L.checker.getShorthandAssignmentValueSymbol(n);
      } else if (ts.isIdentifier(n)) {
        ident = n;
        sym = L.checker.getSymbolAtLocation(n);
      }
      if (ident && sym) {
        const d = declClause.get(sym);
        if (d && d.clause !== ci && d.name !== ident) {
          if (inFn || d.isClass) {
            L.unsupported(
              "SC1090",
              ident,
              `${inFn ? "a nested function using" : "using"} the switch-case ${d.isClass ? "class" : "binding"} '${ident.text}' from another case clause (it may still be uninitialized there — declare it before the switch, or inside braces in its own case)`,
            );
          }
          const list = refs.get(sym) ?? [];
          list.push(ident);
          refs.set(sym, list);
        }
      }
      if (ts.isShorthandPropertyAssignment(n)) {
        if (n.objectAssignmentInitializer) visit(n.objectAssignmentInitializer, ci, inFn);
        return;
      }
      const fn = inFn || ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n);
      ts.forEachChild(n, (c) => {
        visit(c, ci, fn);
        return undefined;
      });
    };
    clauses.forEach((clause, ci) => {
      if (ts.isCaseClause(clause)) visit(clause.expression, ci, false);
      for (const s of clause.statements) visit(s, ci, false);
    });
    if (refs.size === 0) return [];
    const pre: IrStmt[] = [];
    for (const [sym, idents] of refs) {
      const d = declClause.get(sym)!;
      const local = frame.get(sym);
      const name = d.name.text;
      const refuse = (at: ts.Node): never =>
        L.unsupported(
          "SC1090",
          at,
          `using the switch-case binding '${name}' from another case clause in a form the TDZ guard cannot cover (declare it before the switch, or inside braces in its own case)`,
        );
      if (!local) refuse(idents[0]!);
      const loc = locOf(d.name);
      const flag = L.declareHiddenMutableLocal(`%swtdz.${name}`, BOOL);
      pre.push({ kind: "varDecl", localId: flag.id, init: { kind: "boolLit", value: false, type: BOOL, loc }, loc });
      const check = (at: SrcLoc): IrStmt => ({
        kind: "exprStmt",
        expr: {
          kind: "libCall",
          fn: "global.tdzCheck",
          args: [
            { kind: "varRef", localId: flag.id, type: BOOL, loc: at },
            { kind: "strLit", value: name, type: STRING, loc: at },
          ],
          type: VOID,
          loc: at,
        },
        loc: at,
      });
      // The flag set: right after the binding's own varDecl, wherever the
      // declaring clause's lowering put it.
      let setPlaced = false;
      const placeSet = (arr: unknown[]): void => {
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i] as Record<string, unknown> | null;
          if (item === null || typeof item !== "object") continue;
          if (item["kind"] === "varDecl" && item["localId"] === local!.id) {
            arr.splice(i + 1, 0, { kind: "assign", localId: flag.id, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc });
            setPlaced = true;
            return;
          }
          for (const k of Object.keys(item)) {
            if (k === "type" || k === "loc") continue;
            const v = item[k];
            if (Array.isArray(v)) placeSet(v);
            else if (v !== null && typeof v === "object") placeSet([v]);
            if (setPlaced) return;
          }
        }
      };
      placeSet(bodies[d.clause]!.body);
      if (!setPlaced) refuse(idents[0]!);
      // Guard every access of the local in the OTHER clauses.
      const covered: SrcLoc[] = [];
      const rewrite = (node: Record<string, unknown>): Record<string, unknown> => {
        for (const k of Object.keys(node)) {
          if (k === "type" || k === "loc") continue;
          const v = node[k];
          if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i++) {
              const item = v[i];
              if (item !== null && typeof item === "object") v[i] = rewrite(item as Record<string, unknown>);
            }
          } else if (v !== null && typeof v === "object") {
            node[k] = rewrite(v as Record<string, unknown>);
          }
        }
        const kind = node["kind"];
        if (node["localId"] !== local!.id) {
          if (kind === "closure" && (node["captures"] as string[]).includes(local!.id)) {
            refuse(idents[0]!);
          }
          return node;
        }
        const at = node["loc"] as SrcLoc;
        if (kind === "varRef" || kind === "incDec") {
          covered.push(at);
          return { kind: "seqExpr", stmts: [check(at)], result: node, type: node["type"], loc: at };
        }
        if (kind === "assign" || kind === "assignExpr") {
          covered.push(at);
          const value = node["value"] as IrExpr;
          const tmp = L.declareHiddenLocal("%swtdzv", value.type);
          node["value"] = {
            kind: "seqExpr",
            stmts: [{ kind: "varDecl", localId: tmp.id, init: value, loc: at }, check(at)],
            result: { kind: "varRef", localId: tmp.id, type: value.type, loc: at },
            type: value.type,
            loc: at,
          };
          return node;
        }
        if (kind === "forOf") {
          covered.push(at);
          node["body"] = [check(at), ...(node["body"] as IrStmt[])];
          return node;
        }
        return node;
      };
      bodies.forEach((b, ci) => {
        if (ci === d.clause) return;
        b.body.forEach((s, i) => (b.body[i] = rewrite(s as unknown as Record<string, unknown>) as unknown as IrStmt));
        b.tests.forEach((t, i) => (b.tests[i] = rewrite(t as unknown as Record<string, unknown>) as unknown as IrExpr));
      });
      const sf = stmt.getSourceFile();
      for (const id of idents) {
        const start = id.getStart(sf);
        if (!covered.some((c) => c.file === sf.fileName && c.start <= start && start < c.end)) refuse(id);
      }
    }
    return pre;
  }

/** A function declaration directly in a case clause is hoisted to the
   * switch BLOCK's entry (initialized before any case test runs), so a
   * call from another clause — entered by a jump that skipped the
   * declaring clause — reaches the function, Node-exact. Lowered in
   * place, its local would still be unset there (a null closure trap).
   * Declarations referenced only from their own clause keep the ordinary
   * in-place lowering (the list-level forward hoisting covers them).
   * Returns the hoisted varDecls, to run ahead of the switch. */
  function hoistSwitchFnDecls(L: Lowerer, stmt: ts.SwitchStatement): IrStmt[] {
    const clauses = stmt.caseBlock.clauses;
    const fns = new Map<ts.Symbol, { decl: ts.FunctionDeclaration; clause: number }>();
    clauses.forEach((clause, ci) => {
      for (const s of clause.statements) {
        if (ts.isFunctionDeclaration(s) && s.body && s.name) {
          const sym = L.checker.getSymbolAtLocation(s.name);
          if (sym) fns.set(sym, { decl: s, clause: ci });
        }
      }
    });
    if (fns.size === 0) return [];
    const cross = new Set<ts.FunctionDeclaration>();
    const visit = (n: ts.Node, ci: number): void => {
      if (ts.isIdentifier(n)) {
        const sym = L.checker.getSymbolAtLocation(n);
        const f = sym ? fns.get(sym) : undefined;
        if (f && f.clause !== ci) cross.add(f.decl);
      }
      ts.forEachChild(n, (c) => {
        visit(c, ci);
        return undefined;
      });
    };
    clauses.forEach((clause, ci) => {
      if (ts.isCaseClause(clause)) visit(clause.expression, ci);
      for (const s of clause.statements) visit(s, ci);
    });
    const out: IrStmt[] = [];
    if (cross.size === 0) return out;
    // The clauses' declarations form one open list while the hoisted ones
    // lower (GH #740): a hoisted body calling another clause declaration
    // not lowered yet (mutual recursion across clauses) finds it through
    // predeclareForwardFnDecl and lowers it here too, ahead of the switch
    // like Node's block-entry initialization, and the sibling boxes are
    // minted ahead of the closures that capture them (mintFnBoxAhead).
    const decls = [...fns.values()].map((f) => f.decl);
    L.activeStmtLists.push({ stmts: decls, index: -1, ctx: L.ctx, frame: L.scopes[L.scopes.length - 1]!, out });
    try {
      for (const decl of decls) {
        if (!cross.has(decl) || L.ctx.hoistedFnDecls.has(decl)) continue;
        L.ctx.hoistedFnDecls.add(decl);
        out.push(...L.lowerNestedFunctionDecl(decl));
      }
    } finally {
      L.activeStmtLists.pop();
    }
    return out;
  }

  /** lowerSwitch's dynamic-arm discriminant (see there), or null when the
   * cases are not all string or all number literals. */
  function armSwitchDisc(L: Lowerer, stmt: ts.SwitchStatement, disc: IrExpr, undefCase?: { value: string | null }): IrExpr | null {
    const cases = stmt.caseBlock.clauses.filter((c): c is ts.CaseClause => ts.isCaseClause(c));
    if (cases.length === 0) return null;
    const lit = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? lit(e.expression) : e);
    const isStr = (e: ts.Expression): boolean => ts.isStringLiteral(lit(e)) || ts.isNoSubstitutionTemplateLiteral(lit(e));
    // `case undefined:` among string cases (commander's parse():
    // `switch (parseOptions.from) { case undefined: case 'node': … }`), in a
    // checked-dynamic switch: an undefined discriminant takes a reserved
    // string only that case spells.
    const isUndef = (e: ts.Expression): boolean => {
      const x = lit(e);
      if (undefCase === undefined || !ts.isIdentifier(x) || x.text !== "undefined") return false;
      // The global `undefined` (no declaration), never a shadowing binding.
      const sym = L.checker.getSymbolAtLocation(x);
      return sym === undefined || (sym.declarations ?? []).length === 0;
    };
    const hasUndef = cases.some((c) => isUndef(c.expression));
    const strs = cases.every((c) => isStr(c.expression) || isUndef(c.expression)) && cases.some((c) => isStr(c.expression));
    const nums = !hasUndef && cases.every((c) => ts.isNumericLiteral(lit(c.expression)));
    if (!strs && !nums) return null;
    const loc = disc.loc;
    const tmp = L.declareHiddenLocal("%armswitch", DYN);
    const ref = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: DYN, loc });
    let sentinel: IrExpr;
    let undefExpr: IrExpr | null = null;
    if (strs) {
      const taken = new Set(cases.filter((c) => isStr(c.expression)).map((c) => (lit(c.expression) as ts.StringLiteral).text));
      let s = "\u0000%no-case";
      while (taken.has(s)) s += "\u0000";
      sentinel = { kind: "strLit", value: s, type: STRING, loc };
      if (hasUndef) {
        let u = "\u0000%undefined-case";
        while (taken.has(u) || u === s) u += "\u0000";
        undefCase!.value = u;
        undefExpr = { kind: "strLit", value: u, type: STRING, loc };
      }
    } else {
      // A number no case spells (the IR carries no NaN literal).
      const taken = new Set(cases.map((c) => Number((lit(c.expression) as ts.NumericLiteral).text.replace(/_/g, ""))));
      let n = 0.5;
      while (taken.has(n)) n += 1;
      sentinel = { kind: "numLit", value: n, type: F64, loc };
    }
    const t: IrType = strs ? STRING : F64;
    return {
      kind: "seqExpr",
      stmts: [{ kind: "varDecl", localId: tmp.id, init: disc.type.kind === "dyn" ? disc : { kind: "dynFromJsval", value: disc, type: DYN, loc }, loc }],
      result: {
        kind: "ternary",
        cond: { kind: "dynTest", test: strs ? "string" : "number", value: ref(), type: BOOL, loc },
        then: { kind: "dynCheck", value: ref(), type: t, loc },
        else_: undefExpr === null ? sentinel : {
          kind: "ternary",
          cond: { kind: "dynTest", test: "undefined", value: ref(), type: BOOL, loc },
          then: undefExpr,
          else_: sentinel,
          type: t,
          loc,
        },
        type: t,
        loc,
      },
      type: t,
      loc,
    };
  }

  export function lowerSwitch(L: Lowerer, stmt: ts.SwitchStatement): IrStmt {
    // Labels consume HERE, before any nested statement can see them; the
    // union desugar drops them (its if/else chain has no switch-end label
    // point — labeled jumps naming this switch fence at the jump).
    const labels = L.takeLabels();
    let disc = L.lowerExpr(stmt.expression);
    // Unit U2 (SEMANTICS.md S128): a discriminant on the dynamic arm whose
    // cases are all string (or all number) literals switches on that typed
    // value; a value of another kind takes a sentinel no case equals (Node's
    // `===` matches none of them), so the default runs.
    if (L.dynArmActive && disc.type.kind === "jsval") disc = armSwitchDisc(L, stmt, disc) ?? disc;
    // A checked-dynamic discriminant (a JavaScript source's `any`) under the
    // same rule: all-string or all-number literal cases switch on the typed
    // value, any other kind matching none of them (strict equality).
    const undefCase: { value: string | null } = { value: null };
    if (L.sharedDynamic && disc.type.kind === "dyn") disc = armSwitchDisc(L, stmt, disc, undefCase) ?? disc;
    if (disc.type.kind === "voidResult") return lowerVoidSwitch(L, stmt, disc, labels);
    const dk = disc.type.kind;
    if (dk === "dyn") {
      L.unsupported("SC1100", stmt.expression, "switch statements on 'unknown' values");
    }
    if (dk === "union") {
      if (!mayRunGetter(disc)) return lowerUnionSwitch(L, stmt, disc);
      // The tests re-read the discriminant, and a getter runs once.
      const loc = locOf(stmt);
      const held = L.declareHiddenLocal("%switch", disc.type);
      const chain = lowerUnionSwitch(L, stmt, { kind: "varRef", localId: held.id, type: disc.type, loc: disc.loc });
      return { kind: "block", body: [{ kind: "varDecl", localId: held.id, init: disc, loc }, chain], loc };
    }
    if (dk !== "f64" && dk !== "string" && dk !== "bool") {
      L.unsupported("SC1090", stmt.expression, "switch on non-primitive values");
    }
    // The whole case-body sequence is ONE lexical scope in JS: a bare `let`
    // in one case is visible in later cases.
    const frame = new Map<ts.Symbol, IrLocal>();
    L.scopes.push(frame);
    try {
      const hoisted = hoistSwitchFnDecls(L, stmt);
      const cases: { test: IrExpr | null; body: IrStmt[] }[] = [];
      for (const clause of stmt.caseBlock.clauses) {
        let test: IrExpr | null = null;
        if (ts.isCaseClause(clause)) {
          let ce: ts.Expression = clause.expression;
          while (ts.isParenthesizedExpression(ce)) ce = ce.expression;
          test = undefCase.value !== null && ts.isIdentifier(ce) && ce.text === "undefined"
            ? { kind: "strLit", value: undefCase.value, type: STRING, loc: locOf(ce) }
            : L.lowerExpr(clause.expression);
          if (test.type.kind !== dk) {
            L.unsupported(
              "SC1090",
              clause.expression,
              "switch case tests of a different type than the discriminant",
            );
          }
        }
        cases.push({ test, body: L.inCtl("switch", () => L.lowerStmts(clause.statements), labels) });
      }
      const perClause = cases.map((c) => ({ body: c.body, tests: c.test ? [c.test] : [] }));
      const pre = [...hoisted, ...switchClauseTdz(L, stmt, frame, perClause)];
      perClause.forEach((c, i) => {
        if (cases[i]!.test) cases[i]!.test = c.tests[0]!;
      });
      const sw: IrStmt = { kind: "switch", disc, cases, ...(labels && { labels }), loc: locOf(stmt) };
      return pre.length > 0 ? { kind: "block", body: [...pre, sw], loc: locOf(stmt) } : sw;
    } finally {
      L.scopes.pop();
    }
  }

/** Switch on a `() => void` call's value (thenables/void-narrow.ts): each
   * case test compares the value itself, in order and only until one
   * matches, and the switch runs over that case's number. */
  function lowerVoidSwitch(L: Lowerer, stmt: ts.SwitchStatement, disc: IrExpr, labels: ReturnType<Lowerer["takeLabels"]>): IrStmt {
    const loc = locOf(stmt);
    const value = L.declareHiddenLocal("%switch", DYN);
    const init: IrStmt = { kind: "varDecl", localId: value.id, init: readVoid(L, disc), loc };
    const num = (n: number): IrExpr => ({ kind: "numLit", value: n, type: F64, loc });
    const matches = (clause: ts.CaseClause): IrExpr => {
      const at = locOf(clause.expression);
      const left: IrExpr = { kind: "varRef", localId: value.id, type: DYN, loc: at };
      const test = readVoid(L, L.lowerExpr(clause.expression));
      if (test.kind === "unitLit") return { kind: "dynTest", test: test.unit, value: left, type: BOOL, loc: at };
      const scalar = test.type.kind === "f64" || test.type.kind === "string" || test.type.kind === "bool" || test.type.kind === "dyn";
      const right = scalar && !mayHoldSlotUndef(test) ? test : asDynOperand(L.jsvalIn(test, clause.expression));
      return { kind: "dynScalarEq", left, right, type: BOOL, loc: at };
    };
    const frame = new Map<ts.Symbol, IrLocal>();
    L.scopes.push(frame);
    try {
      const hoisted = hoistSwitchFnDecls(L, stmt);
      const clauses = stmt.caseBlock.clauses.map((clause) => ({
        tests: ts.isCaseClause(clause) ? [matches(clause)] : [],
        body: L.inCtl("switch", () => L.lowerStmts(clause.statements), labels),
      }));
      const pre = [init, ...hoisted, ...switchClauseTdz(L, stmt, frame, clauses)];
      const chosen = clauses.reduceRight<IrExpr>((else_, c, i) => (c.tests.length === 0 ? else_ : { kind: "ternary", cond: c.tests[0]!, then: num(i), else_, type: F64, loc }), num(-1));
      const cases = clauses.map((c, i) => ({ test: c.tests.length === 0 ? null : num(i), body: c.body }));
      return { kind: "block", body: [...pre, { kind: "switch", disc: chosen, cases, ...(labels && { labels }), loc }], loc };
    } finally {
      L.scopes.pop();
    }
  }

/** Switch on a UNION-typed discriminant (`switch (m.type)` over
   * `string | undefined`): desugared to an if/else-if chain of per-union
   * strict-equality tests (exprs/union-equality.ts — the case value wraps
   * into the union, exactly `disc === test`), because the backend switch compares plain
   * primitives only. The desugar is JS-exact for the shape it accepts and
   * fences everything it cannot reproduce:
   * - the discriminant rides every test, so it must be a plain
   *   side-effect-free read (bind it to a const first otherwise);
   * - tests evaluate lazily in source order (the chain's short-circuit IS
   *   the switch's test order — grouped empty cases `case a: case b:` OR
   *   their tests, still in order);
   * - each non-final clause must EXIT (a trailing unconditional break —
   *   dropped, it's the chain's own exit — or a return/throw/continue):
   *   real fall-through between bodies has no if/else shape;
   * - any OTHER unlabeled break binding to this switch (a conditional
   *   early break) is fenced — desugared, it would bind to an enclosing
   *   loop instead;
   * - `default` may sit anywhere in source (JS tests every case first;
   *   the chain's final else reproduces that as long as its body exits or
   *   is last).
   * Case bodies share ONE lexical scope, exactly like the real switch. */
  export function lowerUnionSwitch(L: Lowerer, stmt: ts.SwitchStatement, disc: IrExpr): IrStmt {
    const loc = locOf(stmt);
    if (disc.type.kind !== "union") throw new Error("lowerer bug: non-union disc");
    const unionType = disc.type;
    if (!pureReemittable(disc) || !L.eqComparableUnion(unionType.unionId)) {
      L.unsupported(
        "SC1090",
        stmt.expression,
        "switch on union-typed values that aren't plain reads (the tests re-read the discriminant — bind it to a const first, or switch on a discriminant field)",
      );
    }
    const clauses = stmt.caseBlock.clauses;
    // An unlabeled break at a clause's END exits the switch — the chain's
    // own exit; anywhere else (conditional early breaks) the desugar would
    // rebind it to an enclosing loop. Walk each clause's statements without
    // descending into nested breakable constructs or functions (their
    // breaks are their own).
    const findStrayBreak = (node: ts.Node): ts.Node | null => {
      if (ts.isBreakStatement(node)) return node;
      if (
        ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) ||
        ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isSwitchStatement(node) ||
        ts.isFunctionLike(node)
      ) {
        return null;
      }
      return ts.forEachChild(node, findStrayBreak) ?? null;
    };
    for (const clause of clauses) {
      const last = clause.statements[clause.statements.length - 1];
      for (const s of clause.statements) {
        const stray = s === last && ts.isBreakStatement(s) && !s.label ? null : findStrayBreak(s);
        if (stray) {
          L.unsupported(
            "SC1090",
            stray,
            "early 'break' inside a union-typed switch (only a trailing break exits the desugared chain — restructure with if/else)",
          );
        }
      }
    }
    const exits = (clause: ts.CaseOrDefaultClause): boolean => {
      const last = clause.statements[clause.statements.length - 1];
      return (
        !!last &&
        ((ts.isBreakStatement(last) && !last.label) ||
          ts.isReturnStatement(last) ||
          ts.isThrowStatement(last) ||
          ts.isContinueStatement(last))
      );
    };
    // The whole case-body sequence is ONE lexical scope, like the real
    // switch lowering.
    const frame = new Map<ts.Symbol, IrLocal>();
    L.scopes.push(frame);
    try {
      const hoisted = hoistSwitchFnDecls(L, stmt);
      // Group clauses: consecutive test-only cases (empty statements) share
      // the next body, exactly JS's grouped-case idiom.
      const groups: { tests: IrExpr[]; body: IrStmt[]; isDefault: boolean }[] = [];
      // Per source clause: its body (the group's, for the clause that owns
      // it) and its test's slot — the switch-block TDZ rewrite's view.
      const perClause: { body: IrStmt[]; tests: IrExpr[] }[] = [];
      const testSlots: { tests: IrExpr[]; at: number }[] = [];
      let pendingTests: IrExpr[] = [];
      for (let i = 0; i < clauses.length; i++) {
        const clause = clauses[i]!;
        perClause.push({ body: [], tests: [] });
        if (ts.isCaseClause(clause)) {
          const test = L.lowerExpr(clause.expression);
          // Case tests must be side-effect-free (literals or plain reads):
          // the chain evaluates exactly the tests JS would EXCEPT those of
          // a default-sharing group (dropped — the shared body is the
          // final else, so matching them changes nothing when pure).
          if (
            test.kind !== "strLit" && test.kind !== "numLit" &&
            test.kind !== "boolLit" && test.kind !== "unitLit" &&
            !isLengthConstant(test) && !pureReemittable(test)
          ) {
            L.unsupported(
              "SC1090",
              clause.expression,
              "effectful case tests in a union-typed switch (bind the test value to a const first)",
            );
          }
          // A unit-literal test takes the unit-comparison lowering: a tag
          // test when the arm exists, the constant FALSE when the union
          // lacks it (`case null:` on a `number | undefined` — legal TS,
          // never matches; coercing the literal into the union would hit
          // the stranded-arm trap and throw where JS just skips the case).
          const unitTest =
            test.kind === "unitLit"
              ? L.lowerUnitComparison(disc, test, false, locOf(clause.expression))
              : null;
          testSlots[i] = { tests: pendingTests, at: pendingTests.length };
          pendingTests.push(
            unitTest ??
              sameUnionEquality(L, unionType, disc, L.coerceInto(clause.expression, test, unionType), test.type.kind === "union" ? null : test.type, false, locOf(clause.expression)),
          );
        }
        const isDefault = ts.isDefaultClause(clause);
        if (clause.statements.length === 0 && !isDefault && i < clauses.length - 1) {
          continue; // grouped with the next clause
        }
        if (!exits(clause) && i < clauses.length - 1 && (clause.statements.length > 0 || isDefault)) {
          // A non-final body that doesn't exit falls into the NEXT body in
          // JS — no if/else shape reproduces that (an EMPTY non-final
          // default falls through too; empty non-final cases just group).
          L.unsupported(
            "SC1090",
            clause,
            "fall-through between case bodies in a union-typed switch (end each case with break/return/throw/continue)",
          );
        }
        const last = clause.statements[clause.statements.length - 1];
        const stmts = last && ts.isBreakStatement(last)
          ? clause.statements.slice(0, -1)
          : clause.statements.slice();
        const body = L.lowerStmts(stmts);
        perClause[i]!.body = body;
        groups.push({ tests: pendingTests, body, isDefault });
        pendingTests = [];
      }
      testSlots.forEach((slot, i) => {
        if (slot) perClause[i]!.tests.push(slot.tests[slot.at]!);
      });
      const pre = [...hoisted, ...switchClauseTdz(L, stmt, frame, perClause)];
      testSlots.forEach((slot, i) => {
        if (slot) slot.tests[slot.at] = perClause[i]!.tests[0]!;
      });
      // A default clause anywhere lands in the chain's final else; JS
      // reaches it only after every case test fails, which the chain
      // reproduces because default bodies that don't exit were fenced
      // above (unless last in source, where falling out is falling out).
      const defaultBody = groups.find((g) => g.isDefault)?.body ?? null;
      const caseGroups = groups.filter((g) => !g.isDefault);
      let chain: IrStmt[] = defaultBody ?? [];
      for (let i = caseGroups.length - 1; i >= 0; i--) {
        const g = caseGroups[i]!;
        let cond = g.tests[0];
        if (!cond) continue; // a default-adjacent group with no tests (defensive)
        for (const t of g.tests.slice(1)) {
          cond = { kind: "logical", op: "||", left: cond, right: t, type: BOOL, loc };
        }
        chain = [{ kind: "if", cond, then: g.body, else_: chain.length > 0 ? chain : null, loc }];
      }
      return { kind: "block", body: [...pre, ...chain], loc };
    } finally {
      L.scopes.pop();
    }
  }
