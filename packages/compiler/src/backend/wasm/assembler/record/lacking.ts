/* Assembler part: the records that lack the key of a plain field
 * (SEMANTICS.md S119 (i), GH #1421).
 *
 * A plain field's slot holds the same undefined for a key that was stored so
 * and for one that is not there. A record made without some of its keys is
 * therefore of a struct type of its own, a subtype of its shape's: the same
 * fields, then the marks, one bit a field, 32 fields to an i32. The key of a
 * field is missing if its slot holds undefined AND the record is of that
 * subtype AND its mark is set. Everything else is there, so a store nobody
 * noted is right, and a record that lacks nothing costs nothing (a copy that is
 * only used by its fields apart: `byField`, below). A store of undefined takes
 * the mark away; one of a value need not.
 *
 * Being of the subtype never means that a key is missing, and the subtype may
 * get subtypes of its own: ask with a type test and the mark, never by
 * comparing types.
 *
 * A key created late comes last in Node, and here at its type's place, like
 * any other key of a record without an order of its own (SEMANTICS.md S041).
 *
 * Copies of records are lacking-copies.ts's.
 *
 * `lackingStruct` is the one way to the subtype. Code that leaves something out
 * because no record of a shape lacks a key asks `mayLack` first; where such a
 * record was made after all, `misjudged` names the shapes and the module is
 * emitted again (emitter.ts). So a set of shapes told too small costs an
 * emission, never an answer. It goes by struct type: shapes of one layout
 * share theirs.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr, IrFunction, IrRecordShape, IrType, SrcLoc } from "../../../../ir/nodes.js";
import { isPlainField } from "../../../../ir/copied-keys.js";
import { isPresent, presentLocals } from "../../../shared/missing/proof.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr, WFunction, WStmt } from "../../smb/wir.js";
import type { RecordInfo } from "../state.js";
import { emitRecordFieldGet, emitRecordFieldInit, emitRecordNewDefault, recordAllocStruct } from "./fields.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** What one emission knows of the records that lack a key. */
export class LackingKeys {
  /** By a shape's struct type, the subtype. */
  readonly types = new Map<number, number>();
  /** The struct types a record lacking a key is made of. */
  private readonly made = new Set<number>();
  /** By struct type, the shapes taken to lack nothing. */
  private readonly trusted = new Map<number, Set<string>>();

  /** `shapes`: those told to lack keys. `copiedFrom`: those whose copies the
   * module's marks (key-copies.ts) take to lack nothing. */
  constructor(readonly shapes: ReadonlySet<string> = new Set(), readonly copiedFrom: ReadonlySet<string> = new Set()) {}

  may(struct: number, shapeId: string): boolean {
    if (this.shapes.has(shapeId) || this.made.has(struct)) return true;
    let ids = this.trusted.get(struct);
    if (ids === undefined) this.trusted.set(struct, (ids = new Set()));
    ids.add(shapeId);
    return false;
  }

  makes(struct: number): void {
    this.made.add(struct);
  }

  /** The shapes taken to lack nothing of which a record that does was made. */
  misjudged(structOf: (shapeId: string) => number | null): string[] {
    const copied = [...this.copiedFrom].filter((id) => this.made.has(structOf(id) ?? -1));
    return [...copied, ...[...this.made].flatMap((struct) => [...(this.trusted.get(struct) ?? [])])];
  }
}

/** A plain field whose key may be missing, of the record an expression reads
 * it from or of the one in a local. */
export type AskedField =
  | { read: WExpr & { kind: "recordGet" } }
  | { local: number; info: RecordInfo; shapeId: string; field: string; type: IrType };

/** The field an `undef.fieldAbsent` asks about: its argument is `isUndef` of
 * the field's read (the frontend's plainFieldPresent and dual-pass.ts's
 * presenceHelper; key-copies.ts). */
