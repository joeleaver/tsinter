/* The node:events EventEmitter lowering (the spoke-module pattern, like
 * server/): every EMITTER_API_MEMBERS method call on a receiver
 * whose class roots at %EventEmitter lands here, from
 * lowerObjectMethodCall.
 *
 * THE TYPING STANCE. Node types EventEmitter untyped — `emit(name,
 * ...args: any[])`, listeners `(...args: any[]) => void` — which has no
 * static lowering. The honest model here is per-event monomorphization:
 * event names must be compile-time string literals (the net/http/process
 * precedent), and each event name gets ONE argument tuple, unified across
 * the whole program (a pre-pass scans every emit site's argument types
 * and every registered listener's annotated parameter types). Emit sites
 * must supply exactly the tuple; listeners may declare any PREFIX of it
 * (Node calls listeners with all arguments; extra parameters would read
 * undefined and have no honest type). The table is program-global, not
 * per-class: every emitter class shares the %EventEmitter root and
 * upcasts alias freely, so per-class tables would be unsound. The JS
 * lane's unannotated listeners (checker `any` — dyn) do not fence: they
 * register through the checked-dynamic boundary (lowerDynListenerCall —
 * emit arguments box to dyn, JS-exact arity, the original kept as the
 * registry entry's identity). What the static model cannot carry is
 * fenced with its own words: non-literal names, symbol names,
 * conflicting tuples, the meta-events' listener-function argument (meta
 * listeners take at most the event name; dyn meta listeners fence — Node
 * passes the listener function second, which has no dyn conversion), and
 * listeners()/rawListeners() of an event with any dyn-flavored
 * registration (the bucket has no one honest element type).
 *
 * Two special names: 'error' is forced to the one-%Error tuple (emit
 * routes through emitter.emitError — no listener means the payload
 * THROWS, Node's contract — and subclass payloads upcast to the root);
 * 'newListener'/'removeListener' are forced to the one-string tuple (the
 * runtime emits them internally with the affected event's name).
 *
 * One member is overridable: `emit`, in the forwarding shape — see the
 * emit-overrides block in emit-overrides.ts (per-event
 * monomorphization of the override body, dispatch on the dynamic class,
 * super.emit as the prototype chain).
 *
 * This module: emitter-rootedness (emitterRooted), the program-wide
 * event-signature table (emitterEvents, EventSig), the registration and
 * meta-event name sets, event-name and tuple reading (eventNameOf,
 * tupleOf) and the spoke's IR literal shorthand; the rest of the spoke
 * is the other modules of this directory. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType } from "../binding-types.js";
import type { ClassInfo } from "../classes/class-info.js";
import { BOOL, IrExpr, IrStmt, IrType, STRING, SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { argGuard, literalArgOf, type ArgGuard } from "../exprs/literal-arg.js";
import { droppableStatic } from "../exprs/operands.js";
import { readableLater } from "../exprs/operand-hold.js";
import { streamForcedTuple } from "../stream/shared.js";
import { isDynamicEmitter } from "./dyn-family.js";

/** True when the class descends from (or is) the runtime emitter. */
export function emitterRooted(L: Lowerer, info: ClassInfo | undefined | null): boolean {
  for (let c: ClassInfo | null = info ?? null; c; c = c.base) {
    if (c.builtinEmitter) return true;
  }
  return false;
}

export const REGISTER_MEMBERS: ReadonlySet<string> = new Set([
  "on", "addListener", "once", "prependListener", "prependOnceListener",
]);

export const META_EVENTS: ReadonlySet<string> = new Set(["newListener", "removeListener"]);

interface EventSig {
  /** The unified argument tuple, positions in emit order. */
  tuple: IrType[];
  /** True once ANY emit site pinned the arity/types (listeners may then
   * only prefix it; without one, the longest listener defines the tuple). */
  fromEmit: boolean;
  /** A human-readable conflict, reported at every touching site. */
  conflict: string | null;
  /** True when ANY registration site's listener is dyn-flavored (a
   * checked-dynamic value, or a function whose parameters include dyn —
   * the JS lane's unannotated listeners). Such listeners register through
   * a dyn-converting adapter; they impose no tuple constraint (a dyn
   * parameter takes anything, including undefined beyond the tuple), and
   * the event's runtime bucket may hold originals of MIXED signatures —
   * so listeners()/rawListeners() have no one honest element type. */
  dynListener: boolean;
}

/** The program-wide event-signature table, built lazily on the first
 * emitter lowering (class shapes are collected before any body lowers, so
 * receiver classes resolve). The scan is DIAGNOSTIC-FREE: unmappable
 * types and non-literal names are simply not candidates — the touching
 * sites speak for themselves when they lower. */
