/* Checked by late-optional-held.test.ts, never run: emitter code gets the
 * place of a record's order slot only with a reason why the record is there. */
import type { OrderSlot } from "../src/backend/wasm/assembler/state.js";

export function reasons(slot: OrderSlot): number[] {
  // @ts-expect-error the slot is no number
  const plain: number = slot;
  // @ts-expect-error nor can one be made of it
  const next: number = slot + 1;
  // @ts-expect-error no reason
  const silent = slot.of();
  // @ts-expect-error a reason nobody has listed
  const other = slot.of("recordOrderPeek");
  return [plain, next, silent, other, slot.of("recordOrder"), slot.of("just made", true)];
}
