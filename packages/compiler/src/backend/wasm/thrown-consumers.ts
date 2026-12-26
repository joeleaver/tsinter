/* What becomes of a thrown value that is no Error and comes out of a stream's
 * hook (GH #1051, SEMANTICS.md S175).
 *
 * Node gives whatever `_read`, `_final` or `_destroy` threw to the stream's
 * 'error' listeners. A listener's parameter holds an Error here, so a value
 * that is none can only reach a listener that does nothing with it, or throws
 * it on. In a module in which anything else could see it, it stays pending
 * where the hook was called, and that module is built without the shared
 * checks of its runtime calls: the function that made the call runs on, and
 * the value is raised at its end. */
import { RUNTIME_ERROR_CLASSES, type IrFunction, type IrModule, type IrType } from "../../ir/nodes.js";

type Rec = Record<string, unknown>;

/** These hand on the stream's error themselves: to a callback, a promise, or
 * as a value. */
const HANDS_ON = /^(sp\.|sc\.|stream\.(finished|pipeline|errored)|readable\.nextChunk)/;
/** Listeners and options that are dynamic values: what they do with their
 * arguments isn't looked into. */
const DYNAMIC = /^(emitter\.on(Dyn|Gen)|(readable|writable|duplex|transform|passthrough)\.(new|init)Dyn)$/;
const MAKES_STREAM = /^(readable|writable|duplex|transform|passthrough)\.(new|init)/;
const STREAM_CALL = /^(emitter|stream|readable|writable|duplex|transform|passthrough)\./;

const walk = (v: unknown, see: (rec: Rec) => void): void => {
  if (v === null || typeof v !== "object") return;
  if (Array.isArray(v)) {
    for (const x of v) walk(x, see);
    return;
  }
  see(v as Rec);
  for (const [key, x] of Object.entries(v)) if (key !== "type" && key !== "loc") walk(x, see);
};

/** Does `fn` do nothing with its parameter `id` but throw it on, out of the
 * function? */
function ignoresOrRethrows(fn: IrFunction, id: string): boolean {
  // The parameter, and the hidden locals a `throw` of it goes through
  // (lowering/stmts/throw-value.ts).
  const ids = new Set([id]);
  let tries = fn.async === true || fn.generator !== undefined;
  let rethrows = false;
  const isIt = (v: unknown): boolean => (v as Rec)["kind"] === "varRef" && ids.has((v as Rec)["localId"] as string);
  const uses = (v: unknown): boolean => {
    if (typeof v === "string") return ids.has(v);
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some(uses);
    const rec = v as Rec;
    switch (rec["kind"]) {
      case "tryCatch":
        tries = true;
        break;
      case "throw":
        if (!isIt(rec["value"])) break;
        rethrows = true;
        return false;
      // An error object, whatever it carries, is not undefined.
      case "isUndef":
        if (isIt(rec["operand"])) return false;
        break;
      case "varDecl":
        if (rec["init"] == null || !isIt(rec["init"]) || !(rec["localId"] as string).startsWith("%thrown")) break;
        ids.add(rec["localId"] as string);
        return false;
    }
    return Object.entries(rec).some(([key, x]) => key !== "type" && key !== "loc" && uses(x));
  };
  return !uses(fn.body) && !(rethrows && tries);
}

/** Does the module hand functions of its own to a stream, and throw a value
 * somewhere that may be no Error? */
function hooksMayThrowOthers(mod: IrModule): boolean {
  const bases = new Map((mod.classes ?? []).map((c) => [c.name, c.base]));
  const isError = (t: IrType): boolean => {
    if (t.kind !== "object") return false;
    for (let name: string | undefined = t.className; name !== undefined; name = bases.get(name)) {
      if (RUNTIME_ERROR_CLASSES.has(name)) return true;
    }
    return false;
  };
  const other = (value: unknown): boolean => !isError((value as { type: IrType }).type);
  let hooks = false;
  let throws = false;
  walk(mod.functions, (rec) => {
    if (rec["kind"] === "throw") throws ||= other(rec["value"]);
    else if (rec["kind"] === "genResume" && rec["mode"] === "throw") throws ||= other(rec["arg"]);
    else if (rec["kind"] === "libCall" && MAKES_STREAM.test(rec["fn"] as string)) {
      hooks ||= (rec["args"] as { type: IrType }[]).some((a) => a.type.kind !== "object");
    }
  });
  return hooks && throws;
}

/** "none": no hook throws such a value. "listeners": the stream takes it.
 * "pending": it stays pending where the hook was called. */
export type ThrownToStreams = "none" | "listeners" | "pending";

export function thrownToStreams(mod: IrModule): ThrownToStreams {
  if (!hooksMayThrowOthers(mod)) return "none";
  return consumersKeepClear(mod) ? "listeners" : "pending";
}

/** Does nothing in the module read what a stream's hook threw? */
function consumersKeepClear(mod: IrModule): boolean {
  const functions = new Map(mod.functions.map((f) => [f.name, f]));
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u.arms]));
  const mayHold = (t: IrType, test: (arm: IrType) => boolean): boolean =>
    t.kind === "union" ? (unions.get(t.unionId) ?? []).some(test) : test(t);
  const isError = (t: IrType): boolean => t.kind === "object" && RUNTIME_ERROR_CLASSES.has(t.className);
  // The one error parameter of a callback. A dynamic first of three is the
  // chunk of a write or a transform.
  const errorParam = (t: IrType & { kind: "func" }): number => {
    const typed = t.params.findIndex((p) => mayHold(p, isError));
    if (typed >= 0) return typed;
    const own = t.params.filter((p) => p.kind !== "object");
    return own.length < 3 ? t.params.findIndex((p) => p.kind === "dyn") : -1;
  };
  const keepsClear = (cb: Rec): boolean => {
    const t = cb["type"] as IrType;
    if (t.kind !== "func") return false;
    const at = errorParam(t);
    if (at < 0) return true;
    const fn = cb["kind"] === "closure" ? functions.get(cb["fnName"] as string) : undefined;
    const param = fn?.params[at];
    return fn !== undefined && param !== undefined && param.readsError !== true && fn.params.length === t.params.length && ignoresOrRethrows(fn, param.localId);
  };
  let clear = true;
  walk(mod.functions, (rec) => {
    const name = rec["fn"];
    if (!clear || rec["kind"] !== "libCall" || typeof name !== "string" || !STREAM_CALL.test(name) && !HANDS_ON.test(name)) return;
    const args = rec["args"] as Rec[];
    if (HANDS_ON.test(name) || DYNAMIC.test(name)) clear = false;
    else if (name === "emitter.on") {
      const event = args[1]!;
      if (event["kind"] !== "strLit" || event["value"] === "error") clear = keepsClear(args[2]!);
    } else if (!name.startsWith("emitter.")) {
      // A dynamic value past the receiver and the chunk is a callback.
      clear = args.every((a, i) => {
        const kind = (a["type"] as IrType).kind;
        return kind === "func" ? keepsClear(a) : kind !== "dyn" || i < 2;
      });
    }
  });
  return clear;
}