export function askedField(arg: WExpr): AskedField {
  const read = arg.kind === "isUndef" ? (arg.operand as WExpr) : null;
  if (read?.kind !== "recordGet") throw new Error(`wasm emitter bug: a question of a key asked of ${(read ?? arg).kind}, not of a record's field`);
  return { read };
}

/** Where a field's mark is: which word past the shape's own fields, and how
 * far up in it. */
export function keyMark(info: RecordInfo, field: string): { word: number; shift: number } {
  const at = info.tuple ? Number(field) : info.fieldIndex.get(field);
  if (at === undefined) throw new Error(`wasm emitter bug: record field ${field} not on its shape`);
  return { word: at >> 5, shift: at & 31 };
}

const markWords = (shape: IrRecordShape): number => Math.ceil(shape.fields.length / 32);

/** Can the value put into a slot be its undefined? Its type doesn't say: an
 * element read past an array's end is one of a number[]. `there`: the locals
 * that never hold it. (isPresent knows the values that are objects or texts.) */
function mayBeUndef(v: IrExpr, there: ReadonlySet<string>): boolean {
  switch (v.kind) {
    case "numLit": case "boolLit": case "bin": case "unary": case "toBool": case "strEq": case "strCmp":
    case "unionIsTag": case "isUndef": case "classRef":
      return false;
    case "ternary":
      return mayBeUndef(v.then, there) || mayBeUndef(v.else_, there);
    case "seqExpr":
      return mayBeUndef(v.result, there);
    case "assignExpr":
      return mayBeUndef(v.value, there);
    default:
      return !isPresent(v, there);
  }
}

/** A record made from its values, with its marks: the one maker of records
 * that lack a key, with emitNewRuntimeRecord. Without `byField` it is made as
 * any other of its shape, and only one that lacks a key in the end is made
 * again, of the subtype (lackingCloseFn): nobody holds it before `make`. */
export class RecordParts {
  /** The local that holds the record. */
  readonly rec: number;
  /** The marks, a local a word. */
  private readonly words: number[] = [];

  private readonly byField: boolean;

  /** `marks` false: no key will be said to be missing. `made`: the local of a
   * record made before, whose values are there. `byField`: reads and writes of
   * its fields follow, and calls that take it (key-copies.ts). Then it is of
   * the subtype from the start and its marks are stored into it, so that it
   * stays one record in one local, and an engine can leave it out altogether. */
  constructor(
    private readonly asm: Assembler,
    private readonly c: Code,
    private readonly info: RecordInfo,
    private readonly shape: IrRecordShape,
    newLocal: (t: ValType) => number,
    given: { marks?: boolean; made?: number; byField?: boolean } = {},
  ) {
    this.byField = given.byField === true;
    for (let i = 0; given.marks !== false && i < markWords(shape); i++) {
      this.words.push(newLocal(I32));
      c.i32Const(0);
      c.localSet(this.words[i]!);
    }
    if (given.made !== undefined) {
      this.rec = given.made;
      return;
    }
    const struct = this.byField ? asm.lackingStruct(info, shape, "made") : recordAllocStruct(info);
    this.rec = newLocal({ kind: "ref", nullable: true, typeIndex: struct });
    if (this.byField) c.structNewDefault(struct);
    else emitRecordNewDefault(c, info);
    c.localSet(this.rec);
    // A shape with an index signature starts with an empty map, before any
    // value is evaluated.
    if (info.overflow !== null) {
      c.localGet(this.rec);
      c.call(asm.maps.new_(info.overflow));
      c.structSet(recordAllocStruct(info), shape.fields.length);
    }
  }

  /** The field's value, which `push` leaves on the stack. */
  put(field: string, push: () => void): void {
    this.c.localGet(this.rec);
    push();
    emitRecordFieldInit(this.c, this.info, field);
  }

  /** [is the field's key missing (0 or 1)] → []. */
  mark(field: string): void {
    const { word, shift } = keyMark(this.info, field);
    this.c.i32Const(shift);
    this.c.i32Shl();
    this.markAll(word);
  }

