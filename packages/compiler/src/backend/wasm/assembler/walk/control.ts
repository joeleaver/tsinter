/* Assembler part: structured control. The openers that keep fn.depth
 * exact, branches to a label, jump resolution, the switch statement, and
 * the scratch locals.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { F64, I32, type ValType } from "../../module.js";
import type { WStmt } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const walkControlPart = {
  /* ── structured control ─────────────────────────────────────────────── */

  /* Every structured instruction in FUNCTION BODIES goes through these so
   * fn.depth stays exact — a raw code.block()/ifVoid() here would skew the
   * relative immediate of every br crossing it. (The self-contained runtime
   * helpers below emit their own Code with hand-counted depths and never
   * touch fn state.) Each open* returns the new label's position for brTo.
   *
   * THE FAILURE MODE, NAMED (INC-24 P3 caught it live): a raw code.ifVoid()/
   * code.end() used INSIDE a walkExpr case (as opposed to a self-contained
   * helper's own hand-counted Code) desynchronizes fn.depth from the
   * ACTUAL nesting without erroring anywhere — the module still validates,
   * because the branch target is still a legal (just wrong) depth. If that
   * mis-tracked region also calls emitUnwind() (any throw), brTo()'s own
   * `this.fn.depth - 1 - pos` computes a branch ONE LEVEL TOO SHALLOW: it
   * exits only the raw if, never reaching the real try/catch handler. The
   * exception cell gets set correctly (a caught message would print byte-
   * exact if anything read it) but is never consumed, so it surfaces as
   * UNCAUGHT at the top level — which reads exactly like "the try/catch
   * itself is broken," not "one if inside it used the wrong helper," and
   * bisects expensively for that reason. If new code inside a walkExpr case
   * needs an if/block/loop AND can reach emitUnwind() anywhere inside it —
   * even indirectly, through another call — use openIf()/openBlock()/
   * openLoop()/close() here, not the raw code.* methods. */

  openBlock(): number {
    this.fn.code.block();
    return this.fn.depth++;
  },

  openLoop(): number {
    this.fn.code.loop();
    return this.fn.depth++;
  },

  openIf(): void {
    this.fn.code.ifVoid();
    this.fn.depth++;
  },

  openIfResult(t: ValType): void {
    this.fn.code.ifResult(t);
    this.fn.depth++;
  },

  close(): void {
    this.fn.code.end();
    this.fn.depth--;
  },

  brTo(pos: number, conditional: boolean): void {
    const rel = this.fn.depth - 1 - pos;
    if (rel < 0) throw new Error("br target outside the current nesting");
    if (conditional) this.fn.code.brIf(rel);
    else this.fn.code.br(rel);
  },

  /** break/continue → the innermost matching control entry (the IR
   * validator guarantees one exists). Unlabeled break binds to loop or
   * switch (labeled blocks are skipped); continue only ever binds to a
   * loop, skipping switches in between. */
  resolveJump(kind: "break" | "continue", label: string | undefined): number | null {
    for (let i = this.fn.control.length - 1; i >= 0; i--) {
      const c = this.fn.control[i]!;
      if (label !== undefined) {
        if (!c.labels.includes(label)) continue;
        if (kind === "break") return c.breakPos;
        if (c.continuePos !== null) return c.continuePos;
        continue;
      }
      if (kind === "break" && (c.kind === "loop" || c.kind === "switch")) return c.breakPos;
      if (kind === "continue" && c.kind === "loop") return c.continuePos!;
    }
    // Unresolved ⇒ the target is a REFUSED container (it never pushed an
    // entry), which only the survey path walks into — the emit sink threw
    // at the container itself. The validator guarantees source jumps
    // resolve, so no other path reaches null.
    return null;
  },

  /** JS-exact switch: the discriminant evaluates once into a scratch; the
   * dispatch chain evaluates case tests lazily in SOURCE order and
   * branches to the matching body's entry; bodies sit between the nested
   * blocks' ends so execution FALLS THROUGH in source order until a break
   * (which binds to the exit block via the control stack). A default in
   * any position is the dispatch chain's fallback target only — its body
   * keeps its source position. */
  emitSwitch(s: Extract<WStmt, { kind: "switch" }>): void {
    const code = this.fn.code;
    this.walkExpr(s.disc);
    const k = s.disc.type.kind;
    let discType: ValType;
    if (k === "f64") discType = F64;
    else if (k === "bool") discType = I32;
    else if (k === "string") discType = this.strRef;
    else {
      // The discriminant's representation is the gap, not the machinery.
      this.refuse(`switch:disc:${k}`, s.loc);
      code.drop();
      for (const c of s.cases) this.walkBody(c.body);
      return;
    }
    const disc = this.acquireScratch(discType);
    code.localSet(disc);
    const exitPos = this.openBlock();
    this.fn.control.push({ kind: "switch", labels: s.labels ?? [], breakPos: exitPos, continuePos: null });
    const casePos: number[] = [];
    for (let i = s.cases.length - 1; i >= 0; i--) casePos[i] = this.openBlock();
    let defaultIndex: number | null = null;
    s.cases.forEach((c, i) => {
      if (c.test === null) {
        defaultIndex = i;
        return;
      }
      code.localGet(disc);
      this.walkExpr(c.test);
      if (k === "f64") code.f64Eq();
      else if (k === "bool") code.i32Eq();
      else code.call(this.strEqHelper());
      this.brTo(casePos[i]!, true);
    });
    this.brTo(defaultIndex !== null ? casePos[defaultIndex]! : exitPos, false);
    for (const c of s.cases) {
      this.close();
      this.walkBody(c.body);
    }
    this.fn.control.pop();
    this.close();
    this.releaseScratch(discType, disc);
  },

  scratchKey(t: ValType): string {
    return t.kind === "ref" ? `${t.nullable ? "ref" : "ref!"}:${t.typeIndex}` : t.kind;
  },

  acquireScratch(t: ValType): number {
    const pool = this.fn.scratchFree.get(this.scratchKey(t));
    const free = pool?.pop();
    if (free !== undefined) return free;
    // +1: arg0 is the closure, declared params start at 1.
    const index = this.fn.fn.params.length + 1 + this.fn.localsOut.length;
    this.fn.localsOut.push(t);
    return index;
  },

  releaseScratch(t: ValType, index: number): void {
    const key = this.scratchKey(t);
    const pool = this.fn.scratchFree.get(key);
    if (pool === undefined) this.fn.scratchFree.set(key, [index]);
    else pool.push(index);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    openBlock: (typeof walkControlPart)["openBlock"];
    openLoop: (typeof walkControlPart)["openLoop"];
    openIf: (typeof walkControlPart)["openIf"];
    openIfResult: (typeof walkControlPart)["openIfResult"];
    close: (typeof walkControlPart)["close"];
    brTo: (typeof walkControlPart)["brTo"];
    resolveJump: (typeof walkControlPart)["resolveJump"];
    emitSwitch: (typeof walkControlPart)["emitSwitch"];
    scratchKey: (typeof walkControlPart)["scratchKey"];
    acquireScratch: (typeof walkControlPart)["acquireScratch"];
    releaseScratch: (typeof walkControlPart)["releaseScratch"];
  }
}
