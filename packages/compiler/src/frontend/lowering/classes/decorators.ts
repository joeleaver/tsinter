/* Class decorators: the decorator nodes, the legacy-decorator refusal
 * (S136), guaranteed decoration throws and their fence, and the
 * post-collection analysis and %init lowering of a decorated class. */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { F64, IrExpr, IrStmt, IrType } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { ambientGlobalRootOf } from "../ambient-globals.js";
import { ambientUndefVarRootOf, ambientUndefinedFnSymbolOf, nsUndefRead } from "../namespaces/ambient-reads.js";
import { legacyDecoratorsFor } from "../../package-options.js";
import type { ClassInfo, ClassDecorationInfo } from "./class-info.js";
import { isSubclassOf } from "./hierarchy.js";
import { ctorAbiEquals, classValueRef } from "./statics.js";

/** The decorators of a class-like or member node (they live in
   * `modifiers` since TS 4.8). */
  export function decoratorNodesOf(n: ts.Node): ts.Decorator[] {
    return (((n as { modifiers?: readonly ts.Node[] }).modifiers ?? []) as ts.Node[]).filter(
      (m): m is ts.Decorator => m.kind === ts.SyntaxKind.Decorator,
    );
  }

/** The first decorator anywhere on a class (the class itself, a member,
   * or a member's parameter), or null. */
  export function firstDecoratorOf(decl: ts.ClassLikeDeclaration): ts.Decorator | null {
    const own = decoratorNodesOf(decl)[0];
    if (own !== undefined) return own;
    for (const m of decl.members) {
      const d = decoratorNodesOf(m)[0];
      if (d !== undefined) return d;
      const params = (m as { parameters?: readonly ts.Node[] }).parameters ?? [];
      for (const p of params) {
        const pd = decoratorNodesOf(p)[0];
        if (pd !== undefined) return pd;
      }
    }
    return null;
  }

  /** SEMANTICS.md S136: in a file whose own tsconfig enables
   * experimentalDecorators, Node (under the dev-runner loader) runs tsc's
   * LEGACY decorator emit: applied after the class and its static
   * initializers, member decorators over property descriptors, parameter
   * decorators, design:* metadata. The lowering implements none of it, so
   * every decorator such a class carries refuses by name here, before the
   * TC39 lowering (whose order differs) could claim it. */
  export function refuseLegacyDecorators(L: Lowerer, decl: ts.ClassLikeDeclaration): void {
    const sf = decl.getSourceFile();
    if (isJsSourceFile(sf) || !legacyDecoratorsFor(sf.fileName)) return;
    const d = firstDecoratorOf(decl);
    if (d === null) return;
    L.unsupported(
      "SC1090",
      d,
      "legacy decorators (this file's tsconfig enables experimentalDecorators, so Node runs TypeScript's legacy decorator emit)",
      "only standard (TC39) class decorators lower; SEMANTICS.md S136 registers legacy decorators as refused",
    );
  }

  /** The AMBIENT name a decorator expression's evaluation throws on, or
   * null. Node erases ambient declarations (`declare let dec: any`,
   * `declare const instance: T`, `declare function dec<T>(t: T): T`), so
   * reading the name is a ReferenceError. Factory spellings ride along —
   * `@dec(...)` evaluates the CALLEE before any argument — and property
   * chains throw at their ROOT (`@instance.decorate` reads `instance`
   * first). */
  export function ambientDecoratorThrowNameOf(L: Lowerer, dExpr: ts.Expression): string | null {
    let e: ts.Expression = dExpr;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    const target = ts.isCallExpression(e) ? e.expression : e;
    const root = ambientUndefVarRootOf(L, target);
    if (root) return root.text;
    let callee: ts.Expression = target;
    while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
    if (ts.isIdentifier(callee) && ambientUndefinedFnSymbolOf(L, callee) !== null) return callee.text;
    // An ambient global the global object may define: the decoration's
    // throw is guarded (it stops by name when the name is defined).
    return ambientGlobalRootOf(L, target)?.text ?? null;
  }