  /** [marks of the word] → []. */
  markAll(word: number): void {
    const { c, words } = this;
    if (words[word] === undefined) throw new Error("wasm emitter bug: a mark for a record taken to lack nothing");
    c.localGet(words[word]);
    c.i32Or();
    c.localSet(words[word]);
  }

  /** [] → [the map of the keys the type does not name]. */
  overflowMap(): void {
    this.c.localGet(this.rec);
    this.c.structGet(recordAllocStruct(this.info), this.shape.fields.length);
  }

  /** The key is missing. */
  missing(field: string): void {
    this.c.i32Const(1);
    this.mark(field);
  }

  /** [] → [record]. */
  make(): void {
    const { asm, c, info, shape, rec, words } = this;
    if (this.byField) {
      const own = asm.mb.structFields(recordAllocStruct(info)).length;
      words.forEach((w, i) => {
        c.localGet(rec);
        c.localGet(w);
        c.structSet(asm.lackingStruct(info, shape, "made"), own + i);
      });
    } else if (words.length > 0) {
      words.forEach((w, i) => {
        c.localGet(w);
        if (i > 0) c.i32Or();
      });
      c.ifVoid();
      c.localGet(rec);
      for (const w of words) c.localGet(w);
      c.call(asm.lackingCloseFn(info, shape));
      c.localSet(rec);
      c.end();
    }
    c.localGet(rec);
  }
}

