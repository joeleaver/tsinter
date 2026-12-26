/* What one lowering does with the generic functions of a program's `any` and
 * `unknown` slots (GH #870), and what it found of them.
 *
 * A program is lowered without them first. Only one of TypeScript alone that
 * compiles so, and has such a slot, is lowered again, with them
 * (lower-entry.ts lowerToIr), and that module is used only as a whole
 * (isWhole): were one literal to keep its function and another to lose it, a
 * program that compares the two would change (SEMANTICS.md S165). */
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { LowerResult } from "../lower-api.js";
import { passValid } from "../pass-valid.js";
import type { ClassInfo } from "../classes/class-info.js";
import type { Lowerer } from "../lowerer.js";
import { nextGenericTwins } from "./generic-any-value.js";

export class GenericLowering {
  /** The code a lowering without the functions handles differently from one
   * with them. */
  readonly sites = new Set<ts.Node>();
  /** Does an object lack a generic function, or a function a member of its
   * own, that something may miss? Or has a function no instance over dynamic
   * values? */
  lost = false;
  /** The members of object literals that made it `lost`, in the code the
   * program reaches. */
  readonly leftOut = new Set<ts.Node>();
  /** The classes whose instances something takes with every own property
   * they have: prints, copies, or hands to dynamic code, which may list
   * them. A field that holds a generic function has no slot in an instance
   * (ClassInfo.genericMethods), so each of these would do without it. Asked
   * once the lowering is over, when every subclass is known. */
  readonly takenWhole = new Set<ClassInfo>();
  /** The functions both an `any` slot and a typed one hold, after a pass
   * that showed they are. */
  twins: ReadonlySet<ts.Node> = new Set();

  /** `values`: do `any` slots take the functions? */
  constructor(readonly values: boolean) {}

  private answer: boolean | null = null;

  /** `lost`, or an instance taken whole lacks a field. */
  losesAny(): boolean {
    return this.answer ?? (this.lost || [...this.takenWhole].some(lacksField));
  }

  /** An object lacks the generic function `prop` writes, where something may
   * miss it. */
  leaveOut(prop: ts.Node): void {
    this.lost = true;
    if (this.answer === null) this.leftOut.add(prop);
  }

  /** Keeps the answer for the code the program reaches: coverage goes on to
   * lower the rest, which no build has and which must not change it. */
  settle(): void {
    this.answer = this.losesAny();
  }

  /** Prepares the next round of this lowering after `L`'s, which gave
   * `result`; false when it was the last. */
  again(L: Lowerer, result: LowerResult): boolean {
    if (!this.values || this.losesAny() || !passValid(result)) return false;
    const twins = nextGenericTwins(L, this.twins);
    if (twins === null) return false;
    this.twins = twins;
    return true;
  }

  /** Is `result`, this lowering's, a program with every generic function its
   * slots take? None is left out, and the stops it records are those of the
   * one without them (`base`): a new one would end a program that ran on, and
   * one that is gone would let a program run on into what it hid (GH #1009).
   * Nor is a keyed write a stop (passValid), which `base` may keep. */
  isWhole(result: LowerResult, base: LowerResult): boolean {
    if (result.module === null || this.losesAny()) return false;
    if (result.storeStops !== undefined && !passValid(result)) return false;
    const before = new Set(base.runtimeFences.map(fenceKey));
    const now = new Set(result.runtimeFences.map(fenceKey));
    return before.size === now.size && [...now].every((k) => before.has(k));
  }
}

/** Can an instance of `info`, or of a subclass, own a field that holds a
 * generic function? Its methods are the prototype's, and a private name is
 * no property: Node neither prints nor lists those. */
function lacksField(info: ClassInfo): boolean {
  for (let c: ClassInfo | null = info; c !== null; c = c.base) if (declaresGenericField(c)) return true;
  const below = (c: ClassInfo): boolean => c.subclasses.some((s) => declaresGenericField(s) || below(s));
  return below(info);
}

function declaresGenericField(info: ClassInfo): boolean {
  return [...(info.genericMethods ?? [])].some(([name, m]) => !name.startsWith("#") && !ts.isMethodDeclaration(m.decl));
}

function fenceKey(d: ScrDiagnostic): string {
  return `${d.code} ${d.loc.file} ${d.loc.start}`;
}

/** Do `any` slots take generic functions in this lowering? `site` is code
 * whose lowering depends on the answer. */
export function genericValuesOn(L: Lowerer, site: ts.Node): boolean {
  if (!L.generics.values) L.generics.sites.add(site);
  return L.generics.values;
}