/** The guaranteed decoration THROW of a decorated class, or null. Walks
   * the class definition's evaluation-order items — class decorators
   * (source order), the heritage expression, then per member in body
   * order its decorators and computed key (the verified TC39/tsc-downlevel
   * order) — and answers the first AMBIENT decorator name, provided every
   * item BEFORE it is provably effect-free and non-throwing: bare
   * identifier decorators over defined values (a pure read), an absent /
   * `null` / bare-identifier heritage, literal or bare-identifier
   * computed keys. Anything richer (factory calls over defined values,
   * property-access reads, computed-key calls) stops the proof — the
   * named fences answer instead. */
  export function guaranteedDecorationThrow(L: Lowerer, decl: ts.ClassLikeDeclaration,): { name: string; node: ts.Decorator } | null {
    // Legacy decorators throw AFTER the class's static initializers ran:
    // no shell (refuseLegacyDecorators names them).
    if (!isJsSourceFile(decl.getSourceFile()) && legacyDecoratorsFor(decl.getSourceFile().fileName)) return null;
    const stripParens = (e: ts.Expression): ts.Expression => {
      let x = e;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      return x;
    };
    const decoratorVerdict = (d: ts.Decorator): { name: string; node: ts.Decorator } | "effectFree" | "opaque" => {
      const name = ambientDecoratorThrowNameOf(L, d.expression);
      if (name !== null) return { name, node: d };
      const e = stripParens(d.expression);
      // A bare identifier over a DEFINED value: a pure read.
      if (ts.isIdentifier(e)) return "effectFree";
      return "opaque";
    };
    for (const d of decoratorNodesOf(decl)) {
      const v = decoratorVerdict(d);
      if (v === "opaque") return null;
      if (v !== "effectFree") return v;
    }
    const heritage = decl.heritageClauses
      ?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)
      ?.types[0];
    if (heritage) {
      const h = stripParens(heritage.expression);
      if (h.kind !== ts.SyntaxKind.NullKeyword && !ts.isIdentifier(h)) return null;
    }
    for (const member of decl.members) {
      for (const d of decoratorNodesOf(member)) {
        const v = decoratorVerdict(d);
        if (v === "opaque") return null;
        if (v !== "effectFree") return v;
      }
      const name = (member as { name?: ts.PropertyName }).name;
      if (name && ts.isComputedPropertyName(name)) {
        const k = stripParens(name.expression);
        const literalKey =
          ts.isStringLiteralLike(k) || ts.isNumericLiteral(k) || ts.isIdentifier(k);
        if (!literalKey) return null;
      }
    }
    return null;
  }

