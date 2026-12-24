/* The program's lookups in process.env's one record (env-live.ts, GH #1002).
 *
 * Node looks a variable up under its name's part before the first NUL, and
 * the live records are kept under that. So each place where the program
 * asks a record that may be live for a name asks for the name so cut. A
 * record of the program's own keeps its names whole: which one it is, is
 * asked when the program runs. (A dynamic value cuts the name itself:
 * assembler/dyn/env-record.ts.) */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, STRING, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { bin, ifThen, not, num } from "../record-order/ir.js";
import { orderFields } from "../record-order/shape.js";
import { str } from "../integrity-messages.js";
import { eachNode, type Node } from "../thenables/settle-points.js";
import { isCopyHelper } from "../width-copy-tables.js";

export type RecordType = IrType & { kind: "record" };

/** What the lookups need of the pass that keeps the records (EnvLive). */
export interface LiveRecords {
  readonly L: Lowerer;
  readonly loc: SrcLoc;
  readonly functions: readonly IrFunction[];
  /** The live records by type, and process.env's own. */
  readonly live: ReadonlyMap<string, LiveRecord>;
  readonly own: LiveRecord;
  define(name: string, params: [string, IrType][], returnType: IrType, body: IrStmt[], locals?: [string, IrType][]): void;
  ref(localId: string, type: IrType): IrExpr;
  call(callee: string, args: IrExpr[], type: IrType): IrExpr;
  /** Is `o` the live record `l`? */
  same(o: IrExpr, l: LiveRecord): IrExpr;
  /** Cuts the local `k`. */
  cutKey(): IrStmt;
}

/** A live record's type, and the global that holds it. */
interface LiveRecord {
  type: RecordType;
  record: string;
}

/** The generated helpers that take a record and a name the program gave, and
 * look it up: in the live record they ask for the name Node asks for. Each
 * name ends in a number, which a method of a class of the program's own
 * called `rec` or `obj` (`%rec.haskey`) has not. A new helper of the kind
 * belongs here, or on the list of those that must keep the name
 * (wasm-env-live-lookups.test.ts). */
export const NAME_LOOKUP_HELPER = /^%(obj\.hasOwn|rec\.(other|haskey))\.\d+$/;

/** The generated helpers that walk all of a record's fields to list, print,
 * order or copy them, or that have cut the name they were given: a field
 * they read is the field itself. */
const FIELD_WALK_HELPER = /^%((obj|rec|util)\.\w+|ord|accjson)\.\d+$/;

/** The tests, in a lookup helper, whether a name it did not find is one of
 * Object.prototype's. They ask about the name as it was given. */
const PROTO_NAME_TEST = /^%(in\.protomiss|key\.proto)\.\d+$/;

/** Turns the node `n` into `next`, wherever it hangs. */
export function become(n: Node, next: IrExpr | IrStmt): void {
  for (const key of Object.keys(n)) delete n[key];
  Object.assign(n, next);
}

export function cutLookups(at: LiveRecords): void {
  new Lookups(at).run();
}

class Lookups {
  /** The functions that look up, by what they take and answer. */
  private readonly readers = new Map<string, string>();

  constructor(private readonly at: LiveRecords) {}

  /** The program's lookups in a record that may be live: a read by a
   * computed name, also through a union; a read of a declared field whose
   * name has a NUL, and `in` with it where the record's stored key order
   * answers; and the helpers that take a record and a name. (A
   * dynamic value cuts the name itself: assembler/dyn/env-record.ts.) */
  run(): void {
    const { loc } = this.at;
    for (const fn of [...this.at.functions]) {
      if (fn.name.startsWith("%env.") || isCopyHelper(fn.name)) continue;
      if (NAME_LOOKUP_HELPER.test(fn.name)) this.cutHelper(fn);
      const walksFields = FIELD_WALK_HELPER.test(fn.name);
      eachNode(fn.body, (n) => {
        if (n["kind"] === "unionKeyGet") return this.cutRead(n, n["value"] as IrExpr, n["key"] as IrExpr);
        if (n["kind"] === "recordGet") {
          // (A spread's read copies the field, it looks nothing up.)
          if (!walksFields && n["spreadCopy"] !== true) this.cutRead(n, n["obj"] as IrExpr, str(n["field"] as string, n["loc"] as SrcLoc));
          return;
        }
        if (n["kind"] === "arrayGet") {
          if (!walksFields) this.cutOrder(n);
          return;
        }
        const live = n["kind"] === "recordKeyGet" ? this.at.live.get(n["shapeId"] as string) : undefined;
        const key = n["key"] as IrExpr;
        // A helper has cut its own key already, or walks the record's.
        if (live === undefined || (key.kind === "strLit" ? !key.value.includes("\0") : n["overflowOnly"] === true)) return;
        const { shapeId } = live.type;
        const type = n["type"] as IrType;
        const id = `${shapeId} ${JSON.stringify(type)}`;
        const name = this.readers.get(id) ?? `%env.at.${this.readers.size}`;
        if (!this.readers.has(id)) {
          this.readers.set(id, name);
          const o = this.at.ref("o", live.type);
          this.at.define(name, [["o", live.type], ["k", STRING]], type, [
            ifThen(this.at.same(o, live), [this.at.cutKey()], loc),
            { kind: "return", value: { kind: "recordKeyGet", obj: o, shapeId, key: this.at.ref("k", STRING), type, loc }, loc },
          ]);
        }
        become(n, { ...this.at.call(name, [n["obj"] as IrExpr, key], type), loc: n["loc"] as SrcLoc });
      });
    }
  }

