/* process.env as ONE live record (GH #30).
 *
 * Node's process.env is one object, and a store in it is a store in the
 * environment. Here `process.env.X` reads and writes the environment
 * itself (process.envGet / envSet / envUnset), and `process.env` as a value
 * is a record the `%env.snapshot` helper builds. In a program that has both
 * the value and a write, this pass makes the two agree:
 *
 *  - the helper answers one record, filled at its first evaluation;
 *  - every write of a variable is followed by `%env.sync(k)`, which stores
 *    in the record what the environment then holds under `k`;
 *  - a write through a record (`e.X = v`, `delete e.X`, whatever variable
 *    holds it) asks whether it is that record; if so it is a write of the
 *    environment variable;
 *  - a copy the compiler makes to change the record's type (a parameter
 *    that is only read, SEMANTICS.md S125) is one record per type, kept in
 *    step by the same sync: a later argument, or a function the callee
 *    calls, may still change the environment;
 *  - the `env` option of a child process that turns out to be the record is
 *    not copied where the option stands: the call reads the environment;
 *  - freeze, seal, preventExtensions and a define that is not a plain
 *    assignment throw Node's TypeErrors and leave the record as it is.
 *
 * Node ends a name and a value at a NUL. The environment's own calls do so
 * for every program; here the records are kept under the name so cut, and
 * the program's lookups in them ask for it.
 *
 * A dynamic value made of the record (an event's argument) carries a mark,
 * and crosses back as the record: assembler/dyn/env-record.ts.
 *
 * Runs over the finished function list, after S125, S156, S160 and the
 * key-order pass, which so judge the program as it is written: a sync is no
 * write of theirs. A program without the value, or with the value and
 * nothing that could tell a copy from the live record, keeps its code. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, STRING, UNDEFINED_T, VOID, arrayOf, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { bin, ifThen, not, num, ordOf, hiOf, setHi, setOrd } from "../record-order/ir.js";
import { orderedShape } from "../record-order/shape.js";
import { throwType } from "../array-extras/table.js";
import { truthy } from "../record-attrs/table.js";
import { str } from "../integrity-messages.js";
import { eachNode, type Node } from "../thenables/settle-points.js";
import { isCopyHelper } from "../width-copy-tables.js";
import { isEnvSnapshotHelper } from "./process-env.js";

type RecordType = IrType & { kind: "record" };

/** An Object.defineProperty onto a record of process.env's type, its
 * operands already evaluated (record-attrs/define.ts). */
interface EnvDefine {
  r: IrExpr;
  k: IrExpr;
  /** The descriptor's `value`; null: it has none. */
  value: IrExpr | null;
  /** Its other members, in source order. */
  attrs: { key: string; v: IrExpr }[];
}

const defines = new WeakMap<object, EnvDefine>();

/** Notes that `block` carries out the define `d`. */
export function noteEnvDefine(block: IrStmt & { kind: "block" }, d: EnvDefine): IrStmt {
  defines.set(block, d);
  return block;
}

/** Reads of an `env` option's object into pairs of name and value, each with
 * the use the call makes of the local that holds them. */
const envReads = new WeakMap<object, IrExpr>();
const envUses = new WeakSet<object>();

/** Notes that `read` copies what an `env` option holds before the call is
 * made, and that the call takes it by `use` (child-options/in-order.ts). */
export function noteEnvRead(read: IrExpr, use: IrExpr): void {
  envReads.set(read, use);
  envUses.add(use);
}

/** The three integrity calls' TypeErrors, by level (V8's texts). */
const RAISE = ["Cannot prevent extensions", "Cannot seal", "Cannot freeze"] as const;
const DEFINE = "'process.env' only accepts a configurable, writable, and enumerable data descriptor";

/** What the pass looks for in the program. */
interface Sites {
  /** process.envSet and process.envUnset calls. */
  direct: Node[];
  /** Keyed writes and deletes on records of process.env's type. */
  keyed: Node[];
  raises: Node[];
  defines: Node[];
  /** The reads and the uses that noteEnvRead noted. */
  envReads: Node[];
  envUses: Set<Node>;
  /** Something that asks whether two such records are the same one. */
  compared: boolean;
}

const isRecord = (t: unknown, shapeId: string): boolean => {
  const r = t as RecordType | undefined;
  return r?.kind === "record" && r.shapeId === shapeId;
};

/** May a value of type `t` be such a record: one, or a union with it? (Not
 * a dynamic value: a program that only compares those keeps its code.) */
