/* Constructors: the `%C.constructor` function (synthesized when
 * absent), field and parameter-property initializers, and a derived
 * constructor's body around its super() call. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { newFnCtx } from "../fn-ctx.js";
import { IrExpr, IrFunction, IrLocal, IrParam, IrStmt, IrType, VOID, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { lowerStreamSuperCall } from "../stream/subclass.js";
import type { ClassInfo } from "./class-info.js";
import { withInstanceBindings } from "./generics.js";
import { superBaseOf } from "./hierarchy.js";

/** The constructor function `%C.constructor`. Synthesized when absent: a
   * base class runs just its field initializers; a derived class inherits
   * the base's signature — forward every param to super(), then run own
   * field initializers. */
  export function lowerClassCtor(L: Lowerer, info: ClassInfo): IrFunction {
    return withInstanceBindings(L, info, () => lowerClassCtorInner(L, info));
  }

  function lowerClassCtorInner(L: Lowerer, info: ClassInfo): IrFunction {
    const className = info.def.name;
    const thisType: IrType = { kind: "object", className };
    const prevClass = L.currentClass;
    L.currentClass = info;
    L.fnStack.push(newFnCtx(false, null, null, VOID));
    try {
      const thisLocal = L.declareThis(thisType);
      const params: IrParam[] = [{ localId: thisLocal.id, name: "this", type: thisType }];
      const body: IrStmt[] = [];
      // The construction-relevant base: generic families are transparent
      // (an instantiation of a base-less generic class IS a base class —
      // its source has no super()).
      const ctorBase = superBaseOf(info);
      if (info.ctor && info.mixinInstance?.forwardingCtor) {
        // The mixin FORWARDING constructor: the declared rest parameter
        // never materializes — the ABI is the base's (synthetic params,
        // the synthesized-ctor rule), `super(...args)` forwards them
        // unchanged, and the remaining statements lower normally.
        const loc = locOf(info.ctor);
        const forward: IrExpr[] = info.ctorParams.map((shape, i) => {
          const local: IrLocal = { id: `arg${i}.0`, name: `arg${i}`, type: shape.type, mutable: false };
          L.ctx.locals.push(local);
          params.push({ localId: local.id, name: local.name, type: shape.type });
          return { kind: "varRef", localId: local.id, type: shape.type, loc };
        });
        body.push(...L.lowerDerivedCtorBody(info, thisLocal, forward));
      } else if (info.ctor) {
        // The prologue: parameter defaults and destructured parameters.
        const declared = L.declareParams(info.ctor.parameters, info.ctorParams);
        params.push(...declared.params);
        if (!ctorBase) {
          // Node's base-class order: the instance gets its fields before
          // the constructor is entered, so before its prologue; the
          // parameter-property assignments open the constructor body (a
          // field initializer reading a parameter property sees undefined).
          const fields = L.fieldInitStmts(info, thisLocal);
          const paramProps = paramPropInitStmts(L, info, thisLocal);
          body.push(...fields, ...declared.prologue, ...paramProps);
          L.ctorInits.set(className, { thisId: thisLocal.id, after: null, inits: [...fields, ...paramProps] });
          if (info.ctor.body) body.push(...L.lowerStmts(info.ctor.body.statements));
        } else {
          // A derived class's instance exists only once super() returns:
          // the prologue first, the fields after super().
          body.push(...declared.prologue);
          if (info.ctor.body) body.push(...L.lowerDerivedCtorBody(info, thisLocal));
        }
      } else {
        if (ctorBase) {
          // Synthetic forwarding params (the inherited ABI signature).
          // Nothing references them by symbol — only the super call below,
          // which forwards the already-completed values UNCHANGED (defaults
          // apply in the base constructor's own prologue, never twice).
          const loc = locOf(info.decl!);
          const superArgs: IrExpr[] = info.ctorParams.map((shape, i) => {
            const local: IrLocal = { id: `arg${i}.0`, name: `arg${i}`, type: shape.type, mutable: false };
            L.ctx.locals.push(local);
            params.push({ localId: local.id, name: local.name, type: shape.type });
            return { kind: "varRef", localId: local.id, type: shape.type, loc };
          });
          try {
            body.push(L.superCallStmt(info, thisLocal, superArgs, loc));
          } catch (e) {
            // A synthesized super() can fence (a stream base whose
            // underscore methods have no lowering): the diagnostic was
            // pushed; the half-initialized ctor stays out of the body.
            if (!(e instanceof PoisonError)) throw e;
          }
        }
        body.push(...instanceInitStmts(L, info, thisLocal, body));
      }
      return {
        name: `%${className}.constructor`,
        params,
        returnType: VOID,
        locals: L.ctx.locals,
        body,
        loc: locOf(info.ctor ?? info.decl!),
      };
    } finally {
      L.fnStack.pop();
      L.currentClass = prevClass;
    }
  }

