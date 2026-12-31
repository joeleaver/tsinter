/* Which values surely are not missing: the one judge of the pass that puts
 * the checks in (add-presence.ts) and of the validator (check.ts). */
import type { IrExpr, IrFunction } from "../../../ir/nodes.js";

type Node = Record<string, unknown> & { kind?: string };

const NO_LOCALS: ReadonlySet<string> = new Set();

/** The list at `key`, made where there is none. */
function listIn<T>(lists: Map<string, T[]>, key: string): T[] {
  let list = lists.get(key);
  if (list === undefined) lists.set(key, (list = []));
  return list;
}

/** What the whole program shows to be there (across.ts). */
export interface Across {
  /** Parameters and captures, as "<function>\0<local>". */
  given: Set<string>;
  /** Functions whose every result is. */
  results: Set<string>;
  globals: Set<string>;
  /** Class and record fields that always do, by `fieldKey` and `recordKey`. */
  fields: Set<string>;
  /** Those nothing but a value is ever written to: once there, it stays. */
  kept: Set<string>;
  fieldKey(className: string, field: string): string;
}

/** A record's field, beside the classes' keys. */
export const recordKey = (shapeId: string, field: string): string => `%r:${shapeId}\0${field}`;

/** The library functions that make a typed array, an ArrayBuffer, a URL or a
 * URLSearchParams, or throw. (`error.nodeThrow` always throws.) */
const MAKES_BYTES = new Set<string>([
  "ab.new", "ab.view", "ab.bufferFrom", "ab.asView", "ab.slice", "buffer.fromStr", "buffer.concat", "buffer.concatLen",
  "crypto.randomBytes", "url.new", "url.newBase", "url.searchParams", "sp.new", "sp.parse", "sp.copy", "sp.fromPairs", "sp.with", "typed.newFromDyn", "url.pathToFileURL", "url.pathToFileURLHost",
  "fs.readFileSyncBuf", "fs.readFileSyncBytes", "fs.readFdSyncBytes", "zlib.deflateSync", "zlib.inflateSync", "tls.pemDyn", "buffer.newStringFail",
  "error.nodeThrow",
]);

/** Is `e` surely not missing, given which locals are not? `across`: what the
 * whole program shows, where that was asked. */
export function isPresent(e: IrExpr, locals: ReadonlySet<string>, across?: Across): boolean {
  switch (e.kind) {
    case "bytesNew":
      return true;
    case "bytesIntrinsic":
      return e.type.kind === "bytes" || e.type.kind === "arraybuffer";
    case "fieldGet":
      return e.known === true || across?.fields.has(across.fieldKey(e.className, e.field)) === true;
    case "recordGet":
      // A spread of a missing record gives missing fields.
      return e.known === true || (across?.fields.has(recordKey(e.shapeId, e.field)) === true && (e.spreadCopy !== true || isPresent(e.obj, locals, across)));
    case "arrayGet":
    case "unionNarrow":
      return e.known === true;
    case "present":
    case "new":
    case "recordLit":
    case "arrayLit":
    case "closure":
    case "mapNew":
    case "setNew":
    case "regexLit":
    case "strLit":
    case "strConcat":
    case "toString":
      return true;
    case "caughtNarrow":
    case "caughtCheck":
    case "dynCheck":
      // Each hands on an instance of the class, or throws: a caught
      // undefined fails the cast itself.
      return e.type.kind === "object";
    case "libCall":
      // It hands on what it is given.
      if (e.fn === "bytes.proven") return isPresent(e.args[0]!, locals, across);
      // Every bigint operation answers a value, or throws.
      return (e.fn.startsWith("big.") && e.type.kind === "bigint") || e.fn === "sym.new" || e.fn === "sym.newAnon" || e.fn === "sym.for" || MAKES_BYTES.has(e.fn) || (e.type.kind === "string" && (e.fn.startsWith("url.") || e.fn === "dyn.toStringCoerce"));
    case "varRef":
      return e.known === true || e.localId === "this.0" || locals.has(e.localId) || across?.globals.has(e.localId) === true;
    case "call":
      return e.known === true || across?.results.has(e.callee) === true || /^%undef\.(recv|iter|fence)\./.test(e.callee);
    case "assignExpr":
      return isPresent(e.value, locals, across);
    case "seqExpr":
      return isPresent(e.result, locals, across);
    case "ternary":
      return isPresent(e.then, locals, across) && isPresent(e.else_, locals, across);
    default:
      return false;
  }
}