/** Post-collection analysis of a decorated class (all shapes registered —
   * a decorator's return type may name a subclass declared BELOW the
   * class). Classifies every class-level decorator by its checker type:
   * exactly one parameter, itself a classval the decorated class legally
   * flows into (the class, or a base sharing its completed constructor
   * ABI — the classval widening rule), returning void/undefined (an
   * effect-only decorator) or the class/a same-ABI subclass (a REPLACING
   * decorator, whose result rebinds the name). Everything else is a named
   * fence: the standard context parameter, structural sibling
   * replacements tsc admits but the nominal classval world cannot carry,
   * unions mixing the class with undefined. A replacing decorator
   * registers the mutable classval global the name rebinds through, and
   * fences the two shapes the value rebinding cannot keep exact —
   * subclasses of the decorated class (the compiled hierarchy is fixed at
   * build time; the runtime base would be the decoration result) and
   * namespace-nested declarations (qualified references resolve the class
   * directly, not through the rebound value). */
  export function analyzeClassDecoration(L: Lowerer, info: ClassInfo): void {
    const cd = info.classDecorators;
    if (!cd || cd.shapes !== undefined || cd.poisoned) return;
    const display = info.def.jsName ?? info.def.name;
    try {
      const shapes: NonNullable<ClassDecorationInfo["shapes"]> = [];
      for (const d of cd.nodes) {
        // An ambient declaration NOTHING defines (`declare let dec: any`,
        // `declare function dec<T>(t: T): T` — the conformance corpus's
        // dominant decorator shape): Node erases it, so the decorator
        // EXPRESSION itself throws ReferenceError when the class statement
        // evaluates. That is runnable semantics, not a fence — the
        // undefRead story (the ambient `declare const` stance verbatim).
        // Factory spellings ride along: `@dec("x")` evaluates the CALLEE
        // before any argument, so the ReferenceError is still the first
        // observable effect.
        const ambientCallee =
          ts.isCallExpression(d.expression) && ts.isIdentifier(d.expression.expression)
            ? d.expression.expression
            : ts.isIdentifier(d.expression)
              ? d.expression
              : null;
        if (ambientCallee !== null) {
          const sym = L.resolveValueSymbol(ambientCallee);
          const vdecl = sym && !L.isStdlibSymbol(sym) ? L.checker.declarationsOf(sym)[0] : undefined;
          const ambientVar =
            vdecl !== undefined &&
            ts.isVariableDeclaration(vdecl) &&
            vdecl.initializer === undefined &&
            (ts.getCombinedModifierFlags(vdecl) & ts.ModifierFlags.Ambient) !== 0 &&
            !vdecl.getSourceFile().isDeclarationFile;
          if (ambientVar || ambientUndefinedFnSymbolOf(L, ambientCallee) !== null) {
            shapes.push({ kind: "ambientThrow", name: ambientCallee.text });
            continue;
          }
        }
        const t = L.typeOf(d.expression);
        // Param-count first, off the checker signature: the context-taking
        // shape deserves its own name before mapType (whose failure on
        // ClassDecoratorContext would blur the story).
        const sigs = L.checker.getCallSignatures(t);
        if (sigs.length === 1 && sigs[0]!.getParameters().length > 1) {
          L.unsupported(
            "SC1090",
            d,
            "class decorators that take the standard 'context' parameter (its object — addInitializer, metadata — has no static lowering; single-parameter decorators compile)",
          );
        }
        const mapped = L.mapTypeOf(t);
        if (!mapped || mapped.kind !== "func" || mapped.rest === true || mapped.params.length > 1) {
          L.unsupported(
            "SC1090",
            d,
            "class decorators without one concrete (class) => class-or-void signature ('any'-typed and generic decorators have no compilable call ABI — declare the parameter as the class type)",
          );
        }
        // The parameter: a classval slot the decorated class's object can
        // legally inhabit — the class itself, or a BASE with the same
        // completed constructor ABI (the classval widening rule).
        if (mapped.params.length === 1) {
          const p = mapped.params[0]!;
          const paramOk =
            p.kind === "classval" &&
            (p.className === info.def.name ||
              (isSubclassOf(L, info.def.name, p.className) &&
                (() => {
                  const sup = L.classes.get(p.className);
                  return sup !== undefined && !sup.generic && ctorAbiEquals(L, info, sup);
                })()));
          if (!paramOk) {
            L.unsupported(
              "SC1090",
              d,
              `class decorators whose parameter is not the decorated class ('${display}' cannot flow into a '${L.fmt(p)}' slot — declare the parameter as 'typeof ${display}' or a base class sharing its constructor signature)`,
            );
          }
        }
        // The return: void/undefined keeps the original binding; the class
        // itself or a same-ABI SUBCLASS is a legal replacement (a classval
        // of the decorated class per the flow rule). tsc also admits
        // structurally-compatible siblings and bases — the nominal classval
        // world cannot carry those, so they fence by name.
        const ret = mapped.ret;
        const replaces = ret.kind === "classval";
        if (replaces) {
          const retOk =
            ret.className === info.def.name ||
            (isSubclassOf(L, ret.className, info.def.name) &&
              (() => {
                const sub = L.classes.get(ret.className);
                return sub !== undefined && !sub.generic && ctorAbiEquals(L, sub, info);
              })());
          if (!retOk) {
            L.unsupported(
              "SC1090",
              d,
              `class decorators returning '${L.fmt(ret)}' (a replacement must be '${display}' itself or a subclass sharing its constructor signature — tsc's structural check admits shapes the compiled nominal hierarchy cannot rebind)`,
            );
          }
        } else if (ret.kind !== "void") {
          L.unsupported(
            "SC1090",
            d,
            `class decorators returning '${L.fmt(ret)}' (supported returns: the decorated class type, a subclass with the same constructor signature, or void)`,
          );
        }
        shapes.push({ kind: "call", funcType: mapped, replaces });
      }
      if (shapes.some((s) => s.kind === "call" && s.replaces)) {
        // The name can rebind at runtime: every reference must route
        // through the decoration result. Two shapes cannot: a compiled
        // subclass (its base pointer, vtable prefix, and interval are
        // fixed at build time, but JS would extend the decoration result)
        // and namespace-nested declarations (the qualified-access paths
        // resolve the class directly, not through the rebound binding).
        if (info.subclasses.length > 0) {
          L.unsupported(
            "SC1090",
            cd.nodes[0]!,
            `class decorators that can replace a class with subclasses ('${info.subclasses[0]!.def.jsName ?? info.subclasses[0]!.def.name}' extends '${display}', but the runtime base would be the decoration result — return void, or decorate the leaf classes)`,
          );
        }
        if (info.decl && !ts.isSourceFile(info.decl.parent)) {
          L.unsupported(
            "SC1090",
            cd.nodes[0]!,
            "class decorators that can replace a namespace-nested class (qualified references resolve the declaration directly — return void, or declare the class at top level)",
          );
        }
        const globalId = `%g.dec.${info.def.name}`;
        L.globalsList.push({
          id: globalId,
          name: `${display}.decorated`,
          type: { kind: "classval", className: info.def.name },
          mutable: true,
        });
        cd.valueGlobalId = globalId;
      }
      cd.shapes = shapes;
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      cd.poisoned = true;
    }
  }

