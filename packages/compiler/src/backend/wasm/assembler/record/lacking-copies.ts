/* Assembler part: a record literal that copies keys of other records (a
 * spread, a rest, a width copy), some of which may be missing there
 * (record/lacking.ts, key-copies.ts, GH #1421).
 *
 * Nearly every record lacks nothing, and its copy costs what it would if no
 * record ever did: the values are stored as if every key were there, and each
 * SOURCE is asked once whether it is a record at all and not of the subtype
 * that can lack a key. Only where one is does a function of its own look at
 * the keys one by one, and make the record again with its marks.
 * A record that is read at once (`onlyRead`) gets its marks in place, with no
 * call at all: V8 leaves such a copy out, but not beside a call that takes a
 * source, even one that never runs (measured, GH #1421).
 *
 * A source is asked before anything runs that could change it, as its keys
 * are read then: so once at the end, or before the first value after it that
 * is more than a read.
 *
 * A copy whose question is not beside a plain read of a record in a local (a
 * computed source, a value an async function kept across an await, a tuple)
 * asks for each field, and its answer waits in a local (`absent`).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { RecordInfo } from "../state.js";
import { emitRecordFieldGet, recordAllocStruct } from "./fields.js";
import { keyMark, RecordParts } from "./lacking.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

type Lit = Extract<WExpr, { kind: "recordLit" }>;
type LitField = Lit["fields"][number];
type Read = Omit<Extract<WExpr, { kind: "recordGet" }>, "obj"> & { obj: Extract<WExpr, { kind: "varRef" }> };

/** Where a field may be copied from: the read, and whether its key can be
 * missing there. */
interface Layer { read: Read; asked: boolean }

/** A record some fields are copied from. */
interface Source { ref: Read["obj"]; info: RecordInfo; shape: IrRecordShape; lacks: boolean; maybeNone: boolean }

/** Fields whose sources are asked together, each field with the places it may
 * be copied from: the first that has its key. */
interface Group {
  sources: Source[];
  fields: { name: string; from: { source: number; field: string; asked: boolean }[] }[];
}

/** The read of a record in a local, null for any other value. */
function localRead(e: WExpr): Read | null {
  return e.kind === "recordGet" && e.obj.kind === "varRef" ? { ...e, obj: e.obj } : null;
}

const sameRead = (a: Read, b: Read): boolean => a.obj.localId === b.obj.localId && a.shapeId === b.shapeId && a.field === b.field;

/** The read whose key a question asks for. */
function askedRead(e: WExpr): Read | null {
  if (e.kind !== "libCall" || e.fn !== "undef.fieldAbsent") return null;
  const arg = e.args[0] as WExpr;
  return arg.kind === "isUndef" ? localRead(arg.operand as WExpr) : null;
}

/** The places a value is copied from, where it does no more than copy a key:
 * the first is read where it has the key, else the next. Around them stand
 * only their questions (key-copies.ts). */
function layersOf(value: WExpr): Layer[] | null {
  let e = value;
  let question: Read | null = null;
  while (e.kind === "seqExpr") {
    for (const s of e.stmts) {
      if (s.kind !== "assign") return null;
      const v = s.value as WExpr;
      if (v.kind === "boolLit" && !v.value) continue;
      if (question !== null || (question = askedRead(v)) === null) return null;
    }
    e = e.result as WExpr;
  }
  if (e.kind === "ternary" && question === null) {
    const cond = e.cond as WExpr;
    const asked = cond.kind === "unary" && cond.op === "!" ? askedRead(cond.operand as WExpr) : null;
    const [first, rest] = [layersOf(e.then as WExpr), layersOf(e.else_ as WExpr)];
    if (asked === null || first?.length !== 1 || !sameRead(first[0]!.read, asked) || rest === null) return null;
    return [{ read: first[0]!.read, asked: true }, ...rest];
  }
  const read = localRead(e);
  if (read === null || (question !== null && !sameRead(read, question))) return null;
  return [{ read, asked: question !== null }];
}