/** Calls `f` with each local whose value `e` hands on, as isPresent asks. */
function handedOn(e: IrExpr, f: (id: string) => void): void {
  if (e.kind === "varRef") f(e.localId);
  else if (e.kind === "assignExpr") handedOn(e.value, f);
  else if (e.kind === "seqExpr") handedOn(e.result, f);
  else if (e.kind === "libCall" && e.fn === "bytes.proven") handedOn(e.args[0]!, f);
  else if (e.kind === "ternary") {
    handedOn(e.then, f);
    handedOn(e.else_, f);
  }
}

/** The locals of `fn` that hold a value at every read: unboxed, read only
 * after their declaration in its own statement list (so no path skips it),
 * and written only values that are present themselves (or that `vouch`
 * accepts in their place, asking only about locals the value hands on).
 * `more`: the parameters and captures that are given one, and the boxed locals
 * nothing assigns later. Takes time in proportion to the function's length. */
export function presentLocals(
  fn: IrFunction,
  vouch: (e: IrExpr, locals: ReadonlySet<string>) => boolean = isPresent,
  more: { given: ReadonlySet<string>; shared: ReadonlySet<string> } = { given: NO_LOCALS, shared: NO_LOCALS },
): Set<string> {
  const notOwn = new Set([...fn.params, ...(more.shared.size > 0 ? (fn.captures ?? []) : [])].map((p) => p.localId));
  const locals = new Set(
    fn.locals.filter((l) => l.tdz !== true && (l.boxed !== true || more.shared.has(l.id)) && (!notOwn.has(l.id) || more.given.has(l.id))).map((l) => l.id),
  );
  if (locals.size === 0) return locals;
  const writes = new Map<string, IrExpr[]>();
  const inScope = new Set<string>(more.given);
  /** What `inScope` holds, in the order it came in. */
  const declared: string[] = [];

  const write = (id: string, value: unknown): void => {
    if (!locals.has(id)) return;
    if (value === null || value === undefined) locals.delete(id);
    else listIn(writes, id).push(value as IrExpr);
  };
  const read = (id: string): void => {
    if (!inScope.has(id)) locals.delete(id);
  };
  /** Runs `body`; what it declares ends with it. */
  const scoped = (body: () => void): void => {
    const before = declared.length;
    body();
    while (declared.length > before) inScope.delete(declared.pop()!);
  };
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      // A statement list, or operands (which declare nothing here).
      scoped(() => n.forEach(visit));
      return;
    }
    const r = n as Node;
    switch (r.kind) {
      case "varRef":
        read(r["localId"] as string);
        return;
      case "closure":
        for (const id of r["captures"] as string[]) read(id);
        return;
      case "varDecl":
        visit(r["init"]);
        write(r["localId"] as string, r["init"]);
        if (!inScope.has(r["localId"] as string)) {
          inScope.add(r["localId"] as string);
          declared.push(r["localId"] as string);
        }
        return;
      case "assign":
      case "assignExpr":
        visit(r["value"]);
        write(r["localId"] as string, r["value"]);
        return;
      case "seqExpr":
        scoped(() => {
          (r["stmts"] as unknown[]).forEach(visit);
          visit(r["result"]);
        });
        return;
      case "for":
        scoped(() => {
          for (const key of ["init", "cond", "body", "update"]) visit(r[key]);
        });
        return;
    }
    for (const key of Object.keys(r)) {
      if (key === "loc" || key === "type") continue;
      const v = r[key];
      // Any other node that names a local may write it.
      if (typeof v === "string") locals.delete(v);
      else visit(v);
    }
  };
  visit(fn.body);

  // One that may be missing takes with it each it is handed on to.
  const handedTo = new Map<string, string[]>();
  for (const id of locals) for (const v of writes.get(id) ?? []) handedOn(v, (from) => listIn(handedTo, from).push(id));
  const toAsk = [...locals];
  while (toAsk.length > 0) {
    const id = toAsk.pop()!;
    if (!locals.has(id) || (more.given.has(id) || writes.has(id)) && (writes.get(id) ?? []).every((v) => vouch(v, locals))) continue;
    locals.delete(id);
    for (const to of handedTo.get(id) ?? []) toAsk.push(to);
  }
  return locals;
}
