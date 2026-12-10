/* Method calls on class instances (direct or virtual) and calls through a
 * record's function field. */
import { lowerClassReceiver } from "../lower-class-unions.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, IrExpr, IrType, JSVAL, STRING, isUnitType, keyedReadRecv } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { EMITTER_API_MEMBERS } from "../classes/builtin-bases.js";
import { findGenericMethodOn } from "../classes/hierarchy.js";
import { lowerClassGenericMethodCall, thisReturnNarrow } from "../classes/generics.js";
import { emitterRooted } from "../events/shared.js";
import { lowerEmitterMethodCall } from "../events/methods.js";
import { STREAM_API_MEMBERS, streamSidesOf } from "../stream/shared.js";
import { lowerStreamMethodCall } from "../stream/methods.js";
import { classViewOf, viewableClass } from "../class-views.js";
import { reconcileOverloadReturn } from "./call.js";
import { omittedArgFor } from "./params.js";

  export function lowerRecordFieldCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(call)) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "record") return null;
    const target = L.fieldTarget(access);
    let callee = target ? L.fieldGetExpr(target, locOf(access), access) : null;
    if (!callee) return null;
    // A HYBRID (function-with-properties) field is callable through its
    // reserved %call slot — `colors.blue("x")` where blue also carries
    // `.bold` (the chalk shape).
    if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
    if (callee.type.kind !== "func") L.badType(access, L.typeOf(access));
    const params = callee.type.params;
    const args = call.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
    return { kind: "callValue", callee, args, type: callee.type.ret, loc: locOf(call) };
  }