const mayBeRecord = (L: Lowerer, t: IrType, shapeId: string): boolean =>
  isRecord(t, shapeId) ||
  (t.kind === "union" && L.unions.get(t.unionId)!.arms.some((arm) => mayBeRecord(L, arm, shapeId)));

/** Is `obj` a constant of `fn` that holds the record literal it was
 * declared with (a spread being filled, `const own: E = {}`)? Then it is
 * not process.env. */
function madeHere(fn: IrFunction): (obj: IrExpr) => boolean {
  const constants = new Set(fn.locals.filter((l) => !l.mutable).map((l) => l.id));
  const made = new Set<string>();
  eachNode(fn.body, (n) => {
    if (n["kind"] === "varDecl" && (n["init"] as IrExpr | null)?.kind === "recordLit" && constants.has(n["localId"] as string)) made.add(n["localId"] as string);
  });
  return (obj) => obj.kind === "varRef" && made.has(obj.localId);
}

function sitesOf(L: Lowerer, functions: readonly IrFunction[], shapeId: string): Sites {
  const asksFor = (side: IrExpr): boolean => mayBeRecord(L, side.kind === "unionWrap" ? side.value.type : side.type, shapeId);
  const sites: Sites = { direct: [], keyed: [], raises: [], defines: [], envReads: [], envUses: new Set(), compared: false };
  for (const fn of functions) {
    if (isEnvSnapshotHelper(fn.name)) continue;
    const own = madeHere(fn);
    eachNode(fn.body, (n) => {
      switch (n["kind"]) {
        case "call":
          if (envReads.has(n)) sites.envReads.push(n);
          return;
        case "varRef":
          if (envUses.has(n)) sites.envUses.add(n);
          return;
        case "libCall":
          if (n["fn"] === "process.envSet" || n["fn"] === "process.envUnset") sites.direct.push(n);
          return;
        case "recordKeySet":
        case "recordKeyDelete":
          if (n["shapeId"] === shapeId && !own(n["obj"] as IrExpr)) sites.keyed.push(n);
          return;
        case "typedIntegrity":
          if (isRecord(n["type"], shapeId)) sites.raises.push(n);
          return;
        case "block":
          if (defines.has(n)) sites.defines.push(n);
          return;
        case "bin":
          if ((n["op"] === "===" || n["op"] === "!==") && isRecord((n["left"] as IrExpr).type, shapeId)) sites.compared = true;
          return;
        case "unionEq":
          // Both sides: a comparison with a string or a unit asks for no object.
          if ([n["left"], n["right"]].every((side) => asksFor(side as IrExpr))) sites.compared = true;
          return;
        case "arrIntrinsic": {
          const t = (n["receiver"] as IrExpr).type;
          if ((n["method"] === "indexOf" || n["method"] === "includes") && t.kind === "array" && mayBeRecord(L, t.elem, shapeId)) sites.compared = true;
          return;
        }
        case "mapIntrinsic": {
          const t = (n["receiver"] as IrExpr).type;
          if (t.kind === "map" && mayBeRecord(L, t.key, shapeId)) sites.compared = true;
          return;
        }
        case "setIntrinsic": {
          const t = (n["receiver"] as IrExpr).type;
          if (t.kind === "set" && mayBeRecord(L, t.elem, shapeId)) sites.compared = true;
          return;
        }
      }
    });
  }
  return sites;
}

/** Turns the node `n` into `next`, wherever it hangs. */
function become(n: Node, next: IrExpr | IrStmt): void {
  for (const key of Object.keys(n)) delete n[key];
  Object.assign(n, next);
}

export function liveProcessEnv(L: Lowerer, functions: IrFunction[]): void {
  const [snapshot, ...more] = functions.filter((f) => isEnvSnapshotHelper(f.name));
  if (snapshot === undefined) return;
  if (more.length > 0) throw new Error("lowerer bug: process.env has more than one record type");
  const t = snapshot.returnType as RecordType;
  const sites = sitesOf(L, functions, t.shapeId);
  if (sites.compared || sites.direct.length + sites.keyed.length + sites.raises.length + sites.defines.length > 0) {
    new EnvLive(L, functions, snapshot, t).run(sites);
  }
}

/** A record that stands for process.env in one record type. */
interface Live {
  type: RecordType;
  /** The function that answers it, made at the first call. */
  get: string;
  /** The global that holds it, and the one that says whether it does. */
  record: string;
  made: string;
  /** For a converted one: the function that makes a new one, given its source. */
  convert?: { fn: string; from: Live };
}

