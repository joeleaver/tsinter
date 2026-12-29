/* The validator of the missing-value checks: runs in every compile, after
 * add-presence.ts, and refuses a module where one is absent. */
import type { IrExpr, IrModule } from "../../../ir/nodes.js";
import { actingOperands } from "./operands.js";
import { isPresent, presentLocals } from "./proof.js";
import { isLate } from "./rule.js";

export function checkPresence(mod: IrModule): void {
  for (const fn of mod.functions) {
    let locals: ReadonlySet<string> | null = null;
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as Record<string, unknown>;
      if (typeof node["kind"] === "string") {
        for (const { slot, index, value, rule } of actingOperands(node as Record<string, unknown> & { kind: string })) {
          if (isLate(rule) && (node["checked"] as number[] | undefined)?.includes(index!)) continue;
          if (isPresent(value as IrExpr, (locals ??= presentLocals(fn)))) continue;
          const name = [node["kind"], node["fn"] ?? node["method"]].filter((x) => x !== undefined).join(".");
          throw new Error(`emitter bug: ${name} ${slot}${index === null ? "" : `[${index}]`} in ${fn.name} may be missing and is not checked`);
        }
      }
      for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") visit(node[key]);
    };
    visit(fn.body);
  }
}

/** A module lowered without the checks (IrModule.uncheckedMissing) holds none:
 * its callers wouldn't ask for the error (SEMANTICS.md S175). */
export function checkNoPresence(mod: IrModule): void {
  for (const fn of mod.functions) {
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if ((n as Record<string, unknown>)["kind"] === "present") throw new Error(`emitter bug: ${fn.name} tests for a missing value in a module lowered without such tests`);
      for (const [key, value] of Object.entries(n)) if (key !== "type" && key !== "loc") visit(value);
    };
    visit(fn.body);
  }
}
