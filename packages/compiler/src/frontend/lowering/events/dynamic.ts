/* Dynamic-mode emitters (computed event names): the method surface over
 * one general name-keyed table (lowerDynamicEmitterCall). Which families
 * take this mode is the family rule's (dyn-family.ts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  typeKey,
  UNDEFINED_T,
  VOID,
} from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { judgedDynamicSite, noteStaticRetry } from "./dyn-family.js";
import { dynamicShapeRefusal, nameIndependentMember, raiseShapeRefusal, rootEmitter } from "./dyn-refusals.js";
import { REGISTER_MEMBERS, strLit, boolLit } from "./shared.js";

/** A run-time fence statement (SC1090). */
function emitterFence(message: string, loc: SrcLoc): IrStmt {
  return { kind: "runtimeFence", code: "SC1090", message: `${message} [SC1090 at an emitter with dynamic event names]`, loc };
}

/** A value crossing into the emitter's dynamic world (a listener, an
 * emitted argument, the listener's `this`). */
function emitterToDyn(L: Lowerer, node: ts.Node, e: IrExpr): IrExpr | null {
  if (e.type.kind === "dyn") return e;
  if (e.type.kind === "jsval") return { kind: "dynFromJsval", value: e, type: DYN, loc: e.loc };
  const c = L.coerceInto(node, e, DYN);
  return c.type.kind === "dyn" ? c : null;
}

/** The event name as a string: a string-typed expression as is; a
 * dynamic one through a helper that stops by name on a non-string (a
 * symbol name, a number — Node keys those too; not built). */
function emitterNameExpr(L: Lowerer, member: string, arg: ts.Expression): IrExpr {
  const e = L.lowerExpr(arg);
  if (e.type.kind === "string") return e;
  const loc = locOf(arg);
  if (e.type.kind === "dyn" || e.type.kind === "jsval") {
    const d: IrExpr = e.type.kind === "dyn" ? e : { kind: "dynFromJsval", value: e, type: DYN, loc };
    const key = "emitter.nameOf";
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%emitter.nameOf.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      const v: IrExpr = { kind: "varRef", localId: "v.0", type: DYN, loc };
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "v.0", name: "v", type: DYN }],
        returnType: STRING,
        locals: [{ id: "v.0", name: "v", type: DYN, mutable: false }],
        body: [
          {
            kind: "if",
            cond: { kind: "dynTest", test: "string", negated: true, value: v, type: BOOL, loc },
            then: [emitterFence("an EventEmitter event name that is not a string (symbol and number names are not built)", loc)],
            else_: null,
            loc,
          },
          { kind: "return", value: { kind: "dynCheck", value: v, type: STRING, loc }, loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [d], type: STRING, loc };
  }
  L.noLowering(
    `${member} with a '${L.fmt(e.type)}' event name`,
    arg,
    "event names here are strings (symbol names have no lowering)",
  );
}

/** One member over a dynamic-mode receiver, or null for the members whose
 * lowering does not depend on the mode (eventNames, get/setMaxListeners). */
export function lowerDynamicEmitterCall(
  L: Lowerer,
  call: ts.CallExpression,
  member: string,
  info: ClassInfo,
  lowerReceiver: () => IrExpr,
  loc: SrcLoc,
): IrExpr | null {
  if (nameIndependentMember(member)) return null;
  // The site's shape: the family rule judged it before lowering
  // (dyn-family.ts), so a family dynamic only through unproven names
  // never reaches these refusals — unless the rule could not judge this
  // site (its receiver's type was not known before lowering).
  const shape = dynamicShapeRefusal(L, call, member, info);
  if (shape !== null) {
    if (!judgedDynamicSite(L, call, info)) noteStaticRetry(L, info);
    raiseShapeRefusal(L, shape);
  }
  try {
    return lowerDynamicSite(L, call, member, info, lowerReceiver, loc);
  } catch (e) {
    // A refusal while lowering the site's values: the receiver, the name,
    // the listener (its body included: dynamic mode lowers it without the
    // static path's listener type, so its refusals can be this mode's
    // own) and the emitted arguments, or a value whose lowered type does
    // not cross as a dynamic value. Only the lowering knows these; the
    // next pass keeps a family dynamic only through unproven names static
    // (dyn-family.ts noteStaticRetry).
    if (e instanceof PoisonError) noteStaticRetry(L, info);
    throw e;
  }
}

