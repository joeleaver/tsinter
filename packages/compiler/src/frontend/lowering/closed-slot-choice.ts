/* What closed slots (SEMANTICS.md S173, types/sole-literal.ts) can do for a
 * program that the plain lowering refuses, and whether a lowering with them
 * may be the program. Which lowerings there are, and their order, is
 * last-step.ts's.
 *
 * WHICH PROGRAMS. Every refusal of the plain lowering must be one that a
 * rule of the lowering with closed slots lifts: it lies at a covered member
 * (sole-literal-gate.ts), or at a tuple that sharing lowers. Where another
 * is left, a lowering without closed slots is asked too, and has to have
 * lifted it, by sharing or by the crossing of ambient unions. At least one
 * refusal must be a covered member's.
 *
 * WHICH LOWERINGS ARE WHOLE. The module must pass what each rule asks of its
 * own: no shared tuple lost and no new stop at run time outside the covered
 * code, no generic member left out, no value lost to void (S172), no key
 * decided before its `?` was known (record-order/undecided.ts), no key added
 * that JavaScript's object lacks (closed-slot-keys.ts). The last three are
 * never asked of a lowering without closed slots: there they would refuse
 * programs that build today, where the loss is a known gap (GH #686, S091 (b)).
 * A `?` that comes late is known in a further pass (record-order/late-rounds.ts),
 * so the last asks only for what that did not settle. */
