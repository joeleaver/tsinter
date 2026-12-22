/* A child given process.env reads the environment itself, in the call.
 *
 * `process.env` as a value is a record that copies the environment where it
 * is evaluated (GH #30). Node hands a child the object, and reads it in the
 * call, after every other option, which may have changed the environment.
 * So the record says what it stands for: the mark `copyOrigin`
 * PROCESS_ENV_ORIGIN, a number in a hidden slot. It goes wherever the record
 * goes, through variables, fields, arguments and returns, and this pass
 * keeps it where the lowering makes another record of the same object:
 *
 * - a type conversion (the width helpers, SEMANTICS.md S125);
 * - the checked copy of a value that came through `any` or `unknown`
 *   (backend/wasm/assembler/record/copy-origin.ts emitEnvOriginOfView).
 *
 * A copy the program makes (`{ ...process.env }`) is a new object, without
 * the mark. The reader of a child's `env` (childEnvPairsHelper) asks for the
 * mark first, and where it holds takes the environment as it is then.
 *
 * What the program writes through a marked record has to be there too, so
 * each such write also goes to the environment, as Node's does.
 *
 * All of it only between process.env and a child's `env`: a program that
 * has not both keeps its code, and so do the shapes on no way between. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, STRING, VOID, arrayOf, typeKey, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { PROCESS_ENV_ORIGIN } from "../../../ir/process-env-origin.js";
import { isEnvSnapshotHelper } from "../builtins/process-env.js";
import { isChildEnvReader } from "../containers/index-merge.js";
import { asDynOperand } from "../exprs/unary.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { linked } from "../thenables/copy-origins.js";
import { eachNode, type Node } from "../thenables/settle-points.js";
import { isCopyHelper } from "../width-copy-tables.js";

type RecordType = IrType & { kind: "record" };
type Write = Extract<IrStmt, { kind: "recordSet" | "recordKeySet" | "recordKeyDelete" }>;

const standsForEnv = (value: IrExpr): IrExpr => ({ kind: "copyOrigin", op: "is", value, n: PROCESS_ENV_ORIGIN, type: BOOL, loc: value.loc });
const mark = (value: IrExpr): IrStmt =>
  ({ kind: "exprStmt", expr: { kind: "copyOrigin", op: "set", value, n: PROCESS_ENV_ORIGIN, origin: null, type: VOID, loc: value.loc }, loc: value.loc });
const run = (callee: string, args: IrExpr[], loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr: { kind: "call", callee, args, type: VOID, loc }, loc });

/** Marks the records of `functions` that stand for process.env, and makes
 * the readers of a child's `env` ask. The helpers it needs join them. */
export function markProcessEnv(L: Lowerer, functions: IrFunction[]): void {
  const readers = functions.filter((fn) => isChildEnvReader(fn.name));
  const snapshots = functions.filter((fn) => isEnvSnapshotHelper(fn.name));
  if (readers.length === 0 || snapshots.length === 0) return;
  const shapeOf = (t: IrType): string => (t as RecordType).shapeId;
  const copies = functions.filter((fn) => isCopyHelper(fn.name) && fn.returnType.kind === "record" && fn.params[0]!.type.kind === "record");
  const checked = checkedShapes(L, functions);

  // The shapes on a way from process.env to a reader.
  const from = reach(snapshots.map((fn) => shapeOf(fn.returnType)), (id) => [
    ...copies.filter((fn) => shapeOf(fn.params[0]!.type) === id).map((fn) => shapeOf(fn.returnType)),
    ...checked,
  ]);
  const to = reach(readers.map((fn) => shapeOf(fn.params[0]!.type)), (id) => [
    ...copies.filter((fn) => shapeOf(fn.returnType) === id).map((fn) => shapeOf(fn.params[0]!.type)),
    ...(checked.has(id) ? from : []),
  ]);
  const onWay = (t: IrType): t is RecordType => t.kind === "record" && from.has(t.shapeId) && to.has(t.shapeId);

  const own = new Set<IrFunction>([...snapshots, ...copies]);
  const through = new Map<string, string>();
  for (const fn of functions.slice()) if (!own.has(fn)) writeThrough(L, functions, fn, onWay, through);

  for (const fn of snapshots) if (onWay(fn.returnType)) returning(fn, mark);
  let keepers = 0;
  for (const fn of copies) {
    if (!onWay(fn.returnType) || !onWay(fn.params[0]!.type)) continue;
    const { localId, type } = fn.params[0]!;
    const keep = keeper(functions, `%env.keep.${keepers++}`, type, fn.returnType, fn.loc);
    returning(fn, (copy) => run(keep, [{ kind: "varRef", localId, type, loc: copy.loc }, copy], copy.loc));
  }
  for (const fn of readers) {
    const { localId, type } = fn.params[0]!;
    if (!onWay(type)) continue;
    const { loc } = fn;
    const pairs: IrExpr = { kind: "libCall", fn: "process.envPairs", args: [], type: arrayOf(STRING), loc };
    fn.body.unshift({ kind: "if", cond: standsForEnv({ kind: "varRef", localId, type, loc }), then: [{ kind: "return", value: pairs, loc }], else_: null, loc });
  }
}

