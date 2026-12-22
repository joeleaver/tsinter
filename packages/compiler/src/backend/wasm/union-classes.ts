/* Unions that list a class AND one of its descendants (`Base | Derived`,
 * GH #171; SEMANTICS.md S122).
 *
 * A class arm's payload is an instance of the class or of any descendant,
 * so where both are arms one object could sit under two tags, chosen by the
 * static type it was wrapped from. It must not: `===` compares tags first
 * and narrowing reads them. Every box of such a union is therefore made
 * under the MOST DERIVED arm its run-time class belongs to (`refine`, after
 * each wrap at the ancestor arm), and narrowing to the ancestor arm accepts
 * the descendants' boxes (`widen`, before the tag test).
 *
 * Both are one interned function per (union, arm), and both are null for
 * every arm with no descendant among its siblings, so a union of unrelated
 * classes pays nothing. The run-time class is read off the vt's preorder
 * interval: emitted struct types compare by layout, so a cast would take a
 * sibling class with the same fields for the arm's own.
 *
 * `string | Buffer` has the same problem in a module with Readable.from
 * streams, whose strings sit in Buffer slots (bytes-text.ts): such a string
 * is boxed at the string arm, and narrowing to the Buffer arm accepts it. */
import type { IrType } from "../../ir/nodes.js";
import type { BytesText } from "./bytes-text.js";
import { CI_PRE, CLASS_VT, type ClassInfo } from "./classes.js";
import { Code } from "./code.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";
import type { UnionBuilder } from "./unions.js";

export interface UnionClassDeps {
  unions: () => UnionBuilder;
  /** A class's layout, null for the classes the runtime owns. */
  classInfo: (className: string) => ClassInfo | null;
  softType: (t: IrType) => ValType;
  /** Null where no string can sit in a Buffer slot. */
  text: (() => BytesText) | null;
}

interface ClassArm {
  tag: number;
  info: ClassInfo;
}

/** The class instance on the stack (non-null) to whether its run-time class
 * is `info`'s or a descendant; `pre` is an i32 scratch. */
export function emitInInterval(c: Code, ci: number, from: ClassInfo, info: ClassInfo, pre: number): void {
  c.structGet(from.struct, CLASS_VT);
  c.structGet(ci, CI_PRE);
  c.localTee(pre);
  c.i32Const(info.meta.pre);
  c.i32GeS();
  c.localGet(pre);
  c.i32Const(info.meta.post);
  c.i32LeS();
  c.i32And();
}

export class UnionClasses {
  private readonly fns = new Map<string, number | null>();

  constructor(
    private readonly mb: ModuleBuilder,
    /** Off for a program without class-union constructs: every answer is
     * null and its boxes stay as they were (ir/class-unions.ts). */
    private readonly live: boolean,
    private readonly ci: () => number,
    private readonly deps: UnionClassDeps,
  ) {}

  private infoOf(arm: IrType | undefined): ClassInfo | null {
    return arm?.kind === "object" ? this.deps.classInfo(arm.className) : null;
  }

  /** The arms whose class descends from arm `tag`'s, most derived first. */
  private descendants(arms: readonly IrType[], tag: number): ClassArm[] {
    const top = this.live ? this.infoOf(arms[tag]) : null;
    if (top === null) return [];
    const found: ClassArm[] = [];
    arms.forEach((arm, i) => {
      const info = this.infoOf(arm);
      if (info !== null && info.meta.pre > top.meta.pre && info.meta.pre <= top.meta.post) found.push({ tag: i, info });
    });
    // A descendant's preorder number is past its ancestor's.
    return found.sort((a, b) => b.info.meta.pre - a.info.meta.pre);
  }

  private interned(name: string, build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined && hit !== null) return hit;
    const ref = this.deps.unions().baseRef();
    const idx = this.mb.declareFunc(this.mb.funcType([ref], [ref]), name);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /** The string arm beside the Buffer arm `tag`, where a string can sit in
   * a Buffer slot; else -1. */
  private stringBeside(arms: readonly IrType[], tag: number): number {
    const arm = arms[tag];
    if (this.deps.text === null || arm?.kind !== "bytes" || arm.elem !== "u8") return -1;
    return arms.findIndex((a) => a.kind === "string");
  }