import type * as ts from "../ts7/adapter.js";
import type { ClosedLevel, SlotLevel } from "../types/sole-literal.js";
import type { OwnModules } from "../types/own-modules.js";
import type { SoleMembers } from "../types/sole-member.js";
import type { SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { isJsSourceFile } from "../program.js";
import type { LowerResult } from "./lower-api.js";
import type { LowerSettings } from "./lowering-choice.js";
import { passValidBeside } from "./pass-valid.js";
import type { LateField } from "./record-order/undecided.js";
import { closedSlotSites, INHERITED } from "./sole-literal-gate.js";
import { atKey, newStops, type TupleArms } from "./tuple-arms.js";
import { blockedByVoidLiteral, voidLoss, type VoidLoss } from "./void-loss/void-loss.js";
import { VoidParameters } from "./void-loss/void-parameters.js";

/** Closed slots, in one lowering (LowererMode.closedSlots). */
export class ClosedSlots {
  /** Does something miss a generic member that has no slot
   * (GenericLowering.losesAny), or an `any` a generic function
   * (GenericLowering.sites)? Set when the lowering is over. */
  lost = false;
  /** A field that became optional after code took its key for one that every
   * record has, and that lowering again with it known did not settle
   * (record-order/late-rounds.ts). Set when the lowering is over. */
  late: LateField | null = null;
  /** A key that a call through a slot would add to an object, where the
   * program could see it (closed-slot-keys.ts). Set when the lowering is over. */
  added: { readonly field: string; readonly loc: SrcLoc } | null = null;
  /** The generic members of literals left out where something may miss them
   * (GenericLowering.leftOut). Set when the lowering is over. */
  leftOut: ReadonlySet<ts.Node> = new Set();
  /** What the type mapping dropped from the function types (S172, V1). */
  readonly voidParameters = new VoidParameters();
  /** The overloaded and given members, as the last pass found them. */
  members: SoleMembers | null = null;

  /** `level`: which members have a slot. */
  constructor(readonly level: SlotLevel) {}

  /** Does a covered member have a slot? */
  get on(): boolean {
    return this.level !== "none";
  }
}

/** What the slots of one level can do. */
export class ClosedSlotChoice {
  /** Is a covered member itself refused, which nothing but a closed slot
   * lowers? */
  readonly needed: boolean;
  /** Where a module with closed slots, else whole, loses a value to void or
   * a record's key, or adds one. */
  loss: string | null = null;
  private readonly files: readonly ts.SourceFile[];
  private readonly sites: ReturnType<typeof closedSlotSites>;
  /** Do closed slots and shared tuples lift all that the last refused
   * lowering without closed slots says, by its crossing? */
  private readonly lifted = { off: false, on: false };

  /** `plain`: the lowering that refused the program; `copies`: what it found
   * of its tuples; `ownModules`: whose types the lowerings have. */
  constructor(private readonly program: ts.Program, plain: LowerResult, copies: TupleArms, readonly level: ClosedLevel, ownModules?: OwnModules) {
    this.files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && !isJsSourceFile(sf));
    this.sites = closedSlotSites(program.getTypeChecker(), { isStdlibFile: (sf) => program.isSourceFileDefaultLibrary(sf), dynamic: false, ...(ownModules !== undefined ? { ownModules } : {}) }, this.files, level);
    this.needed = plain.diagnostics.some((d) => this.sites.refuses(d) && !copies.places.has(atKey(d.loc)));
    this.note(plain, copies, false);
  }

  /** The levels that may do something for the program, in the order they are
   * tried: the second only where it covers a member that "generic" does not,
   * and "kept" for "member" only where `leftOut` or a refusal says that
   * "member" does not build the program. "forwarded" comes after them all. */
  static levels(program: ts.Program, plain: LowerResult, copies: TupleArms, leftOut: ReadonlySet<ts.Node>, ownModules?: OwnModules): ClosedSlotChoice[] {
    const at = (level: ClosedLevel): ClosedSlotChoice => new ClosedSlotChoice(program, plain, copies, level, ownModules);
    const kept = at("kept");
    const last = kept.sites.needsKept(plain.diagnostics, leftOut) ? kept : at("member");
    const all = at("forwarded");
    return [at("generic"), ...(last.sites.more ? [last] : []), ...(all.sites.forwards ? [all] : [])];
  }

  /** Takes in what a lowering without closed slots refuses. */
  note(result: LowerResult, tupleArms: TupleArms, crossing: boolean): void {
    if (result.module !== null) return;
    const left = result.diagnostics.filter((d) => d.code !== INHERITED);
    const isTuple = (d: ScrDiagnostic): boolean => !tupleArms.share && tupleArms.places.has(atKey(d.loc));
    this.lifted[crossing ? "on" : "off"] = left.some((d) => this.sites.holds(d)) && left.every((d) => this.sites.holds(d) || isTuple(d));
  }

  /** May the program build with closed slots and shared tuples, as far as
   * the lowerings so far tell? */
  mayBuild(crossing: boolean): boolean {
    return this.lifted.off || (crossing && this.lifted.on);
  }

  /** May the program be `result`, a lowering with closed slots? `base` is the
   * lowering its stops at run time are compared with. */
  isWhole(result: LowerResult, settings: LowerSettings, base: LowerResult): boolean {
    const { ambientUnions, tupleArms, closedSlots } = settings;
    if (result.module === null || closedSlots.lost || tupleArms.lost || !passValidBeside(result, base)) return false;
    // (A stop in covered code is in code that is lowered only now.)
    if ((tupleArms.acted || ambientUnions.on || settings.recordFamilies.on) && !newStops(result, base).every((d) => this.sites.holds(d))) return false;
    this.loss = this.hintOf(voidLoss(this.files, this.program.getTypeChecker(), result.module, closedSlots.voidParameters, closedSlots.members) ?? lateReason(closedSlots.late) ?? addedReason(closedSlots.added));
    return this.loss === null;
  }

  /** What the refusal of the program is to say besides, where it is refused
   * every way: the `loss`, or the function literal that kept a covered member
   * from being lowered. */
  hint(): string | null {
    return this.loss ?? (this.needed ? this.hintOf(blockedByVoidLiteral(this.files, this.program.getTypeChecker())) : null);
  }

  private hintOf(loss: Pick<VoidLoss, "loc" | "reason"> | null): string | null {
    if (loss === null) return null;
    const { file, start } = loss.loc;
    const line = this.files.find((f) => f.fileName === file)?.text.slice(0, start).split("\n").length ?? 1;
    return `the ${this.level === "generic" ? "generic" : "interface"} member could compile, but at ${file.slice(file.lastIndexOf("/") + 1)}:${line} ${loss.reason}`;
  }
}

/** Why a lowering with the late field is not taken. */
function lateReason(late: LateField | null): Pick<VoidLoss, "loc" | "reason"> | null {
  if (late === null) return null;
  return { loc: late.loc, reason: `the key '${late.field}' of a record could be lost or out of place: a type compiled only after this makes it optional (SEMANTICS.md S173)` };
}

/** Why a lowering that adds a key is not taken. */
function addedReason(added: ClosedSlots["added"]): Pick<VoidLoss, "loc" | "reason"> | null {
  if (added === null) return null;
  return { loc: added.loc, reason: `an object that may lack the key '${added.field}' would get it: the function's type requires the key, and its 'undefined' would be listed (SEMANTICS.md S173); write the key in an object literal there, or '${added.field}?' in the function's type` };
}