/** `seeds` and everything `next` leads to. */
function reach(seeds: readonly string[], next: (id: string) => Iterable<string>): Set<string> {
  const seen = new Set(seeds);
  for (const id of seen) for (const n of next(id)) seen.add(n);
  return seen;
}

/** The record shapes the program builds as checked copies of dynamic values. */
function checkedShapes(L: Lowerer, functions: readonly IrFunction[]): Set<string> {
  const shapes = new Set<string>();
  const seen = new Set<string>();
  const add = (t: IrType): void => {
    const key = typeKey(t);
    if (seen.has(key)) return;
    seen.add(key);
    if (t.kind === "array") add(t.elem);
    else if (t.kind === "union") L.unions.get(t.unionId)?.arms.forEach(add);
    else if (t.kind === "record") {
      shapes.add(t.shapeId);
      const shape = L.shapes.get(t.shapeId);
      shape?.fields.forEach((f) => add(f.type));
      if (shape?.indexValue) add(shape.indexValue);
    }
  };
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      if (n["kind"] === "dynCheck" || n["kind"] === "jsExit") add((n as unknown as IrExpr).type);
    });
  }
  return shapes;
}

/** Runs `then(made)`'s statement on each record `fn` returns. */
function returning(fn: IrFunction, then: (made: IrExpr) => IrStmt): void {
  const returns: { value: IrExpr }[] = [];
  eachNode(fn.body, (n) => { if (n["kind"] === "return" && n["value"] !== null) returns.push(n as never); });
  for (const r of returns) r.value = linked(fn.locals, r.value, (made) => [then(made)]);
}

/** `name(a, b)`: `b`, made of `a`, stands for process.env where `a` does. */
function keeper(functions: IrFunction[], name: string, a: IrType, b: IrType, loc: SrcLoc): string {
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  define(functions, name, [["a", a], ["b", b]], [{ kind: "if", cond: standsForEnv(ref("a", a)), then: [mark(ref("b", b))], else_: null, loc }], loc);
  return name;
}

function define(functions: IrFunction[], name: string, params: [string, IrType][], body: IrStmt[], loc: SrcLoc): void {
  functions.push({
    name,
    params: params.map(([id, type]) => ({ localId: id, name: id, type })),
    returnType: VOID,
    locals: params.map(([id, type]) => ({ id, name: id, type, mutable: false })),
    body,
    loc,
  });
}

/** Follows each write `fn` makes to a record that may stand for
 * process.env by the same write to the environment. */
