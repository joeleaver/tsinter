/* DcBuilder part: the lazily defined types: the dyn and i32 buffers, the
 * channel record and its array, the tracing channel, the ALS frame,
 * the runStores body, and the closure environments.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { I32, type ValType } from "../module.js";
import { TRACE_EVENTS } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcTypesPart = {
  dynBufT(): number {
    return this.mb.arrayType(this.dyn.dynRef(), true);
  },

  dynBufRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.dynBufT() };
  },

  i32ArrT(): number {
    return this.mb.arrayType(I32, true);
  },

  i32ArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.i32ArrT() };
  },

  chanT(): number {
    if (this.chanTField === null) {
      const fields = [
        { storage: this.strRef, mutable: false },
        { storage: I32, mutable: true },
        { storage: this.dynBufRef(), mutable: true },
        { storage: this.i32ArrRef(), mutable: true },
        { storage: this.dynBufRef(), mutable: true },
      ];
      this.chanTField = this.mb.openStructType("%w.dc.channel", fields);
    }
    return this.chanTField;
  },

  chanRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.chanT() };
  },

  chanArrT(): number {
    return this.mb.arrayType(this.chanRef(), true);
  },

  tcT(): number {
    this.tcTField ??= this.mb.openStructType(
      "%w.dc.tracing",
      TRACE_EVENTS.map(() => ({ storage: I32, mutable: false })),
    );
    return this.tcTField;
  },

  tcRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.tcT() };
  },

  frameT(): number {
    this.frameTField ??= this.mb.openStructType("%w.als.frame", [
      { storage: this.i32ArrRef(), mutable: true },
      { storage: this.dynBufRef(), mutable: true },
    ]);
    return this.frameTField;
  },

  frameRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.frameT() };
  },

  bodyT(): number {
    this.bodyTField ??= this.mb.openStructType("%w.dc.body", [
      { storage: I32, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.dynRef, mutable: false },
      { storage: this.dynRef, mutable: false },
      { storage: this.dynRef, mutable: false },
      { storage: this.vecRef, mutable: false },
    ]);
    return this.bodyTField;
  },

  bodyRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bodyT() };
  },

  /** A closure environment subtyping the void closure struct. */
  voidEnv(key: string, extra: ValType[]): number {
    const hit = this.envs.get(key);
    if (hit !== undefined) return hit;
    const pair = this.deps.voidClos();
    const env = this.mb.subStructType(
      `%w.dc.env.${key}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        ...extra.map((t) => ({ storage: t, mutable: false })),
      ],
      pair.clos,
    );
    this.envs.set(key, env);
    return env;
  },

  /** A plain struct used as a native FUNC's closure (FN_CLOS is `eq`). */
  thunkEnv(key: string, fields: ValType[]): number {
    const hit = this.envs.get(key);
    if (hit !== undefined) return hit;
    const env = this.mb.openStructType(
      `%w.dc.thunkEnv.${key}`,
      fields.map((t) => ({ storage: t, mutable: false })),
    );
    this.envs.set(key, env);
    return env;
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    dynBufT: (typeof dcTypesPart)["dynBufT"];
    dynBufRef: (typeof dcTypesPart)["dynBufRef"];
    i32ArrT: (typeof dcTypesPart)["i32ArrT"];
    i32ArrRef: (typeof dcTypesPart)["i32ArrRef"];
    chanT: (typeof dcTypesPart)["chanT"];
    chanRef: (typeof dcTypesPart)["chanRef"];
    chanArrT: (typeof dcTypesPart)["chanArrT"];
    tcT: (typeof dcTypesPart)["tcT"];
    tcRef: (typeof dcTypesPart)["tcRef"];
    frameT: (typeof dcTypesPart)["frameT"];
    frameRef: (typeof dcTypesPart)["frameRef"];
    bodyT: (typeof dcTypesPart)["bodyT"];
    bodyRef: (typeof dcTypesPart)["bodyRef"];
    voidEnv: (typeof dcTypesPart)["voidEnv"];
    thunkEnv: (typeof dcTypesPart)["thunkEnv"];
  }
}
