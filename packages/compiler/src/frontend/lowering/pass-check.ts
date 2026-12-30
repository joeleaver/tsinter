/* A test hook over the passes lower-entry.ts leaves out. Null in the product:
 * nothing exports it from the package, and no option or environment variable
 * sets it. test/skip-pass.test.ts does.
 *
 *  "count"    counts only.
 *  "compare"  makes each pass that was left out after all, and throws where it
 *             differs from the one kept; the build goes on with the kept one.
 *  "never"    leaves no pass out: the finished module must have the same bytes.
 *             "compare" alone could miss that something reads what an extra
 *             pass leaves in the memory all passes share, since there the extra
 *             pass is still made. */
import type { LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";
import { notedIndexTargets } from "./index-targets.js";
import { notedExtrasCores } from "./array-extras/live.js";
import type { Asked } from "./array-extras/live-types.js";
import type { PassMemory } from "../types/pass-memory.js";
import { notedKeyedIndex } from "./record-attrs/live.js";
import { unsafeFamilies } from "./record-families.js";
import { lateFieldKeys } from "./record-order/late-rounds.js";
import { lateFields } from "./record-order/undecided.js";

/** Why a pass with new array member types is made again. */
export type MadeAgain = Asked | PassMemory;

export interface LoweredPass {
  emit: Lowerer;
  result: LowerResult;
}

export class PassCheck {
  /** Emit passes that went on into the build. */
  passes = 0;
  /** Passes left out ("never": that would have been). */
  leftOut = 0;
  /** Those that were not, by the reason. */
  readonly madeAgain = new Map<MadeAgain, number>();

  constructor(readonly mode: "count" | "compare" | "never") {}

  /** compare: the parts that differed, or the further pass's error. An error can go unheard, since a round
   * that throws is one that did not build (lowering-rounds.ts tryRounds). */
  readonly differs: string[] = [];

  /** Tells whether the pass after `kept` is to be left out; `why` is the
   * reason it can't be, `again` makes it. */
  leavesOut(why: MadeAgain | null, kept: LoweredPass, again: () => LoweredPass): boolean {
    if (why !== null) {
      this.madeAgain.set(why, (this.madeAgain.get(why) ?? 0) + 1);
      return false;
    }
    this.leftOut++;
    if (this.mode === "compare") {
      // As it is before the further pass runs.
      const before = describePass(kept);
      let further: LoweredPass;
      try {
        further = again();
      } catch (e) {
        this.differs.push(`the error of the further pass: ${String(e)}`);
        throw e;
      }
      const after = describePass(further);
      for (const part of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(part) === after.get(part)) continue;
        this.differs.push(part);
        throw new Error(`tsinter internal: a pass left out differs from the one kept in ${part}`);
      }
    }
    return this.mode !== "never";
  }
}

let check: PassCheck | null = null;

export const passCheck = (): PassCheck | null => check;

/** Sets the hook, for the builds until it is set to null. */
export function setPassCheck(to: PassCheck | null): void {
  check = to;
}

