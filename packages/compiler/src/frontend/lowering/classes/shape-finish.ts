/* The steps after the member loop of shape collection: the deferred
 * definite-assignment check, partial accessor overrides, and the ClassInfo's
 * registration (classes/shape-inner.ts's collectClassShapeInner). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { VOID, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { declSymbolOf } from "../modules/file-init.js";
import type { ClassInfo } from "./class-info.js";
import type { ClassShapeBuild } from "./shape-build.js";

/** The deferred definite-assignment check (collectClassShapeInner's comment
 * above its call has the rule): the fields whose slots become undefined-armed. */
export function deferUnguardedFields(L: Lowerer, cx: ClassShapeBuild): Set<string> {
  const { base, fields, fieldOrder, ctor, unguardedFields } = cx;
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
  return deferredInitFields;
}

/** Partial overrides of an inherited accessor pair (collectClassShapeInner's
 * comment above its call has the rule): the properties given a throwing setter. */
export function synthesizeThrowingSetters(L: Lowerer, cx: ClassShapeBuild): string[] {
  const { base, methods, accessorNodes } = cx;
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
  return throwingSetters;
}

/** The assembled ClassInfo's backlinks and registrations (collectClassShapeInner's
 * last step): generic members, instantiation and family records, the base's
 * subclass list, the class tables, and the static fields' globals. */
export function registerClassInfo(
  L: Lowerer,
  cx: ClassShapeBuild,
  info: ClassInfo,
  mixinForwarding: boolean,
): void {
  const { decl, inst, mixin, familyMode, className, base, staticFields, genericMethods, genericStatics } = cx;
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
