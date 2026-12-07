/* CommonJS export statements (`module.exports = …`, `exports.x = …`)
 * and the __esModule stamp. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { cjsExportAssignmentOf, cjsExportDiscardReason, cjsExportTargetLiteral, locOf, requireSpecOf } from "../../program.js";

export function isEsModuleStamp(expr: ts.Expression): boolean {
  if (!ts.isCallExpression(expr) || expr.questionDotToken !== undefined) return false;
  const callee = expr.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" ||
    !ts.isIdentifier(callee.name) ||
    callee.name.text !== "defineProperty"
  ) {
    return false;
  }
  if (expr.arguments.length !== 3) return false;
  const [recv, nameArg, desc] = expr.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  const isExports =
    (ts.isIdentifier(recv) && recv.text === "exports") ||
    (ts.isPropertyAccessExpression(recv) &&
      ts.isIdentifier(recv.expression) &&
      recv.expression.text === "module" &&
      ts.isIdentifier(recv.name) &&
      recv.name.text === "exports");
  if (!isExports) return false;
  if (!ts.isStringLiteral(nameArg) || nameArg.text !== "__esModule") return false;
  if (!ts.isObjectLiteralExpression(desc) || desc.properties.length !== 1) return false;
  const p = desc.properties[0]!;
  return (
    ts.isPropertyAssignment(p) &&
    ts.isIdentifier(p.name) &&
    p.name.text === "value" &&
    p.initializer.kind === ts.SyntaxKind.TrueKeyword
  );
}

/** A top-level CommonJS export statement (see cjsExportAssignmentOf):
   * `exports.f = <expr>` and each expression-valued property of
   * `module.exports = { ... }` assign their pre-registered export globals
   * at this statement's source position (the `export default` shape);
   * identifier/shorthand properties lower to nothing — importers resolve
   * through them to the referenced declarations (resolveValueSymbol).
   * Everything the subset doesn't model keeps a named fence. */
  export function lowerCjsExportStatement(
    L: Lowerer,
    cjs: NonNullable<ReturnType<typeof cjsExportAssignmentOf>>,
  ): IrStmt {
    const loc = locOf(cjs.expr);
    // Statements Node discards (a replaced export object) fence instead of
    // shipping tsc's answer — the checker models them as live exports.
    {
      const stmt = cjs.expr.parent;
      const discarded = ts.isExpressionStatement(stmt) ? cjsExportDiscardReason(stmt) : null;
      if (discarded !== null) L.unsupported("SC1090", cjs.expr, discarded);
    }
    const assignExport = (nameNode: ts.Node, value: ts.Expression): IrStmt => {
      const symbol =
        L.checker.getSymbolAtLocation(nameNode) ??
        (ts.isIdentifier(nameNode) || ts.isPrivateIdentifier(nameNode)
          ? L.cjsModuleExportSymbol(cjs.expr.getSourceFile(), nameNode.text)
          : undefined);
      const g = symbol ? L.globalsBySymbol.get(symbol) : undefined;
      if (!g) {
        // Registration reported the blocker (or the name form is beyond
        // the subset); re-lower the value so its OWN diagnostic wins.
        L.lowerExpr(value);
        L.badType(value, L.typeOf(value));
      }
      return { kind: "assign", localId: g.id, value: L.lowerExprExpecting(value, g.type), loc: locOf(value) };
    };
    if (cjs.kind === "member") {
      if (!ts.isIdentifier(cjs.name)) {
        L.unsupported("SC1090", cjs.name, "computed or private export names");
      }
      // A member export naming a CLASS declaration is alias plumbing (no
      // storage — collectGlobals skipped it; importers re-resolve through
      // cjsMemberExportClassSymbol): the statement lowers to nothing.
      if (L.cjsMemberExportClassSymbol(cjs.expr) !== null) {
        return { kind: "block", body: [], loc };
      }
      // The tsc VOID-INIT PREAMBLE (`exports.leaf = void 0;` with the real
      // `exports.leaf = leaf;` further down — every tsc-emitted dist file
      // opens its exports this way): the export global takes its value at
      // the REAL assignment, and pushing undefined through a typed slot
      // here would trap at module load. Node's only observable difference
      // is a transient undefined between the two statements — reads in
      // that window are the declaring module's own top-level code, which
      // the real assignment's position already orders. Preambles with no
      // later real assignment keep the ordinary path (the export IS
      // undefined then).
      if (ts.isIdentifier(cjs.name)) {
        const isExportsMember = (e: ts.Expression): e is ts.PropertyAccessExpression =>
          ts.isPropertyAccessExpression(e) &&
          ts.isIdentifier(e.name) &&
          ((ts.isIdentifier(e.expression) && e.expression.text === "exports") ||
            (ts.isPropertyAccessExpression(e.expression) &&
              ts.isIdentifier(e.expression.expression) &&
              e.expression.expression.text === "module" &&
              ts.isIdentifier(e.expression.name) &&
              e.expression.name.text === "exports"));
        const isVoid = (e: ts.Expression): boolean => {
          while (ts.isParenthesizedExpression(e)) e = e.expression;
          return e.kind === ts.SyntaxKind.VoidExpression || (ts.isIdentifier(e) && e.text === "undefined");
        };
        // chains: `exports.a = exports.b = void 0;` collects every name
        const names: string[] = [cjs.name.text];
        let tail: ts.Expression = cjs.value;
        while (
          ts.isBinaryExpression(tail) &&
          tail.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          isExportsMember(tail.left)
        ) {
          names.push((tail.left.name as ts.Identifier).text);
          tail = tail.right;
        }
        if (isVoid(tail)) {
          const sfHere = cjs.expr.getSourceFile();
          const myPos = cjs.expr.getStart(sfHere);
          const laterRealOf = (name: string): boolean =>
            sfHere.statements.some((s) => {
              const other = cjsExportAssignmentOf(s);
              if (other?.kind !== "member" || !ts.isIdentifier(other.name)) return false;
              if (other.name.text !== name) return false;
              if (other.expr.getStart(sfHere) <= myPos) return false;
              return !isVoid(other.value);
            });
          if (names.every(laterRealOf)) return { kind: "block", body: [], loc };
        }
      }
      return assignExport(cjs.name, cjs.value);
    }
    let tableObj = cjs.obj;
    let resolvedTarget = false;
    if (!tableObj) {
      // `module.exports = common` / `= new Proxy(common, handler)` — the
      // identifier/Proxy spellings of a table export: the resolved const
      // literal IS the table (alias plumbing + accessor lifts; the Proxy's
      // traps never run — every access is statically resolved, and any
      // access the target's type rejects never compiled). The properties
      // were already evaluated by the const's own declaration, so this
      // statement may not RE-evaluate anything: expression-valued entries
      // (which the direct-table lowering assigns here) keep a fence.
      tableObj = cjsExportTargetLiteral(cjs.expr.right, cjs.expr.getSourceFile());
      resolvedTarget = tableObj !== null;
      if (!tableObj) {
        const single = lowerCjsSingleValueExport(L, cjs.expr, loc);
        if (single) return single;
        L.unsupported(
          "SC1090",
          cjs.expr,
          "'module.exports =' with a non-literal value (export a class/function/const identifier, a scalar literal, or a literal table: module.exports = { f, g })",
        );
      }
    }
    const table = tableObj!;
    const body: IrStmt[] = [];
    // Identifier-valued properties are alias plumbing (importers resolve
    // through to the declaration) — EXACT for const/function bindings, a
    // live-binding lie for `let`: Node copies the VALUE into the table at
    // this statement, so later reassignments are invisible to importers.
    // Mutable bindings fence instead of diverging silently.
    const fenceMutable = (nameNode: ts.Identifier): void => {
      const sym = L.resolveValueSymbol(nameNode);
      const g = sym ? L.globalsBySymbol.get(sym) : undefined;
      if (g?.mutable) {
        L.unsupported(
          "SC1090",
          nameNode,
          `exporting the mutable 'let' binding '${nameNode.text}' by reference (Node copies its VALUE at this statement — declare it const, or export a function that reads it)`,
        );
      }
    };
    for (const prop of table.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        fenceMutable(prop.name as ts.Identifier);
        continue; // alias plumbing
      }
      if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) {
        fenceMutable(prop.initializer);
        continue;
      }
      if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
        // A resolved-target table's expression entries were EVALUATED by
        // the const's own declaration; assigning here would re-run them.
        if (resolvedTarget) {
          L.unsupported(
            "SC1090",
            prop,
            "expression-valued entries in an exported-const table (module.exports = table — bind the value to its own const and export the name)",
          );
        }
        body.push(assignExport(prop.name, prop.initializer));
        continue;
      }
      // ACCESSOR entries: no storage and no code here — reads lift the
      // getter as a module-level function and call it per read
      // (cjsExportAccessorRead); writes through the setter keep their
      // fence at the write site.
      if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) continue;
      // `...require('spec')` SPREAD entries are star-re-export plumbing
      // (the bundler-emitted CJS canonical table — npm-static-rewrite.ts):
      // importers of the spread names resolve statically through the
      // TARGET module's own export machinery (the checker chases the
      // spread; explicit member entries carry the values), and the module
      // LOAD itself rides the ordinary import edge preflight collected —
      // so no runtime copy exists to emit and the entry lowers to nothing.
      if (ts.isSpreadAssignment(prop)) {
        let inner: ts.Expression = prop.expression;
        while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
        if (requireSpecOf(inner) !== null) continue;
      }
      L.unsupported(
        "SC1090",
        prop,
        "module.exports table entries beyond plain 'name: value' properties (methods, accessors, spreads, computed names)",
      );
    }
    return { kind: "block", body, loc };
  }