/** The site's values, after its shape passed (dynamicShapeRefusal). */
function lowerDynamicSite(
  L: Lowerer,
  call: ts.CallExpression,
  member: string,
  info: ClassInfo,
  lowerReceiver: () => IrExpr,
  loc: SrcLoc,
): IrExpr | null {
  const args = call.arguments;
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  if (REGISTER_MEMBERS.has(member) || member === "off" || member === "removeListener") {
    const registering = REGISTER_MEMBERS.has(member);
    const selfless = rootEmitter(L, info);
    const receiver = lowerReceiver();
    const name = emitterNameExpr(L, member, args[0]!);
    const cbRaw = L.lowerExpr(args[1]!);
    const cb = emitterToDyn(L, args[1]!, cbRaw);
    if (cb === null) {
      L.noLowering(
        `'${member}' with a listener of type '${L.fmt(cbRaw.type)}'`,
        args[1]!,
        "a listener of an emitter with dynamic event names crosses as a dynamic value; this type does not",
      );
    }
    const recvT = receiver.type;
    const key = `${registering ? "emitter.onGen" : "emitter.offGen"}:${typeKey(recvT)}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%emitter.${registering ? "onGen" : "offGen"}.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      const params: IrParam[] = [
        { localId: "r.0", name: "r", type: recvT },
        { localId: "n.0", name: "n", type: STRING },
        { localId: "cb.0", name: "cb", type: DYN },
        ...(registering
          ? [
              { localId: "o.0", name: "o", type: BOOL },
              { localId: "p.0", name: "p", type: BOOL },
            ]
          : []),
      ];
      const locals: IrLocal[] = params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false }));
      const body: IrStmt[] = [
        { kind: "exprStmt", expr: { kind: "libCall", fn: "emitter.checkListener", args: [ref("cb.0", DYN)], type: VOID, loc }, loc },
      ];
      if (registering) {
        // `this` inside the listener: the emitter as a dynamic value (a
        // class view), or undefined where the class has none (a plain
        // EventEmitter: its sites register only listeners that never
        // read it, dynamicShapeRefusal).
        const self = (selfless ? null : emitterToDyn(L, call, ref("r.0", recvT))) ??
          { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc };
        body.push({
          kind: "return",
          value: {
            kind: "libCall",
            fn: "emitter.onGen",
            args: [ref("r.0", recvT), ref("n.0", STRING), ref("cb.0", DYN), self, ref("o.0", BOOL), ref("p.0", BOOL)],
            type: recvT,
            loc,
          },
          loc,
        });
      } else {
        body.push({
          kind: "return",
          value: { kind: "libCall", fn: "emitter.offGen", args: [ref("r.0", recvT), ref("n.0", STRING), ref("cb.0", DYN)], type: recvT, loc },
          loc,
        });
      }
      L.liftedFns.push({ name: helper, params, returnType: recvT, locals, body, loc });
    }
    const once = member === "once" || member === "prependOnceListener";
    const prepend = member === "prependListener" || member === "prependOnceListener";
    return {
      kind: "call",
      callee: helper,
      args: registering ? [receiver, name, cb, boolLit(once, loc), boolLit(prepend, loc)] : [receiver, name, cb],
      type: recvT,
      loc,
    };
  }

  if (member === "emit") {
    const receiver = lowerReceiver();
    const name = emitterNameExpr(L, member, args[0]!);
    const payload = args.slice(1).map((a) => {
      const raw = L.lowerExpr(a);
      const d = emitterToDyn(L, a, raw);
      if (d === null) {
        L.noLowering(
          `emit with a '${L.fmt(raw.type)}' argument`,
          a,
          "the arguments of an emitter with dynamic event names cross as dynamic values; this type does not",
        );
      }
      return d;
    });
    const recvT = receiver.type;
    const plain = name.kind === "strLit" && name.value !== "error";
    if (plain) {
      return { kind: "libCall", fn: "emitter.emitGen", args: [receiver, name, ...payload], type: BOOL, loc };
    }
    const key = `emitter.emitGen:${typeKey(recvT)}:${payload.length}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%emitter.emitGen.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      const params: IrParam[] = [
        { localId: "r.0", name: "r", type: recvT },
        { localId: "n.0", name: "n", type: STRING },
        ...payload.map((_, i) => ({ localId: `a${i}.0`, name: `a${i}`, type: DYN })),
      ];
      const locals: IrLocal[] = params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false }));
      const er = (): IrExpr => payload.length > 0
        ? ref("a0.0", DYN)
        : { kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc };
      // Node's emit('error') with no 'error' listener: an Error argument
      // throws as itself; anything else throws ERR_UNHANDLED_ERROR,
      // "Unhandled error. (<inspect(er)>)" — without Node's `context`
      // property (SEMANTICS.md S148).
      const message: IrExpr = {
        kind: "strConcat",
        left: {
          kind: "strConcat",
          left: strLit("Unhandled error. (", loc),
          right: { kind: "libCall", fn: "insp.dyn", args: [er(), { kind: "numLit", value: 0, type: F64, loc }, { kind: "numLit", value: 2, type: F64, loc }], type: STRING, loc },
          type: STRING,
          loc,
        },
        right: strLit(")", loc),
        type: STRING,
        loc,
      };
      const unhandled: IrStmt = {
        kind: "if",
        cond: { kind: "dynTest", test: "error", value: er(), type: BOOL, loc },
        then: [{ kind: "throw", value: er(), throws: "error", loc }],
        else_: [{
          kind: "exprStmt",
          expr: {
            kind: "libCall",
            fn: "error.nodeThrow",
            args: [{ kind: "numLit", value: 0, type: F64, loc }, strLit("ERR_UNHANDLED_ERROR", loc), message],
            type: VOID,
            loc,
          },
          loc,
        }],
        loc,
      };
      const body: IrStmt[] = [
        {
          kind: "if",
          cond: { kind: "strEq", negated: false, left: ref("n.0", STRING), right: strLit("error", loc), type: BOOL, loc },
          then: [{
            kind: "if",
            cond: {
              kind: "bin",
              op: "===",
              left: { kind: "libCall", fn: "emitter.countGen", args: [ref("r.0", recvT), strLit("error", loc)], type: F64, loc },
              right: { kind: "numLit", value: 0, type: F64, loc },
              type: BOOL,
              loc,
            },
            then: [unhandled],
            else_: null,
            loc,
          }],
          else_: null,
          loc,
        },
        {
          kind: "return",
          value: {
            kind: "libCall",
            fn: "emitter.emitGen",
            args: [ref("r.0", recvT), ref("n.0", STRING), ...payload.map((_, i) => ref(`a${i}.0`, DYN))],
            type: BOOL,
            loc,
          },
          loc,
        },
      ];
      L.liftedFns.push({ name: helper, params, returnType: BOOL, locals, body, loc });
    }
    return { kind: "call", callee: helper, args: [receiver, name, ...payload], type: BOOL, loc };
  }

  if (member === "removeAllListeners") {
    const receiver = lowerReceiver();
    const all = args.length === 0;
    const name = all ? strLit("", loc) : emitterNameExpr(L, member, args[0]!);
    return { kind: "libCall", fn: "emitter.removeAllGen", args: [receiver, name, boolLit(all, loc)], type: receiver.type, loc };
  }

  if (member === "listenerCount") {
    const receiver = lowerReceiver();
    const name = emitterNameExpr(L, member, args[0]!);
    if (args.length === 2) {
      const raw = L.lowerExpr(args[1]!);
      const cb = emitterToDyn(L, args[1]!, raw);
      if (cb === null) L.noLowering(`listenerCount with a '${L.fmt(raw.type)}' filter`, args[1]!);
      return { kind: "libCall", fn: "emitter.countFnGen", args: [receiver, name, cb], type: F64, loc };
    }
    return { kind: "libCall", fn: "emitter.countGen", args: [receiver, name], type: F64, loc };
  }
  return null;
}