/** What gives the instance the class's own fields: the field initializers,
 * then the parameter-property assignments. They follow `before`, whose last
 * statement is a derived class's super() call. Their place in the body is
 * kept for class-construction.ts. */
function instanceInitStmts(L: Lowerer, info: ClassInfo, thisLocal: IrLocal, before: readonly IrStmt[]): IrStmt[] {
  const inits = [...L.fieldInitStmts(info, thisLocal), ...paramPropInitStmts(L, info, thisLocal)];
  L.ctorInits.set(info.def.name, { thisId: thisLocal.id, after: before.at(-1) ?? null, inits });
  return inits;
}

/** The class's OWN field initializers as fieldSet statements (declaration
   * order) — a base constructor's prologue, a derived constructor's
   * super()-return continuation. */
  export function fieldInitStmts(L: Lowerer, info: ClassInfo, thisLocal: IrLocal): IrStmt[] {
    const out: IrStmt[] = [];
    const thisType: IrType = { kind: "object", className: info.def.name };
    if (info.decl !== null) {
      // SEMANTICS.md S156: a parameter property is a field too, defined
      // (undefined) before the declared ones; the constructor body assigns
      // it later. Of its define only the check and the mark a message
      // reads (class-message-steps.ts) can remain, as for an
      // initializer-less field.
      const loc = locOf(info.decl);
      for (const pp of info.paramProps ?? []) {
        const define = inheritsField(info, pp.name) ? "redefine" as const : "add" as const;
        out.push({ kind: "fieldSet", obj: { kind: "varRef", localId: thisLocal.id, type: thisType, loc }, className: info.def.name, field: pp.name, value: { kind: "slotUndef", type: pp.type, loc }, define, seedOnly: true, loc });
      }
    }
    for (const f of info.fieldOrder) {
      // SEMANTICS.md S156: a public field's initializer DEFINES it, which a
      // frozen class's integrity pass checks (integrity-writes.ts).
      const define = f.name.startsWith("#") ? {} : { define: f.redeclared ? "redefine" as const : "add" as const };
      if (!f.initializer) {
        // An initializer-less declared field: the allocation seeded it, so
        // only the define's check and mark can remain (WasmGC lanes, which
        // run the pass).
        if ("define" in define && declaresField(info, f.name)) {
          const loc = locOf(info.decl!);
          out.push({ kind: "fieldSet", obj: { kind: "varRef", localId: thisLocal.id, type: thisType, loc }, className: info.def.name, field: f.name, value: { kind: "slotUndef", type: f.type, loc }, ...define, seedOnly: true, loc });
        }
        continue;
      }
      const counted = L.runtimeFences.begin(f.initializer, true);
      let outcome: "failed" | "static" = "static";
      try {
        const value = L.lowerExprExpecting(f.initializer, f.type);
        out.push({
          kind: "fieldSet",
          obj: { kind: "varRef", localId: thisLocal.id, type: thisType, loc: locOf(f.initializer) },
          className: info.def.name,
          field: f.name,
          value,
          ...define,
          loc: locOf(f.initializer),
        });
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
        outcome = "failed";
      } finally {
        L.runtimeFences.finish(counted, outcome);
      }
    }
    return out;
  }

/** Does a base of `info` have a field `name`? */
export function inheritsField(info: ClassInfo, name: string): boolean {
  for (let b = info.base; b !== null; b = b.base) if (b.fields.has(name)) return true;
  return false;
}

/** Does `info` declare `name` as an instance property declaration of its
   * own (not `declare`d, not a JavaScript constructor assignment)? */
  export function declaresField(info: ClassInfo, name: string): boolean {
    return info.decl?.members.some((m) => ts.isPropertyDeclaration(m) && !m.name.getText().startsWith("#") &&
      (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) && m.name.text === name &&
      !(ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.DeclareKeyword || k.kind === ts.SyntaxKind.StaticKeyword || k.kind === ts.SyntaxKind.AccessorKeyword)) === true;
  }

/** PARAMETER-PROPERTY assignments (`this.x = x`, synthesized): run AFTER
   * the field initializers — Node's transform defines the fields at the
   * top of the class body (undefined until assigned) and injects the
   * assignments at the start of the constructor body, i.e. after super()
   * and after the (native) field initializers ran (probed: a field
   * initializer reading `this.x` sees undefined; the body sees the value).
   * Each assignment reads the parameter's BODY local (defaults already
   * applied by the declareParams prologue), whose type the collection made
   * the field's type — slot-exact by construction. */
  export function paramPropInitStmts(L: Lowerer, info: ClassInfo, thisLocal: IrLocal): IrStmt[] {
    const out: IrStmt[] = [];
    const thisType: IrType = { kind: "object", className: info.def.name };
    for (const pp of info.paramProps ?? []) {
      const loc = locOf(pp.param);
      const local = ts.isIdentifier(pp.param.name) ? L.resolveLocal(pp.param.name) : null;
      if (!local || !typeEquals(local.type, pp.type)) {
        // Defensive: collection derived the field type from the same
        // paramShape the ctor's declareParams bound — they cannot diverge.
        L.unsupported("SC1090", pp.param, "this parameter property form");
      }
      out.push({
        kind: "fieldSet",
        obj: { kind: "varRef", localId: thisLocal.id, type: thisType, loc },
        className: info.def.name,
        field: pp.name,
        value: { kind: "varRef", localId: local!.id, type: local!.type, loc },
        loc,
      });
    }
    return out;
  }

