/* Assembler part: the records that lack the key of a plain field
 * (SEMANTICS.md S119 (i), GH #1421).
 *
 * A plain field's slot holds the same undefined for a key that was stored so
 * and for one that is not there. A record made without some of its keys is
 * therefore of a struct type of its own, a subtype of its shape's: the same
 * fields, then the marks, two bits a field (KEY_MISSING, KEY_LATE), sixteen
 * fields to an i32. The key of a field is missing if its slot holds undefined
 * AND the record is of that subtype AND its mark says so. Everything else is
 * there, so a store nobody noted is right, and a record that lacks nothing
 * costs nothing.
 *
 * Being of the subtype never means that a key is missing, and the subtype is
 * open: ask with a type test and the mark, never by comparing types.
 *
 * A key that a store of undefined creates late comes last in Node, and here
 * at its type's place (SEMANTICS.md S041). Where another key follows it there,
 * the store marks it late, and what lists the record's keys stops by name.
 * A key created late with a real value costs its store nothing and leaves its
 * mark at missing: that tells a key holding undefined that one listed before
 * it came later, perhaps after it, and the listing stops there too.
 *
 * `lackingStruct` is the one way to the subtype. Code that leaves something out
 * because no record of a shape lacks a key asks `mayLack` first; where such a
 * record was made after all, `misjudged` names the shapes and the module is
 * emitted again (emitter.ts). So a set of shapes told too small costs an
 * emission, never an answer. It goes by struct type: shapes of one layout
 * share theirs.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, isArrayIndexKey, isUnitType, recordOrderFields, type SrcLoc } from "../../../../ir/nodes.js";
import { type IrKeyQuestion, isPlainField } from "../../../../ir/copied-keys.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { NLIVE } from "../../map/layout.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { RecordInfo } from "../state.js";
import { emitRecordFieldGet, recordAllocStruct } from "./fields.js";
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

/** The field an IrKeyQuestion asks about: its argument is `isUndef` of the
 * field's read (the frontend's plainFieldPresent and dual-pass.ts's
 * presenceHelper; key-copies.ts). */
export function askedField(arg: WExpr): AskedField {
  const read = arg.kind === "isUndef" ? (arg.operand as WExpr) : null;
  if (read?.kind !== "recordGet") throw new Error(`wasm emitter bug: a question of a key asked of ${(read ?? arg).kind}, not of a record's field`);
  return { read };
}

/** A field's mark: its key is not there (while the slot holds undefined). */
const KEY_MISSING = 1;
/** Its key is there, created with undefined after one that follows it in the
 * type. */
const KEY_LATE = 2;

/** Where a field's mark is: which word past the shape's own fields, and how
 * far up in it. */
function keyMark(info: RecordInfo, field: string): { word: number; shift: number } {
  const at = info.tuple ? Number(field) : info.fieldIndex.get(field);
  if (at === undefined) throw new Error(`wasm emitter bug: record field ${field} not on its shape`);
  return { word: at >> 4, shift: (at & 15) * 2 };
}

const markWords = (shape: IrRecordShape): number => Math.ceil(shape.fields.length / 16);

/** The fields listed after `field`: a key of it created after one of theirs
 * is out of its place. None after an integer-like key, which Node sorts too. */
function listedAfter(shape: IrRecordShape, field: string): IrRecordShape["fields"] {
  if (shape.tuple === true || isArrayIndexKey(field)) return [];
  const listed = recordOrderFields(shape);
  const at = listed.findIndex((f) => f.name === field);
  return at < 0 ? [] : listed.slice(at + 1);
}

/** The plain fields listed before `field` by the type's order alone: a key of
 * theirs created after its own is out of its place. */
function listedBefore(shape: IrRecordShape, field: string): IrRecordShape["fields"] {
  if (shape.tuple === true || isArrayIndexKey(field)) return [];
  const listed = recordOrderFields(shape);
  return listed.slice(0, Math.max(0, listed.findIndex((f) => f.name === field))).filter((f) => isPlainField(f.type) && !isArrayIndexKey(f.name));
}

/** What a question wants to know of a plain field: is its key missing (0 or
 * 1); the same from what lists the keys in their order, which stops at a late
 * one; or its mark, for a copy. */
