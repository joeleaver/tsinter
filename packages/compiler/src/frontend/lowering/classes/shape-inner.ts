/* The class shape walk itself (collectClassShapeInner): fields,
 * methods, accessors, statics and the constructor ABI of one class
 * declaration or expression, registered as its ClassInfo. */
import * as ts from "../../ts7/adapter.js";
import { declaredMemberTypeOf } from "../../dts-bridge.js";
import { type Lowerer } from "../lowerer.js";
import { dynFallbackType, jsMixedObjectUnion } from "../binding-types.js";
import { DYN, IrType, JSVAL, RUNTIME_ERROR_CLASSES, UNDEFINED_T, VOID, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { implicitAnyParamSymbolsOf, implicitMonoFile } from "../calls/implicit-instances.js";
import { type GenericFnInfo } from "../calls/generic-instances.js";
import { type ParamShape } from "../calls/params.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { uniqueSymbolKeyOf } from "../exprs/field-target.js";
import { STREAM_API_MEMBERS, STREAM_PROP_MEMBERS, UNDERSCORE_METHODS, streamCtorShape } from "../stream/shared.js";
import { emitOverrideShapeReason, type EmitOverrideRec } from "../events/emit-overrides.js";
import { declSymbolOf } from "../modules/file-init.js";
import { fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { mixinResultBindingClassOf } from "../lower-mixins.js";
import { prepareIteratorMethod } from "../lower-iterator-objects.js";
import { builtinStreamInfoOf, EMITTER_API_MEMBERS } from "./builtin-bases.js";
import { propertyAssignedClassInfoOf } from "./class-expressions.js";
import type { ClassInfo } from "./class-info.js";
import { refuseLegacyDecorators, decoratorNodesOf, guaranteedDecorationThrow, fenceDecorationThrows } from "./decorators.js";
import { findGenericMethodOn } from "./hierarchy.js";
import { classMemberNameOf, mixinForwardingCtor } from "./members.js";
import { isAnonymousDefaultClass, genericFieldFnNodeOf, isThisMethodRead, dynClassFieldAdmitted, abstractMemberSignature, symbolSlotReturnType, lateBoundKeySymOf, classReassignsDynamically, undefArmedFieldType, declaresStaticNameOrLength, errorDynLossy } from "./shape.js";
import { exactClassOfReceiver } from "./statics.js";

export function collectClassShapeInner(L: Lowerer, decl: ts.ClassLikeDeclaration, jsNameOverride?: string,
    inst?: { family: ClassInfo; name: string; bindings: Map<ts.Symbol, IrType>; typeArgsText: string; ordinal: number },
    /** MIXIN instantiation mode (lower-mixins.ts): the class inside a
     * mixin function, collected per call site — `base` is the ARGUMENT
     * class (the heritage clause names the mixin's parameter and is
     * resolved here, never through the loop below), `name` the
     * position-derived instance name. */
    mixin?: { base: ClassInfo; name: string; call: ts.CallExpression; bindings: Map<ts.Symbol, IrType>; context: string; ordinal: number },): void {
    {
      // Anonymous class EXPRESSIONS are ordinary (their .name follows
      // NamedEvaluation — jsNameOverride carries it). The one legal
      // nameless class DECLARATION is `export default class {}` — its
      // symbol is the module's default export (declSymbolOf) and it
      // registers under classNamer's "%anon" spelling (unique per file).
      if (!decl.name && ts.isClassDeclaration(decl) && declSymbolOf(L, decl) === undefined) {
        L.unsupported("SC1090", decl, "anonymous classes");
      }
      // Decorators are declaration-time CALLS (they run when the class
      // statement evaluates and may replace the declaration outright).
      // CLASS decorators lower statically (collected here, analyzed
      // post-collection, emitted in %init at the class statement's
      // position — see ClassDecorationInfo). A decoration that PROVABLY
      // throws before anything else evaluates (an ambient decorator name,
      // the corpus's dominant shape — class-level or MEMBER-level) makes
      // the whole declaration a shell whose %init is exactly the throw.
      // Remaining MEMBER decorators stay named fences — a method/field
      // replacement would have to rebind vtable slots and initializer
      // chains at declaration time, and the standard context object
      // (addInitializer, access) has no static story yet. Parameter
      // decorators are not valid ES decorators — the checker rejects
      // them first.
      refuseLegacyDecorators(L, decl);
      const classDecoratorNodes: ts.Decorator[] = [];
      {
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
              return;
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
      }
      // An abstract class is a class nothing constructs directly — tsc
      // rejects `new` on it (through class values too), so no runtime
      // trap exists to lower. It collects like any class; only the flag
      // is recorded (abstract MEMBERS are per-member, below).
      const abstractClass = ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) === true;
      // A GENERIC class declaration collects as its FAMILY (statics + the
      // instanceof interval; no instance members — those collect per
      // instantiation, `inst` set). Generic class EXPRESSIONS stay fenced:
      // each evaluation mints a distinct class in JS, and a distinct
      // FAMILY of classes has no once-evaluated story.
      const familyMode = decl.typeParameters !== undefined && inst === undefined;
      if (familyMode && !ts.isClassDeclaration(decl)) {
        L.unsupported("SC1090", decl, "generic class expressions");
      }
      const className = inst ? inst.name : mixin ? mixin.name : L.classNamer(decl); // program-wide qualified name

      // Single inheritance: `extends` of a class declared in the program.
      // tsc guarantees the base is declared before the derived class (its
      // use-before-declaration error), and collection runs in module order,
      // so the base's ClassInfo already exists here. An INSTANTIATION's
      // base is its family (whose base is the declared one) — the heritage
      // clause resolved when the family collected.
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

      const fields = new Map<string, IrType>(base ? base.fields : []);
      const symbolFields = new Map<ts.Symbol, string>(base?.symbolFields ?? []);
      const fieldOrder: ClassInfo["fieldOrder"] = [];
      const methods = new Map<string, { params: ParamShape[]; ret: IrType; abstract?: true; async?: true; gen?: { yieldT: IrType; nextT: IrType } }>();
      // Own accessor declarations ("get:x"/"set:x" → node), for the
      // partial-override analysis below (diagnostics need the node).
      const accessorNodes = new Map<string, ts.AccessorDeclaration>();
      /** Non-override methods whose collected return stayed dyn — the
       * symbol-slot refinement retries them after the constructor scan
       * declares this class's OWN symbol-keyed slots. */
      const dynRetMethods = new Map<string, ts.MethodDeclaration>();
      /** The class's own `emit` override in the forwarding shape (emitter-
       * rooted classes only) — recorded here, NEVER in `methods`, so emit
       * calls keep routing through the emitter spoke's dispatch. */
      let emitOverride: EmitOverrideRec | undefined;
      let ctor: ts.ConstructorDeclaration | null = null;
      /** Initializer-less fields whose type cannot hold undefined and whose
       * definite assignment tsc did NOT verify (a `!` assertion, or
       * strictPropertyInitialization off) — checked against the
       * constructor's top-level assignments after the member loop. */
      const unguardedFields: { node: ts.Node; name: string; why: string }[] = [];
      /** Parameter properties, in parameter order — spliced in FRONT of the
       * declared fields after the member loop (Node's layout, probed: the
       * transform hoists their definitions above every declared field). */
      const paramProps: NonNullable<ClassInfo["paramProps"]> = [];

      const staticFields: ClassInfo["staticFields"] = [];
      const staticMethods = new Map<string, { params: ParamShape[]; ret: IrType; member: ts.MethodDeclaration }>();
      const staticBlocks: ts.ClassStaticBlockDeclaration[] = [];
      // GENERIC methods (own type parameters), instance and static: only
      // the SYNTAX is checked here — parameter/return types mention the
      // type parameters and cannot map yet; bodies lower per call-site
      // instantiation (collectGenericSignature's rule, member form). The
      // `member.cls` backlink fills after the ClassInfo assembles below.
      const genericMethods = new Map<string, GenericFnInfo>();
      const genericStatics = new Map<string, GenericFnInfo>();
      // Accepts generic METHODS and instance FIELDS initialized with a
      // generic arrow/function expression (`time = async <T>(...) => {...}`
      // — the field form of a generic method: no closure slot can hold a
      // generic function, so the member collects aside like a method and
      // calls dispatch statically per instantiation; the arrow's lexical
      // `this` IS the instance, exactly the method's param 0). ASYNC
      // members collect too: a generic async instance is an async
      // IrFunction like any other (lowerGenericInstance), calls enter
      // through the instance's own spawn wrapper, and no vtable slot is
      // ever involved — generic members always dispatch statically.
      const collectGenericMember = (member: ts.MethodDeclaration | ts.PropertyDeclaration, isStatic: boolean): void => {
        const fnNode: ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression =
          ts.isPropertyDeclaration(member)
            ? (genericFieldFnNodeOf(member) as ts.ArrowFunction | ts.FunctionExpression)
            : member;
        if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) {
          L.unsupported("SC1090", member, "computed generic method names");
        }
        if (fnNode.asteriskToken) L.unsupported("SC1071", member);
        const mName = (member.name as ts.Identifier | ts.PrivateIdentifier).text;
        const typeParams: ts.Symbol[] = [];
        for (const tp of fnNode.typeParameters!) {
          const sym = L.checker.getSymbolAtLocation(tp.name);
          if (!sym) L.unsupported("SC1090", member, "this method form");
          typeParams.push(sym);
        }
        for (const param of fnNode.parameters) {
          if (!ts.isIdentifier(param.name) && !ts.isObjectBindingPattern(param.name) && !ts.isArrayBindingPattern(param.name)) {
            L.unsupported("SC1031", param);
          }
        }
        (isStatic ? genericStatics : genericMethods).set(mName, {
          decl: fnNode,
          baseName: mName,
          qualifiedName: `%${className}.${isStatic ? "static:" : ""}${mName}`,
          typeParams,
          instances: new Map(),
        });
      };
      for (const member of decl.members) {
        if (ts.isClassStaticBlockDeclaration(member)) {
          // Statics live on the FAMILY (JS has one class, one static
          // storage, however many instantiations exist) — instantiations
          // skip them.
          if (inst) continue;
          // A static block is declaration-time CODE — Node runs it when the
          // class statement evaluates, referenced or not — so it collects
          // for %init lowering (lowerStaticFieldInits) instead of fencing.
          // `this` (and super) inside the block means the class constructor
          // value, which has no value form here: fenced at the reference,
          // with arrow functions transparent (they inherit the block's
          // `this`) and this-binding function forms opaque (their `this` is
          // their own).
          const checkThis = (n: ts.Node): void => {
            if (
              ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) ||
              ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) ||
              ts.isGetAccessor(n) || ts.isSetAccessor(n) ||
              ts.isClassDeclaration(n) || ts.isClassExpression(n)
            ) {
              return;
            }
            if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
              L.unsupported("SC1090", n, "'this' in class static blocks (it names the class — reference the class by name instead)");
            }
            n.forEachChild(checkThis);
          };
          member.body.forEachChild(checkThis);
          staticBlocks.push(member);
          continue;
        }
        const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;
        if (modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
          // Statics live on the FAMILY (one storage location for every
          // instantiation — JS's one class); instantiations skip them and
          // reach them through the base chain (findStaticOn).
          if (inst) continue;
          // The honest static subset: a field WITH an initializer is a
          // module global (mutable when not readonly) assigned once at
          // the class statement's position in module init and read as
          // `C.name` anywhere; a static METHOD is an ordinary module
          // function `%C.static:m`. No per-class runtime property table
          // exists, so the members that would need one — accessors, and
          // initializer-less fields (undefined until someone assigns
          // them) — keep the fence, each named at its use site.
          // #PRIVATE statics ride along under their spelled names
          // ('#count' → the module global %g.s.C.#count, '#make' → the
          // module function %C.static:#make): tsc confines every access
          // to the declaring class's body, and the resolution guard in
          // findStaticOn's callers keeps a SUBCLASS-named receiver
          // (`D.#s` — Node's brand TypeError) from resolving up the
          // chain. Class-VALUE receivers fence for privates (a classval
          // slot can hold a descendant at runtime, and only the declaring
          // class object carries the brand in JS).
          if (
            ts.isPropertyDeclaration(member) &&
            (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
            member.initializer &&
            member.postfixToken?.kind !== ts.SyntaxKind.QuestionToken
          ) {
            const type = L.irTypeOf(member.name);
            if (type.kind === "void") L.badType(member.name, L.typeOf(member.name));
            if (type.kind === "dyn") {
              L.unsupported("SC1090", member.name, "'unknown'-typed static fields");
            }
            staticFields.push({
              name: member.name.text,
              type,
              initializer: member.initializer,
              globalId: `%g.s.${L.classNamer(decl)}.${member.name.text}`,
              readonly: modifiers.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
            });
          }
          // Async statics collect like any static method: the module
          // function `%C.static:m` is an async IrFunction (fiber spawn
          // wrapper), no vtable in sight — statics never dispatch.
          if (
            ts.isMethodDeclaration(member) &&
            (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
            member.body &&
            member.typeParameters === undefined &&
            member.asteriskToken === undefined
          ) {
            const { shapes, funcType: ft } = L.lambdaSignature(member);
            staticMethods.set(member.name.text, { params: shapes, ret: ft.ret, member });
          }
          // GENERIC static methods monomorphize like top-level generic
          // functions (`%C.static:m%n`), async ones included — a generic
          // async instance is an async module function entered through its
          // own spawn wrapper (the async-static precedent above, per
          // instantiation).
          if (
            ts.isMethodDeclaration(member) &&
            (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) &&
            member.body &&
            member.typeParameters !== undefined
          ) {
            collectGenericMember(member, true);
          }
          // Statics that don't qualify for the module-global/module-
          // function treatment (accessors, initializer-less fields,
          // async/generic methods) never live on instances, so they must
          // not poison the class either — constructions and instance
          // members stay compilable, and each USE of an unsupported
          // static fences at its own site.
          continue;
        }
        // INSTANCE members of a generic class collect per instantiation
        // (`inst` set, the type-parameter bindings threaded through every
        // mapType) — the family declares none.
        if (familyMode) continue;
        // 7's ClassElement base carries no `name`; read it structurally
        // (every named member kind stores a PropertyName there).
        const memberName = (member as { name?: ts.PropertyName }).name;
        // #PRIVATE members compile: their names ('#m') are unspellable by
        // any public identifier, so they ride the ordinary fields/methods
        // maps collision-free — with the base-chain walks doubling as
        // LEXICAL resolution because a subclass re-declaring an inherited
        // private NAME is fenced here (JS would give the two classes
        // DISTINCT private slots under one spelling; one name, one slot is
        // the static story — rename one). tsc guarantees every access site
        // sits inside the declaring class's body, and privates never
        // enter vtables (no redeclaration below ⇒ overrideBelow is false
        // ⇒ every call devirtualizes), which is exactly JS's semantics:
        // lexically bound, no dynamic dispatch, a subclass cannot
        // override.
        if (memberName && ts.isPrivateIdentifier(memberName)) {
          const pname = memberName.text;
          if (
            base !== null &&
            (base.fields.has(pname) ||
              L.findMethodOn(base, pname) !== null ||
              L.findMethodOn(base, `get:${pname}`) !== null ||
              L.findMethodOn(base, `set:${pname}`) !== null ||
              findGenericMethodOn(L, base, pname) !== null)
          ) {
            L.unsupported(
              "SC1090",
              memberName,
              `redeclaring the private name '${pname}' of a base class (JS gives each class its own distinct '${pname}' slot; these layouts have one slot per name — rename one)`,
            );
          }
        }
        // The EventEmitter API surface is runtime-provided: a subclass
        // member with one of its names would shadow behavior the runtime
        // dispatches internally (meta events, once removal), so the
        // override is fenced rather than silently split-brained — with ONE
        // exception: `emit` in the forwarding shape on a plain (non-
        // stream) emitter-rooted class monomorphizes per event name
        // (events/emit-overrides.ts's emit-overrides block). Stream-rooted classes
        // keep the fence for emit too: the runtime stream machinery emits
        // 'data'/'end'/... internally, which could never route through
        // the override.
        if (
          memberName && ts.isIdentifier(memberName) &&
          EMITTER_API_MEMBERS.has(memberName.text) &&
          (() => {
            for (let c = base; c; c = c.base) if (c.builtinEmitter) return true;
            return false;
          })()
        ) {
          const streamRooted = (() => {
            for (let c = base; c; c = c.base) if (c.builtinStream !== undefined) return true;
            return false;
          })();
          if (
            memberName.text === "emit" && !streamRooted && !inst && !mixin &&
            ts.isMethodDeclaration(member) &&
            !member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
          ) {
            const reason = emitOverrideShapeReason(L, member);
            if (reason === null) {
              const eventSym = L.checker.getSymbolAtLocation(member.parameters[0]!.name);
              const restSym = L.checker.getSymbolAtLocation(member.parameters[1]!.name);
              if (eventSym && restSym) {
                emitOverride = { decl: member, eventSym, restSym };
                continue;
              }
            }
            L.unsupported(
              "SC1090",
              memberName,
              `overriding EventEmitter's 'emit' outside the forwarding shape (${reason ?? "its parameters do not resolve statically"}; the compiled form is \`emit(event: string, ...args: unknown[]): boolean\`)`,
            );
          }
          L.unsupported(
            "SC1090",
            memberName,
            `overriding the EventEmitter member '${memberName.text}' (the runtime owns the emitter surface)`,
          );
        }
        // The stream surface is likewise runtime-provided on stream-rooted
        // subclasses: API members (push/read/write/...) and the property
        // family (readableEnded/destroyed/...) dispatch into the runtime
        // state, so an override or shadowing field would split-brain.
        // Underscore methods are the SUPPORTED override form — but only
        // the ones the class's own base consumes (a `_read` on a
        // Transform, or `_writev`/`_construct` anywhere, would be consumed
        // by Node machinery that has no lowering here).
        if (memberName && ts.isIdentifier(memberName)) {
          const streamBase = (() => {
            for (let c = base; c; c = c.base) if (c.builtinStream) return c;
            return null;
          })();
          if (streamBase) {
            const name = memberName.text;
            if (STREAM_API_MEMBERS.has(name) || STREAM_PROP_MEMBERS.has(name)) {
              L.unsupported(
                "SC1090",
                memberName,
                `overriding the stream member '${name}' (the runtime owns the stream surface)`,
              );
            }
            if (name === "_writev" || name === "_construct") {
              L.unsupported(
                "SC1090",
                memberName,
                `declaring '${name}' on a stream subclass (${name === "_writev" ? "batched writes are" : "deferred construction is"} not lowered — writes deliver one chunk at a time)`,
              );
            }
            const accepted = streamCtorShape(streamBase.def.name).accepted;
            for (const [option, methodName] of UNDERSCORE_METHODS) {
              if (name === methodName && !accepted.includes(option)) {
                L.unsupported(
                  "SC1090",
                  memberName,
                  `declaring '${name}' on a ${streamBase.def.name.slice(1)} subclass (its constructor consumes ${accepted.map((a) => `'${UNDERSCORE_METHODS.get(a)}'`).join("/")})`,
                );
              }
            }
          }
        }
        if (ts.isPropertyDeclaration(member)) {
          // An ABSTRACT property declaration is erased at runtime — Node
          // defines NO field for it (verified: `abstract p: number` in the
          // base leaves the concrete subclass's own `p = 3` as the only
          // property, at the SUBCLASS's position in inspect order). So it
          // contributes nothing to the layout; the concrete subclass's
          // declaration is an ordinary OWN field (tsc guarantees every
          // instantiable subclass declares it and, under
          // strictPropertyInitialization, initializes it). Reads through
          // ABSTRACT-typed receivers have no slot to read and keep a
          // per-site fence.
          if (modifiers?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword)) continue;
          if (modifiers?.some((m) => m.kind === ts.SyntaxKind.AccessorKeyword)) {
            // `accessor x = 1` desugars (in JS) to a private slot plus a
            // get/set pair — declare the field and accessors explicitly.
            L.unsupported("SC1090", member, "auto-accessor fields ('accessor x')");
          }
          // #private fields ride the ordinary field machinery — the '#'
          // name is unspellable publicly, so the slot never collides, and
          // enumeration surfaces (inspect) exclude it like Node.
          if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) {
            L.unsupported("SC1090", member, "computed field names");
          }
          // A field initialized with a GENERIC arrow/function expression
          // (`time = async <T>(label, fn) => {...}` — the Output.time
          // idiom): a generic MEMBER, not a field. No closure slot can
          // hold a generic function (the record-shape exclusion rule), so
          // the member collects like a generic method — no field slot,
          // static per-instantiation dispatch, `this` as param 0 (the
          // arrow's lexical `this` IS the instance). Reads of the field as
          // a VALUE and writes to it fence at their sites — there is no
          // slot — which enforces never-reassigned by construction.
          // Guarded on the member TYPE still carrying its type parameters:
          // an annotation that pins a concrete signature makes an ordinary
          // closure field, which the normal path below owns.
          if (
            genericFieldFnNodeOf(member) !== null &&
            isGenericCallableMemberType(L.typeOf(member.name), L.checker)
          ) {
            if (fields.has(member.name.text)) {
              L.unsupported("SC1090", member.name, "redeclaring inherited fields");
            }
            if (L.findMethodOn(base, member.name.text)) {
              L.unsupported("SC1090", member.name, "fields shadowing inherited methods");
            }
            if (findGenericMethodOn(L, base, member.name.text)) {
              L.unsupported(
                "SC1090",
                member.name,
                `redeclaring the inherited generic member '${member.name.text}' (generic members dispatch statically, so the base's call sites could never reach this redeclaration)`,
              );
            }
            collectGenericMember(member, false);
            continue;
          }
          // Non-generic fields shadowing an inherited GENERIC member split
          // the two dispatch worlds (static per-instantiation calls would
          // never see the field's value) — the method-vs-generic mixing
          // fence, field form.
          if (findGenericMethodOn(L, base, member.name.text)) {
            L.unsupported(
              "SC1090",
              member.name,
              `fields shadowing the inherited generic member '${member.name.text}' (generic members dispatch statically and would never reach this field's value)`,
            );
          }
          // OPTIONAL fields (`a?: string`) are the record-field precedent
          // applied to class shapes: the checker already types the slot
          // `string | undefined`, the allocation writes the interned
          // undefined arm (undefFieldInitLineC — Node defines the property
          // as undefined on construction, verified), and reads/writes ride
          // the ordinary undefined-armed union machinery.
          // A JavaScript field declared `undefined` and assigned nowhere in
          // its class (drizzle's Column: `enumValues = void 0`, which
          // subclasses redeclare): the checker types it `undefined` alone,
          // no static slot kind — the dynamic value holds it, as Node does.
          const unitOnly = L.sharedDynamic && isJsSourceFile(member.getSourceFile()) && member.initializer !== undefined &&
            (() => {
              const t = L.checker.getTypeAtLocation(member.name);
              return (t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0 && (t.flags & ~(ts.TypeFlags.Undefined | ts.TypeFlags.Void)) === 0;
            })();
          let type = unitOnly ? JSVAL : L.irTypeOf(member.name);
          // A method ALIAS field (drizzle's ColumnBuilder: `$default =
          // this.$defaultFn`): the method read as a value, which on the
          // one-world lanes is the instance's method function (its `this`
          // the call's own, as in Node) — a dynamic value the field holds.
          if (L.sharedDynamic && member.initializer !== undefined && isThisMethodRead(L, member.initializer) &&
            isJsSourceFile(member.getSourceFile()) && npmStaticPackageOfPath(member.getSourceFile().fileName) !== null) type = JSVAL;
          if (type.kind === "void") L.badType(member.name, L.typeOf(member.name));
          // dyn stays out of class fields (KEEP NARROW; record
          // fields and array elements are unmappable via mapType already)
          // — except a JavaScript source's implicit-any field on the
          // WasmGC lanes' one dynamic world (dynClassFieldAdmitted).
          if (type.kind === "dyn" && !dynClassFieldAdmitted(L, member)) {
            L.unsupported("SC1090", member.name, "'unknown'-typed class fields");
          }
          if (fields.has(member.name.text)) {
            // REDECLARING an inherited field: Node [[Define]]s the OWN
            // property again when THIS class's field initializers run
            // (after super()), so the base slot simply takes the new
            // value at that position — a slot-type-exact redeclare WITH
            // an initializer lowers as an assignment into the inherited
            // slot, no new slot, no layout change (the `class
            // ConfigError extends Error { name = "ConfigError" }`; the
            // builtin Error prefix included — reads, toString, and throw
            // reports all answer the overwritten name like Node). A BARE
            // redeclare writes undefined in Node (`class B extends A
            // { x; }` reads undefined!) and a type-changing redeclare has
            // no single slot type — both keep the fence.
            const baseType = fields.get(member.name.text)!;
            if (member.initializer && typeEquals(type, baseType)) {
              fieldOrder.push({ name: member.name.text, type, initializer: member.initializer, redeclared: true });
              continue;
            }
            L.unsupported(
              "SC1090",
              member.name,
              member.initializer
                ? "redeclaring inherited fields at a different type"
                : "redeclaring inherited fields without an initializer (Node resets the field to undefined)",
            );
          }
          if (L.findMethodOn(base, member.name.text)) {
            L.unsupported("SC1090", member.name, "fields shadowing inherited methods");
          }
          // Initializer-less fields whose type ADMITS undefined start as
          // JS's undefined (the allocation writes the interned undefined
          // arm — see the backend's undefFieldInitLineC), exactly Node's
          // fresh-instance read. A field whose type CANNOT hold undefined
          // has no honest pre-assignment value in these monomorphic
          // layouts — zeroed memory would read as garbage (0, NULL) where
          // Node reads undefined — so it needs a definite-assignment
          // guarantee. tsc's strictPropertyInitialization is that
          // guarantee; where the program waives it — a `x!: T` assertion,
          // or a project tsconfig with the option off (scriptc adopts the
          // project's strictness knobs) — the field goes on the deferred
          // list checked against the constructor after the member loop
          // (the constructor may be declared later in the class body).
          const admitsUndefined =
            (type.kind === "union" &&
              (L.unions.get(type.unionId)?.arms.some((a) => a.kind === "undefinedT") ?? false)) ||
            type.kind === "jsval" ||
            type.kind === "dyn";
          if (!member.initializer && !admitsUndefined) {
            const opts = L.program.getCompilerOptions();
            const spi = opts.strictPropertyInitialization ?? opts.strict ?? false;
            if (member.postfixToken?.kind === ts.SyntaxKind.ExclamationToken) {
              unguardedFields.push({
                node: member.name,
                name: member.name.text,
                why: `definite assignment assertions on fields not assigned at the constructor's top level ('${member.name.text}!' defers the first assignment past construction — the field would hold garbage, not undefined, until it runs; assign it in the constructor or include undefined in its type)`,
              });
            } else if (!spi) {
              unguardedFields.push({
                node: member.name,
                name: member.name.text,
                why: `initializer-less fields not assigned at the constructor's top level when strictPropertyInitialization is off (nothing guarantees '${member.name.text}' is assigned before a read — enable the option, assign it unconditionally at the top of the constructor, or include undefined in its type)`,
              });
            }
          }
          fields.set(member.name.text, type);
          fieldOrder.push({ name: member.name.text, type, initializer: member.initializer });
        } else if (ts.isConstructorDeclaration(member)) {
          // A body-less constructor is an OVERLOAD SIGNATURE: type-world,
          // lowers to nothing — tsc resolved each `new` against the
          // signatures, and construction flows through the implementation's
          // ABI (its parameter types are supersets by the
          // overload-compatibility rules).
          if (!member.body) continue;
          if (ctor) L.unsupported("SC1090", member, "constructor overloads");
          // PARAMETER PROPERTIES (`constructor(public x: number)`): pure
          // sugar — the parameter declares a field and assigns it from the
          // parameter's value. Visibility (public/private/protected) and
          // readonly/override are type-world; the field is an ordinary
          // property at runtime. The field's type is the parameter's BODY
          // type (paramShape's contract: the plain T of a defaulted
          // `public x = e`, the `T | undefined` union of `public x?: T`) —
          // exactly what the ctor's body local carries, so the synthesized
          // assignment is slot-exact. Layout/inspect position and
          // assignment order are Node's, probed exactly: the fields define
          // FIRST (before every declared field, as undefined), and the
          // assignments run after super() and the field initializers, in
          // parameter order (see paramPropInitStmts).
          for (const p of member.parameters) {
            const isParamProp = p.modifiers?.some(
              (m) =>
                m.kind === ts.SyntaxKind.PublicKeyword ||
                m.kind === ts.SyntaxKind.PrivateKeyword ||
                m.kind === ts.SyntaxKind.ProtectedKeyword ||
                m.kind === ts.SyntaxKind.ReadonlyKeyword ||
                m.kind === ts.SyntaxKind.OverrideKeyword,
            );
            if (!isParamProp) {
              // Non-keyword modifiers (parameter decorators) are rejected
              // by tsc under standard decorators; defensive.
              if (p.modifiers?.length) L.unsupported("SC1090", p, "this parameter form");
              continue;
            }
            // tsc rejects binding patterns (TS1187) and rest params
            // (TS1317) as parameter properties; defensive.
            if (!ts.isIdentifier(p.name) || p.dotDotDotToken) {
              L.unsupported("SC1090", p, "this parameter property form");
            }
            const name = (p.name as ts.Identifier).text;
            const shape = L.paramShape(p);
            const type = shape.bodyType ?? shape.type;
            if (type.kind === "void") L.badType(p.name, L.typeOf(p.name));
            // The class-field dyn rule verbatim (KEEP NARROW).
            if (type.kind === "dyn" && !dynClassFieldAdmitted(L, p)) {
              L.unsupported("SC1090", p.name, "'unknown'-typed class fields");
            }
            // `override x` (and any same-named inherited member) would
            // redeclare a base slot — the declared-field rule verbatim.
            if (fields.has(name)) {
              L.unsupported("SC1090", p.name, "redeclaring inherited fields");
            }
            if (L.findMethodOn(base, name)) {
              L.unsupported("SC1090", p.name, "fields shadowing inherited methods");
            }
            paramProps.push({ name, type, param: p });
          }
          ctor = member;
        } else if (ts.isMethodDeclaration(member)) {
          const mName = classMemberNameOf(L, member.name);
          if (mName === null) L.unsupported("SC1090", member, "computed method names");
          // Generator METHODS compile in two forms, both dispatched
          // statically: #PRIVATE ones (`*#walk()` — privates never enter
          // vtables, and a subclass redeclaration is fenced, so
          // overrideBelow can never flip) and `*[Symbol.iterator]()` (GH
          // #170 — the override fence below keeps it out of virtual
          // dispatch, the async-method precedent). Every call is a direct
          // call the emitter routes through the gen-spawn wrapper with
          // `this` as param 0. Other PUBLIC generator methods stay fenced:
          // a class instance shared with dynamic code answers its public
          // methods through its class view, which has no generator form
          // (it would read such a method as undefined).
          if (
            member.asteriskToken !== undefined &&
            !ts.isPrivateIdentifier(member.name) &&
            mName !== "sym:iterator"
          ) {
            L.unsupported(
              "SC1071",
              member,
              "public generator methods other than *[Symbol.iterator]() (a #private generator method compiles, and so does *[Symbol.iterator]() — or declare a module-level function* and call it from the method)",
            );
          }
          // An async #private generator (`async *#m()`) is still an async
          // generator — the blanket SC1071 fence.
          if (
            member.asteriskToken !== undefined &&
            member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
          ) {
            L.unsupported("SC1071", member, "async generators (async function*)");
          }
          // An ABSTRACT method is a signature with no body — type-world,
          // except that it declares the vtable slot: calls through
          // base-typed receivers are ordinary virtual dispatch, and tsc
          // guarantees every instantiable subclass implements it (so a
          // dispatch can never land on the empty declaration). It enters
          // `methods` (marked abstract) for slot declaration and the
          // override-exactness rule; no module function ever exists.
          if (ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword)) {
            // A GENERIC abstract method has no body to monomorphize —
            // per-call-site instantiation needs a nearest declarer WITH a
            // body, which an abstract declaration never has.
            if (member.typeParameters !== undefined) {
              L.unsupported(
                "SC1090",
                member,
                "abstract generic methods (generic methods monomorphize from the nearest declaration's body, and an abstract declaration has none)",
              );
            }
            const { shapes, ret } = abstractMemberSignature(L, member);
            if (fields.has(mName)) {
              L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
            }
            if (findGenericMethodOn(L, base, mName)) {
              L.unsupported(
                "SC1090",
                member.name,
                `overriding the inherited generic method '${mName}' with a non-generic method (generic methods dispatch statically and would never reach this override)`,
              );
            }
            // Abstract re-declarations keep the overridden ABI exactly,
            // like any override (a concrete implementation below must
            // agree with BOTH, which exactness makes one constraint).
            const overridden = L.findMethodOn(base, mName);
            if (
              overridden &&
              (overridden.sig.params.length !== shapes.length ||
                !overridden.sig.params.every((p, i) => typeEquals(p.type, shapes[i]!.type)) ||
                !typeEquals(overridden.sig.ret, ret))
            ) {
              L.unsupported(
                "SC1090",
                member.name,
                "overriding a method with a different signature (parameter and return types must match the base declaration exactly)",
              );
            }
            methods.set(mName, { params: shapes, ret, abstract: true });
            continue;
          }
          // A body-less method is an OVERLOAD SIGNATURE (abstract methods
          // collected above): type-world, exactly the constructor story.
          if (!member.body) continue;
          // GENERIC methods (own type parameters): collected aside — never
          // in `methods` (no single ABI signature, no vtable slot); bodies
          // lower per call-site instantiation as `%C.m%n`. Mixing generic
          // and non-generic declarations of one name across the hierarchy
          // fences (the two dispatch worlds — static per-instantiation
          // calls vs vtable slots — cannot see each other's overrides).
          if (member.typeParameters !== undefined) {
            if (fields.has(mName)) {
              L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
            }
            if (L.findMethodOn(base, mName)) {
              L.unsupported(
                "SC1090",
                member.name,
                `overriding the inherited method '${mName}' with a generic method (generic methods dispatch statically, so the base's vtable slot could never reach this override)`,
              );
            }
            collectGenericMember(member, false);
            continue;
          }
          // Async METHODS in JS classes simply do not COLLECT — each call
          // fences at its own site (the JS deferral stance, the
          // async-static precedent above), so a class whose driven
          // surface is synchronous still compiles (commander: parse()
          // works, parseAsync() traps where called). TS async methods
          // collect below like any method: the body is an async
          // IrFunction (fiber spawn wrapper, `this` as param 0), calls
          // dispatch STATICALLY — override chains fence (the vtable slot
          // machinery has no fiber-spawn story), so every call site is a
          // direct call the emitter routes through the spawn wrapper.
          // (One world — the WasmGC lanes: a JS async method collects like a
          // TS one, its parameters typed by JSDoc or the dynamic value —
          // commander's parseAsync() is THE entry of an async CLI.)
          if (
            member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) &&
            isJsSourceFile(decl.getSourceFile()) &&
            !(L.sharedDynamic && implicitAnyParamSymbolsOf(L, member) === null)
          ) {
            continue;
          }
          // IMPLICIT-ANY monomorphization (npm-static JS): a method whose
          // signature carries bindable untyped params collects like a
          // GENERIC method — into genericMethods, no vtable slot, one
          // instance per call-site type tuple (the untyped params ARE the
          // type parameters; see calls/implicit-instances.ts). DECLINES
          // (falls through to the normal all-dyn ABI) wherever the two
          // dispatch worlds could meet: an inherited declaration of the
          // name (the override stays on the vtable), a shadowed field, or
          // a generic-class instantiation's member.
          if (
            implicitMonoFile(decl.getSourceFile()) &&
            ts.isIdentifier(member.name) &&
            inst === undefined && decl.typeParameters === undefined &&
            !fields.has(member.name.text) &&
            !L.findMethodOn(base, member.name.text) &&
            !findGenericMethodOn(L, base, member.name.text)
          ) {
            const implicit = implicitAnyParamSymbolsOf(L, member);
            if (implicit) {
              genericMethods.set(member.name.text, {
                decl: member,
                baseName: member.name.text,
                qualifiedName: `%${className}.${member.name.text}`,
                typeParams: [],
                instances: new Map(),
                implicitParams: implicit,
              });
              continue;
            }
          }
          if (mName === "sym:iterator") prepareIteratorMethod(L, member);
          const { shapes, funcType: ft } = L.lambdaSignature(member);
          if (fields.has(mName)) {
            L.unsupported("SC1090", member.name, "methods shadowing inherited fields");
          }
          if (findGenericMethodOn(L, base, mName)) {
            L.unsupported(
              "SC1090",
              member.name,
              `overriding the inherited generic method '${mName}' with a non-generic method (generic methods dispatch statically and would never reach this override)`,
            );
          }
          // Symbol-slot return refinement, INHERITED slots (own ctor-declared
          // slots refine in the post-scan pass below — the constructor hasn't
          // been scanned yet here, but base slots are already in
          // symbolFields/fields). Doing it before the exactness check keeps
          // a derived override of a refined base method agreeing.
          if (ft.ret.kind === "dyn") {
            const refined = symbolSlotReturnType(L, member, symbolFields, fields);
            if (refined) ft.ret = refined;
          }
          // Overrides keep the EXACT overridden ABI signature. tsc's method
          // bivariance would let a narrowed parameter type through, and a
          // vtable-dispatched call could then hand the override a base
          // instance it reads out-of-bounds fields from — exactness keeps
          // every slot sound (covariant returns can come later). Comparing
          // ABI types only (not modes) is deliberate: call sites complete
          // against the STATIC receiver's shape, so `m(x?: number)` and
          // `m(x: number | undefined)` interchange soundly in overrides.
          const overridden = L.findMethodOn(base, mName);
          if (overridden?.declarer.builtinError) {
            // Error.prototype.toString is a runtime implementation with no
            // vtable slot — calls to it are direct, so an override could
            // never be reached through a base-typed receiver.
            L.unsupported(
              "SC1090",
              member.name,
              `overriding the builtin Error method '${mName}'`,
            );
          }
          if (
            overridden &&
            (overridden.sig.params.length !== shapes.length ||
              !overridden.sig.params.every((p, i) => typeEquals(p.type, shapes[i]!.type)) ||
              !typeEquals(overridden.sig.ret, ft.ret))
          ) {
            L.unsupported(
              "SC1090",
              member.name,
              "overriding a method with a different signature (parameter and return types must match the base declaration exactly)",
            );
          }
          const asyncMember =
            member.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
          // Async methods dispatch STATICALLY (the body enters through its
          // fiber spawn wrapper; vtable slots hold raw implementations) —
          // an override chain touching an async method on either end would
          // put a spawn wrapper behind a virtual slot, so it fences.
          if (overridden && (asyncMember || overridden.sig.async === true)) {
            L.unsupported(
              "SC1090",
              member.name,
              `overriding ${overridden.sig.async === true ? "the async method" : "a method with an async method"} '${mName}' (async methods dispatch statically — the vtable slot machinery has no fiber-spawn story)`,
            );
          }
          // Generator methods dispatch STATICALLY for the same reason (the
          // gen-spawn wrapper is the call target, never a vtable slot): an
          // override chain with a generator method on either end fences.
          if (overridden && (member.asteriskToken !== undefined || overridden.sig.gen !== undefined)) {
            L.unsupported(
              "SC1071",
              member.name,
              `overriding ${overridden.sig.gen !== undefined ? "the generator method" : "a method with a generator method"} '${mName === "sym:iterator" ? "[Symbol.iterator]" : mName}' (generator methods dispatch statically — a virtual slot has no gen-spawn story)`,
            );
          }
          // A GENERATOR method (#private, or *[Symbol.iterator]) carries its channels on the sig:
          // the body lowers as a generator IrFunction (`this` as param 0),
          // and every call — direct by construction — enters through the
          // emitted gen-spawn wrapper, answering the suspended generator.
          if (member.asteriskToken !== undefined) {
            if (ft.ret.kind !== "generator") L.badType(member.name, L.typeOf(member.name));
            methods.set(mName, { params: shapes, ret: ft.ret, gen: { yieldT: ft.ret.yieldT, nextT: ft.ret.nextT } });
          } else {
            methods.set(mName, asyncMember ? { params: shapes, ret: ft.ret, async: true as const } : { params: shapes, ret: ft.ret });
          }
          // Overrides keep the inherited ABI exactly, so only non-override
          // methods may still refine once the ctor scan runs.
          if (ft.ret.kind === "dyn" && !overridden) {
            dynRetMethods.set(mName, member);
          }
        } else if (ts.isGetAccessor(member) || ts.isSetAccessor(member)) {
          // Accessors are methods with property syntax: `get x()` collects
          // as the method entry "get:x" (a name no user identifier can
          // spell, so it can never collide with a real method) and `set x`
          // as "set:x" — every downstream mechanism (override exactness,
          // whole-program devirtualization, vtable slots, may-throw) then
          // applies verbatim, with the get and set halves independent.
          const isGet = ts.isGetAccessor(member);
          // #private accessors collect as "get:#x"/"set:#x" — the same
          // reserved spelling, one more unspellable segment.
          if (!ts.isIdentifier(member.name) && !ts.isPrivateIdentifier(member.name)) {
            L.unsupported("SC1090", member, "computed accessor names");
          }
          // ABSTRACT accessors are the abstract-method story with property
          // syntax: body-less by definition, they enter `methods` (marked
          // abstract) as their "get:x"/"set:x" halves — slot declaration
          // and override exactness verbatim; no module function exists.
          const abstractAccessor =
            ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword) === true;
          if (!member.body && !abstractAccessor) L.unsupported("SC1090", member, "bodyless accessors");
          const prop = member.name.text;
          const mName = `${isGet ? "get" : "set"}:${prop}`;
          if (fields.has(prop)) {
            // tsc rejects field/accessor mixing (TS2610/2611); defensive.
            L.unsupported("SC1090", member.name, "accessors sharing a name with a field");
          }
          let sig: { params: ParamShape[]; ret: IrType };
          if (isGet) {
            const ret = L.declaredReturnType(member, member.name);
            if (ret.kind === "void") L.badType(member.name, L.typeOf(member.name));
            sig = { params: [], ret };
          } else {
            // tsc rejects optional/default/rest setter params (TS1051-53).
            sig = { params: L.paramShapes(member.parameters), ret: VOID };
          }
          // One property, ONE type: tsc (5.1+) admits get/set pairs with
          // unrelated annotated types; a property slot here has a single
          // IR type, so the pair must agree exactly.
          const twin = methods.get(`${isGet ? "set" : "get"}:${prop}`);
          const twinType = twin ? (isGet ? twin.params[0]!.type : twin.ret) : null;
          const ownType = isGet ? sig.ret : sig.params[0]!.type;
          if (twinType && !typeEquals(twinType, ownType)) {
            L.unsupported(
              "SC1090",
              member.name,
              `getter/setter pairs with different types (the property '${prop}' must have one type)`,
            );
          }
          // Same exactness rule as methods — an accessor override keeps
          // the overridden accessor's type (getter return / setter param).
          const overridden = L.findMethodOn(base, mName);
          if (
            overridden &&
            (overridden.sig.params.length !== sig.params.length ||
              !overridden.sig.params.every((p, i) => typeEquals(p.type, sig.params[i]!.type)) ||
              !typeEquals(overridden.sig.ret, sig.ret))
          ) {
            L.unsupported(
              "SC1090",
              member.name,
              "overriding an accessor with a different type (the property type must match the base declaration exactly)",
            );
          }
          methods.set(mName, abstractAccessor ? { ...sig, abstract: true } : sig);
          // Abstract accessors stay OUT of accessorNodes: they are erased
          // at runtime (nothing shadows an inherited pair, nothing needs a
          // synthesized throwing setter) — the partial-override analysis
          // below reasons about accessors that EXIST on the instance.
          if (!abstractAccessor) accessorNodes.set(mName, member);
        } else if (ts.isIndexSignatureDeclaration(member)) {
          L.unsupported("SC1090", member, "index signatures");
        } else if (!ts.isSemicolonClassElement(member)) {
          L.unsupported("SC1090", member, `syntax '${ts.SyntaxKind[member.kind]}'`);
        }
      }

      // Parameter properties join the shape FIRST among own fields —
      // Node's transform hoists their definitions above every declared
      // field (probed: `constructor(public x, private w)` after a declared
      // `z` still prints `{ x, w, z }`), so layout/inspect order follows.
      // No definite-assignment analysis applies: the constructor assigns
      // them unconditionally (paramPropInitStmts).
      if (paramProps.length > 0) {
        for (const pp of paramProps) fields.set(pp.name, pp.type);
        fieldOrder.unshift(...paramProps.map((pp) => ({ name: pp.name, type: pp.type, initializer: undefined })));
      }

      // The deferred definite-assignment check: a field on the unguarded
      // list passes only with an unconditional `this.x = ...` at the
      // constructor's TOP LEVEL — the same standard the JS-class path
      // below applies to constructor-declared fields. Anything less
      // (conditional branches, assignment in a method, no constructor at
      // all) leaves a window where Node reads undefined and these layouts
      // would read zeroed memory, so it fences instead.
      const deferredInitFields = new Set<string>(base?.deferredInitFields ?? []);
      if (unguardedFields.length > 0) {
        const topAssigned = new Set<string>();
        for (const stmt of ctor?.body?.statements ?? []) {
          if (
            ts.isExpressionStatement(stmt) &&
            ts.isBinaryExpression(stmt.expression) &&
            stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(stmt.expression.left) &&
            stmt.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword
          ) {
            topAssigned.add(stmt.expression.left.name.text);
          }
        }
        for (const f of unguardedFields) {
          if (topAssigned.has(f.name)) continue;
          // DEFERRED INITIALIZATION (the Output.initialize idiom —
          // `stream!: T` assigned inside a method the constructor calls):
          // the slot becomes the undefined-armed union — allocation writes
          // the interned undefined (Node's pre-assignment value), writes
          // wrap, and reads CHECKED-extract the declared type, trapping a
          // genuinely-unassigned read with the catchable TypeError.
          // Only single-arm declared types take the deferral (the checked
          // extraction targets one arm); union-typed `!` fields keep the
          // fence.
          const declared = fields.get(f.name);
          const armable =
            declared !== undefined && !isUnitType(declared) &&
            declared.kind !== "union" && declared.kind !== "jsval" && declared.kind !== "dyn" &&
            declared.kind !== "map" && declared.kind !== "generator" && declared.kind !== "void" &&
            declared.kind !== "caught";
          const armed = armable ? L.withUndefinedArm(declared) : null;
          if (armed !== null && armed.kind === "union") {
            fields.set(f.name, armed);
            const fo = fieldOrder.find((x) => x.name === f.name);
            if (fo) fo.type = armed;
            deferredInitFields.add(f.name);
            continue;
          }
          L.unsupported("SC1090", f.node, f.why);
        }
      }

      // Partial overrides of an inherited accessor pair. JS gives the
      // derived class ONE own accessor property that SHADOWS the whole
      // inherited pair — the missing half does NOT resolve to the base's
      // (verified against Node):
      //   - getter-only override where the chain has a setter: a write
      //     through a base-typed reference (tsc-clean — the base has a
      //     setter) throws TypeError at runtime. Matched exactly: a
      //     synthesized throwing setter fills the derived class's slot.
      //   - setter-only override where the chain has a getter: a read
      //     through a base-typed reference yields undefined — a value
      //     these property types cannot represent. Rejected.
      const throwingSetters: string[] = [];
      for (const [mName, node] of accessorNodes) {
        const prop = mName.slice(4);
        if (mName.startsWith("get:") && !accessorNodes.has(`set:${prop}`)) {
          // An ABSTRACT inherited setter is erased at runtime — there is
          // no accessor pair to shadow, so no throwing setter to
          // synthesize (tsc makes an instantiable class implement it, and
          // that implementation shadows nothing either).
          const baseSet = L.findMethodOn(base, `set:${prop}`);
          if (baseSet && baseSet.sig.abstract !== true) {
            if (!typeEquals(baseSet.sig.params[0]!.type, methods.get(mName)!.ret)) {
              // Unreachable when the base pair agrees (induction through
              // the exactness rule); a base setter-only + new getter of a
              // different type would break the slot signature.
              L.unsupported("SC1090", node.name, "accessors whose getter and inherited setter types differ");
            }
            methods.set(`set:${prop}`, { params: [baseSet.sig.params[0]!], ret: VOID });
            throwingSetters.push(prop);
          }
        }
        if (mName.startsWith("set:") && !accessorNodes.has(`get:${prop}`)) {
          // The abstract-inherited-getter case is the same erasure story.
          const baseGet = L.findMethodOn(base, `get:${prop}`);
          if (baseGet && baseGet.sig.abstract !== true) {
            L.unsupported(
              "SC1090",
              node.name,
              `overriding only the setter of an inherited accessor pair (JS shadows the inherited getter — reads of '${prop}' would yield undefined; declare the getter too)`,
            );
          }
        }
      }

      // JavaScript classes declare fields by ASSIGNMENT: `this.x = v` in
      // the constructor IS the declaration (checkJs infers the property —
      // its type is the checker's, exactly like an annotated field). The
      // supported form is a definite assignment at the constructor's TOP
      // LEVEL, in source order — the layout is then as fixed as a TS field
      // list and the assignment itself doubles as the initializer (fields
      // are zero until the ctor body runs, same as TS's ctor-assigned
      // declared fields). Properties the checker infers from anywhere else
      // (conditional branches, methods) would be readable before any
      // assignment ran — the zeroed-memory trap a TS declaration order
      // forbids via strictPropertyInitialization — so they keep a named
      // fence instead of a silent undefined.
      if (isJsSourceFile(decl.getSourceFile())) {
        // Named classes (declarations and self-binding expressions) resolve
        // by name; the nameless default-export declaration by its module's
        // default-export symbol.
        const classSym = decl.name ? L.checker.getSymbolAtLocation(decl.name) : ts.isClassDeclaration(decl) ? declSymbolOf(L, decl) : undefined;
        const instType = classSym ? L.checker.getDeclaredTypeOfSymbol(classSym) : undefined;
        // LATE-BOUND properties (the checker's `__@name@id` spelling —
        // `this[kLimit] = v` where kLimit is a unique symbol const) by
        // their KEY symbol: the scan below needs the checker's property
        // type (tsc types computed declarations with unique-symbol keys
        // statically, exactly like named ones) but getSymbolAtLocation
        // answers null on element-access declaration sites, so the link
        // goes through the key.
        const lateBoundByKey = new Map<ts.Symbol, ts.Symbol>();
        for (const p of instType ? L.checker.getPropertiesOfType(instType) : []) {
          if (!p.name.startsWith("__@")) continue;
          const keySym = lateBoundKeySymOf(L, p);
          if (keySym) lateBoundByKey.set(keySym, p);
        }
        if (ctor?.body) {
          for (const stmt of ctor.body.statements) {
            const lhs =
              ts.isExpressionStatement(stmt) &&
              ts.isBinaryExpression(stmt.expression) &&
              stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
                ? stmt.expression.left
                : null;
            if (
              lhs && ts.isPropertyAccessExpression(lhs) &&
              lhs.expression.kind === ts.SyntaxKind.ThisKeyword
            ) {
              const assign = lhs;
              const name = assign.name.text;
              // Later assignments to an already-declared field (own or
              // inherited) are writes, not declarations.
              if (fields.has(name)) continue;
              if (methods.has(name) || L.findMethodOn(base, name)) {
                L.unsupported("SC1090", assign, "constructor-assigned fields shadowing methods");
              }
              const sym = L.checker.getSymbolAtLocation(assign);
              const t = sym ? L.checker.getTypeOfSymbol(sym) : undefined;
              // Implicit-any fields (assigned from UNTYPED ctor params —
              // countdown.js's `this.limit = limit`) take the JS checked-
              // dynamic fallback like every JS binding: the slot holds a dyn
              // box, reads validate per use, writes convert in (dynFrom).
              // TS-annotated `unknown` fields keep their fence (KEEP NARROW
              // applies where an annotation could say better).
              let type = t ? (L.mapTypeOf(t) ?? dynFallbackType(L, assign, t)) : null;
              if (t && jsMixedObjectUnion(L, assign, type)) type = DYN; // S014's U1b amendment
              // SEMANTICS.md S133: a field inference leaves `any` in a class
              // the package's shipped declarations describe takes the declared
              // type (`this.parent = null` declared `parent: Command | null`).
              if (t !== undefined && (t.flags & ts.TypeFlags.Any) !== 0 && classSym !== undefined) {
                const declared = declaredMemberTypeOf(classSym, name);
                const dt = declared !== undefined && (declared.flags & ts.TypeFlags.Any) === 0 ? L.mapTypeOf(declared) : null;
                if (dt !== null && dt.kind !== "void") type = jsMixedObjectUnion(L, assign, dt) ? DYN : dt;
              }
              if (!type || type.kind === "void") L.badType(assign, t ?? L.typeOf(assign));
              // A field initialized with an EMPTY object literal (`this._optionValues
              // = {}` — a JS dictionary, written by computed keys and handed
              // around as `object`): the dynamic object itself, shared, never
              // the fieldless record inference spells it.
              {
                const rhs0 = ((stmt as ts.ExpressionStatement).expression as ts.BinaryExpression).right;
                if (L.sharedDynamic && type.kind === "record" && ts.isObjectLiteralExpression(rhs0) && rhs0.properties.length === 0) {
                  const shape = L.shapes.get(type.shapeId);
                  if (shape && shape.fields.length === 0 && !shape.indexValue && !shape.tuple) type = DYN;
                }
                // An object-literal-initialized JavaScript field the class
                // REASSIGNS with a dynamic value elsewhere (commander's
                // configureOutput: `this._outputConfiguration = {
                // ...this._outputConfiguration, ...configuration }` over its
                // untyped parameter): the field holds the dynamic object, as
                // the empty literal above does — never a record the
                // reassignment could only copy into.
                if (L.sharedDynamic && type.kind === "record" && ts.isObjectLiteralExpression(rhs0) &&
                  isJsSourceFile(stmt.getSourceFile()) && classReassignsDynamically(L, stmt, name)) {
                  type = DYN;
                }
                // A null-initialized JavaScript field the class later assigns
                // such a dynamic object (saveStateBeforeParse's `_savedState`).
                if (L.sharedDynamic && rhs0.kind === ts.SyntaxKind.NullKeyword && (type.kind === "union" || type.kind === "record") &&
                  isJsSourceFile(stmt.getSourceFile()) && classReassignsDynamically(L, stmt, name)) {
                  type = DYN;
                }
              }
              // A JSDoc claim the BODY contradicts (`@type {Command}`
              // assigned `undefined` — the lazy-init idiom): the
              // representation follows the body — the field widens to the
              // undefined-armed union, so the declaring assignment and
              // every pre-init read carry Node's actual undefined.
              // Trust-but-verify: the claim never silently narrows the
              // runtime value.
              {
                const rhsT = L.typeOf(((stmt as ts.ExpressionStatement).expression as ts.BinaryExpression).right);
                const assignsUndef = (rhsT.flags & ts.TypeFlags.Undefined) !== 0;
                const admitsUndef =
                  type.kind === "dyn" || type.kind === "jsval" ||
                  isUnitType(type) ||
                  (type.kind === "union" && L.armTag(type.unionId, UNDEFINED_T) >= 0);
                if (assignsUndef && !admitsUndef) {
                  const widened = L.withUndefinedArmOf(type);
                  if (widened !== null) type = widened;
                }
              }
              fields.set(name, type);
              fieldOrder.push({ name, type, initializer: undefined });
              continue;
            }
            // `this[kLimit] = v` at the constructor's top level with a
            // STATICALLY-RESOLVABLE unique-symbol key (uniqueSymbolKeyOf's
            // contract — the countdown.js idiom): the key is a compile-time
            // identity, so the member is an ordinary hidden field of the
            // static layout under Node's inspect spelling; no runtime
            // symbol table exists. Its type is the checker's late-bound
            // property type, through the same JS checked-dynamic fallback
            // as named fields. Keys that DON'T resolve fall through to the
            // late-bound fence below.
            if (
              lhs && ts.isElementAccessExpression(lhs) &&
              lhs.expression.kind === ts.SyntaxKind.ThisKeyword
            ) {
              const key = uniqueSymbolKeyOf(L, lhs.argumentExpression);
              if (!key) continue;
              // A key already declared (own or inherited) makes later
              // assignments writes, not declarations.
              if (symbolFields.has(key.sym)) continue;
              if (fields.has(key.fieldName)) {
                // Two DISTINCT Symbol(...) consts with one description in
                // one layout would need one printable name for two slots.
                L.unsupported(
                  "SC1090",
                  lhs,
                  `distinct symbol keys sharing the printable name '${key.fieldName}' in one class`,
                );
              }
              const propSym = lateBoundByKey.get(key.sym);
              // tsgo does not synthesize the late-bound `__@name@id`
              // property for a JS `this[k] = v` declaration (the finding-5
              // family: no expando/late-bound synthesis in its stricter
              // CJS-JS modeling), so when the key found no property the
              // field's type comes from the SAME inference source 5.9.3's
              // property type did — the declaring assignment's RHS, widened.
              const rhs =
                ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression)
                  ? stmt.expression.right
                  : undefined;
              const t = propSym
                ? L.checker.getTypeOfSymbol(propSym)
                : rhs
                  ? L.checker.getBaseTypeOfLiteralType(L.checker.getTypeAtLocation(rhs))
                  : undefined;
              let type = t ? (L.mapTypeOf(t) ?? dynFallbackType(L, lhs, t)) : null;
              if (t && jsMixedObjectUnion(L, lhs, type)) type = DYN; // S014's U1b amendment
              if (!type || type.kind === "void") L.badType(lhs, t ?? L.typeOf(lhs));
              fields.set(key.fieldName, type);
              symbolFields.set(key.sym, key.fieldName);
              fieldOrder.push({ name: key.fieldName, type, initializer: undefined });
            }
          }
        }
        // Every OTHER inferred instance property — assigned only in
        // methods, only in conditional constructor positions, or via
        // computed keys — is undefined until its first write, which these
        // static layouts cannot represent. Named fence, at the first
        // assignment site.
        for (const p of instType ? L.checker.getPropertiesOfType(instType) : []) {
          if (fields.has(p.name) || methods.has(p.name)) continue;
          if (methods.has(`get:${p.name}`) || methods.has(`set:${p.name}`)) continue;
          if (base && (base.fields.has(p.name) || L.findMethodOn(base, p.name))) continue;
          const site = L.checker.declarationsOf(p).find(
            (d) =>
              ts.isPropertyAccessExpression(d) || ts.isBinaryExpression(d) ||
              ts.isElementAccessExpression(d),
          );
          if (!site) continue;
          // Late-bound properties: the ones the scan above collected are
          // real fields under their printable names — skip. The rest keep
          // a fence that names the supported form: keys that are runtime
          // identities (symbol parameters, Symbol.for consts, computed
          // descriptions) or assignments outside the constructor's top
          // level.
          if (p.name.startsWith("__@")) {
            const keySym = lateBoundKeySymOf(L, p);
            if (keySym && symbolFields.has(keySym)) continue;
            L.unsupported(
              "SC1090",
              site,
              "symbol-keyed class fields outside the supported form (a module-level `const k = Symbol('desc')` key, assigned unconditionally at the top of the constructor)",
            );
          }
          // JS classes: a property first assigned in a method or a
          // conditional constructor position holds `undefined` until the
          // write runs — exactly representable as the undefined-armed
          // union of the inferred property type, so the field COLLECTS
          // (pre-write reads answer undefined, like Node) instead of
          // poisoning the class (commander's `this.required` switch
          // assignment, `this.runningCommand` method assignment).
          // Unmappable inferences and arm-less kinds keep the fence.
          // TypeScript classes keep the loud fence too: an annotated
          // program can spell `T | undefined` itself.
          if (isJsSourceFile(decl.getSourceFile())) {
            const armed = undefArmedFieldType(L, p);
            if (armed !== null) {
              fields.set(p.name, armed);
              fieldOrder.push({ name: p.name, type: armed, initializer: undefined, late: true });
              continue;
            }
          }
          L.unsupported(
            "SC1090",
            site,
            `fields assigned outside the constructor's top level ('this.${p.name}' would be undefined until the first assignment runs — assign it unconditionally at the top of the constructor)`,
          );
        }
      }

      // Second refinement chance, OWN symbol slots: the member loop ran
      // before the constructor scan declared this class's own symbol-keyed
      // fields, so methods returning those slots (1731's `extra()` —
      // `return this[kExtra]`) retry here with the layout complete.
      for (const [mName, node] of dynRetMethods) {
        const sig = methods.get(mName);
        if (!sig || sig.ret.kind !== "dyn") continue;
        const refined = symbolSlotReturnType(L, node, symbolFields, fields);
        if (refined) sig.ret = refined;
      }

      // The mixin FORWARDING constructor — `constructor(...args: any[]) {
      // super(...args); … }`: under monomorphization the base's signature
      // is known, so the instantiation's ABI IS the base's — synthetic
      // params forward to super unchanged (defaults apply in the base's
      // own prologue, exactly JS's raw-argument forwarding) and the rest
      // parameter never materializes. A rest constructor in a mixin that
      // is NOT the pure forwarding shape has no static story — named
      // fence, never a mis-typed array.
      const mixinForwarding = mixin !== undefined && ctor !== null && mixinForwardingCtor(L, ctor);
      if (mixin && ctor && !mixinForwarding && ctor.parameters.some((p) => p.dotDotDotToken)) {
        L.unsupported(
          "SC1090",
          ctor.parameters.find((p) => p.dotDotDotToken)!,
          "mixin constructors whose rest parameter does anything but forward (`super(...args)` as the first statement is the compiled shape)",
        );
      }
      // Constructor omitted on a derived class: it inherits the base's
      // (tsc types `new Derived(...)` against the inherited signature; the
      // synthesized constructor forwards the same params to super).
      const ctorParams: ParamShape[] = ctor && !mixinForwarding
        ? L.paramShapes(ctor.parameters)
        : (base?.ctorParams ?? []);

      const info: ClassInfo = {
        def: {
          name: className,
          // The JS-observable .name (the class object's name string and
          // what `C.name` folds to): the declared name, or NamedEvaluation's
          // answer for class expressions ("" when truly anonymous). An
          // INSTANTIATION prints its family's name — JS has one `Box`.
          jsName: jsNameOverride ?? decl.name?.text ?? (isAnonymousDefaultClass(decl) ? "default" : ""),
          ...(declaresStaticNameOrLength(decl) ? { staticNameOrLength: true as const } : {}),
          // S138's lossy-member facts, for Error-rooted classes only (the
          // only ones the WasmGC emitter reads them for): a plain class's
          // IR carries no names of its members (deadstrip.test.ts).
          ...((): { dynLossyMembers?: { data?: true; name?: true; proto?: string[] } } => {
            let b: ClassInfo | null = base;
            while (b !== null && !RUNTIME_ERROR_CLASSES.has(b.def.name)) b = b.base;
            if (b === null) return {};
            const k = errorDynLossy(decl);
            return k !== null ? { dynLossyMembers: k } : {};
          })(),
          ...(ctor === null ? { implicitCtor: true as const } : {}),
          ...(base ? { base: base.def.name } : {}),
          // Layout order: the base chain's fields as an IDENTICAL prefix,
          // then this class's own — what makes an upcast a reinterpret.
          // Redeclared INHERITED fields contribute no slot (their
          // initializers assign the prefix slot).
          fields: [
            ...(base?.def.fields ?? []),
            ...fieldOrder.filter((f) => f.redeclared !== true).map((f) => ({ name: f.name, type: f.type })),
          ],
          ...(methods.size > 0 ? { methods: [...methods.keys()] } : {}),
          ...(abstractClass ? { abstract: true as const } : {}),
          ...((): { abstractMethods?: string[] } => {
            const am = [...methods.entries()].filter(([, s]) => s.abstract === true).map(([n]) => n);
            return am.length > 0 ? { abstractMethods: am } : {};
          })(),
          ...(inst ? { genericOf: inst.family.def.name } : {}),
          loc: locOf(decl),
        },
        fields,
        fieldOrder,
        methods,
        decl,
        ...(emitOverride !== undefined ? { emitOverride } : {}),
        ctor,
        ctorParams,
        ...(paramProps.length > 0 ? { paramProps } : {}),
        base,
        subclasses: [],
        throwingSetters,
        staticFields,
        ...(staticMethods.size > 0 ? { staticMethods } : {}),
        ...(staticBlocks.length > 0 ? { staticBlocks } : {}),
        ...(symbolFields.size > 0 ? { symbolFields } : {}),
        ...(classDecoratorNodes.length > 0 ? { classDecorators: { nodes: classDecoratorNodes } } : {}),
        ...(deferredInitFields.size > 0 ? { deferredInitFields } : {}),
      };
      // GENERIC members get their declaring-class backlink now that the
      // info exists (instance lowering reads it for `this` typing and the
      // generic-class binding merge).
      if (genericMethods.size > 0) {
        for (const gm of genericMethods.values()) gm.member = { cls: info, kind: "method" };
        info.genericMethods = genericMethods;
      }
      if (genericStatics.size > 0) {
        for (const gs of genericStatics.values()) gs.member = { cls: info, kind: "static" };
        info.genericStatics = genericStatics;
      }
      if (inst) {
        info.genericInstance = {
          family: inst.family,
          bindings: inst.bindings,
          typeArgsText: inst.typeArgsText,
          ordinal: inst.ordinal,
        };
      }
      if (mixin) {
        info.mixinInstance = {
          call: mixin.call,
          bindings: mixin.bindings,
          context: mixin.context,
          ordinal: mixin.ordinal,
          ...(mixinForwarding ? { forwardingCtor: true } : {}),
        };
      }
      if (familyMode) {
        const typeParams: ts.Symbol[] = [];
        for (const tp of decl.typeParameters!) {
          const sym = L.checker.getSymbolAtLocation(tp.name);
          if (!sym) L.unsupported("SC1090", tp, "this type parameter form");
          typeParams.push(sym);
        }
        info.generic = {
          decl: decl as ts.ClassDeclaration,
          baseName: decl.name?.text ?? "%anon",
          typeParams,
          family: info,
          instances: new Map(),
        };
        L.genericClassByDecl.set(decl, info.generic);
      }
      if (base) base.subclasses.push(info);
      L.classes.set(className, info);
      // A NAMED class binds its name (declarations in their scope, class
      // expressions inside their own bodies — tsc resolves both to this
      // symbol); a nameless default-export declaration binds its module's
      // default-export symbol; anonymous expressions have nothing to bind.
      // Instantiations bind nothing — the FAMILY owns the symbol. A mixin
      // instantiation binds nothing either: the inner class's name would
      // alias EVERY instantiation (self-references by name inside mixin
      // classes fence at their use sites).
      const classSymbol = inst || mixin
        ? undefined
        : decl.name ? L.checker.getSymbolAtLocation(decl.name) : ts.isClassDeclaration(decl) ? declSymbolOf(L, decl) : undefined;
      if (classSymbol) L.classBySymbol.set(classSymbol, info);
      // Static-field storage registers with the module's globals only
      // once the whole shape collected (a poisoned class never leaves a
      // half-registered global behind).
      for (const f of staticFields) {
        L.globalsList.push({ id: f.globalId, name: `${info.def.jsName ?? className}.${f.name}`, type: f.type, mutable: !f.readonly });
      }
    }
  }
