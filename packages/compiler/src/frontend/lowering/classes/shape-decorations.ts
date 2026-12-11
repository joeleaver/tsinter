/* A class's decorators, at shape collection (classes/shape-inner.ts's
 * collectClassShapeInner runs this first). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { declSymbolOf } from "../modules/file-init.js";
import type { ClassInfo } from "./class-info.js";
import { decoratorNodesOf, guaranteedDecorationThrow } from "./decorators.js";
import { isAnonymousDefaultClass } from "./shape.js";
import type { ShapeInstArg, ShapeMixinArg } from "./shape-build.js";

/** The class's decorators (collectClassShapeInner's first step): class decorators
 * fill `classDecoratorNodes`, member decorators and the forms with no static
 * lowering fence by name. True when the declaration provably throws at its
 * decoration and was registered as that throw's shell: the caller stops then. */
export function collectClassDecorators(
  L: Lowerer,
  decl: ts.ClassLikeDeclaration,
  jsNameOverride: string | undefined,
  inst: ShapeInstArg,
  mixin: ShapeMixinArg,
  classDecoratorNodes: ts.Decorator[],
): boolean {
  classDecoratorNodes.push(...decoratorNodesOf(decl));
  const decoratedMembers = decl.members.filter((m) => decoratorNodesOf(m).length > 0);
  if (classDecoratorNodes.length > 0 || decoratedMembers.length > 0) {
    // Node itself cannot execute decorator syntax in a JavaScript
    // source (V8 has not shipped the proposal; the type-stripping
    // loaders leave `@dec` in place) — there is no runtime behavior
    // to be exact against.
    if (isJsSourceFile(decl.getSourceFile())) {
      L.unsupported(
        "SC1090",
        (classDecoratorNodes[0] ?? decoratorNodesOf(decoratedMembers[0]!)[0])!,
        "decorators in JavaScript sources (V8 has not shipped decorators — Node cannot execute this file)",
      );
    }
    // The guaranteed-throw SHELL: declarations only (expressions
    // lower their throw at the expression — lowerClassExpression),
    // never instantiations/mixins (they share a family declaration).
    if (
      inst === undefined && mixin === undefined &&
      ts.isClassDeclaration(decl) && decl.typeParameters === undefined
    ) {
      const thrown = guaranteedDecorationThrow(L, decl);
      if (thrown) {
        const className = L.classNamer(decl);
        const info: ClassInfo = {
          def: {
            name: className,
            jsName: jsNameOverride ?? decl.name?.text ?? (isAnonymousDefaultClass(decl) ? "default" : ""),
            fields: [],
            loc: locOf(decl),
          },
          fields: new Map(),
          fieldOrder: [],
          methods: new Map(),
          decl,
          ctor: null,
          ctorParams: [],
          base: null,
          subclasses: [],
          throwingSetters: [],
          staticFields: [],
          decorationThrows: { name: thrown.name },
          // The existing ambientThrow emission (lowerClassDecoration)
          // owns the %init: earlier expressions are all pure reads,
          // so the throw is the first observable effect.
          classDecorators: {
            nodes: [thrown.node],
            shapes: [{ kind: "ambientThrow", name: thrown.name }],
          },
        };
        L.classes.set(className, info);
        const classSymbol = decl.name
          ? L.checker.getSymbolAtLocation(decl.name)
          : declSymbolOf(L, decl);
        if (classSymbol) L.classBySymbol.set(classSymbol, info);
        return true;
      }
    }
    for (const member of decoratedMembers) {
      const dec = decoratorNodesOf(member)[0]!;
      const kind = ts.isMethodDeclaration(member)
        ? "method decorators"
        : ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)
          ? "accessor decorators"
          : ts.isPropertyDeclaration(member)
            ? (member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AccessorKeyword)
                ? "auto-accessor decorators"
                : "field decorators")
            : "member decorators";
      L.unsupported(
        "SC1090",
        dec,
        `${kind} (the standard context object and member replacement have no static lowering — class decorators and provably-throwing ambient decorations compile)`,
      );
    }
  }
  if (classDecoratorNodes.length > 0) {
    // Each evaluation of a class EXPRESSION decorates a freshly
    // minted class; only once-evaluated declarations have a single
    // decoration event to lower.
    if (!ts.isClassDeclaration(decl)) {
      L.unsupported(
        "SC1090",
        classDecoratorNodes[0]!,
        "decorators on class expressions (each evaluation decorates a distinct class)",
      );
    }
    // A generic class declares ONCE in JS (one decoration event over
    // the one runtime Box) but compiles per instantiation here — the
    // family object is never constructed and the instantiations were
    // never individually decorated.
    if (decl.typeParameters !== undefined) {
      L.unsupported(
        "SC1090",
        classDecoratorNodes[0]!,
        "decorators on generic classes (JS decorates the one runtime class; the compiled family instantiates per type argument)",
      );
    }
  }
  return false;
}