export const recordLackingPart = {
  /** The struct type of a record of the shape that lacks a key: the only way
   * to it. `use`: such a record is made, or only asked about. */
  lackingStruct(info: RecordInfo, shape: IrRecordShape, use: "made" | "asked"): number {
    if (!shape.fields.some((f) => isPlainField(f.type))) throw new Error(`wasm emitter bug: shape ${shape.id} has no plain field whose key could be missing`);
    const base = recordAllocStruct(info);
    if (use === "made") this.lacking.makes(base);
    let made = this.lacking.types.get(base);
    if (made === undefined) {
      const words = Array.from({ length: markWords(shape) }, () => ({ storage: I32, mutable: true }));
      this.mb.openStruct(base);
      // Final, so that asking a whole record is one comparison. Of an open type
      // wasmtime asks a library function whenever the types differ: 3-5 ns a
      // copy. Whoever extends it opens it (openStruct), for that shape alone.
      made = this.mb.subStructType(`lacking:${base}`, [...this.mb.structFields(base), ...words], base);
      this.lacking.types.set(base, made);
    }
    return made;
  },

  /** `%w.lack.close`: (a record just made, its marks) → the same record, of
   * the subtype. */
  lackingCloseFn(info: RecordInfo, shape: IrRecordShape): number {
    const lack = this.lackingStruct(info, shape, "made");
    const key = `%w.lack.close.${lack}`;
    const hit = this.lackingFns.get(key);
    if (hit !== undefined) return hit;
    const base = recordAllocStruct(info);
    const ref: ValType = { kind: "ref", nullable: true, typeIndex: base };
    const words = markWords(shape);
    const idx = this.mb.declareFunc(this.mb.funcType([ref, ...Array.from({ length: words }, () => I32)], [ref]), key);
    this.lackingFns.set(key, idx);
    const c = new Code();
    this.mb.structFields(base).forEach((f, i) => {
      if (typeof f.storage === "string") throw new Error(`wasm emitter bug: a packed slot in a record of shape ${shape.id}`);
      c.localGet(0);
      c.structGet(base, i);
    });
    for (let i = 0; i < words; i++) c.localGet(1 + i);
    c.structNew(lack);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** Can a record of the shape lack a key in this emission? Whoever leaves
   * something out on a "no" is told where it was wrong (the header). */
  mayLack(info: RecordInfo, shapeId: string): boolean {
    return this.undefSlots && this.lacking.may(recordAllocStruct(info), shapeId);
  },

  /** `%w.lack.mark.<word>.<shift>`: (record) → the field's mark; 0 for a
   * record that is not of the subtype, null too. */
  lackingMarkFn(info: RecordInfo, shape: IrRecordShape, field: string): number {
    const { word, shift } = keyMark(info, field);
    const lack = this.lackingStruct(info, shape, "asked");
    const key = `%w.lack.mark.${word}.${shift}.${lack}`;
    const hit = this.lackingFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([{ kind: "ref", nullable: true, typeIndex: info.struct }], [I32]), key);
    this.lackingFns.set(key, idx);
    const c = new Code();
    this.emitMarkWord(c, info, lack, 0, word);
    c.i32Const(shift);
    c.i32ShrU();
    c.i32Const(1);
    c.i32And();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** [] → [a word of the marks of the record in `rec`]: 0 for one that is not
   * of the subtype, null too. */
  emitMarkWord(c: Code, info: RecordInfo, lack: number, rec: number, word: number): void {
    c.localGet(rec);
    c.refTest(lack);
    c.ifResult(I32);
    c.localGet(rec);
    c.refCast(lack);
    c.structGet(lack, this.mb.structFields(recordAllocStruct(info)).length + word);
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** Is the key of the plain field missing? Leaves 0 or 1. Everything that
   * asks does it here. */
  emitFieldAbsent(asked: AskedField, into?: Code): void {
    const code = into ?? this.fn.code;
    if ("local" in asked) {
      const { info, shapeId, field, type, local } = asked;
      if (!this.mayLack(info, shapeId)) {
        code.i32Const(0);
        return;
      }
      code.localGet(local);
      emitRecordFieldGet(code, info, field);
      this.emitAbsentIfUndef(code, info, shapeId, field, type, local);
      return;
    }
    const { read } = asked;
    const info = this.recordInfo(read.shapeId, read.loc, false);
    const rt = this.mapType(read.obj.type, read.loc);
    if (info === null || rt === null) {
      code.unreachable();
      return;
    }
    // A copy of a record that is not there copies no key (expr/collections.ts
    // reads the slot's undefined of it).
    const maybeNone = read.spreadCopy === true && this.undefSlots && !this.recvProven(read.obj as WExpr);
    const lacks = this.mayLack(info, read.shapeId);
    if (!lacks && !maybeNone) {
      code.i32Const(0);
      return;
    }
    const o = this.acquireScratch(rt);
    // The test of the record is an operand's, so the question itself never
    // throws (runtime-throws/date-bytes.ts).
    const tested = this.undefSlots && !maybeNone && !this.recvProven(read.obj as WExpr);
    this.walkExpr(tested ? { kind: "present", value: read.obj, why: { read: read.field }, type: read.obj.type, loc: read.loc } : read.obj);
    code.localSet(o);
    if (maybeNone) {
      code.localGet(o);
      code.refIsNull();
    }
    if (lacks) {
      if (maybeNone) {
        this.openIfResult(I32);
        code.i32Const(1);
        code.else_();
      }
      code.localGet(o);
      if (info.tuple) this.emitTupleGetInline(info, read.field, read.single === true);
      else emitRecordFieldGet(code, info, read.field);
      this.emitAbsentIfUndef(code, info, read.shapeId, read.field, read.type, o);
      if (maybeNone) this.close();
    }
    this.releaseScratch(rt, o);
  },

  /** [the field's value] → [is its key missing in the record in `rec`]. */
  emitAbsentIfUndef(code: Code, info: RecordInfo, shapeId: string, field: string, type: IrType, rec: number): void {
    this.emitIsUndefOnStack(type, code);
    code.ifResult(I32);
    code.localGet(rec);
    code.call(this.lackingMarkFn(info, this.recordShapes.get(shapeId)!, field));
    code.else_();
    code.i32Const(0);
    code.end();
  },

  /** Is the value, one of the type in the current function, surely not its
   * slot's undefined? */
  neverUndef(type: IrType, value: WExpr): boolean {
    if (type.kind === "f64" && this.isSureValue(value)) return true;
    const there = (this.fn.there ??= presentLocals(this.fn.fn as unknown as IrFunction, (v, locals) => !mayBeUndef(v, locals)));
    return !mayBeUndef(value as IrExpr, there);
  },

  /** Does a store into the field have to say that the key is there now? */
  storeMayCreateKey(info: RecordInfo, shapeId: string, type: IrType, value: WExpr | null): boolean {
    if (!isPlainField(type)) return false;
    if (value !== null && this.undefSlots && this.neverUndef(type, value)) return false;
    return this.mayLack(info, shapeId);
  },

  /** The locals of a function that hold a copy with its marks in place
   * (`byField`) and never anything else, by the copy's struct type: the local
   * is declared of it, so a store into the copy needs no type test. Where the
   * declaration became an assignment (smb/hoist.ts), and for a param or a
   * boxed local, nothing changes. */
  markedLocals(fn: WFunction, isParam: (localId: string) => boolean): Map<string, number> {
    const marked = new Map<string, number>();
    if (this.lacking.shapes.size === 0) return marked;
    const other = new Set<string>();
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      const e = n as WExpr | WStmt;
      if (e.kind === "varDecl" && e.init?.kind === "recordLit" && e.init.byField === true && e.init.type.kind === "record" && !marked.has(e.localId)) {
        const info = this.recordInfo(e.init.type.shapeId, e.loc, false);
        if (info === null || info.tuple) other.add(e.localId);
        else marked.set(e.localId, this.lackingStruct(info, this.recordShapes.get(e.init.type.shapeId)!, "made"));
      } else if ("localId" in e && e.kind !== "varRef") other.add(e.localId as string);
      for (const [key, x] of Object.entries(e)) if (key !== "type" && key !== "loc") visit(x);
    };
    visit(fn.body);
    const locals = new Map(fn.locals.map((l) => [l.id, l]));
    for (const id of marked.keys()) if (other.has(id) || isParam(id) || !locals.has(id) || locals.get(id)!.boxed === true) marked.delete(id);
    return marked;
  },

  /** The local of `markedLocals` that the expression reads, and its struct
   * type. */
  markedLocal(e: WExpr): { local: number; struct: number } | null {
    if (e.kind === "present") return this.markedLocal(e.value as WExpr);
    if (e.kind !== "varRef") return null;
    const struct = this.fn.marked.get(e.localId);
    return struct === undefined ? null : { local: this.localIndex(e.localId), struct };
  },

  /** emitKeyStored for the copy in one of `markedLocals`: with no branch, which
   * can keep V8 from leaving the copy out (measured, GH #1421). */
  emitOwnKeyStored(code: Code, info: RecordInfo, own: { local: number; struct: number }, field: string, type: IrType, value: number): void {
    const { word, shift } = keyMark(info, field);
    const slot = this.mb.structFields(recordAllocStruct(info)).length + word;
    code.localGet(own.local);
    code.localGet(own.local);
    code.structGet(own.struct, slot);
    code.localGet(value);
    this.emitIsUndefOnStack(type, code);
    code.i32Const(shift);
    code.i32Shl();
    code.i32Const(-1);
    code.i32Xor();
    code.i32And();
    code.structSet(own.struct, slot);
  },

  /** After a store of the value in `value`: an undefined one leaves the key
   * there all the same. (Any other shows it by itself.) Here, not in a function:
   * a record that is only stored into has to be handed to nobody. */
  emitKeyStored(code: Code, info: RecordInfo, shapeId: string, field: string, type: IrType, rec: number, value: number): void {
    code.localGet(value);
    this.emitIsUndefOnStack(type, code);
    code.ifVoid();
    const { word, shift } = keyMark(info, field);
    const lack = this.lackingStruct(info, this.recordShapes.get(shapeId)!, "asked");
    const slot = this.mb.structFields(recordAllocStruct(info)).length + word;
    const own = (): void => {
      code.localGet(rec);
      code.refCast(lack);
    };
    code.localGet(rec);
    code.refTest(lack);
    code.ifVoid();
    own();
    own();
    code.structGet(lack, slot);
    code.i32Const(~(1 << shift));
    code.i32And();
    code.structSet(lack, slot);
    code.end();
    code.end();
  },

  /** `%w.lack.missing.<word>`: (record) → its marks in the word whose slots
   * hold undefined. */
  missingKeysFn(info: RecordInfo, shape: IrRecordShape, word: number): number {
    const lack = this.lackingStruct(info, shape, "asked");
    const key = `%w.lack.missing.${word}.${shape.id}`;
    const hit = this.lackingFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([{ kind: "ref", nullable: true, typeIndex: info.struct }], [I32]), key);
    this.lackingFns.set(key, idx);
    const c = new Code();
    this.emitUndefKeys(c, info, shape, 0, word, () => true);
    this.emitMarkWord(c, info, lack, 0, word);
    c.i32And();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** [] → [the bits, in a word of the marks, of the plain fields that `of`
   * takes and whose slot holds undefined in the record in `rec`]. */
  emitUndefKeys(c: Code, info: RecordInfo, shape: IrRecordShape, rec: number, word: number, of: (field: string) => boolean): void {
    c.i32Const(0);
    for (const f of shape.fields) {
      const at = keyMark(info, f.name);
      if (at.word !== word || !isPlainField(f.type) || !of(f.name)) continue;
      c.localGet(rec);
      emitRecordFieldGet(c, info, f.name);
      this.emitIsUndefOnStack(f.type, c);
      c.i32Const(at.shift);
      c.i32Shl();
      c.i32Or();
    }
  },

  /** A record of the runtime's own, into the local `rec`: every slot at its
   * storage's default, for the caller to fill those of `filled`. The key of
   * any other plain field is missing. */
  emitNewRuntimeRecord(c: Code, shapeId: string, rec: number, filled: readonly string[], loc?: SrcLoc): void {
    const info = this.plainRecordInfo(shapeId, loc, false);
    if (info === null) {
      c.unreachable();
      return;
    }
    const shape = this.recordShapes.get(shapeId)!;
    const left = this.undefSlots ? shape.fields.filter((f) => isPlainField(f.type) && !filled.includes(f.name)) : [];
    if (left.length === 0) {
      c.structNewDefault(info.struct);
      c.localSet(rec);
      return;
    }
    const lack = this.lackingStruct(info, shape, "made");
    const words = new Map<number, number>();
    c.structNewDefault(lack);
    c.localSet(rec);
    for (const f of left) {
      const { word, shift } = keyMark(info, f.name);
      words.set(word, (words.get(word) ?? 0) | (1 << shift));
      c.localGet(rec);
      this.emitSlotUndef(f.type, loc, c);
      c.structSet(info.struct, info.fieldIndex.get(f.name)!);
    }
    for (const [word, bits] of words) {
      c.localGet(rec);
      c.refCast(lack);
      c.i32Const(bits);
      c.structSet(lack, this.mb.structFields(info.struct).length + word);
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

type Part = typeof recordLackingPart;
declare module "../../emitter.js" {
  interface Assembler {
    lackingStruct: Part["lackingStruct"];
    lackingCloseFn: Part["lackingCloseFn"];
    mayLack: Part["mayLack"];
    lackingMarkFn: Part["lackingMarkFn"];
    emitMarkWord: Part["emitMarkWord"];
    emitFieldAbsent: Part["emitFieldAbsent"];
    emitAbsentIfUndef: Part["emitAbsentIfUndef"];
    neverUndef: Part["neverUndef"];
    storeMayCreateKey: Part["storeMayCreateKey"];
    markedLocals: Part["markedLocals"];
    markedLocal: Part["markedLocal"];
    emitOwnKeyStored: Part["emitOwnKeyStored"];
    emitKeyStored: Part["emitKeyStored"];
    missingKeysFn: Part["missingKeysFn"];
    emitUndefKeys: Part["emitUndefKeys"];
    emitNewRuntimeRecord: Part["emitNewRuntimeRecord"];
  }
}