  private refineText(key: string, arms: readonly IrType[], tag: number, str: number): number {
    return this.interned(`%w.u.refine:${key}:${tag}`, (idx) => {
      const unions = this.deps.unions();
      const text = this.deps.text!();
      const payload = this.deps.softType(arms[tag]!);
      const st = unions.armStruct(key, tag, payload);
      const c = new Code();
      const [BOX, VAL] = [0, 1];
      c.localGet(BOX);
      c.structGet(unions.base(), 0);
      c.i32Const(tag);
      c.i32Ne();
      c.ifVoid(); // the slot's undefined (S119): no payload
      c.localGet(BOX);
      c.return_();
      c.end();
      c.localGet(BOX);
      c.refCast(st);
      c.structGet(st, 1);
      c.localTee(VAL);
      text.emitIs(c);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(BOX);
      c.return_();
      c.end();
      c.i32Const(str);
      c.localGet(VAL);
      c.call(text.strFn());
      c.structNew(unions.armStruct(key, str, this.deps.softType(arms[str]!)));
      this.mb.setBody(idx, [payload], c.bytes());
    });
  }

  private widenText(key: string, arms: readonly IrType[], tag: number, str: number): number {
    return this.interned(`%w.u.widen:${key}:${tag}`, (idx) => {
      const unions = this.deps.unions();
      const text = this.deps.text!();
      const strT = unions.armStruct(key, str, this.deps.softType(arms[str]!));
      const c = new Code();
      c.localGet(0);
      c.structGet(unions.base(), 0);
      c.i32Const(str);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(tag);
      c.localGet(0);
      c.refCast(strT);
      c.structGet(strT, 1);
      text.emitFlat(c);
      c.call(text.ofStrFn());
      c.structNew(unions.armStruct(key, tag, this.deps.softType(arms[tag]!)));
      c.return_();
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** `(box) -> box`: a box just made at arm `tag`, moved to the most
   * derived arm its instance belongs to. Null where no arm descends from
   * `tag`'s class. `key` is the union's arm-struct key (unions.ts). */
  refine(key: string, arms: readonly IrType[], tag: number): number | null {
    const str = this.stringBeside(arms, tag);
    if (str >= 0) return this.refineText(key, arms, tag, str);
    const below = this.descendants(arms, tag);
    if (below.length === 0) return null;
    const top = this.infoOf(arms[tag])!;
    return this.interned(`%w.u.refine:${key}:${tag}`, (idx) => {
      const unions = this.deps.unions();
      const payload = this.deps.softType(arms[tag]!);
      const st = unions.armStruct(key, tag, payload);
      const c = new Code();
      const [BOX, VAL, PRE] = [0, 1, 2];
      c.localGet(BOX);
      c.refTest(st);
      c.i32Eqz();
      c.ifVoid(); // the slot's undefined (S119): no payload
      c.localGet(BOX);
      c.return_();
      c.end();
      c.localGet(BOX);
      c.refCast(st);
      c.structGet(st, 1);
      c.localTee(VAL);
      c.refIsNull();
      c.ifVoid();
      c.localGet(BOX);
      c.return_();
      c.end();
      for (const arm of below) {
        const armT = this.deps.softType(arms[arm.tag]!);
        c.localGet(VAL);
        emitInInterval(c, this.ci(), top, arm.info, PRE);
        c.ifVoid();
        c.i32Const(arm.tag);
        c.localGet(VAL);
        c.refCast(arm.info.struct);
        c.structNew(unions.armStruct(key, arm.tag, armT));
        c.return_();
        c.end();
      }
      c.localGet(BOX);
      this.mb.setBody(idx, [payload, I32], c.bytes());
    });
  }

  /** `(box) -> box`: a box at an arm descending from `tag`'s, re-tagged as
   * `tag`; any other box unchanged. Null where no arm descends. */
  widen(key: string, arms: readonly IrType[], tag: number): number | null {
    const str = this.stringBeside(arms, tag);
    if (str >= 0) return this.widenText(key, arms, tag, str);
    const below = this.descendants(arms, tag);
    if (below.length === 0) return null;
    return this.interned(`%w.u.widen:${key}:${tag}`, (idx) => {
      const unions = this.deps.unions();
      const st = unions.armStruct(key, tag, this.deps.softType(arms[tag]!));
      const c = new Code();
      for (const arm of below) {
        const armT = unions.armStruct(key, arm.tag, this.deps.softType(arms[arm.tag]!));
        c.localGet(0);
        c.structGet(unions.base(), 0);
        c.i32Const(arm.tag);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(tag);
        c.localGet(0);
        c.refCast(armT);
        c.structGet(armT, 1);
        c.structNew(st);
        c.return_();
        c.end();
      }
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }
}