function writeThrough(L: Lowerer, functions: IrFunction[], fn: IrFunction, onWay: (t: IrType) => t is RecordType, helpers: Map<string, string>): void {
  const writes: Write[] = [];
  eachNode(fn.body, (n: Node) => {
    const s = n as unknown as Write;
    if ((s.kind === "recordSet" || s.kind === "recordKeySet" || s.kind === "recordKeyDelete") && onWay(s.obj.type)) writes.push(s);
  });
  for (const s of writes) {
    const { loc } = s;
    const body: IrStmt[] = [];
    const held = (e: IrExpr): IrExpr => {
      if (e.kind === "strLit") return e;
      const local = { id: `%env.w.${fn.locals.length}`, name: "%env.w", type: e.type, mutable: false };
      fn.locals.push(local);
      body.push({ kind: "varDecl", localId: local.id, init: e, loc });
      return { kind: "varRef", localId: local.id, type: e.type, loc };
    };
    const obj = held(s.obj);
    const key: IrExpr = s.kind === "recordSet" ? { kind: "strLit", value: s.field, type: STRING, loc } : held(s.key);
    if (s.kind === "recordKeyDelete" || (s.kind === "recordSet" && s.delete === true)) {
      const value = s.kind === "recordSet" ? { value: held(s.value) } : {};
      body.push({ ...s, obj, ...(s.kind === "recordKeyDelete" ? { key } : {}), ...value } as IrStmt, run(setter(L, functions, obj.type, null, helpers, loc), [obj, key], loc));
    } else {
      const value = held(s.value);
      body.push({ ...s, obj, ...(s.kind === "recordKeySet" ? { key } : {}), value } as IrStmt, run(setter(L, functions, obj.type, value.type, helpers, loc), [obj, key, value], loc));
    }
    // (In place: a write stands in a list, or as a loop's step.)
    for (const k of Object.keys(s)) delete (s as unknown as Node)[k];
    Object.assign(s, { kind: "block", body, loc });
  }
}

/** `%env.put(o, k, v)`, or without `value` `%env.drop(o, k)`: the write to
 * the environment where `o` stands for it. */
function setter(L: Lowerer, functions: IrFunction[], obj: IrType, value: IrType | null, helpers: Map<string, string>, loc: SrcLoc): string {
  const key = `${typeKey(obj)}:${value === null ? "" : typeKey(value)}`;
  const known = helpers.get(key);
  if (known !== undefined) return known;
  const name = `%env.${value === null ? "drop" : "put"}.${helpers.size}`;
  helpers.set(key, name);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const lib = (fn: "process.envSet" | "process.envUnset", args: IrExpr[]): IrStmt => ({ kind: "exprStmt", expr: { kind: "libCall", fn, args, type: VOID, loc }, loc });
  let write: IrStmt;
  if (value === null) write = lib("process.envUnset", [ref("k", STRING)]);
  else {
    const text = textOf(L, ref("v", value));
    write = text !== null
      ? lib("process.envSet", [ref("k", STRING), text])
      : { kind: "runtimeFence", code: "SC1090", message: `writing a '${L.fmt(value)}' value to process.env through an alias is not supported yet [SC1090]`, loc };
  }
  define(functions, name, [["o", obj], ["k", STRING], ...(value === null ? [] : [["v", value] as [string, IrType]])],
    [{ kind: "if", cond: standsForEnv(ref("o", obj)), then: [write], else_: null, loc }], loc);
  return name;
}

/** The text Node stores for a value, its ToString; null for a type whose
 * text this tier does not give here. */
function textOf(L: Lowerer, v: IrExpr): IrExpr | null {
  const plain = (t: IrType): boolean => ["undefinedT", "nullT", "string", "f64", "bool", "bigint"].includes(t.kind);
  if (v.type.kind === "string") return undefinedAsText(v, v.loc);
  const operand = v.type.kind === "jsval" ? asDynOperand(v) : v;
  if (operand.type.kind === "union" ? !(L.unions.get(operand.type.unionId)?.arms ?? []).every(plain) : operand.type.kind !== "dyn" && !plain(operand.type)) return null;
  return { kind: "toString", operand, type: STRING, loc: v.loc };
}