export function emitterEvents(L: Lowerer): Map<string, EventSig> {
  const holder = L as unknown as { emitterEventTable?: Map<string, EventSig> };
  if (holder.emitterEventTable) return holder.emitterEventTable;
  const table = new Map<string, EventSig>();
  const sigOf = (name: string): EventSig => {
    let sig = table.get(name);
    if (!sig) table.set(name, (sig = { tuple: [], fromEmit: false, conflict: null, dynListener: false }));
    return sig;
  };
  // The two forced tuples (see the header comment).
  table.set("error", { tuple: [{ kind: "object", className: "%Error" }], fromEmit: true, conflict: null, dynListener: false });
  table.set("newListener", { tuple: [STRING], fromEmit: true, conflict: null, dynListener: false });
  table.set("removeListener", { tuple: [STRING], fromEmit: true, conflict: null, dynListener: false });

  const fmt = (t: IrType): string => L.fmt(t);
  const mergeEmit = (name: string, args: (IrType | null)[]): void => {
    if (args.some((a) => a === null)) return; // its own site will diagnose
    const tuple = args as IrType[];
    const sig = sigOf(name);
    if (sig.conflict) return;
    if (!sig.fromEmit) {
      // Listener prefixes seen so far must fit under this tuple.
      if (sig.tuple.length > tuple.length) {
        sig.conflict = `a listener declares ${sig.tuple.length} parameters but an emit supplies ${tuple.length} arguments`;
        return;
      }
      for (let i = 0; i < sig.tuple.length; i++) {
        if (!typeEquals(sig.tuple[i]!, tuple[i]!)) {
          sig.conflict = `position ${i} is '${fmt(sig.tuple[i]!)}' at one site and '${fmt(tuple[i]!)}' at another`;
          return;
        }
      }
      sig.tuple = tuple;
      sig.fromEmit = true;
      return;
    }
    if (sig.tuple.length !== tuple.length) {
      sig.conflict = `emit sites supply ${sig.tuple.length} and ${tuple.length} arguments`;
      return;
    }
    for (let i = 0; i < tuple.length; i++) {
      if (!typeEquals(sig.tuple[i]!, tuple[i]!)) {
        sig.conflict = `position ${i} is '${fmt(sig.tuple[i]!)}' at one site and '${fmt(tuple[i]!)}' at another`;
        return;
      }
    }
  };
  const mergeListener = (name: string, params: (IrType | null)[]): void => {
    if (params.some((p) => p === null)) return;
    const prefix = params as IrType[];
    const sig = sigOf(name);
    if (sig.conflict) return;
    if (sig.fromEmit) {
      if (prefix.length > sig.tuple.length) {
        sig.conflict = `a listener declares ${prefix.length} parameters but emits supply ${sig.tuple.length} arguments`;
        return;
      }
    } else if (prefix.length > sig.tuple.length) {
      // The longest listener extends the provisional tuple.
      for (let i = 0; i < sig.tuple.length; i++) {
        if (!typeEquals(sig.tuple[i]!, prefix[i]!)) {
          sig.conflict = `position ${i} is '${fmt(sig.tuple[i]!)}' at one site and '${fmt(prefix[i]!)}' at another`;
          return;
        }
      }
      sig.tuple = prefix;
      return;
    }
    for (let i = 0; i < prefix.length; i++) {
      if (!typeEquals(sig.tuple[i]!, prefix[i]!)) {
        sig.conflict = `position ${i} is '${fmt(sig.tuple[i]!)}' at one site and '${fmt(prefix[i]!)}' at another`;
        return;
      }
    }
  };

  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    const walk = (node: ts.Node): void => {
      ts.forEachChild(node, walk);
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
      const member = node.expression.name.text;
      const isEmit = member === "emit";
      if (!isEmit && !REGISTER_MEMBERS.has(member)) return;
      const arg0 = node.arguments[0];
      if (!arg0) return;
      let recvT: IrType | null = null;
      let nameT: ts.Type | null = null;
      try {
        recvT = L.mapTypeOf(L.typeOf(node.expression.expression));
        nameT = L.typeOf(arg0);
      } catch {
        return; // checker trouble is the lowering's business, not the scan's
      }
      if (recvT?.kind !== "object" || !emitterRooted(L, L.classes.get(recvT.className))) return;
      // A dynamic-mode family keeps no tuples (its sites box every
      // argument) — its names never constrain a static family's.
      if (isDynamicEmitter(L, L.classes.get(recvT.className))) return;
      if (!nameT.isStringLiteralType()) return;
      const name = nameT.value;
      if (META_EVENTS.has(name) || name === "error") return; // forced tuples
      // Stream receivers' runtime-emitted events carry PER-BASE forced
      // tuples (stream/shared.ts) — their sites never join the program-
      // global table, so a stream's 'data' cannot collide with a user
      // event named 'data' on a plain emitter.
      if (streamForcedTuple(L, L.classes.get(recvT.className), name) !== null) return;
      try {
        if (isEmit) {
          mergeEmit(name, node.arguments.slice(1).map((a) => L.mapTypeOf(L.typeOf(a))));
        } else if (node.arguments[1]) {
          const cbCt = L.typeOf(node.arguments[1]);
          const cbT = L.mapTypeOf(cbCt) ?? dynFallbackType(L, node.arguments[1], cbCt);
          // Dyn-flavored listeners (a checked-dynamic value, or a func
          // with dyn parameters — the JS lane) register through the
          // adapter and constrain nothing: a dyn parameter accepts any
          // tuple position, and positions past the tuple read the boxed
          // undefined (exactly JS's extra-parameter semantics).
          // (One world, U1a: an `any`/`unknown` parameter is the island
          // value — the same \$dyn — and registers the same way.)
          if (cbT?.kind === "dyn" || (cbT?.kind === "func" && cbT.params.some((p) => p.kind === "dyn" || (L.sharedDynamic && p.kind === "jsval")))) {
            sigOf(name).dynListener = true;
          } else if (cbT?.kind === "func") {
            mergeListener(name, cbT.params);
          }
        }
      } catch {
        /* not a candidate */
      }
    };
    walk(sf);
  }
  holder.emitterEventTable = table;
  return table;
}