  /** A helper of NAME_LOOKUP_HELPER: if its record is the live one, its name
   * is cut before it looks. A name that was cut is none of
   * Object.prototype's, whatever is left of it. */
  private cutHelper(fn: IrFunction): void {
    const { loc } = this.at;
    const r = fn.params.find((p) => p.type.kind === "record" && this.at.live.has(p.type.shapeId));
    if (r === undefined) return;
    const k = fn.params.find((p) => p.type.kind === "string")!;
    const key = this.at.ref(k.localId, STRING);
    const cut = this.at.ref("%env.cut", BOOL);
    const length = (of: IrExpr): IrExpr => ({ kind: "strIntrinsic", method: "length", receiver: of, args: [], type: F64, loc });
    this.at.cutKey();
    const protoTests: Node[] = [];
    eachNode(fn.body, (n) => {
      if (n["kind"] === "call" && PROTO_NAME_TEST.test(n["callee"] as string)) protoTests.push(n);
    });
    for (const n of protoTests) become(n, { kind: "logical", op: "&&", left: not(cut, loc), right: { ...n } as unknown as IrExpr, type: BOOL, loc });
    fn.locals = [
      ...fn.locals.map((l) => (l.id === k.localId ? { ...l, mutable: true } : l)),
      { id: "%env.cut", name: "cut", type: BOOL, mutable: true },
      { id: "%env.named", name: "named", type: STRING, mutable: true },
    ];
    const named = this.at.ref("%env.named", STRING);
    fn.body = [
      { kind: "varDecl", localId: "%env.cut", init: { kind: "boolLit", value: false, type: BOOL, loc }, loc },
      ifThen(this.at.same(this.at.ref(r.localId, r.type), this.at.live.get((r.type as RecordType).shapeId)!), [
        { kind: "varDecl", localId: "%env.named", init: this.at.call("%env.name", [key], STRING), loc },
        { kind: "assign", localId: "%env.cut", value: bin("<", length(named), length(key), loc), loc },
        { kind: "assign", localId: k.localId, value: named, loc },
      ], loc),
      ...fn.body,
    ];
  }

