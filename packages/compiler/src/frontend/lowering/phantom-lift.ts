/* The lift "phantom field" (GH #1166, refusal-lifts.ts) at the end of a
 * lowering. What a phantom field is: ../types/phantom-fields.ts. */
import type { IrModule } from "../../ir/nodes.js";
import { typeKey } from "../../ir/nodes.js";
import { phantomMayArrive } from "../types/phantom-crossings.js";
import { phantomSlotGetsOut } from "./phantom-slots.js";
import type { Lowerer } from "./lowerer.js";

/** The module of a lowering with the lift on was refused: by the rule for
 * dynamic values (../types/phantom-crossings.ts), because the slot is met at a
 * place that is not on its lists (phantom-slots.ts), or by emptyOnImport.
 * RefusalLifts.ruledOut says so too, where something on the way catches this. */
export class PhantomsRuledOut extends Error {}

/** With the engine, a record with a dual member read through a dynamic import()
 * comes out empty, and nothing says so (SEMANTICS.md S178, GH #1148 and #1355).
 * A program refused without the phantom fields must not become one that does
 * that, so they are not for a program with both. */
const emptyOnImport = (L: Lowerer): string | null => (L.engine && L.typeCtx.dualMembers?.any === true ? "a member that a literal gives a getter, beside the engine" : null);

/** Applies the three to the module, or, where the program is refused, asks for
 * the lift: if two shapes differ in nothing but phantom fields. There are too
 * many places that refuse such a pair to ask at each. */
export function settlePhantoms(L: Lowerer, module: IrModule | null): void {
  const lifts = L.refusalLifts;
  const phantoms = L.typeCtx.phantoms;
  if (phantoms !== undefined) {
    if (module === null || lifts.phantoms === null) return;
    const why = emptyOnImport(L) ?? phantomMayArrive(module, phantoms, L.engine, lifts.phantoms.quietCalls) ?? phantomSlotGetsOut(module, phantoms);
    if (why === null) return;
    lifts.ruledOut = true;
    throw new PhantomsRuledOut(why);
  }
  if (module !== null || lifts.phantoms === null) return;
  const optional = L.shapes.shapes.filter((s) => s.fields.some((f) => f.optional === true));
  if (optional.length < 2) return;
  const names = lifts.phantoms.unspelled;
  const seen = new Set<string>();
  for (const s of optional) {
    if (!s.fields.some((f) => f.optional === true && names.has(f.name))) continue;
    const key = JSON.stringify(s.fields.map((f) => (names.has(f.name) ? f.name : [f.name, typeKey(f.type)])));
    if (seen.has(key)) {
      // (No place: none of the refusals is known to be for it.)
      lifts.takes("phantom field");
      return;
    }
    seen.add(key);
  }
}
