/* Unit LE1's module table (tools/split/le1-lower-emitter.mjs): each module
 * of frontend/lowering/events/ (no extension) → its header comment and
 * the top-level declarations of lower-emitter.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. The original file's
 * header (the spoke's design) heads shared.ts, the spoke's shared tables;
 * its pointer to "the emit-overrides block at the bottom of this file"
 * names emit-overrides.ts instead. */
export const MODULES = {
  "shared": {
    header:
      "The node:events EventEmitter lowering (the spoke-module pattern, like\n" +
      " * server/): every EMITTER_API_MEMBERS method call on a receiver\n" +
      " * whose class roots at %EventEmitter lands here, from\n" +
      " * lowerObjectMethodCall.\n" +
      " *\n" +
      " * THE TYPING STANCE. Node types EventEmitter untyped — `emit(name,\n" +
      " * ...args: any[])`, listeners `(...args: any[]) => void` — which has no\n" +
      " * static lowering. The honest model here is per-event monomorphization:\n" +
      " * event names must be compile-time string literals (the net/http/process\n" +
      " * precedent), and each event name gets ONE argument tuple, unified across\n" +
      " * the whole program (a pre-pass scans every emit site's argument types\n" +
      " * and every registered listener's annotated parameter types). Emit sites\n" +
      " * must supply exactly the tuple; listeners may declare any PREFIX of it\n" +
      " * (Node calls listeners with all arguments; extra parameters would read\n" +
      " * undefined and have no honest type). The table is program-global, not\n" +
      " * per-class: every emitter class shares the %EventEmitter root and\n" +
      " * upcasts alias freely, so per-class tables would be unsound. The JS\n" +
      " * lane's unannotated listeners (checker `any` — dyn) do not fence: they\n" +
      " * register through the checked-dynamic boundary (lowerDynListenerCall —\n" +
      " * emit arguments box to dyn, JS-exact arity, the original kept as the\n" +
      " * registry entry's identity). What the static model cannot carry is\n" +
      " * fenced with its own words: non-literal names, symbol names,\n" +
      " * conflicting tuples, the meta-events' listener-function argument (meta\n" +
      " * listeners take at most the event name; dyn meta listeners fence — Node\n" +
      " * passes the listener function second, which has no dyn conversion), and\n" +
      " * listeners()/rawListeners() of an event with any dyn-flavored\n" +
      " * registration (the bucket has no one honest element type).\n" +
      " *\n" +
      " * Two special names: 'error' is forced to the one-%Error tuple (emit\n" +
      " * routes through emitter.emitError — no listener means the payload\n" +
      " * THROWS, Node's contract — and subclass payloads upcast to the root);\n" +
      " * 'newListener'/'removeListener' are forced to the one-string tuple (the\n" +
      " * runtime emits them internally with the affected event's name).\n" +
      " *\n" +
      " * One member is overridable: `emit`, in the forwarding shape — see the\n" +
      " * emit-overrides block in emit-overrides.ts (per-event\n" +
      " * monomorphization of the override body, dispatch on the dynamic class,\n" +
      " * super.emit as the prototype chain).\n" +
      " *\n" +
      " * This module: emitter-rootedness (emitterRooted), the program-wide\n" +
      " * event-signature table (emitterEvents, EventSig), the registration and\n" +
      " * meta-event name sets, event-name and tuple reading (eventNameOf,\n" +
      " * tupleOf) and the spoke's IR literal shorthand; the rest of the spoke\n" +
      " * is the other modules of this directory.",
    decls: ["emitterRooted", "REGISTER_MEMBERS", "META_EVENTS", "EventSig", "emitterEvents", "eventNameOf", "strLit", "boolLit", "tupleOf"],
  },
  "listeners": {
    header:
      "Listener arguments at registration/removal sites: how a listener is\n" +
      " * dyn-flavored (dynListenerFlavor), the checked-dynamic registration\n" +
      " * through an interned helper (lowerDynListenerCall), and the static\n" +
      " * listener argument checked against the event's tuple\n" +
      " * (lowerListenerArg).",
    decls: ["dynListenerFlavor", "lowerDynListenerCall", "lowerListenerArg"],
  },
  "methods": {
    header:
      "The EventEmitter method surface on emitter-rooted receivers\n" +
      " * (on/once/off/emit/listeners/setMaxListeners/...), and its\n" +
      " * `super.<member>(...)` spelling: lowerEmitterMethodCall.",
    decls: ["lowerEmitterMethodCall"],
  },
  "dynamic": {
    header:
      "Dynamic-mode emitters (computed event names): the family rule that\n" +
      " * puts an emitter class family in dynamic mode (emitterDynModes,\n" +
      " * isDynamicEmitter), and the dynamic-mode method surface over one\n" +
      " * general name-keyed table (lowerDynamicEmitterCall).",
    decls: [
      "EmitterDynModes", "emitterFamilyOf", "streamRootedInfo", "emitterDynModes", "isOverrideForwardName",
      "isDynamicEmitter", "emitterFence", "emitterToDyn", "emitterNameExpr", "lowerDynamicEmitterCall",
    ],
  },
  "emit-overrides": {
    header:
      "Emit overrides (`class Logged extends EventEmitter { emit(...) }`):\n" +
      " * the forwarding-shape check (emitOverrideShapeReason), the per-event\n" +
      " * specialization methods (ensureEmitSpec, lowerEmitOverrideSpec), the\n" +
      " * super-forward and super.emit (emitSpecSuperForward,\n" +
      " * lowerEmitterSuperCall), and emit-site dispatch (emitDispatchExpr).",
    decls: [
      "EmitOverrideRec", "EmitSpecCtx", "EmitSpecRequest", "emitOverrideShapeReason", "isEmitForwardSpread",
      "isWriteTarget", "emitOverrideAtOrAbove", "collectEmitOverridesBelow", "topmostEmitOverridesBelow",
      "emitOverrideComparable", "ensureEmitSpec", "lowerEmitOverrideSpec", "emitSpecSuperForward",
      "lowerEmitterSuperCall", "emitDispatchExpr",
    ],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, lowerEmitterMethodCall, is 383 lines). */
export const OVERSIZE_REASONS = {};
