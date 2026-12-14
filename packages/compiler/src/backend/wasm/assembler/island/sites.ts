/* Assembler part: what an island call site needs from the walker: whether
 * a defineGetter's getter lands in source order (unit A2), and the
 * callee spelling V8 puts in a spread call's TypeError.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const islandSitesPart = {
  /** Unit A2: whether a defineGetter's getter lands at its source
   * position among the data members of the literal it defines onto:
   * written after every data member, or holding its placeholder slot in
   * the literal (GH #181), with no later data member of its name. The
   * literal is the
   * objLit at the base of the defineGetter / objSpread chain, plus any
   * objLit an objSpread merges; a member without a position never
   * disqualifies. */
  islandGetterInOrder(e: WExpr & { kind: "jsOp" }): boolean {
    const at = e.loc?.start;
    if (at === undefined) return true;
    // GH #181: the front end puts a placeholder for the getter's key in the
    // literal at the getter's source position, and objPut replaces it in
    // place, so later data members are in order. Only a LATER data member
    // of the same name (which in Node replaces the accessor) cannot be.
    const keyArg = e.args[1]!;
    const name = keyArg.kind === "jsMarshal" && keyArg.value.kind === "strLit" ? keyArg.value.value : null;
    const end = e.loc?.end ?? at;
    let slot = false;
    let later = false;
    const lits: WExpr[] = [];
    let base: WExpr = e.args[0]!;
    for (;;) {
      if (base.kind === "jsOp" && base.op === "defineGetter") {
        base = base.args[0]!;
        continue;
      }
      if (base.kind === "jsOp" && base.op === "objSpread") {
        lits.push(base.args[1]!);
        base = base.args[0]!;
        continue;
      }
      break;
    }
    lits.push(base);
    for (const lit of lits) {
      if (lit.kind !== "jsOp" || lit.op !== "objLit") continue;
      for (let i = 0; i < lit.args.length; i += 2) {
        const k = lit.args[i]!;
        const kAt = k.loc?.start ?? (k.kind === "jsMarshal" ? k.value.loc?.start : undefined);
        const kName = k.kind === "jsMarshal" && k.value.kind === "strLit" ? k.value.value : null;
        if (name !== null && kName === name) {
          if (kAt !== undefined && kAt >= end) return false;
          slot = true;
          continue;
        }
        if (kAt !== undefined && kAt > at) later = true;
      }
    }
    return slot || !later;
  },

  /** The callee spelling V8 puts in an island spread call's "<x> is not
   * a function" (unit A1): a bare identifier names itself — a local, a
   * parameter or a module global, possibly behind the marshal that boxes
   * a static closure — and every other shape says "value", the fallback
   * S018 registers. */
  islandCalleeSpelling(callee: WExpr): string {
    const v = callee.kind === "jsMarshal" ? callee.value : callee;
    if (v.kind !== "varRef") return "value";
    const global = this.globalById.get(v.localId);
    if (global !== undefined) return global.name;
    return this.fn.localById.get(v.localId)?.name ?? "value";
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    islandGetterInOrder: (typeof islandSitesPart)["islandGetterInOrder"];
    islandCalleeSpelling: (typeof islandSitesPart)["islandCalleeSpelling"];
  }
}