/** Everything a later step reads of a pass, one text per part. */
export function describePass({ emit, result }: LoweredPass): Map<string, string> {
  const parts = new Map<string, string>();
  const { module, ...rest } = result;
  for (const [name, value] of Object.entries(module ?? {})) {
    if (!Array.isArray(value)) parts.set(`module.${name}`, describe(value));
    else {
      parts.set(`module.${name}.length`, String(value.length));
      value.forEach((v, i) => parts.set(`module.${name}[${i}]`, describe(v)));
    }
  }
  parts.set("is there a module", String(module !== null));
  for (const [name, value] of Object.entries(rest)) parts.set(`result.${name}`, describe(value));
  const asked = {
    records: emit.shapes.shapes,
    unions: emit.unions.unions,
    lambdas: emit.lambdaCounter,
    arrayMembers: notedExtrasCores(emit),
    keyedRecords: notedKeyedIndex(emit),
    armsToTry: [emit.dynArmRetry, emit.dynArmSoft, emit.specKeys, emit.specRetry],
    restKeys: emit.restKeyWants,
    emitterFamilies: emit.emitterStaticRetry,
    missedBodies: emit.missedEdges,
    classQuestion: emit.answeredClassQuestion,
    // What the rounds and the choices of the last step ask (last-step.ts).
    lateFields: lateFields(emit),
    lateFieldNames: module === null ? null : lateFieldKeys(emit, module),
    knownOptional: emit.shapes.knownOptional?.given,
    closedSlotKeys: [emit.closedSlotKeys.all, emit.closedSlotKeys.seen],
    givenSlots: emit.typeCtx.soleLiterals?.own.slots,
    families: [...(emit.shapes.families?.shapes ?? [])],
    familiesLost: emit.shapes.families?.lost,
    unsafeFamilies: module === null ? null : unsafeFamilies(emit, module),
    // What it noted in the objects that all passes of a lowering share. They
    // only grow, so a pass that adds nothing leaves them as they are.
    indexTargets: notedIndexTargets(emit),
    foundPairs: emit.recordFamilies.found,
    openedTypes: emit.openedTypes.noted,
    ordersShown: module !== null && emit.openedTypes.ordered.has(module),
    sharedTuples: [emit.tupleArms.found, emit.tupleArms.lost, emit.tupleArms.acted, emit.tupleArms.places],
    liftedRefusals: [emit.refusalLifts.asked, emit.refusalLifts.used],
    ownModules: [emit.typeCtx.ownModules?.found, emit.typeCtx.ownModules?.foundFile],
    leftOutMembers: [emit.generics.losesAny(), emit.generics.leftOut],
    droppedVoid: emit.closedSlots?.voidParameters.found,
  };
  for (const [name, value] of Object.entries(asked)) parts.set(name, describe(value));
  return parts;
}

/** `root` as text, two equal ones exactly when the values are built alike:
 * without recursion (a program's expressions nest deep), -0 apart from 0, an
 * object met again by its number. An object of the checker or the program is
 * itself in every pass, so it goes by identity. */
export function describe(root: unknown): string {
  const out: string[] = [];
  const met = new Map<object, number>();
  /** What is still to be written, the next one last; a Text as it is. */
  const todo: unknown[] = [root];
  while (todo.length > 0) {
    const v = todo.pop();
    if (v instanceof Text) out.push(v.text);
    else if (typeof v === "string") out.push(JSON.stringify(v));
    else if (typeof v === "bigint") out.push(`${v}n`);
    else if (Object.is(v, -0)) out.push("-0");
    else if (typeof v !== "object" || v === null) out.push(String(v));
    else if (met.has(v)) out.push(`#${met.get(v)}`);
    else {
      met.set(v, met.size);
      const inside: unknown[] = [];
      const proto: unknown = Object.getPrototypeOf(v);
      if (Array.isArray(v)) for (const x of v) inside.push(x, COMMA);
      else if (v instanceof Map) for (const [k, x] of v) inside.push(k, COLON, x, COMMA);
      else if (v instanceof Set) for (const x of v) inside.push(x, COMMA);
      else if (proto === Object.prototype || proto === null) {
        for (const k of Reflect.ownKeys(v)) inside.push(new Text(String(k)), COLON, (v as Record<PropertyKey, unknown>)[k], COMMA);
      } else {
        out.push(`@${identityOf(v)}`);
        continue;
      }
      out.push(Array.isArray(v) ? "[" : v instanceof Map ? "Map{" : v instanceof Set ? "Set{" : "{");
      todo.push(CLOSE);
      for (let i = inside.length - 1; i >= 0; i--) todo.push(inside[i]);
    }
  }
  return out.join("");
}

class Text {
  constructor(readonly text: string) {}
}

const COMMA = new Text(",");
const COLON = new Text(":");
const CLOSE = new Text("}");

const identities = new WeakMap<object, number>();
let nextIdentity = 0;

function identityOf(v: object): number {
  const known = identities.get(v);
  if (known !== undefined) return known;
  identities.set(v, nextIdentity);
  return nextIdentity++;
}