/** The compile-time event name of the first argument (its string-literal
 * TYPE: const bindings and literal unions of one member count), or a
 * pointed fence. `proven` is false where the program text does not prove
 * the argument holds that name (S162 item 8): only the families the
 * family rule keeps static reach here so (stream-rooted ones, and those
 * dynamic mode cannot lower, dyn-family.ts), and their sites stop by name
 * unless it does (eventNameGuard). */
export function eventNameOf(L: Lowerer, member: string, arg: ts.Expression): { name: string; proven: boolean } {
  const lit = literalArgOf(L, arg);
  if (typeof lit.value === "string") return { name: lit.value, proven: lit.proven };
  L.noLowering(
    `${member} with a non-literal event name`,
    arg,
    "event names must be compile-time string literals (each event's argument tuple is unified statically; symbol names have no lowering)",
  );
}

/** The guard of an unproven event name (eventNameOf), lowered where it
 * sits: after the receiver. Null where the name is proven. */
export const eventNameGuard = (L: Lowerer, arg: ts.Expression, name: string, proven: boolean): ArgGuard | null =>
  proven ? null : argGuard(L, arg, [name], "an EventEmitter event name");

/** `call`, an emitter site's call (the receiver its first argument), with
 * an unproven name's guard: the receiver, the name, then every later
 * argument evaluated once in source order, then the check, then the call
 * on what they evaluated. `call` itself where there is no guard. */
export function guardedEmitterCall(L: Lowerer, guard: ArgGuard | null, call: IrExpr, at: ts.Node): IrExpr {
  if (guard === null) return call;
  const { stmts, call: rebound } = rebindArgs(L, call, 1, guard.bind, at);
  stmts.push(...guard.check);
  return { kind: "seqExpr", stmts, result: rebound, type: call.type, loc: call.loc };
}

/** `call`'s arguments evaluated once each, in order, into hidden locals,
 * with `bind` (an event name's evaluation) after the first `leading` of
 * them (the receiver, where the call has one): the statements, and the
 * call on what they evaluated. One that nothing can change before the call
 * needs no local (readableLater). */
export function rebindArgs(L: Lowerer, call: IrExpr, leading: number, bind: IrStmt[], at: ts.Node): { stmts: IrStmt[]; call: IrExpr } {
  if (call.kind !== "libCall" && call.kind !== "call" && call.kind !== "virtualCall") {
    L.noLowering("an EventEmitter call whose event name the program text does not prove", at, "the name is checked before a direct call only");
  }
  const loc = call.loc;
  const stmts: IrStmt[] = leading === 0 ? [...bind] : [];
  const bound = bind.flatMap((s) => (s.kind === "varDecl" && s.init !== null ? [s.init] : []));
  const args = call.args.map((a, i): IrExpr => {
    let out = a;
    if (isUnitType(a.type)) {
      if (!droppableStatic(a)) stmts.push({ kind: "exprStmt", expr: a, loc });
      out = { kind: "unitLit", unit: a.type.kind === "nullT" ? "null" : "undefined", type: a.type, loc };
    } else if (!readableLater(L, a, [...call.args.slice(i + 1), ...(i < leading ? bound : [])])) {
      const t = L.declareHiddenLocal("%eva", a.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: a, loc });
      out = { kind: "varRef", localId: t.id, type: a.type, loc };
    }
    if (i === leading - 1) stmts.push(...bind);
    return out;
  });
  return { stmts, call: { ...call, args } };
}

export const strLit = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

export const boolLit = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });

/** The event's unified tuple, with conflicts reported at this site. */
export function tupleOf(L: Lowerer, table: Map<string, EventSig>, name: string, blame: ts.Node): IrType[] {
  const sig = table.get(name);
  if (!sig) return [];
  if (sig.conflict) {
    L.noLowering(
      `the event '${name}' with conflicting argument types`,
      blame,
      `every emit site and listener of one event name must agree on one argument tuple — ${sig.conflict}`,
    );
  }
  return sig.tuple;
}