/** A derived constructor's body: statements lower as usual EXCEPT the
   * top-level `super(...)` statement, which becomes a direct call to the
   * base constructor over the same `this`, immediately followed by this
   * class's field initializers (JS runs them when super returns). tsc
   * guarantees a super call exists and runs before any this-use; the
   * supported form is a top-level expression statement — anywhere else
   * (conditionals, expression positions) is rejected, not misordered. */
  export function lowerDerivedCtorBody(L: Lowerer, info: ClassInfo, thisLocal: IrLocal,
    /** Mixin forwarding-constructor mode: `super(...args)` forwards these
     * pre-declared synthetic params directly (the spread never lowers —
     * the base's ABI is this constructor's ABI). */
    forward?: IrExpr[],): IrStmt[] {
    const out: IrStmt[] = [];
    let superSeen = false;
    for (const stmt of info.ctor!.body!.statements) {
      // `super(…), this.x = …, this.on(…);` (minified JavaScript: clack's
      // prompt constructors) is the same statement split at its commas:
      // the comma operator evaluates its operands left to right and
      // discards their values, so the super() call runs first, then (when
      // it returns) the field initializers, then each remaining operand in
      // source order — exactly the statements below. Only a LEADING
      // super() splits; one anywhere else in the expression keeps the
      // expression-position fence.
      const operands = ts.isExpressionStatement(stmt) ? commaOperandsOf(stmt.expression) : [];
      const head = operands[0];
      const superCall =
        head !== undefined &&
        ts.isCallExpression(head) &&
        head.expression.kind === ts.SyntaxKind.SuperKeyword
          ? head
          : null;
      const trailing = superCall ? operands.slice(1) : [];
      if (!superCall) {
        out.push(...L.lowerStmts([stmt]));
        continue;
      }
      const counted = L.runtimeFences.begin(stmt, !L.suppressStats);
      let outcome: "failed" | "static" = "static";
      try {
        if (superSeen) L.unsupported("SC1090", stmt, "multiple super() calls");
        superSeen = true;
        const base = superBaseOf(info)!;
        if (base.builtinEmitter && superCall.arguments.length > 0) {
          // @types/node admits super({ captureRejections }) — no lowering.
          L.unsupported("SC1090", superCall, "EventEmitter constructor options ('captureRejections')");
        }
        if (base.builtinStream) {
          // super(options?) into a runtime stream base: the stream spoke
          // parses the options and binds overridden underscore methods.
          out.push(...lowerStreamSuperCall(L, info, base, superCall.arguments, thisLocal, locOf(stmt), stmt));
          out.push(...instanceInitStmts(L, info, thisLocal, out));
          for (const op of trailing) out.push(L.lowerExprStatement(op));
          continue;
        }
        const args = forward !== undefined
          ? forward
          : base.builtinError
            ? [L.errorMessageArg(superCall.arguments, locOf(stmt), stmt)]
            : base.builtinEmitter
              ? []
              : L.completeArgs(superCall.arguments, base.ctorParams, locOf(stmt), stmt);
        out.push(L.superCallStmt(info, thisLocal, args, locOf(stmt)));
        // super() returns → field initializers → parameter-property
        // assignments (Node's order, probed) → the rest of the body.
        out.push(...instanceInitStmts(L, info, thisLocal, out));
        for (const op of trailing) out.push(L.lowerExprStatement(op));
      } catch (e) {
        if (!(e instanceof PoisonError)) throw e;
        outcome = "failed";
      } finally {
        L.runtimeFences.finish(counted, outcome);
      }
    }
    if (!superSeen) {
      // tsc guarantees the call exists somewhere; if it wasn't a top-level
      // statement the per-site rejection above already fired — this is the
      // constructor-level backstop so a half-initialized ctor never emits.
      L.pushDiag(
        unsupportedDiag(
          "SC1090",
          locOf(info.ctor!),
          "super() calls anywhere but as a top-level constructor statement",
        ),
      );
    }
    return out;
  }

/** The operands of a statement's comma expression, left to right (`a, b, c`
 * parses as `(a, b), c`); a non-comma expression is its own single operand.
 * Parentheses around the whole expression or a nested comma group are
 * transparent (the grouping does not change the evaluation order). */
function commaOperandsOf(e: ts.Expression): ts.Expression[] {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    return [...commaOperandsOf(e.left), ...commaOperandsOf(e.right)];
  }
  return [e];
}
