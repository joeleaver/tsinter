/* The EventEmitter method surface on emitter-rooted receivers
 * (on/once/off/emit/listeners/setMaxListeners/...), and its
 * `super.<member>(...)` spelling: lowerEmitterMethodCall. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { jsFuncNameOf } from "../fn-names.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import { arrayOf, BOOL, DYN, F64, IrExpr, IrType, STRING, VOID } from "../../../ir/nodes.js";
import { streamForcedTuple, streamSidesOf } from "../stream/shared.js";
import { lowerDynamicEmitterCall } from "./dynamic.js";
import { checkLoweredSite, isDynamicEmitter } from "./dyn-family.js";
import { markTypedSlot } from "../exprs/object-literal-generic.js";
import { emitOverrideComparable, emitDispatchExpr } from "./emit-overrides.js";
import { noteListener } from "../thenables/dropped-arguments.js";
import { dynListenerFlavor, lowerDynListenerCall, lowerListenerArg } from "./listeners.js";
import {
  REGISTER_MEMBERS, META_EVENTS, emitterEvents, eventNameGuard, eventNameOf, guardedEmitterCall, strLit, boolLit, tupleOf,
} from "./shared.js";

/** `recv.<member>(...)` over an emitter-rooted receiver — the whole
 * EventEmitter method surface. Returns null only for members this spoke
 * does not own (the caller falls through to its own fences).
 *
 * `superRecv` is the `super.<member>(...)` spelling (lowerSuperMethodCall
 * routes here): the receiver is the current method's `this`, and emit
 * NEVER dispatches through an override at-or-below the lexical class —
 * JS's static super dispatch (the nearest override STRICTLY ABOVE the
 * lexical class still answers, exactly like a prototype-chain walk). */
