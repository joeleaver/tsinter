/* The event name of a builtin emitter's registration (SEMANTICS.md S162
 * item 8): `child.on`, `process.on`/`off`, `stdin.on`, a readline
 * interface's, a dgram socket's, an http request's or response's, a net
 * server's or socket's, an http2 session's or stream's `on`/`once`, and a
 * net server's `emit("connection", …)`. Each site lowers one runtime
 * registration per event it supports, chosen from the name's literal
 * TYPE. Where the program text does not prove the name holds that literal
 * (literalArgOf), the name is evaluated once after the receiver, every
 * later argument after it, and then, where Node itself looks at it:
 *   - the literal: the site's registration, as before;
 *   - a name Node emits on some builtin emitter (nodeEventName), or one of
 *     the listener meta-events: a stop by name, since its registration
 *     would need that event's own lowering;
 *   - any other name: nothing, as in Node: its listener, filed under a
 *     name no builtin emitter ever emits, never runs, and none of these
 *     receivers lowers listenerCount, listeners or eventNames (the one
 *     emit, a net server's, stops on any name but "connection"). One
 *     thing still sees it: Node's listener limit. The registration past
 *     an emitter's maxListeners for one name (10, or events'
 *     defaultMaxListeners) emits a MaxListenersExceededWarning, which a
 *     process 'warning' listener prints. So each kind of receiver counts
 *     these registrations, every name and receiver of the kind together
 *     (unknownCount), never down (an `off` neither counts nor uncounts),
 *     and stops by name at the one that would pass the lower of 10 and
 *     the default. The count is never below Node's own for one receiver
 *     and name, and no receiver here can be given a limit of its own (its
 *     setMaxListeners has no lowering), so the stop comes at or before
 *     Node's warning. A raised default does not move it. The literal's own
 *     registrations are not counted: they miss the warning too (GH #835).
 * Reading `process.stdin` has no operation of its own anywhere in the
 * compiler, so a guarded `process.stdin.on` evaluates none before the
 * name; what Node's getter does to the descriptor (a pipe turns
 * non-blocking) is missing from every use of it, whatever the name.
 * A proven name keeps the site's code, and its bytes. */
import type * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, STRING, type IrExpr, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import { ARG_S162, evaluatedArg, literalArgOf } from "../exprs/literal-arg.js";
import { elseStop, keyIs } from "../exprs/literal-key.js";
import { rebindArgs } from "./shared.js";

/** Every event name Node's own code emits on the builtin emitters these
 * sites cover (ChildProcess, process, the stdio and child streams, readline
 * Interface, dgram Socket, http ClientRequest/IncomingMessage/
 * ServerResponse/Server, net Server/Socket, tls, http2 sessions, streams
 * and servers, and the stream base classes they inherit), the listener
 * meta-events, and (nodeEventName) every name starting "SIG", which
 * process and readline emit for signals. One union for all of them: a
 * name that is some other receiver's event only stops, never runs wrong.
 * Read off Node 24's lib (every `emit('<name>'` and the names its
 * variables and helpers pass) and its documentation. */
export const NODE_EVENT_NAMES: readonly string[] = [
  "newListener", "removeListener",
  // streams
  "close", "data", "end", "error", "pause", "readable", "resume", "drain", "finish", "pipe", "unpipe", "prefinish",
  "open", "ready", "resize", "keypress",
  // net / tls / dgram
  "connect", "connection", "connectionAttempt", "connectionAttemptFailed", "connectionAttemptTimeout",
  "drop", "listening", "lookup", "timeout", "message", "secure", "secureConnect", "secureConnection",
  "session", "keylog", "newSession", "resumeSession", "OCSPRequest", "OCSPResponse", "tlsClientError",
  // child process / cluster / process
  "spawn", "exit", "disconnect", "internalMessage", "online", "fork", "setup", "worker", "workerMessage",
  "beforeExit", "uncaughtException", "uncaughtExceptionMonitor", "unhandledRejection", "rejectionHandled",
  "multipleResolves", "warning", "debugEvent", "inspectorNotification",
  // readline
  "line", "history", "flushHistory",
  // http
  "abort", "aborted", "checkContinue", "checkExpectation", "clientError", "continue", "dropRequest", "free",
  "agentRemove", "information", "request", "response", "socket", "upgrade",
  // http2
  "altsvc", "frameError", "goaway", "headers", "localSettings", "origin", "ping", "priority", "push",
  "remoteSettings", "sessionError", "stream", "trailers", "unknownProtocol", "wantTrailers",
  // the rest of Node's emitted names (fs watchers, repl, worker, …)
  "change", "changed", "empty", "event", "reset", "stop", "write",
];

/** The list, joined by commas (no name holds one), as one string. */
const JOINED = `,${NODE_EVENT_NAMES.join(",")},`;

/** Does the name `k` (a string) name an event Node emits (NODE_EVENT_NAMES,
 * or "SIG…")? One function for the whole program: `k` starts "SIG", or
 * holds no comma and, between commas, is in the joined list. */