/** `obj.method(args)` — whole-program devirtualization decides the form:
   * a method some strict subclass of the receiver's STATIC class overrides
   * must dispatch on the dynamic class (`virtualCall`, through the vtable);
   * everything else — standalone classes, non-overridden methods, leaf
   * receivers — stays a direct `call` of the nearest declaration, exactly
   * as before inheritance existed. */
  export function lowerObjectMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    receiverIr: IrType | null = L.mapTypeOf(L.typeOf(access.expression)),): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    if (receiverIr?.kind !== "object") return null;
    const info = L.classes.get(receiverIr.className);
    if (!info) L.flushDeferredClass(receiverIr.className);
    const found = info ? L.findMethodOn(info, access.name.text) : null;
    // The stream surface: API-named calls on stream-rooted receivers
    // lower through the stream spoke (checked before the emitter surface
    // — the two member sets are disjoint, but streams root at the emitter
    // so both guards would pass an emitter-named call).
    if (info && !found && STREAM_API_MEMBERS.has(access.name.text) && streamSidesOf(L, info) !== null) {
      const stream = lowerStreamMethodCall(L, call, access, info);
      if (stream) return stream;
    }
    // The EventEmitter surface: API-named calls on emitter-rooted
    // receivers lower through the emitter spoke (subclass members with
    // these names are fenced at collection, so `found` never shadows).
    if (info && !found && EMITTER_API_MEMBERS.has(access.name.text) && emitterRooted(L, info)) {
      return lowerEmitterMethodCall(L, call, access, info);
    }
    // GENERIC methods (own type parameters) never enter the methods table:
    // they monomorphize per call site and dispatch statically
    // (lowerClassGenericMethodCall has the exactness rules).
    if (info && !found) {
      const gfound = findGenericMethodOn(L, info, access.name.text);
      if (gfound) return lowerClassGenericMethodCall(L, call, access, info, gfound);
    }
    // A FUNC- or DYN-typed FIELD in call position: `this.cb()` — the
    // ctor-assigned callback field (countdown.js's shape). The call is an
    // ordinary call through the field's VALUE — read the field, then
    // callValue (func fields) or the dynCall boundary (checked-dynamic
    // fields: implicit-any ctor params, validated at the call like every
    // dyn callee). Every other field type falls through to the fences.
    if (info && !found) {
      const fieldType = info.fields.get(access.name.text);
      // A DYNAMIC field in call position on the one-world lanes (`this._handler(args)`
      // over a null-initialized JS field later holding a closure): JS's method
      // call — the field's value called with `this` = the instance, through
      // the instance's shared view (class-views.ts).
      if (fieldType && (fieldType.kind === "jsval" || (fieldType.kind === "dyn" && isJsSourceFile(call.getSourceFile()))) &&
          L.sharedDynamic && !call.arguments.some((a) => ts.isSpreadElement(a)) && viewableClass(L, receiverIr) !== null) {
        const recv = classViewOf(L, L.lowerExpr(access.expression), locOf(access.expression));
        const args = call.arguments.map((a) => L.jsvalLiftExpr(L.lowerExpr(a), locOf(a)));
        const out: IrExpr = { kind: "jsOp", op: "callMethod", name: access.name.text, args: [recv, ...args], type: JSVAL, loc: locOf(call) };
        return fieldType.kind === "dyn" ? { kind: "dynFromJsval", value: out, type: DYN, loc: out.loc } : out;
      }
      // A field holding a function OR null/undefined (the lazily-set JS
      // callback field, `this._handler = null` then a closure): Node's
      // `<expr> is not a function` TypeError on the unit arms, the call
      // through the function otherwise.
      if (fieldType?.kind === "union" && L.undefSlots && !call.arguments.some((a) => ts.isSpreadElement(a))) {
        const arms = L.unions.get(fieldType.unionId)?.arms ?? [];
        const fnArms = arms.flatMap((a, i) => (a.kind === "func" ? [{ a, i }] : []));
        if (fnArms.length === 1 && arms.every((a) => a.kind === "func" || isUnitType(a))) {
          const target = L.fieldTarget(access);
          const read = target ? L.fieldGetExpr(target, locOf(access), access) : null;
          if (read !== null && read.type.kind === "union") {
            const { a: fnT, i: tag } = fnArms[0]!;
            if (fnT.kind !== "func") throw new Error("unreachable");
            const loc = locOf(call);
            const text = access.getText();
            const key = `cbfield:${fieldType.unionId}:${text}`;
            let helper = L.retagHelpers.get(key);
            if (!helper) {
              helper = `%union.cbfield.${L.retagHelpers.size}`;
              L.retagHelpers.set(key, helper);
              const u: IrExpr = { kind: "varRef", localId: "u.0", type: fieldType, loc };
              const notFn: IrExpr = {
                kind: "libCall", fn: "error.new",
                args: [{ kind: "strLit", value: `${text} is not a function`, type: STRING, loc }],
                type: { kind: "object", className: "%TypeError" }, loc,
              };
              L.liftedFns.push({
                name: helper,
                params: [{ localId: "u.0", name: "u", type: fieldType }],
                returnType: fnT,
                locals: [{ id: "u.0", name: "u", type: fieldType, mutable: false }],
                body: [
                  { kind: "if", cond: { kind: "unionIsTag", unionId: fieldType.unionId, tag, negated: true, value: u, type: BOOL, loc }, then: [{ kind: "throw", value: notFn, loc }], else_: null, loc },
                  { kind: "return", value: { kind: "unionNarrow", unionId: fieldType.unionId, tag, value: u, type: fnT, loc }, loc },
                ],
                loc,
              });
            }
            const callee: IrExpr = { kind: "call", callee: helper, args: [read], type: fnT, loc };
            const args = call.arguments.map((a, i) => L.lowerExprExpecting(a, fnT.params[i]));
            for (let i = args.length; i < fnT.params.length; i++) {
              const absent = omittedArgFor(L, fnT.params[i]!, loc);
              if (!absent) L.unsupported("SC1090", call, "calls omitting a non-optional parameter of the callee's type");
              args.push(absent);
            }
            return { kind: "callValue", callee, args, type: fnT.ret, loc };
          }
        }
      }
      if (fieldType && (fieldType.kind === "func" || fieldType.kind === "dyn")) {
        const target = L.fieldTarget(access);
        const callee = target ? L.fieldGetExpr(target, locOf(access), access) : null;
        if (callee?.type.kind === "func") {
          const params = callee.type.params;
          const args = call.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
          for (let i = args.length; i < params.length; i++) {
            const absent = omittedArgFor(L, params[i]!, locOf(call));
            if (!absent) {
              L.unsupported("SC1090", call, "calls omitting a non-optional parameter of the callee's type");
            }
            args.push(absent);
          }
          return { kind: "callValue", callee, args, type: callee.type.ret, loc: locOf(call) };
        }
        if (callee?.type.kind === "dyn") {
          if (call.arguments.some((a) => ts.isSpreadElement(a))) {
            L.unsupported("SC1090", call, "spread arguments in calls through 'unknown' values");
          }
          const args = call.arguments.map((a) => L.lowerExprExpecting(a, DYN));
          return { kind: "dynCall", callee, calleeName: access.getText(), args, ...(L.sharedDynamic && isJsSourceFile(call.getSourceFile()) && keyedReadRecv(callee) !== null ? { recvThis: true as const } : {}), type: DYN, loc: locOf(call) };
        }
      }
      return null;
    }
    if (!info || !found) return null;
    const method = access.name.text;
    if (found.declarer.builtinError) {
      // The one builtin method: Error.prototype.toString, a runtime
      // implementation called directly (overriding it is fenced, so no
      // dispatch can ever be needed). Receiver BORROWED by the libCall.
      const receiver = lowerClassReceiver(L, access.expression, receiverIr);
      return {
        kind: "libCall",
        fn: "error.toString",
        args: [L.upcastTo(receiver, found.declarer.def.name)],
        type: STRING,
        loc: locOf(call),
      };
    }
    // An ABSTRACT nearest declaration with no concrete override below the
    // static class: no implementation exists for a direct call to target.
    // Unreachable in a program that constructs anything of this type (tsc
    // makes instantiable subclasses implement, and their declarations flip
    // overrideBelow) — reaching here means the receiver can only be a
    // non-value (`null!`); the fence is the honest answer.
    if (found.sig.abstract === true && !L.overrideBelow(info, method)) {
      L.unsupported(
        "SC1090",
        call,
        `calls of the abstract method '${method}' with no concrete implementation below the receiver's static class`,
      );
    }
    if (L.overrideBelow(info, method)) L.noteVirtualEdge(info, method);
    else L.noteEdge(`%${found.declarer.def.name}.${method}`);
    const receiver = lowerClassReceiver(L, access.expression, receiverIr);
    const args = L.completeArgs(call.arguments, found.sig.params, locOf(call), call);
    if (L.overrideBelow(info, method)) {
      return reconcileOverloadReturn(L, call, {
        kind: "virtualCall",
        className: info.def.name,
        method,
        args: [L.upcastTo(receiver, info.def.name), ...args],
        type: found.sig.ret,
        loc: locOf(call),
      });
    }
    return thisReturnNarrow(L, found.declarer, method, receiver, reconcileOverloadReturn(L, call, {
      kind: "call",
      callee: `%${found.declarer.def.name}.${method}`,
      args: [L.upcastTo(receiver, found.declarer.def.name), ...args],
      type: found.sig.ret,
      loc: locOf(call),
    }));
  }
