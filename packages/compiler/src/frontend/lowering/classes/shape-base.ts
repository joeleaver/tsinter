/* A class's base, at shape collection: the heritage clause resolved
 * (classes/shape-inner.ts's collectClassShapeInner). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { mixinResultBindingClassOf } from "../lower-mixins.js";
import { builtinStreamInfoOf } from "./builtin-bases.js";
import { propertyAssignedClassInfoOf } from "./class-expressions.js";
import type { ClassInfo } from "./class-info.js";
import { fenceDecorationThrows } from "./decorators.js";
import { exactClassOfReceiver } from "./statics.js";
import type { ShapeInstArg, ShapeMixinArg } from "./shape-build.js";

/** The class's base (collectClassShapeInner's comment above its call has the
 * rule): an instantiation's family, a mixin's argument class, or what the
 * `extends` clause names; null for a root class. */
export function resolveClassBase(
  L: Lowerer,
  decl: ts.ClassLikeDeclaration,
  familyMode: boolean,
  inst: ShapeInstArg,
  mixin: ShapeMixinArg,
): ClassInfo | null {
  let base: ClassInfo | null = inst ? inst.family : mixin ? mixin.base : null;
  // A family whose `extends` clause mentions its OWN type parameters
  // (`class D<T> extends Box<T>`) would need a different base per
  // instantiation — no single family interval can sit above all of
  // them. Named fence at the declaration.
  if (familyMode && decl.heritageClauses !== undefined) {
    const tpSyms = new Set<ts.Symbol>();
    for (const tp of decl.typeParameters!) {
      const s = L.checker.getSymbolAtLocation(tp.name);
      if (s) tpSyms.add(s);
    }
    for (const clause of decl.heritageClauses) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const t of clause.types) {
        let mentions = false;
        ts.walkPreorder(t, (n) => {
          const s = ts.isIdentifier(n) ? L.checker.getSymbolAtLocation(n) : undefined;
          if (s && tpSyms.has(s)) {
            mentions = true;
            return "stop";
          }
          return undefined;
        });
        if (mentions) {
          L.unsupported(
            "SC1090",
            t,
            "generic classes whose 'extends' clause mentions their own type parameters (each instantiation would need a different base)",
          );
        }
      }
    }
  }
  for (const clause of inst || mixin ? [] : (decl.heritageClauses ?? [])) {
    // `implements` is pure type-world: tsc checked the conformance and
    // the clause erases — nothing about the runtime class changes.
    // (Assigning an instance INTO an interface-typed slot is a separate
    // question, owned by the shape-coercion fences at those sites.)
    if (clause.token === ts.SyntaxKind.ImplementsKeyword) continue;
    const t = clause.types[0];
    // `extends events.EventEmitter` — the namespace-member spelling of
    // the ambient emitter base resolves like the named import.
    if (t && ts.isPropertyAccessExpression(t.expression) && ts.isIdentifier(t.expression.name)) {
      const memberSym = L.checker.getSymbolAtLocation(t.expression.name);
      const resolved =
        memberSym && memberSym.flags & ts.SymbolFlags.Alias
          ? L.checker.getAliasedSymbol(memberSym)
          : memberSym;
      const emitterBase = L.builtinEmitterInfoOf(resolved);
      const streamBaseNs = builtinStreamInfoOf(L, resolved);
      if (emitterBase || streamBaseNs) {
        if (t.typeArguments) L.unsupported("SC1090", t, "extending generic classes");
        base = (emitterBase ?? streamBaseNs)!;
        continue;
      }
      // `class Tower extends Shapes.Cube` — the namespace-qualified
      // base: the member resolves to the registered program class
      // (import= alias chains included), with the source-order guard
      // (the class statement evaluates at its init position; a base
      // block below it would still be uninitialized in Node).
      if (!t.expression.questionDotToken && nsMemberIdentOf(L, t.expression)) {
        if (t.typeArguments) L.unsupported("SC1090", t, "extending generic classes");
        if (memberSym) fenceEarlyNsMemberRef(L, t.expression, memberSym);
        const nsBase = resolved ? L.classBySymbol.get(resolved) : undefined;
        if (!nsBase) {
          L.unsupported(
            "SC1090",
            t,
            `extending the namespace member '${t.expression.name.text}' (no class lowering)`,
          );
        }
        base = nsBase;
        continue;
      }
      // `Common.O = class extends Common.I {}` — the base is a
      // PROPERTY-ASSIGNED class expression (the salsa expando form and
      // its CJS spellings `exports.I` / `module.exports.I`): the
      // member's single top-level assignment pins the class, so the
      // base resolves like a declaration. Source order guards the
      // same-file case — Node evaluates the extends clause at THIS
      // statement, and a base assigned below it is still undefined
      // here (TypeError at runtime; the fence is the honest answer).
      // Reassigned properties never reach this branch (the resolver
      // answers null for them) and keep the computed-expression fence:
      // the runtime base is whichever assignment ran last.
      if (!t.expression.questionDotToken) {
        const propBase = propertyAssignedClassInfoOf(L, memberSym);
        if (propBase) {
          if (t.typeArguments) L.unsupported("SC1090", t, "extending generic classes");
          const baseDecl = propBase.decl;
          if (
            baseDecl != null &&
            baseDecl.getSourceFile() === decl.getSourceFile() &&
            baseDecl.getStart() > decl.getStart()
          ) {
            L.unsupported(
              "SC1090",
              t,
              `extending '${t.expression.getText()}' above the statement that assigns it (the property is still undefined when this class evaluates — Node throws here; assign the base first)`,
            );
          }
          base = propBase;
          continue;
        }
        // The REASSIGNED spelling of the same family gets its own
        // fence (the generic computed-expression one below would hide
        // what actually blocks it).
        const rebinds =
          memberSym !== undefined &&
          L.checker
            .declarationsOf(memberSym)
            .filter(
              (d) =>
                ts.isBinaryExpression(d) &&
                d.operatorToken.kind === ts.SyntaxKind.EqualsToken,
            ).length > 1;
        if (rebinds) {
          L.unsupported(
            "SC1090",
            t,
            `extending the reassigned property '${t.expression.getText()}' (the runtime base is whichever assignment ran last — bind the class exactly once)`,
          );
        }
      }
    }
    // `class extends class {…} {…}` — a class-EXPRESSION base:
    // collect it recursively (JS evaluates the extends clause first,
    // so its statics queue ahead of the derived class's — the
    // recursion order delivers exactly that).
    if (t && ts.isClassExpression(t.expression)) {
      if (t.typeArguments) L.unsupported("SC1090", t, "extending generic classes");
      const baseExpr = L.lowerClassExpressionInfo(t.expression);
      base = baseExpr;
      continue;
    }
    // `class D extends Mixin(Base)` — a MIXIN call as the base: the
    // call's per-site instantiation (its heritage the argument class)
    // is the base — interval nesting, fields, and methods compose
    // through the monomorphized chain (lower-mixins.ts). A call whose
    // callee is NOT a mixin function keeps the computed-expression
    // fence below.
    if (t && ts.isCallExpression(t.expression) && !t.typeArguments) {
      const mixinBase = L.mixinCallClassInfoOf(t.expression);
      if (mixinBase) {
        base = mixinBase;
        continue;
      }
    }
    if (!t || !ts.isIdentifier(t.expression)) {
      L.unsupported("SC1090", clause, "extending computed expressions");
    }
    const symbol = L.resolveValueSymbol(t.expression);
    // Extending a REBINDABLE decorated class (analysis already ran —
    // this collection is a class expression or a generic
    // instantiation demanded during lowering): the runtime base is
    // the decoration result, not the declaration. Declared
    // subclasses collected BEFORE analysis meet the same fence from
    // analyzeClassDecoration's subclasses check.
    {
      const directBase = symbol && L.classBySymbol.get(symbol);
      if (directBase && directBase.classDecorators?.valueGlobalId !== undefined) {
        L.unsupported(
          "SC1090",
          t,
          `extending the decorated class '${directBase.def.jsName ?? directBase.def.name}' (its decorators may replace it — the runtime base would be the decoration result)`,
        );
      }
      if (directBase) fenceDecorationThrows(L, directBase, t);
    }
    // `extends DOMException`: the runtime instance carries hidden
    // slots (the legacy code, the cause) BEYOND the ScrError prefix
    // the IR fields describe — a subclass layout would overlap them.
    if (L.builtinErrorInfoOf(symbol)?.def.name === "%DOMException") {
      L.unsupported(
        "SC1090",
        t,
        "extending DOMException (its runtime layout carries hidden slots a subclass would overlap — extend Error and set name/code yourself)",
      );
    }
    const named = (symbol && L.classBySymbol.get(symbol)) ?? L.builtinErrorInfoOf(symbol) ??
      L.builtinEmitterInfoOf(symbol) ?? builtinStreamInfoOf(L, symbol) ??
      // A const BINDING holding exactly one class (`const B = Animal`,
      // `const B = class {…}`): the base is that class — extends
      // through the alias is the declaration story (a general class
      // VALUE stays fenced: the runtime base would be dynamic).
      exactClassOfReceiver(L, t.expression) ??
      // A require BINDING of a class-expression whole export
      // (`const C = require('./x')` over `module.exports = class {…}`):
      // the alias resolves to the expression's own symbol — the same
      // declaration story, collected on demand.
      propertyAssignedClassInfoOf(L, symbol) ??
      // A const BINDING of a mixin call (`const Tagged = M(Base);
      // class D extends Tagged {}`): the binding pins that call's
      // instantiation — collected on demand (lower-mixins.ts).
      mixinResultBindingClassOf(L, symbol) ?? null;
    // `extends Box<number>` — a GENERIC program class as the base: the
    // base is the concrete INSTANTIATION, resolved through the heritage
    // type (mapType registers/reuses `Box%0`).
    if (named?.generic) {
      const instT = L.checker.getTypeAtLocation(t);
      const mappedBase = L.mapTypeOf(instT);
      const instBase = mappedBase?.kind === "object" ? L.classes.get(mappedBase.className) : undefined;
      if (!instBase || instBase.generic) {
        L.unsupported(
          "SC1090",
          t,
          `extending the generic class '${t.expression.text}' without a compiled concrete instantiation (the type arguments must map — see the instantiation's own diagnostic)`,
        );
      }
      base = instBase;
      continue;
    }
    if (t.typeArguments) L.unsupported("SC1090", t, "extending generic classes");
    base = named;
    if (!base) {
      L.unsupported(
        "SC1090",
        t,
        `extending classes not declared in the program ('${t.expression.text}')`,
      );
    }
  }
  return base;
}