export function lowerEmitterMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression, info: ClassInfo,
  superRecv?: { thisRef: IrExpr; cls: ClassInfo }): IrExpr | null {
  const member = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  const lowerReceiver = (): IrExpr => superRecv?.thisRef ?? L.lowerExpr(access.expression);
  // The class VALUE, not an instance (`EventEmitter.setMaxListeners(n)` —
  // the receiver's checker type carries construct signatures; mapType
  // answers the instance object for every EventEmitter-symbol type, so the
  // instance dispatch conflated the two and handed the instance libCalls a
  // receiver that lowers to the class value, the setMax ICE). The statics
  // are a DIFFERENT surface: setMaxListeners(n) writes the process-wide
  // defaultMaxListeners (validated at runtime — Node's ERR_OUT_OF_RANGE);
  // everything else fences by its static name.
  if (superRecv === undefined && L.checker.getConstructSignatures(L.typeOf(access.expression)).length > 0) {
    if (member === "setMaxListeners" && args.length === 1) {
      if (L.mapTypeOf(L.typeOf(args[0]!))?.kind !== "f64") {
        // Node's runtime ladder over the dyn value ("setMaxListeners" is
        // the message's slot for the static form).
        const raw = L.lowerExpr(args[0]!);
        if (raw.type.kind === "dyn" || raw.kind === "unitLit" || L.dynConvertible(raw.type)) {
          const n: IrExpr = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
          return {
            kind: "libCall",
            fn: "emitter.setDefaultMaxChk",
            args: [n, { kind: "strLit", value: "setMaxListeners", type: STRING, loc }],
            type: VOID,
            loc,
          };
        }
      }
      const n = L.lowerExprExpecting(args[0]!, F64);
      if (n.type.kind !== "f64") {
        L.noLowering(
          `EventEmitter.setMaxListeners with a '${L.fmt(n.type)}' argument`,
          args[0]!,
          "the lowered form takes a number (Node throws ERR_INVALID_ARG_TYPE at runtime for other values)",
        );
      }
      return { kind: "libCall", fn: "emitter.setDefaultMax", args: [n], type: VOID, loc };
    }
    if (member === "setMaxListeners") {
      // The per-target form with a target that is provably NOT an
      // emitter/EventTarget (the invalid-input probes): Node validates n
      // first, then throws ERR_INVALID_ARG_TYPE on the target. Claimed
      // when n is a pure read (identifier/literal — nothing to evaluate)
      // and the target crosses into the checked-dynamic tree for the Received tail.
      if (args.length === 2 && !args.some(ts.isSpreadElement)) {
        const nT = L.mapTypeOf(L.typeOf(args[0]!));
        const tT = L.mapTypeOf(L.typeOf(args[1]!));
        const nPure = ts.isIdentifier(args[0]!) || ts.isLiteralExpression(args[0]!);
        const targetNotEmitter =
          tT !== null && tT.kind !== "dyn" && tT.kind !== "jsval" &&
          !(tT.kind === "object");
        if (nT?.kind === "f64" && nPure && targetNotEmitter) {
          const raw = L.lowerExpr(args[1]!);
          // A null/undefined LITERAL target (raw.kind === "unitLit") is
          // deliberately EXCLUDED here, not merely unadmitted by
          // dynConvertible: Node's real per-target loop null-derefs
          // ("Cannot read properties of null/undefined (reading
          // 'setMaxListeners')") before ERR_INVALID_ARG_TYPE ever applies
          // to a nullish entry — live-measured, board #83 — so routing it
          // through argTypeThrow would render a WRONG error rather than
          // Node's real one. Falling through to noLowering below is the
          // safe, loud, pre-board-#26 behavior this ONE shape keeps; every
          // other admitted type (number/string/boolean/array/object/bytes/
          // function) is unaffected — none of those was ever a unitLit.
          if (raw.type.kind === "dyn" || (raw.kind !== "unitLit" && L.dynConvertible(raw.type))) {
            // A boxed closure takes its best-effort JS name from the source
            // node (assert/equal.ts's coerceInto convention, S020) — without
            // this, specificType()'s FUNC arm would report every target
            // anonymously regardless of how the caller named it.
            const fnName = raw.type.kind === "func" ? jsFuncNameOf(args[1]!) : null;
            const got: IrExpr =
              raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, ...(fnName !== null ? { fnName } : {}), type: DYN, loc };
            return {
              kind: "libCall",
              fn: "error.argTypeThrow",
              args: [
                { kind: "strLit", value: "eventTargets", type: STRING, loc },
                { kind: "strLit", value: "an instance of EventEmitter or EventTarget", type: STRING, loc },
                got,
              ],
              type: VOID,
              loc,
            };
          }
        }
      }
      L.noLowering(
        `EventEmitter.setMaxListeners with ${args.length} arguments`,
        call,
        "the lowered static form is EventEmitter.setMaxListeners(n) — per-target application (…, ...eventTargets) has no lowering; call target.setMaxListeners(n) instead",
      );
    }
    L.noLowering(
      `the static EventEmitter.${member} form`,
      call,
      "instance emitters lower this member; the class-value statics have no lowering yet",
    );
  }
  // The family rule placed this call where the lowering takes it, or the
  // next pass keeps the candidates static (receiver-family.ts).
  checkLoweredSite(L, call, member, info);
  if (isDynamicEmitter(L, info)) {
    const dynamic = lowerDynamicEmitterCall(L, call, member, info, lowerReceiver, loc);
    if (dynamic !== null) return dynamic;
  }
  const table = emitterEvents(L);

  if (REGISTER_MEMBERS.has(member) || member === "off" || member === "removeListener") {
    // Node's (type, listener) signature IGNORES extra arguments — admit
    // pure-read extras (literals/identifiers: nothing to evaluate) and
    // drop them; anything with effects keeps the fence.
    const extrasPure = args.slice(2).every((a) => ts.isIdentifier(a) || ts.isLiteralExpression(a));
    if (args.length < 2 || !extrasPure) {
      L.noLowering(`${member} with ${args.length} arguments`, call, "the supported form is (eventName, listener)");
    }
    const { name, proven } = eventNameOf(L, member, args[0]!);
    const registering = REGISTER_MEMBERS.has(member);
    // The runtime fires the meta events INTERNALLY (scr_ee_emit_meta —
    // Node calls this.emit, which would dispatch through an emit
    // override): with an override anywhere the receiver's instances could
    // be, a registered meta listener is the one observer of that
    // divergence, so the registration is the honest fence site.
    if (registering && META_EVENTS.has(name)) {
      const ov = emitOverrideComparable(L, info);
      if (ov) {
        L.noLowering(
          `'${member}' of '${name}' while '${ov.def.jsName || ov.def.name}' overrides emit`,
          call,
          "the runtime fires meta events internally, which cannot route through an emit override",
        );
      }
    }
    const receiver = lowerReceiver();
    const guard = eventNameGuard(L, args[0]!, name, proven);
    const guarded = (e: IrExpr): IrExpr => guardedEmitterCall(L, guard, e, call);
    const once = member === "once" || member === "prependOnceListener";
    const prepend = member === "prependListener" || member === "prependOnceListener";
    // Stream 'data' rides its own two-slot payload ABI (bytes + string —
    // encoded streams deliver strings; scr_stream_emit_data): listeners
    // on readable-sided receivers register through DATA thunks that
    // unwrap the declared side (typed) or box by tag (dyn).
    const sides = streamSidesOf(L, info);
    if (name === "data" && (sides === "r" || sides === "rw")) {
      const dynFlavor = dynListenerFlavor(L, args[1]!);
      if (dynFlavor !== null) {
        return guarded(lowerDynListenerCall(
          L, member, name, [DYN], receiver, args[1]!, dynFlavor, registering, once, prepend, loc, true,
        ));
      }
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func") {
        L.noLowering(`'${member}' with a non-function listener`, args[1]!);
      }
      const cbT = cb.type as IrType & { kind: "func" };
      if (cbT.params.length > 1) {
        L.noLowering(
          `a 'data' listener declaring ${cbT.params.length} parameters where the event carries one chunk`,
          args[1]!,
        );
      }
      const p = cbT.params[0];
      if (p !== undefined && !(p.kind === "bytes" && p.elem === "u8") && p.kind !== "string") {
        L.noLowering(
          `a 'data' listener whose chunk parameter is '${L.fmt(p)}'`,
          args[1]!,
          "chunks are Buffers — or strings once setEncoding/the encoding option applies",
        );
      }
      if (!registering) {
        return guarded({
          kind: "libCall",
          fn: "emitter.off",
          args: [receiver, strLit(name, loc), cb],
          type: receiver.type,
          loc,
        });
      }
      return guarded({
        kind: "libCall",
        fn: "emitter.onData",
        args: [receiver, strLit(name, loc), cb, boolLit(once, loc), boolLit(prepend, loc)],
        type: receiver.type,
        loc,
      });
    }
    // Stream-rooted receivers consult the per-base FORCED tuples first
    // (runtime-emitted 'end'/'pipe'/... payloads); the dyn-listener check
    // below then sees the forced tuple exactly like a table one.
    const tuple = streamForcedTuple(L, info, name) ?? tupleOf(L, table, name, call);
    const dynFlavor = dynListenerFlavor(L, args[1]!);
    if (dynFlavor !== null) {
      return guarded(lowerDynListenerCall(
        L, member, name, tuple, receiver, args[1]!, dynFlavor, registering, once, prepend, loc, false,
      ));
    }
    const cb = lowerListenerArg(L, member, name, args[1]!, tuple);
    return guarded({
      kind: "libCall",
      fn: registering ? "emitter.on" : "emitter.off",
      args: registering
        ? [receiver, strLit(name, loc), noteListener(cb, tuple), boolLit(once, loc), boolLit(prepend, loc)]
        : [receiver, strLit(name, loc), cb],
      type: receiver.type,
      loc,
    });
  }

  if (member === "emit") {
    if (args.length === 0) {
      L.noLowering("emit without an event name", call);
    }
    const { name, proven } = eventNameOf(L, member, args[0]!);
    const receiver = lowerReceiver();
    const guard = eventNameGuard(L, args[0]!, name, proven);
    const guarded = (e: IrExpr): IrExpr => guardedEmitterCall(L, guard, e, call);
    if (name === "error") {
      // The special event: exactly one %Error-rooted payload; no listener
      // means the runtime THROWS it (emitter.emitError, may-throw).
      if (args.length !== 2) {
        L.noLowering(
          `emit('error') with ${args.length - 1} payload arguments`,
          call,
          "the supported form is emit('error', err) with an Error-hierarchy payload (non-Error payloads would need Node's ERR_UNHANDLED_ERROR wrapping — no lowering yet)",
        );
      }
      const err = L.lowerExpr(args[1]!);
      const rootsAtError = (t: IrType): boolean => {
        if (t.kind !== "object") return false;
        for (let c: ClassInfo | null = L.classes.get(t.className) ?? null; c; c = c.base) {
          if (c.def.name === "%Error") return true;
        }
        return false;
      };
      if (!rootsAtError(err.type)) {
        L.noLowering(
          `emit('error') with a '${L.fmt(err.type)}' payload`,
          args[1]!,
          "the supported payload is an Error-hierarchy instance",
        );
      }
      return guarded(emitDispatchExpr(
        L, info, name, [{ kind: "object", className: "%Error" }],
        receiver, [L.upcastTo(err, "%Error")], superRecv?.cls, loc,
      ));
    }
    // Stream 'data' rides the two-slot payload ABI: a user emit fills
    // the chunk's slot (bytes or string), NULLs the other.
    const emitSides = streamSidesOf(L, info);
    if (name === "data" && (emitSides === "r" || emitSides === "rw")) {
      if (args.length !== 2) {
        L.noLowering(`emit('data') with ${args.length - 1} payload arguments`, call, "the event carries one chunk (a Buffer or string)");
      }
      const chunk = L.lowerExpr(args[1]!);
      if (!(chunk.type.kind === "bytes" && chunk.type.elem === "u8") && chunk.type.kind !== "string") {
        L.noLowering(`emit('data') with a '${L.fmt(chunk.type)}' chunk`, args[1]!, "chunks are Buffers or strings");
      }
      return guarded({
        kind: "libCall",
        fn: "emitter.emitData",
        args: [receiver, strLit(name, loc), chunk],
        type: BOOL,
        loc,
      });
    }
    const tuple = streamForcedTuple(L, info, name) ?? tupleOf(L, table, name, call);
    if (args.length - 1 !== tuple.length) {
      L.noLowering(
        `emit('${name}') with ${args.length - 1} arguments where the event's tuple has ${tuple.length}`,
        call,
        "every emit site of one event name must supply the same argument tuple (listeners may declare a prefix)",
      );
    }
    const payload = args.slice(1).map((a, i) => {
      const slot = tuple[i]!;
      if (slot.kind !== "jsval" && slot.kind !== "dyn") markTypedSlot(L, a);
      return L.lowerExprExpecting(a, slot);
    });
    return guarded(emitDispatchExpr(L, info, name, tuple, receiver, payload, superRecv?.cls, loc));
  }

  // The pure-introspection members take ANY string-typed name — no tuple
  // is involved, so the literal rule has nothing to protect (a meta
  // listener naturally passes its name parameter along).
  if (member === "removeAllListeners") {
    if (args.length > 1) {
      L.noLowering(`removeAllListeners with ${args.length} arguments`, call);
    }
    const all = args.length === 0;
    const receiver = lowerReceiver();
    const name = all ? strLit("", loc) : L.lowerExprExpecting(args[0]!, STRING);
    if (name.type.kind !== "string") {
      L.noLowering(`removeAllListeners with a '${L.fmt(name.type)}' event name`, args[0] ?? call);
    }
    return {
      kind: "libCall",
      fn: "emitter.removeAll",
      args: [receiver, name, boolLit(all, loc)],
      type: receiver.type,
      loc,
    };
  }

  if (member === "listenerCount") {
    if (args.length !== 1 && args.length !== 2) {
      L.noLowering(`listenerCount with ${args.length} arguments`, call);
    }
    const receiver = lowerReceiver();
    const name = L.lowerExprExpecting(args[0]!, STRING);
    if (name.type.kind !== "string") {
      L.noLowering(`listenerCount with a '${L.fmt(name.type)}' event name`, args[0]!);
    }
    if (args.length === 2) {
      // The fn filter matches by identity — the listener's own type is
      // its word; no tuple check is needed to count.
      const cb = L.lowerExpr(args[1]!);
      if (cb.type.kind !== "func") {
        L.noLowering(`listenerCount with a non-function filter`, args[1]!);
      }
      return { kind: "libCall", fn: "emitter.countFn", args: [receiver, name, cb], type: F64, loc };
    }
    return { kind: "libCall", fn: "emitter.count", args: [receiver, name], type: F64, loc };
  }

  if (member === "listeners" || member === "rawListeners") {
    // A fresh +1 closure array of the event's listeners in list order,
    // element-typed by the event's unified tuple: every registered
    // listener declared a typeEquals PREFIX of it, and calling one through
    // the full-tuple signature delivers exactly what emit would (extra
    // trailing arguments are ignored — JS's semantics, and the C calling
    // convention's). The event NAME must be a compile-time literal — the
    // element type depends on it. Both members answer the ORIGINALS: the
    // once wrapper is runtime-internal, so rawListeners' wrapper identity
    // is a documented divergence (SEMANTICS.md).
    if (args.length !== 1) {
      L.noLowering(`${member} with ${args.length} arguments`, call, "the supported form is (eventName)");
    }
    const { name, proven } = eventNameOf(L, member, args[0]!);
    const sig = table.get(name);
    if (sig?.dynListener) {
      // A dyn-adapted registration means the runtime bucket can hold
      // originals of MIXED signatures — no one honest element type.
      L.noLowering(
        `${member} of the event '${name}'`,
        call,
        "a listener of this event is checked-dynamic (unannotated parameters), so the listener array has no one static element type — listenerCount(name) counts",
      );
    }
    const tuple = tupleOf(L, table, name, call);
    const receiver = lowerReceiver();
    return guardedEmitterCall(L, eventNameGuard(L, args[0]!, name, proven), {
      kind: "libCall",
      fn: "emitter.listeners",
      args: [receiver, strLit(name, loc)],
      type: arrayOf({ kind: "func", params: tuple, ret: { kind: "void" } }),
      loc,
    }, call);
  }

  if (member === "eventNames") {
    if (args.length !== 0) L.noLowering(`eventNames with ${args.length} arguments`, call);
    const receiver = lowerReceiver();
    return { kind: "libCall", fn: "emitter.names", args: [receiver], type: arrayOf(STRING), loc };
  }

  if (member === "setMaxListeners") {
    if (args.length !== 1) L.noLowering(`setMaxListeners with ${args.length} arguments`, call);
    const receiver = lowerReceiver();
    if (L.mapTypeOf(L.typeOf(args[0]!))?.kind !== "f64") {
      // The invalid-input probes (string n, dyn helpers): Node's ladder
      // runs at runtime — ERR_INVALID_ARG_TYPE for non-numbers,
      // ERR_OUT_OF_RANGE below zero, and a well-typed dyn still applies.
      const raw = L.lowerExpr(args[0]!);
      if (raw.type.kind === "dyn" || raw.kind === "unitLit" || L.dynConvertible(raw.type)) {
        const n: IrExpr = raw.type.kind === "dyn" ? raw : { kind: "dynFrom", value: raw, type: DYN, loc };
        return { kind: "libCall", fn: "emitter.setMaxChk", args: [receiver, n], type: receiver.type, loc };
      }
    }
    const n = L.lowerExprExpecting(args[0]!, F64);
    return { kind: "libCall", fn: "emitter.setMax", args: [receiver, n], type: receiver.type, loc };
  }

  if (member === "getMaxListeners") {
    if (args.length !== 0) L.noLowering(`getMaxListeners with ${args.length} arguments`, call);
    const receiver = lowerReceiver();
    return { kind: "libCall", fn: "emitter.getMax", args: [receiver], type: F64, loc };
  }

  return null;
}
