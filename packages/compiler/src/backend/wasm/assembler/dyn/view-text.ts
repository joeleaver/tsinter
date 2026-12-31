/* Assembler part: how V8's messages print a class instance held in a
 * dynamic value (GH #1317).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { messageClassName, messageText, typeKey, type IrMessageStep } from "../../../../ir/nodes.js";
import type { ClassMeta } from "../../../shared/class-graph.js";
import { CI_PRE, CLASS_VT } from "../../classes.js";
import type { Code } from "../../code.js";
import { VIEW_SIG, VIEW_TOKEN } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Can the text made of a view's label (dynb/v8-text.ts) be wrong for an
 * instance of the class? The label is the class's name in the IR, which is
 * not the program's for a class expression or a generic class, and it knows
 * no steps. */
const labelMisnames = ({ def }: ClassMeta): boolean =>
  def.messageSteps !== undefined || messageClassName(def) !== def.name.replace(/^%m\d+\./, "").replace(/^%/, "");

export const dynViewTextPart = {
  /** `(d) -> str`: V8's text for the class instance view `d` holds, by its
   * class's steps (IrClassDef.messageSteps) and name; null for any other
   * view, for a class whose label says it right (labelMisnames), and where a
   * step is "unsure". No such class: no function, and the module is what it
   * would be without this part. The instance's RUN-TIME class
   * decides, not the class whose factory made the view: that can be its
   * base's (a class expression registered after it). A class in a hierarchy
   * is told by its instance's vt, a standalone one by the view's type key,
   * as emitViewOfClassTest does. (A static `name` changes nothing here, in
   * V8 too.) */
  classViewTextHelper(): number | null {
    if (this.classViewTextFn !== null) return this.classViewTextFn;
    // Only the program's own classes are viewed (class-views.ts viewableClass).
    const misnamed = this.classes.allClasses().filter((m) => m.def.jsName !== undefined && !this.isErrorClass(m.def.name) && labelMisnames(m));
    if (misnamed.length === 0) return null;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [this.strRef]), "%w.dyn.classViewText");
    this.classViewTextFn = idx;
    const w = this.newWalker(1);
    const c = w.c;
    const id = this.wlocal(w, I32);
    const answer = (metas: ClassMeta[], idOf: (m: ClassMeta) => number): void => {
      for (const meta of metas) {
        c.localGet(id);
        c.i32Const(idOf(meta));
        c.i32Eq();
        c.ifVoid();
        const steps = meta.def.messageSteps ?? [];
        const settled = steps.findIndex((s) => s.when !== "late");
        for (const s of settled < 0 ? steps : steps.slice(0, settled)) this.lateMemberText(c, meta, s);
        const last = settled < 0 ? undefined : steps[settled];
        if (last?.when === "unsure") c.refNull(this.strType);
        else this.pushStrLitInto(c, last?.text ?? messageText(messageClassName(meta.def)));
        c.return_();
        c.end();
      }
    };
    const roots = new Set(misnamed.filter((m) => m.hierarchy).map((m) => m.root));
    for (const root of roots) {
      const info = this.classes.info(root.def.name, undefined, true);
      if (info === null) continue; // no emitted shape, so no instances
      this.dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      c.refTest(info.struct);
      c.ifVoid();
      this.dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      c.refCast(info.struct);
      c.structGet(info.struct, CLASS_VT);
      c.structGet(this.classes.ci(), CI_PRE);
      c.localSet(id);
      answer(misnamed.filter((m) => m.root === root), (m) => m.pre);
      c.end();
    }
    this.dyn.viewField(c, (x) => x.localGet(0), VIEW_SIG);
    c.localSet(id);
    answer(misnamed.filter((m) => !m.hierarchy), (m) => this.viewSigId(typeKey({ kind: "object", className: m.def.name })));
    c.refNull(this.strType);
    this.mb.setBody(idx, w.locals, c.bytes());
    return idx;
  },

  /** In that helper: answers for an instance of `meta` that something gave
   * the step's member, read off the instance's own slot. */
  lateMemberText(c: Code, meta: ClassMeta, { member, text }: IrMessageStep): void {
    const name = meta.def.name;
    const info = this.classes.info(name, undefined, true);
    if (info === null) return; // no emitted shape, so no instances
    const at = info.fieldIndex.get(member);
    const type = info.fieldType.get(member);
    if (at === undefined || type === undefined) throw new Error(`class '${name}' has no '${member}' slot`);
    this.dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
    c.refCast(info.struct);
    c.structGet(info.struct, at);
    this.emitIsUndefOnStack(type, c);
    c.i32Eqz();
    c.ifVoid();
    this.pushStrLitInto(c, text);
    c.return_();
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    classViewTextHelper: (typeof dynViewTextPart)["classViewTextHelper"];
    lateMemberText: (typeof dynViewTextPart)["lateMemberText"];
  }
}
