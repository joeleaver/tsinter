/* checkExpr segment: calls, closures and classes. */
import {
  type IrExpr,
  type IrFunction,
  WASMLIB_MEMORY_FNS,
  wasmLibClassType,
  pureArityDrop,
  typeEquals,
  VOID,
} from "../nodes.js";
import type { CheckCx } from "./context.js";
import { callSiteReturnType, ffiClassType } from "./helpers.js";
import { hostImports } from "./module.js";

/** checkExpr's calls, closures and classes (call … virtualCall). */
export function checkCallClassExprs(cx: CheckCx, e: IrExpr): void {
  const {
    fn,
    functions,
    ffiByName,
    classes,
    locals,
    err,
    isStrictSubclass,
    hierarchy,
    expectType,
    checkExpr,
  } = cx;
  switch (e.kind) {
      case "call": {
        for (const a of e.args) checkExpr(a);
        const callee = functions.get(e.callee);
        if (!callee) {
          err(`call to undeclared function "${e.callee}"`, e.loc);
          break;
        }
        if (callee.params.length !== e.args.length) {
          err(`call ${e.callee}: ${e.args.length} args, expected ${callee.params.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          const p = callee.params[i];
          if (p) expectType(a, p.type, `call ${e.callee} arg ${i}`);
        });
        const expected = callSiteReturnType(callee);
        if (!typeEquals(e.type, expected)) {
          err(`call ${e.callee} type ${e.type.kind} != return ${expected.kind}`, e.loc);
        }
        break;
      }
      case "hostCall": {
        for (const arg of e.args) checkExpr(arg);
        if (e.module === "tsinter:memory") {
          const m = WASMLIB_MEMORY_FNS.get(e.name);
          if (m === undefined) {
            err(`tsinter:memory has no ${e.name}`, e.loc);
            break;
          }
          if (m.params.length !== e.args.length) err(`mem.${e.name}: ${e.args.length} args, expected ${m.params.length}`, e.loc);
          e.args.forEach((arg, i) => {
            const t = m.params[i];
            if (t !== undefined) expectType(arg, t, `mem.${e.name} arg ${i}`);
          });
          if (!typeEquals(e.type, m.result)) err(`mem.${e.name} type ${e.type.kind} != its result`, e.loc);
          break;
        }
        const imp = hostImports.get(`${e.module}.${e.name}`);
        if (imp === undefined) {
          err(`host call to undeclared import "${e.module}.${e.name}"`, e.loc);
          break;
        }
        if (imp.params.length !== e.args.length) err(`host call ${e.module}.${e.name}: ${e.args.length} args, expected ${imp.params.length}`, e.loc);
        e.args.forEach((arg, i) => {
          const cls = imp.params[i];
          const t = cls !== undefined ? wasmLibClassType(cls) : null;
          if (t !== null) expectType(arg, t, `host call ${e.module}.${e.name} arg ${i}`);
        });
        const want = imp.result === null ? VOID : wasmLibClassType(imp.result);
        if (!typeEquals(e.type, want)) err(`host call ${e.module}.${e.name} type ${e.type.kind} != its result class`, e.loc);
        break;
      }
      case "ffiCall": {
        for (const arg of e.args) checkExpr(arg);
        const entry = ffiByName.get(e.import);
        if (!entry) {
          err(`FFI call to undeclared import "${e.import}"`, e.loc);
          break;
        }
        if (entry.params.length !== e.args.length) {
          err(
            `FFI call ${e.import}: ${e.args.length} args, expected ${entry.params.length}`,
            e.loc,
          );
        }
        e.args.forEach((arg, i) => {
          const cls = entry.params[i];
          if (cls !== undefined) {
            expectType(arg, ffiClassType(cls), `FFI call ${e.import} arg ${i}`);
          }
        });
        const expected = ffiClassType(entry.returns);
        if (!typeEquals(e.type, expected)) {
          err(
            `FFI call ${e.import} type ${e.type.kind} != return class ${entry.returns}`,
            e.loc,
          );
        }
        break;
      }
      case "closure": {
        const target = functions.get(e.fnName);
        if (!target) {
          err(`closure over undeclared function "${e.fnName}"`, e.loc);
          break;
        }
        if (e.type.kind !== "func") {
          err("closure must have func type", e.loc);
          break;
        }
        const wantCaps = target.captures ?? [];
        if (target.captures === undefined && e.captures.length > 0) {
          err(`closure over plain function "${e.fnName}" cannot capture`, e.loc);
        }
        if (e.captures.length !== wantCaps.length) {
          err(`closure ${e.fnName}: ${e.captures.length} captures, expected ${wantCaps.length}`, e.loc);
        }
        e.captures.forEach((id, i) => {
          const local = locals.get(id);
          const want = wantCaps[i];
          if (!local) err(`closure capture of undeclared local "${id}"`, e.loc);
          else if (!local.boxed) err(`closure capture "${id}" is not boxed`, e.loc);
          else if (want && !typeEquals(local.type, want.type)) {
            err(`closure capture "${id}" type ${local.type.kind} != ${want.type.kind}`, e.loc);
          }
        });
        // Board #89: identityOriginal must name an ACTUAL capture, and
        // that capture's value must itself be func-typed — the field
        // only ever marks "this closure IS transparently the value
        // captured here", meaningful for func identity alone.
        if (e.identityOriginal !== undefined) {
          if (!e.captures.includes(e.identityOriginal)) {
            err(`closure identityOriginal "${e.identityOriginal}" is not one of its own captures`, e.loc);
          } else {
            const local = locals.get(e.identityOriginal);
            if (local && local.type.kind !== "func") {
              err(`closure identityOriginal "${e.identityOriginal}" is not func-typed`, e.loc);
            }
          }
        }
        // Result func type must match the target's signature. A VARIADIC
        // (rest-marked) type hides one synthetic trailing dyn-array param
        // in the lifted function (the thunk fills it) — the type's
        // declared params plus that one must match.
        if (e.type.kind === "func") {
          const wantRet = callSiteReturnType(target);
          // ISLAND-REST types (restAbi jsval) SPELL their trailing engine
          // array param — the lifted signature matches directly, no
          // hidden slot.
          const hiddenRest = e.type.rest === true && e.type.restAbi !== "jsval";
          const declared = hiddenRest ? target.params.slice(0, -1) : target.params;
          const restOk =
            !hiddenRest ||
            (target.params.length === e.type.params.length + 1 &&
              target.params[target.params.length - 1]!.type.kind === "dyn");
          if (
            !restOk ||
            e.type.params.length !== declared.length ||
            !e.type.params.every((p, i) => typeEquals(p, declared[i]!.type)) ||
            !typeEquals(e.type.ret, wantRet)
          ) {
            err(`closure ${e.fnName}: func type does not match target signature`, e.loc);
          }
        }
        break;
      }
      case "callValue": {
        checkExpr(e.callee);
        for (const a of e.args) checkExpr(a);
        if (e.callee.type.kind !== "func") {
          err(`callValue callee is ${e.callee.type.kind}, not func`, e.loc);
          break;
        }
        const ft = e.callee.type;
        if (ft.params.length !== e.args.length) {
          err(`callValue: ${e.args.length} args, expected ${ft.params.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          const p = ft.params[i];
          if (p) expectType(a, p, `callValue arg ${i}`);
        });
        if (!typeEquals(e.type, ft.ret)) {
          err(`callValue type ${e.type.kind} != return ${ft.ret.kind}`, e.loc);
        }
        break;
      }
      case "selfRef":
        if (fn.captures === undefined) {
          err("selfRef outside a lifted function", e.loc);
        }
        if (e.type.kind !== "func") err("selfRef must have func type", e.loc);
        break;
      case "new": {
        for (const a of e.args) checkExpr(a);
        const cls = classes.get(e.className);
        if (!cls) {
          err(`new of undeclared class "${e.className}"`, e.loc);
          break;
        }
        const ctor = functions.get(`%${e.className}.constructor`);
        if (!ctor) {
          err(`new ${e.className}: missing constructor function`, e.loc);
          break;
        }
        // arg 0 is `this` (supplied by the new expr itself)
        if (ctor.params.length !== e.args.length + 1) {
          err(`new ${e.className}: ${e.args.length} args, ctor expects ${ctor.params.length - 1}`, e.loc);
        }
        e.args.forEach((a, i) => {
          const p = ctor.params[i + 1];
          if (p) expectType(a, p.type, `new ${e.className} arg ${i}`);
        });
        if (!typeEquals(e.type, { kind: "object", className: e.className })) {
          err(`new ${e.className} must have that object type`, e.loc);
        }
        break;
      }
      case "fieldGet": {
        checkExpr(e.obj);
        const cls = classes.get(e.className);
        const field = cls?.fields.find((f) => f.name === e.field);
        if (!cls) err(`fieldGet on undeclared class "${e.className}"`, e.loc);
        else if (!field) err(`class ${e.className} has no field "${e.field}"`, e.loc);
        else {
          expectType(e.obj, { kind: "object", className: e.className }, "fieldGet receiver");
          if (!typeEquals(e.type, field.type)) {
            err(`fieldGet ${e.className}.${e.field} type mismatch`, e.loc);
          }
        }
        break;
      }
      case "promiseVoidWiden": {
        // A promise value flowing into a VOID-promise slot: one C
        // representation, type-only — sound for every inner (awaiting
        // through the slot ignores the fulfillment payload).
        checkExpr(e.value);
        if (e.value.type.kind !== "promise") {
          err("promiseVoidWiden over a non-promise operand", e.loc);
        }
        // (Or the one-world payload retype: promise<dyn> and promise<jsval>
        // carry the same $dyn payload — U1a/U1b.)
        const oneWorld =
          e.type.kind === "promise" && e.value.type.kind === "promise" &&
          ((e.type.inner.kind === "jsval" && e.value.type.inner.kind === "dyn") || (e.type.inner.kind === "dyn" && e.value.type.inner.kind === "jsval"));
        if (!oneWorld && (e.type.kind !== "promise" || e.type.inner.kind !== "void")) {
          err("promiseVoidWiden must be promise<void>-typed", e.loc);
        }
        break;
      }
      case "arityWiden": {
        // Board #85: identity-preserving pure arity-drop. The predicate is
        // the single source of truth (nodes.ts) — every producer must have
        // already proven it before building this node, so re-checking it
        // here catches a producer bug as a validator error, never a silent
        // miscompile.
        checkExpr(e.value);
        if (!pureArityDrop(e.value.type, e.type)) {
          err("arityWiden operand/result are not a pure arity-drop pair", e.loc);
        }
        break;
      }
      case "upcast":
      case "downcast": {
        // A pointer reinterpret is sound exactly between hierarchy
        // relatives: upcast widens a STRICT descendant to an ancestor,
        // downcast (checker-trusted) narrows an ancestor to a STRICT
        // descendant. Upcast additionally widens CLASS VALUES
        // (classval:D → classval:C): the same pointer, type-only — legal
        // exactly when D strictly descends from C AND the two completed
        // constructor ABIs agree (what newValue completion rests on).
        checkExpr(e.value);
        if (e.kind === "upcast" && e.type.kind === "classval" && e.value.type.kind === "classval") {
          const [sub, sup] = [e.value.type.className, e.type.className];
          if (!isStrictSubclass(sub, sup)) {
            err(`upcast: "${sub}" does not extend "${sup}"`, e.loc);
            break;
          }
          const subCtor = functions.get(`%${sub}.constructor`);
          const supCtor = functions.get(`%${sup}.constructor`);
          if (!subCtor || !supCtor) {
            err(`classval upcast: "${sub}"/"${sup}" lack constructor functions`, e.loc);
            break;
          }
          const abiEqual =
            subCtor.params.length === supCtor.params.length &&
            subCtor.params.every((p, i) => i === 0 || typeEquals(p.type, supCtor.params[i]!.type));
          if (!abiEqual) {
            err(`classval upcast: "${sub}" and "${sup}" constructor ABIs differ`, e.loc);
          }
          break;
        }
        if (e.type.kind !== "object" || e.value.type.kind !== "object") {
          err(`${e.kind} between non-class types`, e.loc);
          break;
        }
        const [sub, sup] =
          e.kind === "upcast"
            ? [e.value.type.className, e.type.className]
            : [e.type.className, e.value.type.className];
        if (!isStrictSubclass(sub, sup)) {
          err(`${e.kind}: "${sub}" does not extend "${sup}"`, e.loc);
        }
        break;
      }
      case "classRef": {
        const cls = classes.get(e.className);
        if (!cls) {
          err(`classRef to undeclared class "${e.className}"`, e.loc);
          break;
        }
        if (cls.runtime) {
          err(`classRef to runtime-provided class "${e.className}"`, e.loc);
        }
        if (cls.jsName === undefined) {
          err(`classRef to "${e.className}" without a jsName (the class object's .name)`, e.loc);
        }
        // A class value can always be constructed through — the frontend
        // notes the constructor edge at every classRef, so the emitted
        // thunk has a body to call.
        if (!functions.has(`%${e.className}.constructor`)) {
          err(`classRef to "${e.className}" without its constructor function`, e.loc);
        }
        if (!typeEquals(e.type, { kind: "classval", className: e.className })) {
          err(`classRef to "${e.className}" must have that classval type`, e.loc);
        }
        break;
      }
      case "newValue": {
        checkExpr(e.callee);
        for (const a of e.args) checkExpr(a);
        if (e.callee.type.kind !== "classval") {
          err(`newValue callee must be a class value, got ${e.callee.type.kind}`, e.loc);
          break;
        }
        const cls = e.callee.type.className;
        const ctor = functions.get(`%${cls}.constructor`);
        if (!ctor) {
          err(`newValue on "${cls}": missing constructor function`, e.loc);
          break;
        }
        // Count-exact against the static class's completed ABI (every
        // value legally in the slot shares it — the upcast rule).
        if (ctor.params.length !== e.args.length + 1) {
          err(`newValue on "${cls}": ${e.args.length} args, ctor expects ${ctor.params.length - 1}`, e.loc);
        }
        e.args.forEach((a, i) => {
          const p = ctor.params[i + 1];
          if (p) expectType(a, p.type, `newValue on "${cls}" arg ${i}`);
        });
        if (!typeEquals(e.type, { kind: "object", className: cls })) {
          err(`newValue on "${cls}" must have that object type`, e.loc);
        }
        break;
      }
      case "instanceOfValue": {
        checkExpr(e.value);
        checkExpr(e.classValue);
        if (e.type.kind !== "bool") err("instanceOfValue must be bool", e.loc);
        if (e.classValue.type.kind !== "classval") {
          err(`instanceOfValue target must be a class value, got ${e.classValue.type.kind}`, e.loc);
          break;
        }
        // Both sides must be hierarchy members: the operand needs a vt
        // word to read; a standalone target class has one possible value
        // and the frontend folds it statically.
        if (!hierarchy.has(e.classValue.type.className)) {
          err(`instanceOfValue against standalone class "${e.classValue.type.className}"`, e.loc);
        }
        if (e.value.type.kind !== "object" || !hierarchy.has(e.value.type.className)) {
          err("instanceOfValue operand is not a hierarchy class instance", e.loc);
        }
        break;
      }
      case "instanceOf": {
        checkExpr(e.value);
        if (e.type.kind !== "bool") err("instanceOf must be bool", e.loc);
        if (!hierarchy.has(e.className)) {
          err(`instanceOf against non-hierarchy class "${e.className}"`, e.loc);
        }
        if (e.value.type.kind !== "object" || !hierarchy.has(e.value.type.className)) {
          err("instanceOf operand is not a hierarchy class instance", e.loc);
        }
        break;
      }
      case "virtualCall": {
        // args[0] is the receiver, typed exactly as the static class; the
        // call is well-formed against the NEAREST declaration at/above it,
        // and dynamic dispatch must be reachable: some strict descendant
        // overrides the method (otherwise the frontend devirtualizes).
        for (const a of e.args) checkExpr(a);
        const recv = e.args[0];
        if (!recv || !typeEquals(recv.type, { kind: "object", className: e.className })) {
          err(`virtualCall receiver must be object:${e.className}`, e.loc);
          break;
        }
        // The nearest declaration may be ABSTRACT (no function): the call
        // is then well-formed against any concrete override below — the
        // frontend's override-exactness rule makes every implementation
        // ABI-identical, so any one of them carries the slot's signature.
        let declared = false;
        let impl: IrFunction | undefined;
        for (let c = classes.get(e.className); c; c = c.base !== undefined ? classes.get(c.base) : undefined) {
          if (c.methods?.includes(e.method)) {
            declared = true;
            if (!c.abstractMethods?.includes(e.method)) {
              impl = functions.get(`%${c.name}.${e.method}`);
              break;
            }
          }
        }
        if (!declared) {
          err(`virtualCall ${e.className}.${e.method}: no declaration on the base chain`, e.loc);
          break;
        }
        const concreteBelow = [...classes.values()].filter(
          (c) =>
            c.methods?.includes(e.method) &&
            !c.abstractMethods?.includes(e.method) &&
            isStrictSubclass(c.name, e.className),
        );
        if (concreteBelow.length === 0) {
          err(`virtualCall ${e.className}.${e.method}: no concrete override below the static class`, e.loc);
        }
        impl ??= concreteBelow
          .map((c) => functions.get(`%${c.name}.${e.method}`))
          .find((f) => f !== undefined);
        if (!impl) {
          err(`virtualCall ${e.className}.${e.method}: no implementation function exists`, e.loc);
          break;
        }
        if (impl.params.length !== e.args.length) {
          err(`virtualCall ${e.className}.${e.method}: ${e.args.length} args, method expects ${impl.params.length}`, e.loc);
        }
        e.args.slice(1).forEach((a, i) => {
          const p = impl.params[i + 1];
          if (p) expectType(a, p.type, `virtualCall ${e.className}.${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, callSiteReturnType(impl))) {
          err(`virtualCall ${e.className}.${e.method} result type mismatch`, e.loc);
        }
        break;
      }
  }
}