function nodeEventName(L: Lowerer, k: IrExpr, loc: SrcLoc): IrExpr {
  let callee = L.keyStops.get("\0nodeEvent");
  if (callee === undefined) {
    callee = `%event.node.${L.keyStops.size}`;
    L.keyStops.set("\0nodeEvent", callee);
    const q: IrExpr = { kind: "varRef", localId: "k.0", type: STRING, loc };
    const str = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
    const has = (receiver: IrExpr, s: IrExpr, method: "startsWith" | "includes"): IrExpr =>
      ({ kind: "strIntrinsic", method, receiver, args: [s], type: BOOL, loc });
    const and = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
    const cat = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
    const listed = and(
      { kind: "unary", op: "!", operand: has(q, str(","), "includes"), type: BOOL, loc },
      has(str(JOINED), cat(cat(str(","), q), str(",")), "includes"),
    );
    L.liftedFns.push({
      name: callee, params: [{ localId: "k.0", name: "k", type: STRING }], returnType: BOOL,
      locals: [{ id: "k.0", name: "k", type: STRING, mutable: false }], loc,
      body: [{ kind: "return", value: { kind: "logical", op: "||", left: has(q, str("SIG"), "startsWith"), right: listed, type: BOOL, loc }, loc }],
    });
  }
  return { kind: "call", callee, args: [k], type: BOOL, loc };
}

/** The statements counting one registration under a name no builtin
 * emits on a receiver of the kind `what` names, and stopping by name at
 * the one Node's listener limit would warn of (the header). */
function unknownCount(L: Lowerer, what: string, loc: SrcLoc): IrStmt[] {
  const id = `%g.%eventUnknown.${what}`;
  if (!L.globalsList.some((g) => g.id === id)) L.globalsList.push({ id, name: `%eventUnknown.${what}`, type: F64, mutable: true });
  const n = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const g: IrExpr = { kind: "varRef", localId: id, type: F64, loc };
  const cmp = (op: "<=" | "===", left: IrExpr, right: IrExpr): IrExpr => ({ kind: "bin", op, left, right, type: BOOL, loc });
  const or = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
  const d = L.declareHiddenLocal("%event.max", F64);
  const dRef: IrExpr = { kind: "varRef", localId: d.id, type: F64, loc };
  // Node warns once a name's count passes a nonzero maxListeners.
  const within: IrExpr = {
    kind: "logical", op: "&&", left: cmp("<=", g, n(10)), right: or(cmp("===", dRef, n(0)), cmp("<=", g, dRef)), type: BOOL, loc,
  };
  return [
    { kind: "assign", localId: id, value: { kind: "bin", op: "+", left: g, right: n(1), type: F64, loc }, loc },
    { kind: "varDecl", localId: d.id, init: { kind: "libCall", fn: "emitter.getDefaultMax", args: [], type: F64, loc }, loc },
    {
      kind: "exprStmt",
      expr: elseStop(L, within, `${what} that no builtin emits, registered past Node's listener limit (10, or events' defaultMaxListeners) on one kind of emitter, where Node warns MaxListenersExceededWarning`, loc, ARG_S162),
      loc,
    },
  ];
}

/** The wrapper for a builtin emitter site's lowered registration: the
 * identity where `arg`, the event name, is proven to hold `event` (or the
 * site names no literal), else the evaluation and the three-way answer
 * of the header. `leading` counts the call's arguments Node evaluates
 * before the name (1, the receiver; 0 for `process`). `what` names the
 * name in the stop ("a child process event name"). The wrapped call is
 * a statement's (every such site lowers in statement position only).
 * `removes` marks a removal (`process.off`), which counts nothing. */
export function builtinEventName(L: Lowerer, arg: ts.Expression, event: string | null, leading: number, what: string, removes = false): (call: IrExpr) => IrExpr {
  if (event === null || literalArgOf(L, arg).proven) return (call) => call;
  const loc = locOf(arg);
  const name = evaluatedArg(L, arg);
  if (name.value.type.kind !== "string") L.noLowering(`${what} held as '${L.fmt(name.value.type)}'`, arg, "event names are strings");
  return (call) => {
    const { stmts, call: rebound } = rebindArgs(L, call, leading, name.bind, arg);
    const other: IrExpr = { kind: "unary", op: "!", operand: nodeEventName(L, name.value, loc), type: BOOL, loc };
    stmts.push({
      kind: "if",
      cond: keyIs(name.value, event, loc),
      then: [{ kind: "exprStmt", expr: rebound, loc: call.loc }],
      else_: [
        { kind: "exprStmt", expr: elseStop(L, other, `${what} whose value is not '${event}'`, loc, ARG_S162), loc },
        ...(removes ? [] : unknownCount(L, what, loc)),
      ],
      loc,
    });
    return { kind: "seqExpr", stmts, result: { kind: "boolLit", value: true, type: BOOL, loc }, type: BOOL, loc };
  };
}