/** The decoration statements of a decorated class — the %init code that
   * runs at the class statement's position, BEFORE its static field
   * initializers and blocks (lowerStaticFieldInits composes them; the
   * modules/file-init.ts interleave places the whole bundle). Verified Node
   * order: decorator expressions evaluate in SOURCE order (factories run
   * here), then applications run in REVERSE member order over the class
   * object, each replacing decorator's non-undefined result feeding the
   * next application; the final value binds the class name (the mutable
   * classval global) when any decorator can replace. */
  export function lowerClassDecoration(L: Lowerer, info: ClassInfo): IrStmt[] {
    const cd = info.classDecorators;
    if (!cd || cd.poisoned || cd.shapes === undefined || info.decl === null) return [];
    const loc = locOf(info.decl);
    const stmts: IrStmt[] = [];
    try {
      // 1. Decorator expressions evaluate in source order, into hidden
      // locals — a later factory's side effects must not precede an
      // earlier one's, and every expression evaluates before any applies.
      // An ambient (never-defined) decorator name throws Node's
      // ReferenceError HERE: earlier expressions still evaluate, nothing
      // after — expression, application, or the class's own static
      // initializers — ever runs (the %init unwinds).
      const temps: { localId: string; funcType: Extract<IrType, { kind: "func" }>; replaces: boolean }[] = [];
      for (let i = 0; i < cd.nodes.length; i++) {
        const d = cd.nodes[i]!;
        const shape = cd.shapes[i]!;
        if (shape.kind === "ambientThrow") {
          stmts.push({ kind: "exprStmt", expr: nsUndefRead(L, shape.name, d, F64), loc: locOf(d) });
          return stmts;
        }
        const value = L.lowerExprExpecting(d.expression, shape.funcType);
        const local = L.declareHiddenLocal("dec", shape.funcType);
        stmts.push({ kind: "varDecl", localId: local.id, init: value, loc: locOf(d) });
        temps.push({ localId: local.id, funcType: shape.funcType, replaces: shape.replaces });
      }
      // 2. Applications, reverse order, over the accumulating class value.
      let current: IrExpr = classValueRef(L, info, info.decl);
      for (let i = temps.length - 1; i >= 0; i--) {
        const t = temps[i]!;
        const dLoc = locOf(cd.nodes[i]!);
        const callee: IrExpr = { kind: "varRef", localId: t.localId, type: t.funcType, loc: dLoc };
        const args: IrExpr[] = [];
        if (t.funcType.params.length === 1) {
          const p = t.funcType.params[0]!;
          const widened = L.coerceToExpected(current, p);
          L.requireExactShape(cd.nodes[i]!, widened.type, p);
          args.push(widened);
        }
        const call: IrExpr = { kind: "callValue", callee, args, type: t.funcType.ret, loc: dLoc };
        if (t.replaces) {
          const target: IrType = { kind: "classval", className: info.def.name };
          const widened = L.coerceToExpected(call, target);
          L.requireExactShape(cd.nodes[i]!, widened.type, target);
          const res = L.declareHiddenLocal("decres", target);
          stmts.push({ kind: "varDecl", localId: res.id, init: widened, loc: dLoc });
          current = { kind: "varRef", localId: res.id, type: target, loc: dLoc };
        } else {
          stmts.push({ kind: "exprStmt", expr: call, loc: dLoc });
        }
      }
      // 3. The binding: TC39 rebinds the class name to the final result.
      if (cd.valueGlobalId !== undefined) {
        stmts.push({ kind: "assign", localId: cd.valueGlobalId, value: current, loc });
      }
      return stmts;
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
      L.stats.statementsFailed++;
      L.bumpFileStat(loc.file, "failed");
      return [];
    }
  }

/** A class whose decoration provably throws has no reachable VALUE form:
 * the binding never initializes (the %init ReferenceError unwinds first),
 * so `new`, the class as a value, and `extends` all fence — reaching one
 * in compiled code would require executing past the throw. */
export function fenceDecorationThrows(L: Lowerer, info: ClassInfo, blame: ts.Node): void {
  if (info.decorationThrows === undefined) return;
  L.unsupported(
    "SC1090",
    blame,
    `using the class '${info.def.jsName || info.def.name}' whose decoration provably throws ('${info.decorationThrows.name}' is an ambient name nothing defines — the class statement crashes before the binding exists)`,
  );
}