export type KeyQuestion = "missing" | "listed" | "mark";
export const KEY_QUESTIONS: Readonly<Record<IrKeyQuestion, KeyQuestion>> = {
  "undef.fieldAbsent": "missing",
  "undef.fieldUnlisted": "listed",
  "undef.fieldMark": "mark",
};

/** Can the value put into a slot be its undefined? */
function mayBeUndef(v: WExpr): boolean {
  switch (v.kind) {
    case "numLit": case "strLit": case "boolLit": case "bin": case "unary": case "strConcat": case "toString":
    case "toBool": case "strEq": case "strCmp": case "unionIsTag": case "isUndef": case "arrayLit": case "recordLit":
    case "closure": case "new": case "regexLit": case "classRef":
      return false;
    case "ternary":
      return mayBeUndef(v.then as WExpr) || mayBeUndef(v.else_ as WExpr);
    default:
      return true;
  }
}

/** A record made at once from all its values, of the one type or the other:
 * whoever holds it never sees it replaced. The values wait in locals. */
export class RecordParts {
  private readonly values = new Map<string, number>();
  private readonly words: number[] = [];
  private overflow: number | null = null;

  constructor(
    private readonly asm: Assembler,
    private readonly c: Code,
    private readonly info: RecordInfo,
    private readonly shape: IrRecordShape,
    private readonly newLocal: (t: ValType) => number,
  ) {
    for (let i = 0; i < markWords(shape); i++) {
      this.words.push(newLocal(I32));
      c.i32Const(0);
      c.localSet(this.words[i]!);
    }
    // A shape with an index signature starts with an empty map, before any
    // value is evaluated.
    if (info.overflow !== null) {
      this.overflow = newLocal(asm.maps.mapRef(info.overflow));
      c.call(asm.maps.new_(info.overflow));
      c.localSet(this.overflow);
    }
    for (const f of shape.fields) this.values.set(f.name, newLocal(asm.mapTypeSoft(f.type)));
  }

  /** [value] → []. */
  set(field: string): void {
    this.c.localSet(this.values.get(field)!);
  }

  /** [the field's mark] → []. */
  mark(field: string): void {
    const { word, shift } = keyMark(this.info, field);
    this.c.i32Const(shift);
    this.c.i32Shl();
    this.c.localGet(this.words[word]!);
    this.c.i32Or();
    this.c.localSet(this.words[word]!);
  }

  /** [] → [the map of the keys the type does not name]. */
  overflowMap(): void {
    this.c.localGet(this.overflow!);
  }

  /** The key is missing. */
  missing(field: string): void {
    this.c.i32Const(KEY_MISSING);
    this.mark(field);
  }

  /** [] → [record]. */
  make(): void {
    const { asm, c, info } = this;
    const base = recordAllocStruct(info);
    this.words.forEach((w, i) => {
      c.localGet(w);
      if (i > 0) c.i32Or();
    });
    c.ifResult({ kind: "ref", nullable: true, typeIndex: base });
    const lack = asm.lackingStruct(info, this.shape, "made");
    this.pushFields(true);
    for (const w of this.words) c.localGet(w);
    c.structNew(lack);
    c.else_();
    this.pushFields(false);
    c.structNew(base);
    c.end();
  }

