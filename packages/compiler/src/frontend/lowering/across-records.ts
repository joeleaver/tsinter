/* Records compared across two unions (exprs/union-equality.ts): the list of
 * places that hand over a record by reference.
 *
 * `===` over two different unions compares references, so it is right only
 * while JavaScript's one object is one record here. Some records are built
 * anew where JavaScript hands over an object it has: `process.env`,
 * `match.groups`, an `emit` argument (GH #706), a class value's statics
 * (GH #670), every checked or width copy (SEMANTICS.md S125). The comparison
 * would answer false for them without a word, so it builds only if every node
 * of the finished program that could be a source of that record type is on
 * the list below. Everything else refuses it by name (SC1090).
 *
 * The list is closed the other way around: a node, a method, a helper or a
 * statement this file doesn't name is taken as a source of copies. Whoever
 * adds one to the IR has nothing to do here, and gets the refusal.
 *
 *   KEEPS    hands on, stores or reads back the reference it was given. Its
 *            type may contain the record type. Where it runs a function of
 *            the program (calls, constructors), that body is on the same
 *            walk.
 *   READS    only looks at its operands and answers no such record.
 *   others   may build the record from anything: refused when the node's own
 *            type contains the record type (an array, a promise, a function,
 *            a class with such a field or method …), when an operand's does
 *            (a listener handed to the runtime gets its arguments from
 *            there; a container handed to dynamic code can get elements from
 *            there), or when it names a function that takes or returns one.
 *
 * A function taking such a record that no node on the list names can only be
 * called by the runtime: refused too.
 *
 * A record literal is a source by itself: one the program wrote is a new
 * object in JavaScript too (`Lowerer.writtenRecords`), one the compiler made
 * is a copy unless its type is another. What its fields hold are operands,
 * each on the walk. */
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { typeEquals, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { thenableSlotOf } from "../types/thenable-slot.js";
import type { Lowerer } from "./lowerer.js";
import { NARROW_FIRST } from "./surfaces/syntax.js";

type Role = "keeps" | "reads" | "unknown";
type Node = Record<string, unknown>;

/** Array, Map and Set methods that move references: the vector and the hash
 * table store what they are given. (Not here: the sorts, which call back.) */
const ARRAY_KEEPS: ReadonlySet<string> = new Set(["length", "push", "pushSpread", "pop", "shift", "slice", "splice", "indexOf", "includes"]);
const MAP_KEEPS: ReadonlySet<string> = new Set(["get", "set", "has", "delete", "size", "clear", "iterCount", "iterLive", "iterKey", "iterValue", "iterEnter", "iterExit"]);
const SET_KEEPS: ReadonlySet<string> = new Set(["add", "has", "delete", "size", "clear", "iterCount", "iterLive", "iterKey", "iterEnter", "iterExit", "toArray"]);

/** The walk over one finished program. */
export class RecordSources {
  private readonly byName: ReadonlyMap<string, IrFunction>;
  private readonly answers = new Map<string, boolean>();
  private readonly contained = new Map<string, boolean>();
  /** The record type asked about, by shape id. */
  private shapeId = "";
  private localTypes: ReadonlyMap<string, IrType> = new Map();
  private readonly globalTypes: ReadonlyMap<string, IrType>;
  /** The functions a node on the list calls or makes a value of. */
  private readonly called = new Set<string>();

  constructor(private readonly L: Lowerer, private readonly functions: readonly IrFunction[]) {
    this.byName = new Map(functions.map((f) => [f.name, f]));
    this.globalTypes = new Map(L.globalsList.map((g) => [g.id, g.type]));
    for (const f of functions) this.noteCalls(f.body);
  }

  /** Is every source of records of this shape on the list? */
  keepReferences(shapeId: string): boolean {
    let answer = this.answers.get(shapeId);
    if (answer === undefined) {
      this.shapeId = shapeId;
      this.contained.clear();
      answer = this.functions.every((f) => {
        // Only the runtime can be what calls it, with records of its own.
        if (!this.called.has(f.name) && f.params.some((p) => this.contains(p.type))) return false;
        this.localTypes = new Map([...f.params, ...(f.captures ?? [])].map((p) => [p.localId, p.type] as const).concat(f.locals.map((l) => [l.id, l.type])));
        return this.kept(f.body);
      });
      this.answers.set(shapeId, answer);
    }
    return answer;
  }

  private noteCalls(n: unknown): void {
    if (n === null || typeof n !== "object") return;
    const e = n as IrExpr;
    if (e.kind === "call") this.called.add(e.callee);
    else if (e.kind === "closure") this.called.add(e.fnName);
    else if (e.kind === "orDefault" && e.retag !== undefined) this.called.add(e.retag);
    else if (e.kind === "new" || e.kind === "classRef") this.called.add(`%${e.className}.constructor`);
    else if (e.kind === "virtualCall") for (const c of [this.declarer(e.className, e.method), ...this.below(e.className)]) this.called.add(`%${c}.${e.method}`);
    for (const v of Object.values(n)) this.noteCalls(v);
  }

  /** The walk: `n` is a node, a list, or a plain carrier of nodes (a literal's
   * field, a switch case). */
  private kept(n: unknown): boolean {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every((x) => this.kept(x));
    const r = n as Node;
    // (A type in a node's attribute has a kind and no place in the source.)
    if (typeof r["kind"] === "string" && r["loc"] !== undefined) {
      if (!(r["type"] !== undefined ? this.keptExpr(n as IrExpr) : this.keptStmt(n as IrStmt))) return false;
    }
    return Object.entries(r).every(([key, v]) => key === "type" || key === "loc" || this.kept(v));
  }

  private keptExpr(e: IrExpr): boolean {
    switch (this.roleOf(e)) {
      case "keeps":
        return true;
      case "reads":
        return !this.contains(e.type);
      case "unknown":
        return !this.contains(e.type) && !this.touches(e);
    }
  }

  /** Does an operand of `e`, or a function it names, deal in the record? */
  private touches(e: object): boolean {
    return Object.entries(e).some(([key, v]) => key !== "type" && key !== "loc" && this.deals(v));
  }

  private deals(v: unknown): boolean {
    if (typeof v === "string") {
      const f = this.byName.get(v);
      return f !== undefined && (this.contains(f.returnType) || f.params.some((p) => this.contains(p.type)));
    }
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some((x) => this.deals(x));
    const r = v as Node;
    if (typeof r["kind"] !== "string") return Object.values(r).some((x) => this.deals(x));
    return r["type"] !== undefined && this.contains(r["type"] as IrType);
  }

  private roleOf(e: IrExpr): Role {
    switch (e.kind) {
      // A slot, or the value an operand or a branch answers.
      case "varRef":
      case "assignExpr":
      case "ternary":
      case "logical":
      case "nullish":
      case "optChain":
      case "chainRecv":
      case "seqExpr":
      case "slotUndef":
      // A stored reference, read back.
      case "recordGet":
      case "arrayGet":
      case "unionDisc":
      // The tag or the static type changes, the payload doesn't.
      case "unionWrap":
      case "unionNarrow":
      case "upcast":
      case "downcast":
      // A new container of the references given: the array, Map or Set is
      // not the record.
      case "arrayLit":
      case "mapNew":
      case "setNew":
      // A function or class of the program as a value, and a call through a
      // function value. (The runtime's own functions are made by nodes not
      // named here.)
      case "classRef":
      case "closure":
      case "selfRef":
      case "callValue":
      // An async function settles its promise with the reference it returns.
      case "awaitExpr":
        return "keeps";
      case "recordLit":
        return e.type.kind !== "record" || (e.type.shapeId === this.shapeId && !this.L.writtenRecords.has(e)) ? "unknown" : "keeps";
      // Functions whose body this walk reads: the program's, and every
      // helper lowered to IR.
      case "call":
        return this.byName.has(e.callee) ? "keeps" : "unknown";
      case "orDefault":
        return e.retag === undefined || this.byName.has(e.retag) ? "keeps" : "unknown";
      case "new":
        return this.byName.has(`%${e.className}.constructor`) ? "keeps" : "unknown";
      case "virtualCall":
        return this.byName.has(`%${this.declarer(e.className, e.method)}.${e.method}`) ? "keeps" : "unknown";
      // (A runtime class may build what its member answers.)
      case "fieldGet":
        return this.L.classes.has(e.className) && !e.className.startsWith("%") ? "keeps" : "unknown";
      // A read into a dynamic slot boxes whatever field the key names.
      case "recordKeyGet":
        return this.contains(e.type) ? "keeps" : e.type.kind === "dyn" || e.type.kind === "jsval" ? "unknown" : "reads";
      case "arrIntrinsic":
        return ARRAY_KEEPS.has(e.method) ? "keeps" : "unknown";
      case "mapIntrinsic":
        return MAP_KEEPS.has(e.method) ? "keeps" : "unknown";
      case "setIntrinsic":
        return SET_KEEPS.has(e.method) ? "keeps" : "unknown";
      case "bin":
      case "toBool":
      case "isUndef":
      case "arrHasUndef":
      case "recordOrder":
      case "unionIsTag":
      case "unionEq":
      case "instanceOf":
      case "fieldIncDec":
      case "jsonStringify":
        return "reads";
      default:
        return "unknown";
    }
  }

  private keptStmt(s: IrStmt): boolean {
    switch (s.kind) {
      case "varDecl":
      case "assign":
      case "exprStmt":
      case "return":
      case "rethrow":
      case "arraySet":
      case "bytesSet":
      case "fieldSet":
      case "recordSet":
      case "recordOrderSet":
      case "if":
      case "while":
      case "doWhile":
      case "for":
      case "switch":
      case "block":
      case "break":
      case "continue":
      case "runtimeFence":
        return true;
      // The loop variable takes the array's elements as they are.
      case "forOf": {
        const local = this.typeOfLocal(s.localId);
        return s.iterable.type.kind === "array" && local !== undefined && typeEquals(local, s.iterable.type.elem);
      }
      // A write of a dynamic value is checked into a declared field's type.
      case "recordKeySet":
        return !this.contains(s.obj.type) || this.contains(s.value.type);
      case "recordKeyDelete":
        return true;
      // What is thrown comes out dynamic: an array of the records could be
      // given others there.
      case "throw":
        return !this.contains(s.value.type);
      // Whatever reads the caught value as a record is a node of its own.
      case "tryCatch": {
        const local = s.catchLocalId === null ? undefined : this.typeOfLocal(s.catchLocalId);
        return s.catchLocalId === null || (local !== undefined && !this.contains(local));
      }
      default:
        return false;
    }
  }

  private typeOfLocal(id: string): IrType | undefined {
    return this.localTypes.get(id) ?? this.globalTypes.get(id);
  }

  /** The class on `className`'s chain whose body of `method` a call on it
   * finds first, or any subclass's when none above has one (abstract). */
  private declarer(className: string, method: string): string {
    for (let c = this.L.classes.get(className) ?? null; c !== null; c = c.base) if (this.byName.has(`%${c.def.name}.${method}`)) return c.def.name;
    return this.below(className).find((c) => this.byName.has(`%${c}.${method}`)) ?? className;
  }

  /** The names of every class below `className`. */
  private below(className: string): string[] {
    const classes = [...(this.L.classes.get(className)?.subclasses ?? [])];
    for (const c of classes) classes.push(...c.subclasses);
    return classes.map((c) => c.def.name);
  }

  /** Is the record type `t`, or anywhere inside it? */
  private contains(t: IrType): boolean {
    const key = JSON.stringify(t);
    let answer = this.contained.get(key);
    if (answer === undefined) this.contained.set(key, (answer = this.reaches(t, new Set())));
    return answer;
  }

  private reaches(t: IrType, seen: Set<string>): boolean {
    const any = (ts: Iterable<IrType>): boolean => [...ts].some((x) => this.reaches(x, seen));
    const once = (key: string): boolean => !seen.has(key) && seen.add(key) !== undefined;
    switch (t.kind) {
      case "record": {
        if (t.shapeId === this.shapeId) return true;
        const shape = this.L.shapes.get(t.shapeId);
        return once(t.shapeId) && (shape === undefined || any([...shape.fields.map((f) => f.type), ...(shape.indexValue !== undefined ? [shape.indexValue] : [])]));
      }
      case "union":
        return once(t.unionId) && any(this.L.unions.get(t.unionId)?.arms ?? []);
      // An instance, or the class that builds them: what its fields hold and
      // its functions take, its subclasses' too.
      case "object":
      case "classval": {
        if (!once(`class ${t.className}`)) return false;
        const info = this.L.classes.get(t.className);
        if (info === undefined) return !t.className.startsWith("%"); // (a runtime class)
        const functions = [info.ctorParams, ...[...info.methods.values(), ...(info.staticMethods?.values() ?? [])].map((m) => m.params)].flat();
        const returns = [...info.methods.values(), ...(info.staticMethods?.values() ?? [])].map((m) => m.ret);
        return any([...info.fields.values(), ...info.staticFields.map((f) => f.type), ...functions.map((p) => p.type), ...returns]) ||
          any([...(info.base !== null ? [info.base] : []), ...info.subclasses].map((c): IrType => ({ kind: "object", className: c.def.name })));
      }
      case "func":
        return any([...t.params, t.ret]);
      case "array":
      case "set":
        return this.reaches(t.elem, seen);
      case "map":
        return any([t.key, t.value]);
      case "promise":
        return this.reaches(t.inner, seen);
      case "generator":
        return any([t.yieldT, t.retT, t.nextT]);
      // A `() => void` call's value leaves as a dynamic value, or as what a
      // promise adopts: only a void thenable is held as the record it is.
      case "voidResult":
        return thenableSlotOf(this.L, { kind: "record", shapeId: this.shapeId })?.inner.kind === "void";
      // Scalars, and the runtime's own handles. A dynamic value leaves the
      // dynamic world only through a node with a type of its own.
      case "f64": case "string": case "bool": case "bigint": case "symbol":
      case "undefinedT": case "nullT": case "void":
      case "dyn": case "jsval": case "caught":
      case "regex": case "bytes": case "arraybuffer": case "url": case "searchParams":
      case "stats": case "spawnRes": case "child": case "childStream": case "procStream":
      case "netServer": case "netSocket": case "http2Session": case "http2Stream": case "dgramSocket":
      case "testCtx": case "httpReq": case "httpRes": case "httpClientReq":
      case "fsWatcher": case "fileHandle": case "secureCtx":
        return false;
      default:
        return true;
    }
  }
}

/** The arms an operand of a comparison across unions had before it was
 * tagged for the union of both sides' arms. */
function armsBefore(L: Lowerer, e: IrExpr, byName: ReadonlyMap<string, IrFunction>): readonly IrType[] {
  const retag = e.kind === "call" && /^%union\.retag\.\d+$/.test(e.callee) ? byName.get(e.callee)?.params[0]?.type : undefined;
  const t = e.kind === "unionWrap" ? e.value.type : (retag ?? e.type);
  return t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
}

/** Refuses every comparison across unions (`across`) in which a record
 * could meet an object, and that record's type has a source off the list. */
export function judgeRecordsAcross(L: Lowerer, functions: readonly IrFunction[]): void {
  const found: (IrExpr & { kind: "unionEq" })[] = [];
  const collect = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if ((n as Node)["kind"] === "unionEq" && (n as Node)["across"] === true) found.push(n as (typeof found)[number]);
    for (const v of Object.values(n)) collect(v);
  };
  for (const f of functions) collect(f.body);
  if (found.length === 0) return;

  const byName = new Map(functions.map((f) => [f.name, f]));
  const sources = new RecordSources(L, functions);
  const refused: SrcLoc[] = [];
  for (const { left, right, loc } of found) {
    const [l, r] = [armsBefore(L, left, byName), armsBefore(L, right, byName)];
    const meets = (other: readonly IrType[]): boolean => other.some((a) => a.kind === "record" || a.kind === "object");
    const records = [...(meets(r) ? l : []), ...(meets(l) ? r : [])].filter((a) => a.kind === "record");
    if (records.every((a) => sources.keepReferences(a.shapeId))) continue;
    if (refused.some((x) => x.file === loc.file && x.start === loc.start && x.end === loc.end)) continue;
    refused.push(loc);
    L.pushDiag(unsupportedDiag("SC1090", loc, `comparisons of union-typed values (${NARROW_FIRST}; the program has records of a compared type that may be copies of the object JavaScript shares, SEMANTICS.md S125)`));
  }
}