class EnvLive {
  private readonly loc: SrcLoc;
  /** By record type; the first is process.env's own. */
  private readonly live = new Map<string, Live>();
  private readonly own: Live;

  constructor(private readonly L: Lowerer, private readonly functions: IrFunction[], private readonly snapshot: IrFunction, type: RecordType) {
    this.loc = snapshot.loc;
    this.own = this.hold(type, snapshot.name);
  }

  run(sites: Sites): void {
    const { L, loc, own } = this;
    // The snapshot helper's body moves; the helper answers the record.
    const fill = this.split(this.snapshot);
    this.snapshot.locals = [];
    this.snapshot.body = this.answer(own, this.call(fill, [], own.type));
    this.shareConversions();
    this.cutLookups();

    const o = this.ref("o", own.type);
    const k = this.ref("k", STRING);
    const iv = L.envValueType();
    this.defineSync(iv);
    this.define("%env.set", [["k", STRING], ["v", STRING]], VOID, [
      this.run1({ kind: "libCall", fn: "process.envSet", args: [k, this.ref("v", STRING)], type: VOID, loc }),
      this.run1(this.call("%env.sync", [k], VOID)),
    ]);
    this.define("%env.unset", [["k", STRING]], VOID, [
      this.run1({ kind: "libCall", fn: "process.envUnset", args: [k], type: VOID, loc }),
      this.run1(this.call("%env.sync", [k], VOID)),
    ]);
    for (const n of sites.direct) become(n, { ...this.call(n["fn"] === "process.envSet" ? "%env.set" : "%env.unset", n["args"] as IrExpr[], VOID), loc: n["loc"] as SrcLoc });

    if (sites.keyed.length > 0) {
      const v = this.ref("v", iv);
      this.define("%env.put", [["o", own.type], ["k", STRING], ["v", iv]], VOID, [this.whenLive(o, own,
        [this.run1(this.call("%env.set", [k, this.text(v)], VOID))],
        [{ kind: "recordKeySet", obj: o, shapeId: own.type.shapeId, key: k, value: v, loc }])]);
      this.define("%env.drop", [["o", own.type], ["k", STRING]], VOID, [this.whenLive(o, own,
        [this.run1(this.call("%env.unset", [k], VOID))],
        [{ kind: "recordKeyDelete", obj: o, shapeId: own.type.shapeId, key: k, loc }])]);
    }
    for (const n of sites.keyed) {
      const at = n["loc"] as SrcLoc;
      const operands = [n["obj"], n["key"], ...(n["kind"] === "recordKeySet" ? [n["value"]] : [])] as IrExpr[];
      become(n, { kind: "exprStmt", expr: { ...this.call(n["kind"] === "recordKeySet" ? "%env.put" : "%env.drop", operands, VOID), loc: at }, loc: at });
    }

    for (const n of sites.raises) {
      const level = n["level"] as 0 | 1 | 2;
      become(n, { ...this.call(this.raiser(level), [n["value"] as IrExpr], own.type), loc: n["loc"] as SrcLoc });
    }
    for (const n of sites.defines) {
      const d = defines.get(n)!;
      n["body"] = [this.whenLive(d.r, own, this.nodeDefine(d), n["body"] as IrStmt[])];
    }
    for (const n of sites.envReads) {
      const use = envReads.get(n)!;
      // (No use left: the call was dropped as code that cannot run.)
      if (sites.envUses.has(use as unknown as Node)) this.readAtCall(n, use);
    }
  }