/** `module.exports = <single value>` — Node's whole-export REPLACEMENT by a
   * non-table value: the requirer's binding IS the value (`const Countdown =
   * require('./countdown'); new Countdown(...)` constructs the class). An
   * identifier naming a program class, function, or immutable global is pure
   * alias plumbing — tsc's export-assignment model makes requirer bindings
   * alias straight to the original declaration symbol, so the class registry,
   * function signatures, and globals all apply unchanged — and the statement
   * lowers to nothing. A scalar-literal value has no declaration for aliases
   * to land on: it assigns the pre-registered export global keyed by this
   * statement (collectGlobals; requirer aliases resolve to the checker's
   * `export=` symbol, whose declaration node IS this statement — globalOf's
   * node fallback). Mutable `let` bindings fence: Node copies the VALUE at
   * this statement, while alias plumbing would read the live binding — the
   * exported-table lowering's rule. Null for every shape beyond the subset
   * (the caller's generic fence). */
  function lowerCjsSingleValueExport(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrStmt | null {
    let rhs: ts.Expression = expr.right;
    while (ts.isParenthesizedExpression(rhs)) rhs = rhs.expression;
    if (ts.isIdentifier(rhs)) {
      const sym = L.resolveValueSymbol(rhs);
      if (!sym) return null;
      if (L.classBySymbol.has(sym) || L.fnSigsBySymbol.has(sym) || L.genericFnsBySymbol.has(sym)) {
        return { kind: "block", body: [], loc };
      }
      const g = L.globalsBySymbol.get(sym);
      if (g) {
        if (g.mutable) {
          L.unsupported(
            "SC1090",
            rhs,
            `exporting the mutable 'let' binding '${rhs.text}' by reference (Node copies its VALUE at this statement — declare it const, or export a function that reads it)`,
          );
        }
        return { kind: "block", body: [], loc };
      }
      return null;
    }
    // `module.exports = class …{}` — the whole export IS the class
    // (requirers construct their binding: `const C = require('./x');
    // new C()`). The expression collects as a program class right here —
    // its statics queue at this statement, JS's evaluation point — and the
    // statement itself is pure alias plumbing: requirer bindings and
    // in-file `module.exports` references resolve to the class through
    // its symbols (classBySymbol via the export symbol registered below,
    // or the expression's own symbol through propertyAssignedClassInfoOf),
    // so no storage assigns. NamedEvaluation gives these classes name ""
    // (the LHS is a property, not a binding) — Node's answer exactly.
    if (ts.isClassExpression(rhs)) {
      const info = L.lowerClassExpressionInfo(rhs);
      const exportSym = L.checker.getSymbolAtLocation(expr.left);
      if (exportSym && !L.classBySymbol.has(exportSym)) L.classBySymbol.set(exportSym, info);
      return { kind: "block", body: [], loc };
    }
    const g = L.globalsByDeclNode.get(expr);
    if (!g) return null;
    return { kind: "assign", localId: g.id, value: L.lowerExprExpecting(rhs, g.type), loc: locOf(rhs) };
  }