/** Does evaluating it leave every record and local as they are? */
function changesNothing(e: WExpr): boolean {
  switch (e.kind) {
    case "numLit": case "strLit": case "boolLit": case "varRef":
      return true;
    case "recordGet":
      return changesNothing(e.obj as WExpr);
    case "present":
      return changesNothing(e.value as WExpr);
    case "unary":
      return changesNothing(e.operand as WExpr);
    case "bin":
      return changesNothing(e.left as WExpr) && changesNothing(e.right as WExpr);
    default:
      return false;
  }
}

export const recordLackingCopiesPart = {
  /** A record literal with a field that copies a key (`absent`,
   * key-copies.ts). */
  emitLiteralWithCopies(e: Lit, info: RecordInfo, shape: IrRecordShape): void {
    const code = this.fn.code;
    const held: [ValType, number][] = [];
    const newLocal = (t: ValType): number => {
      const l = this.acquireScratch(t);
      held.push([t, l]);
      return l;
    };
    // Which fields are asked together, and before which entry: its value may
    // change what is asked.
    const asks = new Map<number, Group>();
    const copied = new Map<LitField, Layer[]>();
    let group: Group = { sources: [], fields: [] };
    e.fields.forEach((f, i) => {
      const layers = info.tuple || f.absent === undefined || f.drop === true || f.overflow === true ? null : this.copiedLayers(f);
      if (layers !== null) {
        copied.set(f, layers);
        group.fields.push({ name: f.name, from: layers.map(({ read, asked }) => ({ source: this.sourceIn(group, read), field: read.field, asked })) });
      } else if (group.fields.length > 0 && !changesNothing(f.value as WExpr)) {
        asks.set(i, group);
        group = { sources: [], fields: [] };
      }
    });
    const asksEach = e.fields.filter((f) => f.absent !== undefined && !copied.has(f));
    const onlyRead = e.onlyRead === true && !info.tuple;
    const atOnce = asks.size === 0 && asksEach.length === 0 && !onlyRead;
    const parts = new RecordParts(this, code, info, shape, newLocal, { marks: !atOnce, onlyRead });
    e.fields.forEach((f, i) => {
      const before = asks.get(i);
      if (before !== undefined) this.emitGroupAsked(before, () => this.emitGroupMarks(code, before, info, parts, before.sources.map((s) => this.heldSource(s, newLocal)), newLocal, onlyRead));
      if (f.drop === true) {
        this.walkExpr(f.value);
        if (f.value.type.kind !== "void") code.drop();
      } else if (f.overflow === true) {
        if (info.overflow === null) throw new Error(`wasm emitter bug: recordLit overflow field ${f.name} on non-hybrid shape ${shape.id}`);
        parts.overflowMap();
        this.pushStrLit(f.name);
        this.walkExpr(f.value);
        code.call(this.maps.set(info.overflow));
      } else parts.put(f.name, () => this.walkValue(copied.get(f)?.[0]!.read ?? f.value));
    });
    if (group.fields.length > 0) {
      this.emitGroupAsked(group, () => {
        if (!atOnce) return this.emitGroupMarks(code, group, info, parts, group.sources.map((s) => this.heldSource(s, newLocal)), newLocal, onlyRead);
        code.localGet(parts.rec);
        for (const s of group.sources) this.walkExpr(s.ref);
        code.call(this.lackingCopyFn(group, info, shape));
        code.localSet(parts.rec);
      });
    }
    for (const f of asksEach) {
      this.walkExpr(f.absent!);
      parts.mark(f.name);
    }
    parts.make();
    for (const [t, l] of held.reverse()) this.releaseScratch(t, l);
  },

  /** layersOf, where every layer can be read by a source that is asked: past
   * the first, a record that is not there must say so by its question. */
  copiedLayers(f: LitField): Layer[] | null {
    const layers = layersOf(f.value as WExpr);
    const fits = layers?.every(({ read, asked }) => {
      const from = this.recordInfo(read.shapeId, read.loc, false);
      if (from === null || from.tuple) return false;
      return layers.length === 1 || this.recvProven(read.obj) || (read.spreadCopy === true && asked);
    });
    return fits === true ? layers : null;
  },

  /** The place of a read's record among the group's sources. */
  sourceIn(group: Group, read: Read): number {
    const at = group.sources.findIndex((s) => s.ref.localId === read.obj.localId && s.shape.id === read.shapeId);
    if (at >= 0) return at;
    const info = this.recordInfo(read.shapeId, read.loc, false)!;
    const maybeNone = read.spreadCopy === true && this.undefSlots && !this.recvProven(read.obj);
    return group.sources.push({ ref: read.obj, info, shape: this.recordShapes.get(read.shapeId)!, lacks: this.mayLack(info, read.shapeId), maybeNone }) - 1;
  },

  /** `then`, where a source is not there or of the subtype that can lack a
   * key: one test each. */
  emitGroupAsked(group: Group, then: () => void): void {
    const code = this.fn.code;
    let tests = 0;
    group.sources.forEach((s, i) => {
      if ((!s.lacks && !s.maybeNone) || !group.fields.some((f) => f.from.some((l) => l.source === i && l.asked))) return;
      this.walkExpr(s.ref);
      if (!s.lacks) code.refIsNull();
      else {
        const lack = this.lackingStruct(s.info, s.shape, "asked");
        if (s.maybeNone) code.refTestNull(lack);
        else code.refTest(lack);
      }
      if (tests++ > 0) code.i32Or();
    });
    if (tests === 0) return;
    this.openIf();
    then();
    this.close();
  },

  /** A source's record, in a new local. */
  heldSource(s: Source, newLocal: (t: ValType) => number): number {
    const l = newLocal({ kind: "ref", nullable: true, typeIndex: s.info.struct });
    this.walkExpr(s.ref);
    this.fn.code.localSet(l);
    return l;
  },

  /** `%w.lack.copy.<n>`: (record, the group's sources) → the record with what
   * its sources lack: values from the next source, and marks. */
  lackingCopyFn(group: Group, info: RecordInfo, shape: IrRecordShape): number {
    const key = `copy ${shape.id} ${JSON.stringify([group.fields, group.sources.map((s) => [s.shape.id, s.lacks, s.maybeNone])])}`;
    const hit = this.lackingFns.get(key);
    if (hit !== undefined) return hit;
    const refTo = (typeIndex: number): ValType => ({ kind: "ref", nullable: true, typeIndex });
    const rec = refTo(recordAllocStruct(info));
    const params = [rec, ...group.sources.map((s) => refTo(s.info.struct))];
    const idx = this.mb.declareFunc(this.mb.funcType(params, [rec]), `%w.lack.copy.${this.lackingFns.size}`);
    this.lackingFns.set(key, idx);
    const c = new Code();
    const locals: ValType[] = [];
    const newLocal = (t: ValType): number => params.length + locals.push(t) - 1;
    const parts = new RecordParts(this, c, info, shape, newLocal, { made: 0 });
    this.emitGroupMarks(c, group, info, parts, group.sources.map((_, i) => 1 + i), newLocal);
    parts.make();
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** What the group's sources, each in its local of `sources`, lack: the
   * record in `parts` gets the value of the next that has the key, or the
   * mark. `inPlace`: without a call. */
  emitGroupMarks(c: Code, group: Group, info: RecordInfo, parts: RecordParts, sources: readonly number[], newLocal: (t: ValType) => number, inPlace = false): void {
    /** By source and word, the local with the keys missing there. */
    const missing = new Map<string, number>();
    const missingOf = (source: number, word: number): number => {
      const key = `${source} ${word}`;
      let m = missing.get(key);
      if (m === undefined) {
        missing.set(key, (m = newLocal(I32)));
        const asked = (): string[] => [...new Set(group.fields.flatMap(({ from }) => from.filter((l) => l.source === source && l.asked).map((l) => l.field)))];
        this.emitMissingOf(c, group.sources[source]!, sources[source]!, word, inPlace ? { fields: asked(), marks: m } : null);
        c.localSet(m);
      }
      return m;
    };
    for (const { from } of group.fields) {
      for (const { source, field, asked } of from) if (asked) missingOf(source, keyMark(group.sources[source]!.info, field).word);
    }
    // Fields with one source that move by as many places move together.
    const moves = new Map<string, { missing: number; word: number; by: number; bits: number }>();
    for (const { name, from } of group.fields) {
      const { source, field, asked } = from[0]!;
      if (from.length > 1 || !asked) continue;
      const at = keyMark(group.sources[source]!.info, field);
      const to = keyMark(info, name);
      const [m, by] = [missingOf(source, at.word), to.shift - at.shift];
      const move = moves.get(`${m} ${to.word} ${by}`) ?? { missing: m, word: to.word, by, bits: 0 };
      move.bits |= 1 << at.shift;
      moves.set(`${m} ${to.word} ${by}`, move);
    }
    for (const { missing: m, word, by, bits } of moves.values()) {
      c.localGet(m);
      c.i32Const(bits);
      c.i32And();
      if (by !== 0) c.i32Const(Math.abs(by));
      if (by > 0) c.i32Shl();
      if (by < 0) c.i32ShrU();
      parts.markAll(word);
    }
    for (const { name, from } of group.fields) {
      if (from.length === 1) continue;
      let open = 0;
      for (const [i, { source, field, asked }] of from.entries()) {
        const s = group.sources[source]!;
        // (The first one's value is there already.)
        const put = (): void => parts.put(name, () => {
          c.localGet(sources[source]!);
          emitRecordFieldGet(c, s.info, field);
        });
        if (!asked) {
          if (i > 0) put();
          break;
        }
        const { word, shift } = keyMark(s.info, field);
        c.localGet(missingOf(source, word));
        c.i32Const(1 << shift);
        c.i32And();
        if (i > 0) {
          c.i32Eqz();
          c.ifVoid();
          put();
          c.else_();
        } else c.ifVoid();
        open++;
        if (i === from.length - 1) parts.missing(name);
      }
      for (; open > 0; open--) c.end();
    }
  },

  /** [] → [which keys of a word of the marks are missing in the source in
   * `local`]: all of them where there is no record. `inPlace`: of `fields`
   * only, without a call; the local `marks` is free to use. */
  emitMissingOf(c: Code, s: Source, local: number, word: number, inPlace: { fields: readonly string[]; marks: number } | null): void {
    if (s.maybeNone) {
      c.localGet(local);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(-1);
      c.else_();
    }
    if (!s.lacks) c.i32Const(0);
    else if (inPlace === null) {
      c.localGet(local);
      c.call(this.missingKeysFn(s.info, s.shape, word));
    } else {
      this.emitMarkWord(c, s.info, this.lackingStruct(s.info, s.shape, "asked"), local, word);
      c.localTee(inPlace.marks);
      c.ifResult(I32);
      this.emitUndefKeys(c, s.info, s.shape, local, word, (field) => inPlace.fields.includes(field));
      c.localGet(inPlace.marks);
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
    }
    if (s.maybeNone) c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

type Part = typeof recordLackingCopiesPart;
declare module "../../emitter.js" {
  interface Assembler {
    emitLiteralWithCopies: Part["emitLiteralWithCopies"];
    copiedLayers: Part["copiedLayers"];
    sourceIn: Part["sourceIn"];
    emitGroupAsked: Part["emitGroupAsked"];
    heldSource: Part["heldSource"];
    lackingCopyFn: Part["lackingCopyFn"];
    emitGroupMarks: Part["emitGroupMarks"];
    emitMissingOf: Part["emitMissingOf"];
  }
}
