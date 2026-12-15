/* Assembler part: console.log / console.error, staged and flushed as one
 * write.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { UNDEF_BOOL } from "../../undef.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const outputConsolePart = {
  /* ── console ────────────────────────────────────────────────────────── */

  /** console.log / console.error: args evaluate left-to-right into scratch
   * locals FIRST, then the staged bytes flush as ONE write. The split
   * matters because an argument can itself print (a `call` arg whose body
   * logs): staging while evaluating would flush the half-built line into
   * the callee's output. Formatting is Node's: args joined with one space,
   * newline, booleans as true/false. f64 args wait on number→string
   * (Ryū shortest-roundtrip) and refuse with their own tag. */
  emitConsole(name: string, fd: number, args: IrExpr[]): void {
    const code = this.fn.code;
    const staged: ({ kind: "str" | "bool"; local: number } | null)[] = [];
    for (const a of args) {
      const t = a.type.kind;
      if (t === "string" && this.undefSlots && mayBeSlotUndef(a as WExpr)) {
        // Unit U (SEMANTICS.md S119): a string slot's undefined prints as
        // `undefined`.
        this.walkValue(a);
        this.emitStrUndefAsText();
        this.emitFlat();
      } else {
        this.walkExpr(a);
      }
      if (t === "string" || t === "f64") {
        // Numbers format eagerly and stage as strings — via inspect's one
        // number-ism, exactly as the former C runtime's console did:
        // console.log distinguishes -0 (String(-0) is "0", console.log(-0)
        // prints "-0").
        if (t === "f64") code.call(this.inspF64Helper());
        const local = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: this.strType });
        code.localSet(local);
        staged.push({ kind: "str", local });
      } else if (t === "bool") {
        const local = this.acquireScratch(I32);
        code.localSet(local);
        staged.push({ kind: "bool", local });
      } else {
        // The argument's own constructs are already in the census (walked
        // above); what's missing is the FORMATTING of this type.
        this.refuse(`intrinsic:${name}:${t}`, a.loc);
        code.drop();
        staged.push(null);
      }
    }
    const helpers = this.ensureHelpers();
    staged.forEach((s, i) => {
      if (i > 0) {
        code.i32Const(0x20);
        code.call(helpers.putc);
      }
      if (s === null) return; // refused arg — survey path only
      if (s.kind === "str") {
        code.localGet(s.local);
        code.call(helpers.stage);
      } else {
        if (this.undefSlots) {
          // Unit U: the bool undefined (2) prints as `undefined`.
          code.localGet(s.local);
          code.i32Const(UNDEF_BOOL);
          code.i32Eq();
          this.openIf();
          this.pushStrLit("undefined");
          code.call(helpers.stage);
          code.else_();
        }
        code.localGet(s.local);
        this.openIf();
        this.pushStrLit("true");
        code.call(helpers.stage);
        code.else_();
        this.pushStrLit("false");
        code.call(helpers.stage);
        this.close();
        if (this.undefSlots) this.close();
      }
    });
    code.i32Const(0x0a);
    code.call(helpers.putc);
    code.i32Const(fd);
    code.call(helpers.flush);
    for (const s of staged) {
      if (s !== null) this.releaseScratch(s.kind === "str" ? { kind: "ref", nullable: true, typeIndex: this.strType } : I32, s.local);
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitConsole: (typeof outputConsolePart)["emitConsole"];
  }
}