  /** The `env` option's read `n`, a call of the helper that makes pairs of
   * a record. Of a live record it answers one text, which no list of pairs
   * is; the call then reads the environment as it is by then. */
  private readAtCall(n: Node, use: IrExpr): void {
    const { loc } = this;
    const pairs = arrayOf(STRING);
    const callee = n["callee"] as string;
    const [record] = n["args"] as IrExpr[];
    const live = record!.type.kind === "record" ? this.live.get(record!.type.shapeId) : undefined;
    if (live === undefined) return;
    const given = `%env.given.${live.type.shapeId}`;
    if (!this.functions.some((f) => f.name === given)) {
      const o = this.ref("o", live.type);
      this.define(given, [["o", live.type]], pairs, [
        ifThen(this.same(o, live), [{ kind: "return", value: { kind: "arrayLit", elems: [str("", loc)], type: pairs, loc }, loc }], loc),
        { kind: "return", value: this.call(callee, [o], pairs), loc },
      ]);
    }
    if (!this.functions.some((f) => f.name === "%env.atCall")) {
      const p = this.ref("p", pairs);
      const length: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: p, args: [], type: F64, loc };
      this.define("%env.atCall", [["p", pairs]], pairs, [
        ifThen(bin("===", length, num(1, loc), loc), [{ kind: "return", value: { kind: "libCall", fn: "process.envPairs", args: [], type: pairs, loc }, loc }], loc),
        { kind: "return", value: p, loc },
      ]);
    }
    n["callee"] = given;
    become(use as unknown as Node, this.call("%env.atCall", [{ ...use }], pairs));
  }

  /** `%env.sync(k)`: the records again hold what the environment holds
   * under `k`. (A name the environment does not take, "" or one with "=",
   * is absent before and after.) */
  private defineSync(iv: IrType): void {
    const { L, loc, own } = this;
    if (iv.kind !== "union") throw new Error("env-live: an environment value is a union");
    const k = this.ref("k", STRING);
    const v = this.ref("v", iv);
    const record = this.ref(own.record, own.type);
    const converted = [...this.live.values()].filter((l) => l !== own);
    this.define("%env.sync", [["k", STRING]], VOID, [
      ifThen(not(this.ref(own.made, BOOL), loc), [{ kind: "return", value: null, loc }], loc),
      this.cutKey(),
      { kind: "varDecl", localId: "v", init: { kind: "libCall", fn: "process.envGet", args: [k], type: iv, loc }, loc },
      {
        kind: "if",
        cond: { kind: "unionIsTag", unionId: iv.unionId, tag: L.armTag(iv.unionId, UNDEFINED_T), negated: false, value: v, type: BOOL, loc },
        then: [{ kind: "recordKeyDelete", obj: record, shapeId: own.type.shapeId, key: k, loc }],
        else_: [{ kind: "recordKeySet", obj: record, shapeId: own.type.shapeId, key: k, value: v, loc }],
        loc,
      },
      ...converted.map((l) => ifThen(this.ref(l.made, BOOL), [this.run1(this.call(this.refresher(l), [this.ref(l.record, l.type), this.converted(l)], VOID))], loc)),
    ], [["v", iv]]);
  }

  /** `k` becomes the name Node writes and looks up for it: `k` up to its
   * first NUL. The records hold that name (the environment's own calls cut
   * it themselves: processb/argv-env.ts, envCut). */
  private cutKey(): IrStmt {
    const { loc } = this;
    const k = this.ref("k", STRING);
    if (!this.functions.some((f) => f.name === "%env.name")) {
      const at = this.ref("at", F64);
      this.define("%env.name", [["k", STRING]], STRING, [
        { kind: "varDecl", localId: "at", init: { kind: "strIntrinsic", method: "indexOf", receiver: k, args: [str("\0", loc)], type: F64, loc }, loc },
        ifThen(bin("<", at, num(0, loc), loc), [{ kind: "return", value: k, loc }], loc),
        { kind: "return", value: { kind: "strIntrinsic", method: "slice", receiver: k, args: [num(0, loc), at], type: STRING, loc }, loc },
      ], [["at", F64]]);
    }
    return { kind: "assign", localId: "k", value: this.call("%env.name", [k], STRING), loc };
  }

  /** The program's lookups by a computed name in a record that may be live:
   * a read, and the two kinds of helper that take the record and a name
   * (has-own.ts, other-key.ts). */
  private cutLookups(): void {
    const { loc } = this;
    const readers = new Map<string, string>();
    for (const fn of [...this.functions]) {
      if (fn.name.startsWith("%env.") || isCopyHelper(fn.name)) continue;
      const [r, k] = fn.params;
      const of = /^%(obj\.hasOwn|rec\.other)\./.test(fn.name) && r!.type.kind === "record" ? this.live.get(r!.type.shapeId) : undefined;
      if (of !== undefined) {
        fn.locals = fn.locals.map((l) => (l.id === k!.localId ? { ...l, mutable: true } : l));
        const key = this.ref(k!.localId, STRING);
        this.cutKey();
        fn.body = [ifThen(this.same(this.ref(r!.localId, r!.type), of), [{ kind: "assign", localId: k!.localId, value: this.call("%env.name", [key], STRING), loc }], loc), ...fn.body];
      }
      eachNode(fn.body, (n) => {
        const live = n["kind"] === "recordKeyGet" ? this.live.get(n["shapeId"] as string) : undefined;
        const key = n["key"] as IrExpr;
        // A helper has cut its own key already, or walks the record's.
        if (live === undefined || (key.kind === "strLit" ? !key.value.includes("\0") : n["overflowOnly"] === true)) return;
        const { shapeId } = live.type;
        const type = n["type"] as IrType;
        const id = `${shapeId} ${JSON.stringify(type)}`;
        const name = readers.get(id) ?? `%env.at.${readers.size}`;
        if (!readers.has(id)) {
          readers.set(id, name);
          const o = this.ref("o", live.type);
          this.define(name, [["o", live.type], ["k", STRING]], type, [
            ifThen(this.same(o, live), [this.cutKey()], loc),
            { kind: "return", value: { kind: "recordKeyGet", obj: o, shapeId, key: this.ref("k", STRING), type, loc }, loc },
          ]);
        }
        become(n, { ...this.call(name, [n["obj"] as IrExpr, key], type), loc: n["loc"] as SrcLoc });
      });
    }
  }

  /** Each helper that copies the live record into another record type
   * answers that type's one record (and process.env's own on the way
   * back). In breadth-first order, so a source comes before what is made
   * of it. */
  private shareConversions(): void {
    const { loc } = this;
    const helpers = this.functions.filter((f) => isCopyHelper(f.name) && f.params.length === 1 && f.params[0]!.type.kind === "record" && f.returnType.kind === "record");
    for (const from of this.live.values()) {
      for (const fn of helpers) {
        const to = fn.returnType as RecordType;
        if ((fn.params[0]!.type as RecordType).shapeId !== from.type.shapeId) continue;
        const convert = this.split(fn);
        let target = this.live.get(to.shapeId);
        if (target === undefined) {
          target = this.hold(to, `%env.as.${this.live.size}`);
          target.convert = { fn: convert, from };
          this.define(target.get, [], to, this.answer(target, this.converted(target)));
        }
        const p = fn.params[0]!;
        const given = this.ref(p.localId, p.type);
        fn.locals = fn.locals.filter((l) => l.id === p.localId);
        fn.body = [
          ifThen(this.same(given, from), [{ kind: "return", value: this.call(target.get, [], to), loc }], loc),
          { kind: "return", value: this.call(convert, [given], to), loc },
        ];
      }
    }
  }

  /** A new conversion of what `l` is made from. */
  private converted(l: Live): IrExpr {
    const { fn, from } = l.convert!;
    return this.call(fn, [this.call(from.get, [], from.type)], l.type);
  }

  /** `%env.fresh.<n>(to, from)`: `to` holds what `from` does, its keys in
   * the same order. */
  private refresher(l: Live): string {
    const { L, loc } = this;
    const { shapeId } = l.type;
    const shape = L.shapes.get(shapeId)!;
    const name = `${l.get.replace("%env.as.", "%env.fresh.")}`;
    const to = this.ref("to", l.type);
    const from = this.ref("from", l.type);
    const keys = this.ref("ks", arrayOf(STRING));
    const i = this.ref("i", F64);
    const key: IrExpr = { kind: "arrayGet", arr: keys, index: i, type: STRING, loc };
    const eachKey = (of: IrExpr, body: IrStmt): IrStmt[] => [
      { kind: "assign", localId: "ks", value: { kind: "recordOvfKeys", obj: of, shapeId, all: true, type: arrayOf(STRING), loc }, loc },
      {
        kind: "for",
        init: { kind: "assign", localId: "i", value: num(0, loc), loc },
        cond: bin("<", i, { kind: "arrIntrinsic", method: "length", receiver: keys, args: [], type: F64, loc }, loc),
        update: { kind: "assign", localId: "i", value: bin("+", i, num(1, loc), loc), loc },
        body: [body],
        loc,
      },
    ];
    const body: IrStmt[] = shape.fields.map((f) => ({ kind: "recordSet", obj: to, shapeId, field: f.name, value: { kind: "recordGet", obj: from, shapeId, field: f.name, type: f.type, loc }, loc }));
    if (shape.indexValue !== undefined) {
      body.push(
        ...eachKey(to, { kind: "recordKeyDelete", obj: to, shapeId, key, overflowOnly: true, loc }),
        ...eachKey(from, { kind: "recordKeySet", obj: to, shapeId, key, value: { kind: "recordKeyGet", obj: from, shapeId, key, overflowOnly: true, type: shape.indexValue, loc }, overflowOnly: true, loc }),
      );
    }
    if (orderedShape(L, shapeId) !== null) body.push(setOrd(to, shapeId, ordOf(from, shapeId, loc), loc), setHi(to, shapeId, hiOf(from, shapeId, loc), loc));
    this.define(name, [["to", l.type], ["from", l.type]], VOID, body, [["ks", arrayOf(STRING)], ["i", F64]]);
    return name;
  }

  /** `%env.raise.<level>(o)`: Object.freeze and its two siblings. */
  private raiser(level: 0 | 1 | 2): string {
    const { loc, own } = this;
    const name = `%env.raise.${level}`;
    const o = this.ref("o", own.type);
    if (!this.functions.some((f) => f.name === name)) {
      this.define(name, [["o", own.type]], own.type, [
        ifThen(this.same(o, own), [throwType(str(RAISE[level], loc), loc)], loc),
        { kind: "return", value: { kind: "typedIntegrity", value: o, level, type: own.type, loc }, loc },
      ]);
    }
    return name;
  }

  /** Node's define on process.env: an assignment, if the descriptor has a
   * value and says true to all three attributes; else its TypeError. */
  private nodeDefine(d: EnvDefine): IrStmt[] {
    const { loc } = this;
    const refuse: IrStmt = this.run1({
      kind: "libCall",
      fn: "error.nodeThrow",
      args: [num(1, loc), str("ERR_INVALID_OBJECT_DEFINE_PROPERTY", loc), str(DEFINE, loc)],
      type: VOID,
      loc,
    });
    const said = ["configurable", "writable", "enumerable"].map((name) => d.attrs.filter((a) => a.key === name).pop());
    if (d.value === null || said.includes(undefined)) return [refuse];
    const all = said.map((a) => truthy(a!.v, loc)).reduce((left, right): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc }));
    return [{ kind: "if", cond: all, then: [this.run1(this.call("%env.set", [d.k, this.text(d.value)], VOID))], else_: [refuse], loc }];
  }

  /** A new live record of `type`, answered by the function `get`. */
  private hold(type: RecordType, get: string): Live {
    const n = this.live.size;
    const l: Live = { type, get, record: `%g.%env.record.${n}`, made: `%g.%env.made.${n}` };
    // Only process.env's own type crosses into a dynamic value.
    this.L.globalsList.push(
      { id: l.record, name: l.record.slice(3), type, mutable: true, ...(n === 0 ? { envRecord: true as const } : {}) },
      { id: l.made, name: l.made.slice(3), type: BOOL, mutable: true },
    );
    this.live.set(type.shapeId, l);
    return l;
  }

  /** The body of a function that answers `l`, made by `init` once. */
  private answer(l: Live, init: IrExpr): IrStmt[] {
    const { loc } = this;
    return [
      ifThen(not(this.ref(l.made, BOOL), loc), [
        { kind: "assign", localId: l.record, value: init, loc },
        { kind: "assign", localId: l.made, value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
      ], loc),
      { kind: "return", value: this.ref(l.record, l.type), loc },
    ];
  }

  /** Moves `fn`'s body to a function of its own; the caller gives it a new one. */
  private split(fn: IrFunction): string {
    const name = `%env.raw${fn.name.slice(fn.name.lastIndexOf("."))}`;
    this.functions.push({ ...fn, name });
    return name;
  }

  private define(name: string, params: [string, IrType][], returnType: IrType, body: IrStmt[], locals: [string, IrType][] = []): void {
    this.functions.push({
      name,
      params: params.map(([id, type]) => ({ localId: id, name: id, type })),
      returnType,
      locals: [...params, ...locals].map(([id, type]) => ({ id, name: id, type, mutable: true })),
      body,
      loc: this.loc,
    });
  }

  private same(o: IrExpr, l: Live): IrExpr {
    return bin("===", o, this.ref(l.record, l.type), this.loc);
  }

  private whenLive(o: IrExpr, l: Live, then: IrStmt[], else_: IrStmt[]): IrStmt {
    return { kind: "if", cond: this.same(o, l), then, else_, loc: this.loc };
  }

  /** What Node stores for a value: its text, "undefined" for undefined. */
  private text(operand: IrExpr): IrExpr {
    return { kind: "toString", operand, type: STRING, loc: this.loc };
  }

  private ref(localId: string, type: IrType): IrExpr {
    return { kind: "varRef", localId, type, loc: this.loc };
  }

  private call(callee: string, args: IrExpr[], type: IrType): IrExpr {
    return { kind: "call", callee, args, type, loc: this.loc };
  }

  private run1(expr: IrExpr): IrStmt {
    return { kind: "exprStmt", expr, loc: this.loc };
  }
}
