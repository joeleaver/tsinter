/* What a module can do at all, as constants a borrowed `join` or `slice`
 * (dynb/borrow.ts, GH #961) asks for at run time. The call is emitted before
 * the rest of the module, so each is an immutable global whose value is
 * decided when the module is written. Only such a call asks for them:
 * without one nothing of this is emitted. */
import type { Assembler } from "../../emitter.js";
import { I32 } from "../../module.js";

function moduleFact(asm: Assembler, name: string, holds: () => boolean): number {
  let g = asm.moduleFacts.get(name);
  if (g === undefined) {
    g = asm.mb.addGlobal(I32, false, (w) => {
      w.u8(0x41); // i32.const
      w.sleb(holds() ? 1 : 0);
    });
    asm.moduleFacts.set(name, g);
  }
  return g;
}

/** Can an object, a list or a function of this module show less than Node's?
 *
 * A dynamic value that enters typed storage (dynCheck, check.ts) is copied
 * into its type's form, which holds the members the type names; what else the
 * value has (a `toString` of its own, a further element) is gone, and a value
 * read back out of typed storage cannot say so. And a function made a dynamic
 * value where the source does not say which one it is reports the name it is
 * spelled by there (`mod.guessesFnNames`). */
export const losesMembersGlobal = (asm: Assembler): number =>
  moduleFact(asm, "losesMembers", () => asm.copiesTyped || (asm.mod as { guessesFnNames?: true }).guessesFnNames === true);

/** Can this module make a hole in a typed array, which a dynamic list holds
 * as an undefined (dyn-array.ts, "the typed gap")? */
export const raisesHolesGlobal = (asm: Assembler): number => moduleFact(asm, "raisesHoles", () => asm.raisesHoles);
