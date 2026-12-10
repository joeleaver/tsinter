/* The stream property reads: the internal-state surface
 * (_readableState/_writableState, lowerStreamStateProperty) and the
 * readableEnded-family properties (lowerStreamProperty). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import { BOOL, F64, IrExpr, IrType } from "../../../ir/nodes.js";
import { unionOf } from "./callbacks.js";
import { streamSidesOf, strLit, boolLit } from "./shared.js";

/* ── the internal-state read surface (_readableState/_writableState) ──── */

/** The `s._readableState.<name>` / `s._writableState.<name>` READS the
 * suite's asserts use: a read-only compat VIEW over the real runtime
 * state — each supported name maps onto a state field the runtime
 * actually keeps, so the answers cannot lie. Writes and the object-
 * valued members (pipes, awaitDrainWriters, buffered entries) keep
 * their fences. Node's `ending`/`ended` distinction inside end() and
 * the per-side errored slots collapse onto the shared fields here
 * (SEMANTICS.md). */
const RS_BOOL_PROPS: ReadonlySet<string> = new Set([
  "ended", "endEmitted", "destroyed", "errorEmitted", "emittedReadable",
  "needReadable", "reading", "readableListening", "resumeScheduled",
  "objectMode", "constructed", "closed",
]);

const RS_NUM_PROPS: ReadonlySet<string> = new Set(["length", "highWaterMark"]);

const WS_BOOL_PROPS: ReadonlySet<string> = new Set([
  "ended", "ending", "finished", "destroyed", "errorEmitted", "needDrain",
  "objectMode", "constructed", "closed", "prefinished",
]);

const WS_NUM_PROPS: ReadonlySet<string> = new Set([
  "length", "highWaterMark", "corked", "bufferedRequestCount",
]);

export function lowerStreamStateProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
  if (expr.questionDotToken) return null;
  const inner = expr.expression;
  if (!ts.isPropertyAccessExpression(inner) || inner.questionDotToken) return null;
  const stateName = inner.name.text;
  if (stateName !== "_readableState" && stateName !== "_writableState") return null;
  let recvT: IrType | null;
  try {
    recvT = L.mapTypeOf(L.typeOf(inner.expression));
  } catch {
    return null;
  }
  if (recvT?.kind !== "object") return null;
  const info = L.classes.get(recvT.className);
  const sides = streamSidesOf(L, info);
  if (!sides) return null;
  const loc = locOf(expr);
  const readable = stateName === "_readableState";
  if (readable ? sides === "w" : sides === "r") {
    L.noLowering(`${stateName} on a ${recvT.className.slice(1)} (that half is absent)`, expr);
  }
  const name = expr.name.text;
  const prefix = readable ? "rs:" : "ws:";
  const receiver = () => L.lowerExpr(inner.expression);
  if (name === "flowing" && readable) {
    const type: IrType = unionOf(L, [BOOL, { kind: "nullT" }]);
    const read: IrExpr = { kind: "libCall", fn: "readable.flowing", args: [receiver()], type, loc };
    return L.maybeNarrow(read, expr);
  }
  if (name === "errored") {
    const type: IrType = unionOf(L, [{ kind: "object", className: "%Error" }, { kind: "nullT" }]);
    const read: IrExpr = { kind: "libCall", fn: "stream.errored", args: [receiver()], type, loc };
    return L.maybeNarrow(read, expr);
  }
  const bools = readable ? RS_BOOL_PROPS : WS_BOOL_PROPS;
  const nums = readable ? RS_NUM_PROPS : WS_NUM_PROPS;
  if (bools.has(name) || nums.has(name)) {
    return {
      kind: "libCall",
      fn: "stream.prop",
      args: [receiver(), strLit(prefix + name, loc)],
      type: bools.has(name) ? BOOL : F64,
      loc,
    };
  }
  L.noLowering(
    `reading ${stateName}.${name}`,
    expr,
    "the lowered internal-state view covers the scalar fields (length, ended, flowing, errorEmitted, ...) — object-valued members like pipes and buffered entries have no lowering",
  );
}

/* ── the property surface ─────────────────────────────────────────────── */

const READABLE_BOOL_PROPS: ReadonlySet<string> = new Set(["readable", "readableEnded"]);

const WRITABLE_BOOL_PROPS: ReadonlySet<string> = new Set(["writable", "writableEnded", "writableFinished", "writableNeedDrain"]);

const SHARED_BOOL_PROPS: ReadonlySet<string> = new Set(["destroyed", "closed"]);

const READABLE_NUM_PROPS: ReadonlySet<string> = new Set(["readableLength", "readableHighWaterMark"]);

const WRITABLE_NUM_PROPS: ReadonlySet<string> = new Set(["writableLength", "writableHighWaterMark", "writableCorked"]);

/** Property reads on stream-rooted receivers (`r.readableEnded`,
 * `w.destroyed`, ...). Null for names this spoke does not own. */
export function lowerStreamProperty(L: Lowerer, expr: ts.PropertyAccessExpression, info: ClassInfo): IrExpr | null {
  const sides = streamSidesOf(L, info);
  if (!sides) return null;
  const name = expr.name.text;
  const loc = locOf(expr);
  const readableSide = sides === "r" || sides === "rw";
  const writableSide = sides === "w" || sides === "rw";

  const propCall = (type: IrType): IrExpr => ({
    kind: "libCall",
    fn: "stream.prop",
    args: [L.lowerExpr(expr.expression), strLit(name, loc)],
    type,
    loc,
  });

  if ((readableSide && READABLE_BOOL_PROPS.has(name)) || (writableSide && WRITABLE_BOOL_PROPS.has(name)) || SHARED_BOOL_PROPS.has(name)) {
    return propCall(BOOL);
  }
  if ((readableSide && READABLE_NUM_PROPS.has(name)) || (writableSide && WRITABLE_NUM_PROPS.has(name))) {
    return propCall(F64);
  }
  if (name === "readableFlowing" && readableSide) {
    const type: IrType = unionOf(L, [BOOL, { kind: "nullT" }]);
    const read: IrExpr = { kind: "libCall", fn: "readable.flowing", args: [L.lowerExpr(expr.expression)], type, loc };
    return L.maybeNarrow(read, expr);
  }
  if (name === "errored") {
    const type: IrType = unionOf(L, [{ kind: "object", className: "%Error" }, { kind: "nullT" }]);
    const read: IrExpr = { kind: "libCall", fn: "stream.errored", args: [L.lowerExpr(expr.expression)], type, loc };
    return L.maybeNarrow(read, expr);
  }
  if (name === "readableObjectMode" && readableSide) {
    // Runtime state: Readable.from streams answer true (object entries).
    return propCall(BOOL);
  }
  if (name === "writableObjectMode" && writableSide) {
    // objectMode construction fences, so the answer is compile-time false.
    return boolLit(false, loc);
  }
  if (name === "allowHalfOpen" && sides === "rw") {
    return propCall(BOOL);
  }
  return null;
}