  /** The operands of the shape's own fields; `struct.new` of the shape's own
   * type adds its hidden last ones itself (codeb/gc.ts), the subtype's does
   * not (`hidden`). */
  private pushFields(hidden: boolean): void {
    const { asm, c, info, shape } = this;
    if (info.tuple && info.open !== null) {
      asm.emitTupleOpenHeader(c, info.open);
      for (let i = 0; i < shape.fields.length; i++) c.localGet(this.values.get(String(i))!);
      return;
    }
    for (const f of shape.fields) c.localGet(this.values.get(f.name)!);
    if (this.overflow !== null) c.localGet(this.overflow);
    const all = asm.mb.structFields(recordAllocStruct(info));
    const end = hidden ? all.length : all.length - asm.recordTailN(shape) - (asm.recordRefTail(shape) ? 1 : 0);
    for (let i = shape.fields.length + (this.overflow === null ? 0 : 1); i < end; i++) {
      const t = all[i]!.storage;
      if (typeof t === "string") c.i32Const(0);
      else if (t.kind === "i32") c.i32Const(0);
      else if (t.kind === "f64") c.f64Const(0);
      else if (t.kind === "ref") c.refNull(t.typeIndex);
      else throw new Error(`wasm emitter bug: no default for a record slot of kind ${t.kind}`);
    }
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
      made = this.mb.subStructType(`lacking:${base}`, [...this.mb.structFields(base), ...words], base, false);
      this.lacking.types.set(base, made);
    }
    return made;
  },

  /** Can a record of the shape lack a key in this emission? Whoever leaves
   * something out on a "no" is told where it was wrong (the header). */
  mayLack(info: RecordInfo, shapeId: string): boolean {
    return this.undefSlots && this.lacking.may(recordAllocStruct(info), shapeId);
  },

  /** The body of a function (record, …) → results that has something to do
   * only for a record of the subtype: `then` with the record in the local it
   * is given, `other` for any other, null too. */
  lackingFn(name: string, info: RecordInfo, shape: IrRecordShape, params: ValType[], results: ValType[], then: (c: Code, own: number, lack: number) => void, other: (c: Code) => void): number {
    const lack = this.lackingStruct(info, shape, "asked");
    const key = `%w.lack.${name}.${lack}`;
    const hit = this.lackingFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([{ kind: "ref", nullable: true, typeIndex: info.struct }, ...params], results), key);
    this.lackingFns.set(key, idx);
    const c = new Code();
    const own = 1 + params.length;
    c.localGet(0);
    c.refTest(lack);
    if (results.length > 0) c.ifResult(results[0]!);
    else c.ifVoid();
    c.localGet(0);
    c.refCast(lack);
    c.localSet(own);
    then(c, own, lack);
    c.else_();
    other(c);
    c.end();
    this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: lack }], c.bytes());
    return idx;
  },

  /** [record of the subtype in `own`] → [a field's mark]. */
  emitMark(c: Code, info: RecordInfo, own: number, lack: number, field: string): void {
    const { word, shift } = keyMark(info, field);
    c.localGet(own);
    c.structGet(lack, this.mb.structFields(recordAllocStruct(info)).length + word);
    c.i32Const(shift);
    c.i32ShrU();
    c.i32Const(KEY_MISSING | KEY_LATE);
    c.i32And();
  },

  /** `%w.lack.mark.<field>`: (record) → the field's mark. */
  lackingMarkFn(info: RecordInfo, shape: IrRecordShape, field: string): number {
    const { word, shift } = keyMark(info, field);
    return this.lackingFn(`mark.${word}.${shift}`, info, shape, [], [I32], (c, own, lack) => this.emitMark(c, info, own, lack, field), (c) => c.i32Const(0));
  },

  /** [] → [has the record in `rec` a key listed after `field`]. */
  emitHasKeyAfter(c: Code, info: RecordInfo, shape: IrRecordShape, field: string, rec: number): void {
    let some = 0;
    for (const f of listedAfter(shape, field)) {
      if (isPlainField(f.type)) {
        this.emitFieldAbsent({ local: rec, info, shapeId: shape.id, field: f.name, type: f.type }, "missing", c);
        c.i32Eqz();
      } else if (f.optional === true && !isUnitType(f.type)) {
        c.localGet(rec);
        emitRecordFieldGet(c, info, f.name);
        if (f.type.kind === "union") this.emitIsUndefOnStack(f.type, c);
        else {
          c.structGet(this.dyn.dynT(), DYN_KIND);
          c.i32Const(DK.UNDEF);
          c.i32Eq();
        }
        c.i32Eqz();
      } else if (f.optional === true) continue;
      else c.i32Const(1);
      if (some++ > 0) c.i32Or();
    }
    if (info.overflow !== null) {
      c.localGet(rec);
      c.structGet(info.struct, info.fieldIndex.size);
      c.structGet(info.overflow.struct, NLIVE);
      if (some++ > 0) c.i32Or();
    }
    if (some === 0) c.i32Const(0);
  },

  /** `%w.lack.place.<shape>.<field>`: (record) → the mark of a field that
   * holds undefined, late too where a key listed before it was created since
   * the record was made. */
  lackingPlaceFn(info: RecordInfo, shape: IrRecordShape, field: string): number {
    const before = listedBefore(shape, field);
    if (before.length === 0) return this.lackingMarkFn(info, shape, field);
    return this.lackingFn(`place.${shape.id}.${field}`, info, shape, [], [I32], (c, own, lack) => {
      this.emitMark(c, info, own, lack, field);
      c.i32Const(0);
      c.i32Ne();
      c.ifResult(I32);
      this.emitMark(c, info, own, lack, field);
      c.else_();
      c.i32Const(KEY_LATE);
      c.i32Const(0);
      before.forEach((f, i) => {
        this.emitMark(c, info, own, lack, f.name);
        c.i32Const(KEY_MISSING);
        c.i32Eq();
        c.localGet(own);
        emitRecordFieldGet(c, info, f.name);
        this.emitIsUndefOnStack(f.type, c);
        c.i32Eqz();
        c.i32And();
        if (i > 0) c.i32Or();
      });
      c.select();
      c.end();
    }, (c) => c.i32Const(0));
  },

  /** `%w.lack.listed.<shape>.<field>`: (record) → is the key missing? It stops
   * at one out of its place. */
  lackingListedFn(info: RecordInfo, shape: IrRecordShape, field: string): number {
    const place = this.lackingPlaceFn(info, shape, field);
    return this.lackingFn(`listed.${shape.id}.${field}`, info, shape, [], [I32], (c, own) => {
      c.localGet(own);
      c.call(place);
      c.i32Const(KEY_LATE);
      c.i32Eq();
      c.ifVoid();
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, `listing the keys of a record whose missing key was created later, out of its type's order, is not supported yet where its key '${field}' holds undefined (SEMANTICS.md S119 (i))`));
      c.end();
      c.localGet(own);
      c.call(place);
    }, (c) => c.i32Const(0));
  },

  /** `%w.lack.stored.<shape>.<field>`: (record) → (), after a store of
   * undefined: a key that was missing is there now, perhaps late. */
  lackingStoredFn(info: RecordInfo, shape: IrRecordShape, field: string): number {
    const { word, shift } = keyMark(info, field);
    return this.lackingFn(`stored.${shape.id}.${field}`, info, shape, [], [], (c, own, lack) => {
      const slot = this.mb.structFields(recordAllocStruct(info)).length + word;
      this.emitMark(c, info, own, lack, field);
      c.i32Const(KEY_MISSING);
      c.i32Eq();
      c.ifVoid();
      // KEY_MISSING xor (KEY_MISSING | KEY_LATE) is KEY_LATE; with itself, 0.
      c.localGet(own);
      c.localGet(own);
      c.structGet(lack, slot);
      this.emitHasKeyAfter(c, info, shape, field, own);
      c.ifResult(I32);
      c.i32Const(((KEY_MISSING | KEY_LATE) << shift) | 0);
      c.else_();
      c.i32Const(KEY_MISSING << shift);
      c.end();
      c.i32Xor();
      c.structSet(lack, slot);
      c.end();
    }, () => {});
  },

  /** Is the key of the plain field missing? Leaves 0 or 1, or its mark.
   * Everything that asks does it here. */
  emitFieldAbsent(asked: AskedField, question: KeyQuestion, into?: Code): void {
    const code = into ?? this.fn.code;
    if ("local" in asked) {
      const { info, shapeId, field, type, local } = asked;
      if (!this.mayLack(info, shapeId)) {
        code.i32Const(0);
        return;
      }
      code.localGet(local);
      emitRecordFieldGet(code, info, field);
      this.emitAbsentIfUndef(code, info, shapeId, field, type, local, question);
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
    this.walkExpr(read.obj);
    if (!maybeNone) this.emitUndefRecvFence(read.obj, read.field, code);
    code.localSet(o);
    if (maybeNone) {
      code.localGet(o);
      code.refIsNull();
    }
    if (lacks) {
      if (maybeNone) {
        this.openIfResult(I32);
        code.i32Const(KEY_MISSING);
        code.else_();
      }
      code.localGet(o);
      if (info.tuple) this.emitTupleGetInline(info, read.field, read.single === true);
      else emitRecordFieldGet(code, info, read.field);
      this.emitAbsentIfUndef(code, info, read.shapeId, read.field, read.type, o, question);
      if (maybeNone) this.close();
    }
    this.releaseScratch(rt, o);
  },

  /** [the field's value] → [the question's answer for the record in `rec`]. */
  emitAbsentIfUndef(code: Code, info: RecordInfo, shapeId: string, field: string, type: IrType, rec: number, question: KeyQuestion): void {
    const shape = this.recordShapes.get(shapeId)!;
    this.emitIsUndefOnStack(type, code);
    code.ifResult(I32);
    code.localGet(rec);
    if (question === "listed") code.call(this.lackingListedFn(info, shape, field));
    else if (question === "mark") code.call(this.lackingPlaceFn(info, shape, field));
    else {
      code.call(this.lackingMarkFn(info, shape, field));
      code.i32Const(KEY_MISSING);
      code.i32And();
    }
    code.else_();
    code.i32Const(0);
    code.end();
  },

  /** Does a store into the field have to say that the key is there now? */
  storeMayCreateKey(info: RecordInfo, shapeId: string, type: IrType, value: WExpr | null): boolean {
    return isPlainField(type) && (value === null || mayBeUndef(value)) && this.mayLack(info, shapeId);
  },

  /** After a store of the value in `value`: an undefined one leaves the key
   * there all the same. (Any other shows it by itself.) */
  emitKeyStored(code: Code, info: RecordInfo, shapeId: string, field: string, type: IrType, rec: number, value: number): void {
    code.localGet(value);
    this.emitIsUndefOnStack(type, code);
    code.ifVoid();
    code.localGet(rec);
    code.call(this.lackingStoredFn(info, this.recordShapes.get(shapeId)!, field));
    code.end();
  },

  /** A record literal with a field that copies a key (`absent`, key-copies.ts):
   * all its values, then the record. */
  emitLiteralWithCopies(e: Extract<WExpr, { kind: "recordLit" }>, info: RecordInfo, shape: IrRecordShape): void {
    const code = this.fn.code;
    const held: [ValType, number][] = [];
    const parts = new RecordParts(this, code, info, shape, (t) => {
      const l = this.acquireScratch(t);
      held.push([t, l]);
      return l;
    });
    for (const f of e.fields) {
      if (f.drop === true) {
        this.walkExpr(f.value);
        if (f.value.type.kind !== "void") code.drop();
      } else if (f.overflow === true) {
        if (info.overflow === null) throw new Error(`wasm emitter bug: recordLit overflow field ${f.name} on non-hybrid shape ${shape.id}`);
        parts.overflowMap();
        this.pushStrLit(f.name);
        this.walkExpr(f.value);
        code.call(this.maps.set(info.overflow));
      } else {
        this.walkValue(f.value);
        parts.set(f.name);
      }
    }
    for (const f of e.fields) {
      if (f.absent === undefined) continue;
      this.walkExpr(f.absent);
      parts.mark(f.name);
    }
    parts.make();
    for (const [t, l] of held.reverse()) this.releaseScratch(t, l);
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
      words.set(word, (words.get(word) ?? 0) | (KEY_MISSING << shift));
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
    mayLack: Part["mayLack"];
    lackingFn: Part["lackingFn"];
    emitMark: Part["emitMark"];
    lackingMarkFn: Part["lackingMarkFn"];
    emitHasKeyAfter: Part["emitHasKeyAfter"];
    lackingPlaceFn: Part["lackingPlaceFn"];
    lackingListedFn: Part["lackingListedFn"];
    lackingStoredFn: Part["lackingStoredFn"];
    emitFieldAbsent: Part["emitFieldAbsent"];
    emitAbsentIfUndef: Part["emitAbsentIfUndef"];
    storeMayCreateKey: Part["storeMayCreateKey"];
    emitKeyStored: Part["emitKeyStored"];
    emitLiteralWithCopies: Part["emitLiteralWithCopies"];
    emitNewRuntimeRecord: Part["emitNewRuntimeRecord"];
  }
}
