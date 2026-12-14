/* Assembler part: whether a dyn view views an instance of a class
 * (GH #300), and a view's interned static type key (unit H).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { VIEW_SIG, VIEW_TOKEN } from "../../dynb/layout.js";
import { emitInInterval } from "../../union-classes.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynViewClassPart = {
  /** GH #300: the view in dyn local `d` (already known to be a view) to
   * whether it views an instance of `className`, subclasses included —
   * leaves an i32. The instance's RUN-TIME class decides, never its struct
   * type: `ref.test` answers for the canonicalized layout, so an instance
   * of another class with the same fields (or a record view of that
   * shape) would pass for this one (classes.ts's header). A hierarchy
   * class reads the instance's vt interval, the N2 checked-downcast test
   * (union-classes.ts emitInInterval) — the struct test in front of it
   * only makes the vt read legal, since every struct that passes is a
   * hierarchy struct of this layout and carries a vt. A standalone class
   * has no vt, but exactly one run-time class, whose views only its own
   * factory makes, under its own type key (class-views.ts): the view's
   * signature decides. False with the refusal recorded when the class has
   * no emitted shape. */
  emitViewOfClassTest(code: Code, d: number, className: string, loc: SrcLoc | undefined): boolean {
    const info = this.classInfo(className, loc);
    if (info === null) return false;
    if (!info.meta.hierarchy) {
      this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
      code.i32Const(this.viewSigId(typeKey({ kind: "object", className })));
      code.i32Eq();
      return true;
    }
    this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
    code.refTest(info.struct);
    this.openIfResult(I32);
    const pre = this.acquireScratch(I32);
    this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
    code.refCast(info.struct);
    emitInInterval(code, this.classes.ci(), info, info, pre);
    this.releaseScratch(I32, pre);
    code.else_();
    code.i32Const(0);
    this.close();
    return true;
  },

  /** Unit H: a view's static type key, interned (jsUnview's check). */
  viewSigId(key: string): number {
    const hit = this.viewSigIds.get(key);
    if (hit !== undefined) return hit;
    const id = this.viewSigIds.size;
    this.viewSigIds.set(key, id);
    return id;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitViewOfClassTest: (typeof dynViewClassPart)["emitViewOfClassTest"];
    viewSigId: (typeof dynViewClassPart)["viewSigId"];
  }
}
