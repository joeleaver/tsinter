/* Assembler part: union arms. A union's definition, each arm's box and
 * representation, the per-union truthiness, equality and toString
 * helpers, and the arm tags.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type IrUnionDef, RUNTIME_ERROR_CLASSES, type SrcLoc, isUnitType, typeEquals } from "../../../../ir/nodes.js";
import { sharedArms, tuplePairs } from "../../../../ir/tuple-pairs.js";
import { emitInInterval } from "../../union-classes.js";
import { CI_POST, CI_PRE } from "../../classes.js";
import type { ArmShare, UnionArmRep } from "../../unions.js";
import { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { TupleOpenLayout } from "../record/tuple-open.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const unionsArmsPart = {
  /** (tag, payload) on the stack to the union's box: the arm struct, under
   * the most derived class arm the payload belongs to (union-classes.ts). */
  emitArmBox(c: Code, key: string, arms: readonly IrType[], tag: number, struct: number): void {
    c.structNew(struct);
    const refine = this.unionClasses.refine(key, arms, tag);
    if (refine !== null) c.call(refine);
  },

  /** The payload on the stack, read from a plain slot, to the union's box:
   * as `emitArmBox`, except that a slot holding undefined (a missing
   * element moved there) boxes as undefined. The tag is not pushed first. */
  emitSlotBox(c: Code, key: string, arms: readonly IrType[], tag: number, struct: number): void {
    const arm = arms[tag]!;
    const own = arm.kind === "dyn" || arm.kind === "jsval" || arm.kind === "caught";
    const isUndef = this.undefSlots && !own ? (b: Code): void => this.emitIsUndefOnStack(arm, b) : null;
    c.call(this.unions.boxFn(key, tag, struct, this.mapTypeSoft(arm), isUndef, this.unionClasses.refine(key, arms, tag)));
  },

  unionDef(unionId: string): IrUnionDef {
    const def = this.unionsById.get(unionId);
    if (def === undefined) throw new Error(`unknown union ${unionId}`);
    return def;
  },

  /** The arms in the order a dynamic value checked into the union tries them,
   * or null (refusal recorded) where none is right (IrUnionDef.tryArms). */
  armTries(def: IrUnionDef, loc: SrcLoc | undefined): number[] | null {
    if (def.armsByChance === true) {
      this.refuse(`dynCheck:union:armsByChance:${def.id}`, loc);
      return null;
    }
    return def.tryArms ?? def.arms.map((_, i) => i);
  },

  /** The payload subtype for one (union, arm) — null (refusal recorded)
   * when the ARM's representation is out of tier. */
  unionArmStruct(unionId: string, tag: number, loc: SrcLoc | undefined): number | null {
    const def = this.unionDef(unionId);
    const arm = def.arms[tag];
    if (arm === undefined) throw new Error(`union ${unionId} has no arm ${tag}`);
    if (isUnitType(arm)) throw new Error(`union ${unionId} arm ${tag} is ${arm.kind}: a unit box has no payload struct (unitGlobal makes it)`);
    const val = this.mapType(arm, loc);
    if (val === null) return null;
    return this.unions.armStruct(unionId, tag, val);
  },

  /** Resolves every arm for one dispatch helper, gating exactly the arms
   * whose PAYLOAD that helper reads: truthiness reads scalar/string
   * payloads only (object arms are just true — a class-armed union still
   * truth-tests in-tier), equality reads every non-unit payload (ref-arm
   * identity), ToString is frontend-fenced to unit/string/f64/bool arms
   * (bytes, which the C runtime formats, refuses with its own tag). */
  unionArmReps(unionId: string, need: "truthy" | "eq" | "toStr", loc: SrcLoc | undefined): UnionArmRep[] | null {
    const def = this.unionDef(unionId);
    const reps: UnionArmRep[] = [];
    for (let i = 0; i < def.arms.length; i++) {
      const arm = def.arms[i]!;
      if (arm.kind === "undefinedT" || arm.kind === "nullT") {
        reps.push({ kind: arm.kind === "undefinedT" ? "undefined" : "null", struct: null });
        continue;
      }
      if (arm.kind === "f64" || arm.kind === "bool" || arm.kind === "string") {
        // Scalar/string arms always map; the struct is never null here.
        reps.push({ kind: arm.kind, struct: this.unionArmStruct(unionId, i, loc) });
        continue;
      }
      // A bigint arm is a value, not an object: truthiness, equality and
      // ToString all read it (bigint.ts).
      if (arm.kind === "bigint") {
        reps.push({ kind: "bigint", struct: this.unionArmStruct(unionId, i, loc) });
        continue;
      }
      if (need === "toStr") {
        // The frontend fences union ToString to unit/string/f64/bool
        // arms plus bytes (lowerUnionToStringCall's own `elem === "u8"`
        // gate, so a non-u8 arm reaching here would itself be a frontend
        // fence breach — never observed, defended below). A bytes arm's
        // rendering is the SAME utf8-decode `scr_bytes_to_str` gives every
        // other backend UNCONDITIONALLY (no isBuffer distinction exists
        // at this layer — see unions.ts's toStr doc): this tier's union
        // ToString has never carried a Buffer-vs-plain-Uint8Array flag,
        // on any backend, so wasm simply matches C/LLVM's existing,
        // already-oracle-checked stance rather than inventing a new one.
        if (arm.kind === "bytes") {
          if (arm.elem !== "u8") {
            throw new Error(`ToString over a union bytes<${arm.elem}> arm (frontend fence breached)`);
          }
          reps.push({ kind: "bytes", struct: this.unionArmStruct(unionId, i, loc) });
          continue;
        }
        // Class arms MAP now, so a breach here would build a helper with
        // no rendering for the arm instead of failing the fence. Object
        // rendering is the inspect surface's work; refuse by name.
        if (arm.kind === "object") {
          this.refuse("union:toStr:object", loc);
          return null;
        }
        throw new Error(`ToString over a union ${arm.kind} arm (frontend fence breached)`);
      }
      if (need === "truthy") {
        // Every object arm is truthy without a payload read — except
        // jsval, whose truthiness asks the engine.
        if (arm.kind === "jsval") {
          this.refuse("type:jsval", loc);
          return null;
        }
        reps.push({ kind: "ref", struct: null });
        continue;
      }
      // eq: ref-arm pointer identity needs the payload representation.
      const struct = this.unionArmStruct(unionId, i, loc);
      if (struct === null) return null;
      if (arm.kind === "func") reps.push({ kind: "ref", struct, fnIdent: this.universalUnwrapFn() });
      else reps.push({ kind: "ref", struct });
    }
    return reps;
  },

  unionTruthyHelper(unionId: string, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "truthy", loc);
    return reps === null ? null : this.unions.truthy(unionId, reps);
  },

  unionEqHelper(unionId: string, sameValue: boolean, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "eq", loc);
    return reps === null ? null : this.unions.eq(unionId, reps, sameValue, this.unionSharedArms(unionId));
  },

  /** The pairs of arms one object can be under (ir/tuple-pairs.ts). Where
   * the module boxes an instance under its most derived arm
   * (union-classes.ts), the arm does tell instances apart. */
  unionSharedArms(unionId: string): [number, number][] {
    this.tuplePairs ??= tuplePairs(this.mod.records ?? []);
    const base = (c: string): string | null | undefined => this.mod.classes?.find((d) => d.name === c)?.base ?? RUNTIME_ERROR_CLASSES.get(c)?.base;
    const below = (a: string, b: string): boolean => {
      for (let c = base(a); c != null; c = base(c)) if (c === b) return true;
      return false;
    };
    const { arms } = this.unionDef(unionId);
    return sharedArms(arms, this.tuplePairs, below).filter(([i]) => !(this.classUnions && arms[i]!.kind === "object"));
  },

  /** The function that boxes a value under arm `tag` which is held under
   * another arm one object can be under, and is one of `tag`'s values
   * (UnionBuilder.share): what a narrowing to `tag` reads. Null where the
   * union has no such arm. */
  unionShareFn(unionId: string, tag: number, loc: SrcLoc | undefined): number | null {
    const others = this.unionSharedArms(unionId).flatMap(([i, j]) => (i === tag ? [j] : j === tag ? [i] : []));
    if (others.length === 0) return null;
    const struct = this.unionArmStruct(unionId, tag, loc);
    if (struct === null) return null;
    const { arms } = this.unionDef(unionId);
    const from: ArmShare[] = [];
    for (const i of others) {
      const held = this.unionArmStruct(unionId, i, loc);
      const way = this.armShareWay(arms[i]!, arms[tag]!, loc);
      if (held !== null && way !== null) from.push({ tag: i, struct: held, payload: this.mapTypeSoft(arms[i]!), ...way });
    }
    return from.length === 0 ? null : this.unions.share(unionId, tag, struct, from);
  },

  /** How a value of the arm `from` is one of the arm `to`, two arms
   * `sharedArms` pairs; null where no value is both. */
  armShareWay(from: IrType, to: IrType, loc: SrcLoc | undefined): Pick<ArmShare, "fits" | "as"> | null {
    const same = (c: Code, val: number): void => c.localGet(val);
    const open = (t: IrType): TupleOpenLayout | null => {
      const info = t.kind === "record" ? this.recordInfo(t.shapeId, loc, false) : null;
      return info?.tuple === true ? info.open : null;
    };
    if (from.kind === "object" && to.kind === "object") {
      const [f, t] = [this.classInfo(from.className, loc), this.classInfo(to.className, loc)];
      if (f === null || t === null) return null;
      if (f.meta.pre >= t.meta.pre && f.meta.pre <= t.meta.post) return { fits: null, as: same };
      return {
        fits: (c, val, i32) => { c.localGet(val); emitInInterval(c, this.classes.ci(), f, t, i32); },
        as: (c, val) => { c.localGet(val); c.refCast(t.struct); },
      };
    }
    if (from.kind === "classval" && to.kind === "classval") {
      const [f, t] = [this.classValInfo(from.className, loc, true), this.classValInfo(to.className, loc, true)];
      // One layout per constructor signature: a class value is only ever
      // widened within it (expr/dyn-fields.ts, upcast).
      if (f === null || t === null || f.objT !== t.objT) return null;
      const range = this.classes.classObjInterval(t.info.meta);
      return {
        fits: (c, val) => {
          c.localGet(val);
          c.structGet(f.objT, CI_PRE);
          c.i32Const(range.pre);
          c.i32GeS();
          c.localGet(val);
          c.structGet(f.objT, CI_POST);
          c.i32Const(range.post);
          c.i32LeS();
          c.i32And();
        },
        as: same,
      };
    }
    // A tuple becomes the array it is by opening, for a second tuple type
    // too: that type's own inline elements are laid out otherwise.
    const [f, t] = [open(from), open(to)];
    const as = f === null ? same : (c: Code, val: number): void => { c.localGet(val); c.call(this.tupleOpenHelper(f)); };
    // Slots of the tuple type take any such array ("either"), or only what
    // was made as this tuple.
    if (t === null || t.either) return { fits: null, as };
    return {
      fits: (c, val) => { c.localGet(val); c.refTest(t.ext); },
      as: (c, val) => { as(c, val); c.refCast(t.ext); },
    };
  },

  unionToStrHelper(unionId: string, loc: SrcLoc | undefined): number | null {
    const reps = this.unionArmReps(unionId, "toStr", loc);
    return reps === null ? null : this.unions.toStr(unionId, reps);
  },

  /** The tag of `t` among a union's canonical arms (typeEquals — ids for
   * records/unions, structure for the rest), or -1. */
  unionArmTag(unionId: string, t: IrType): number {
    return this.unionDef(unionId).arms.findIndex((a) => typeEquals(a, t));
  },

  /** The undefined arm's index, or -1: does this union have one? Not the tag
   * of a box holding undefined, which is the same in every union (unions.ts's
   * header; boxTag, undefGlobal). */
  undefinedArmTag(unionId: string): number {
    return this.unionDef(unionId).arms.findIndex((a) => a.kind === "undefinedT");
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitArmBox: (typeof unionsArmsPart)["emitArmBox"];
    emitSlotBox: (typeof unionsArmsPart)["emitSlotBox"];
    unionDef: (typeof unionsArmsPart)["unionDef"];
    armTries: (typeof unionsArmsPart)["armTries"];
    unionArmStruct: (typeof unionsArmsPart)["unionArmStruct"];
    unionArmReps: (typeof unionsArmsPart)["unionArmReps"];
    unionTruthyHelper: (typeof unionsArmsPart)["unionTruthyHelper"];
    unionEqHelper: (typeof unionsArmsPart)["unionEqHelper"];
    unionSharedArms: (typeof unionsArmsPart)["unionSharedArms"];
    unionShareFn: (typeof unionsArmsPart)["unionShareFn"];
    armShareWay: (typeof unionsArmsPart)["armShareWay"];
    unionToStrHelper: (typeof unionsArmsPart)["unionToStrHelper"];
    unionArmTag: (typeof unionsArmsPart)["unionArmTag"];
    undefinedArmTag: (typeof unionsArmsPart)["undefinedArmTag"];
  }
}