  /** The read `n` of `key` in `obj`, a record or a union with one: if the
   * record is live and the environment has the name Node asks for, the
   * answer is that variable's text. The read itself answers the rest: a
   * name nothing holds is absent in its own type. */
  private cutRead(n: Node, obj: IrExpr, key: IrExpr): void {
    const { L, loc } = this.at;
    const nul = key.kind === "strLit" ? key.value.indexOf("\0") : -1;
    if (key.type.kind !== "string" || (key.kind === "strLit" && nul < 0)) return;
    const type = n["type"] as IrType;
    const text = this.surfaced(type);
    const o = this.at.ref("o", obj.type);
    const live: IrExpr[] = [];
    if (obj.type.kind === "record") {
      const l = this.at.live.get(obj.type.shapeId);
      if (l !== undefined) live.push(this.at.same(o, l));
    } else if (obj.type.kind === "union") {
      const { unionId } = obj.type;
      for (const arm of L.unions.get(unionId)!.arms) {
        const l = arm.kind === "record" ? this.at.live.get(arm.shapeId) : undefined;
        if (l === undefined) continue;
        const tag = L.armTag(unionId, arm);
        live.push({
          kind: "logical", op: "&&", left: { kind: "unionIsTag", unionId, tag, negated: false, value: o, type: BOOL, loc },
          right: this.at.same({ kind: "unionNarrow", unionId, tag, value: o, type: l.type, loc }, l), type: BOOL, loc,
        });
      }
    }
    if (live.length === 0 || text === null) return;
    const fixed = key.kind === "strLit" ? key : null;
    const id = `read ${JSON.stringify([obj.type, type, fixed?.value ?? null])}`;
    const name = this.readers.get(id) ?? `%env.at.${this.readers.size}`;
    if (!this.readers.has(id)) {
      this.readers.set(id, name);
      this.at.cutKey();
      const k = this.at.ref("k", STRING);
      const asked = fixed !== null ? str(fixed.value.slice(0, nul), loc) : this.at.call("%env.name", [k], STRING);
      const read = { ...n, ...(n["kind"] === "recordGet" ? { obj: o } : { value: o, key: fixed ?? k }) } as unknown as IrExpr;
      this.at.define(name, [["o", obj.type], ...(fixed === null ? [["k", STRING] as [string, IrType]] : [])], type, [
        ifThen(live.reduce((left, right): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc })), [
          ...this.ifHeld(asked, text),
        ], loc),
        { kind: "return", value: read, loc },
      ], [["v", L.envValueType()]]);
    }
    become(n, { ...this.at.call(name, fixed === null ? [obj, key] : [obj], type), loc: n["loc"] as SrcLoc });
  }

  /** `n`, if it reads a declared field's place in a live record's key order
   * (0: absent) and the field's name has a NUL: present where the
   * environment has the name Node asks for. */
  private cutOrder(n: Node): void {
    const { L, loc } = this.at;
    const order = n["arr"] as IrExpr;
    const index = n["index"] as IrExpr;
    const l = order.kind === "recordOrder" && order.hi !== true ? this.at.live.get(order.shapeId) : undefined;
    if (l === undefined || order.kind !== "recordOrder" || index.kind !== "numLit") return;
    const field = orderFields(L.shapes.get(order.shapeId)!)[index.value]?.name ?? "";
    if (!field.includes("\0")) return;
    const id = `order ${order.shapeId} ${index.value}`;
    const name = this.readers.get(id) ?? `%env.at.${this.readers.size}`;
    if (!this.readers.has(id)) {
      this.readers.set(id, name);
      const o = this.at.ref("o", l.type);
      this.at.define(name, [["o", l.type]], F64, [
        ifThen(this.at.same(o, l), this.ifHeld(str(field.slice(0, field.indexOf("\0")), loc), () => num(1, loc)), loc),
        { kind: "return", value: { ...n, arr: { ...order, obj: o } } as unknown as IrExpr, loc },
      ], [["v", L.envValueType()]]);
    }
    become(n, { ...this.at.call(name, [order.obj], F64), loc: n["loc"] as SrcLoc });
  }

  /** Returns `answer` of the variable `name`'s text, if there is one. The
   * function has a local `v`. */
  private ifHeld(name: IrExpr, answer: (text: IrExpr) => IrExpr): IrStmt[] {
    const { L, loc, own } = this.at;
    const type = L.envValueType() as IrType & { kind: "union" };
    const at = { unionId: type.unionId, tag: L.armTag(type.unionId, STRING), value: this.at.ref("v", type), loc };
    return [
      { kind: "varDecl", localId: "v", init: { kind: "recordKeyGet", obj: this.at.ref(own.record, own.type), shapeId: own.type.shapeId, key: name, type, loc }, loc },
      ifThen({ kind: "unionIsTag", negated: false, type: BOOL, ...at }, [{ kind: "return", value: answer({ kind: "unionNarrow", type: STRING, ...at }), loc }], loc),
    ];
  }

  /** How a text becomes a value of `type`; null: it never is one. */
  private surfaced(type: IrType): ((text: IrExpr) => IrExpr) | null {
    const { L, loc } = this.at;
    if (type.kind === "string") return (text) => text;
    if (type.kind === "dyn") return (value) => ({ kind: "dynFrom", value, type: DYN, loc });
    if (type.kind !== "union") return null;
    const { unionId } = type;
    const tag = L.armTag(unionId, STRING);
    return tag < 0 ? null : (value) => ({ kind: "unionWrap", unionId, tag, value, type, loc });
  }
}
