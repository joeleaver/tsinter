/* FnGen part: statements, and the blocks that hold them (a `goto` to an
 * earlier label becomes a loop).
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import { CSubsetError } from "./error.js";
import type { Stmt } from "./ast.js";
import { hasGoto } from "./codegen-support.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenStmtsPart = {
  /* ── statements ── */

  block(body: Stmt[], scoped = true): void {
    if (scoped) this.scopes.push(new Map());
    // A label an EARLIER statement of this block jumps to is a forward goto: a wasm
    // block closing at the label, the first label innermost.
    const forward = new Set<string>();
    body.forEach((s, i) => {
      if (s.k === "label" && body.slice(0, i).some((p) => hasGoto(p, s.label))) forward.add(s.label);
    });
    const labels = body.filter((s) => s.k === "label");
    if (forward.size > 0 && forward.size !== labels.length) throw new CSubsetError(`${this.f.name}: forward and backward labels in one block`);
    for (const l of [...forward].reverse()) {
      this.code.block();
      this.frames.push({ kind: "label", label: l });
    }
    // otherwise, a label a goto targets: the statements from the label on become one
    // wasm loop the goto branches back to
    for (let i = 0; i < body.length; i++) {
      const s = body[i]!;
      if (s.k === "label" && forward.has(s.label)) {
        this.frames.pop();
        this.code.end();
        this.stmt(s.s);
        continue;
      }
      if (s.k === "label") {
        const c = this.code;
        c.loop();
        this.frames.push({ kind: "label", label: s.label });
        this.stmt(s.s);
        for (let j = i + 1; j < body.length; j++) this.stmt(body[j]!);
        this.frames.pop();
        c.end();
        break;
      }
      this.stmt(s);
    }
    if (scoped) this.scopes.pop();
  },

  stmt(this: FnGen, s: Stmt): void {
    const c = this.code;
    switch (s.k) {
      case "block":
        this.block(s.body);
        return;
      case "empty":
        return;
      case "decl":
        this.decl(s);
        return;
      case "expr":
        this.effect(s.e);
        return;
      case "if":
        this.cond(s.c);
        c.ifVoid();
        this.frames.push({ kind: "plain" });
        this.scoped(s.t);
        if (s.e !== undefined) {
          c.else_();
          this.scoped(s.e);
        }
        this.frames.pop();
        c.end();
        return;
      case "while":
        c.block();
        this.frames.push({ kind: "break" });
        c.loop();
        this.frames.push({ kind: "plain" });
        this.cond(s.c);
        c.i32Eqz();
        c.brIf(1);
        this.scoped(s.body);
        c.br(0);
        this.frames.pop();
        c.end();
        this.frames.pop();
        c.end();
        return;
      case "do":
        c.block();
        this.frames.push({ kind: "break" });
        c.loop();
        this.frames.push({ kind: "plain" });
        this.scoped(s.body);
        this.cond(s.c);
        c.brIf(0);
        this.frames.pop();
        c.end();
        this.frames.pop();
        c.end();
        return;
      case "for":
        this.scopes.push(new Map());
        if (s.init !== undefined) this.stmt(s.init);
        c.block();
        this.frames.push({ kind: "break" });
        c.loop();
        this.frames.push({ kind: "plain" });
        if (s.c !== undefined) {
          this.cond(s.c);
          c.i32Eqz();
          c.brIf(1);
        }
        this.scoped(s.body);
        if (s.step !== undefined) this.effect(s.step);
        c.br(0);
        this.frames.pop();
        c.end();
        this.frames.pop();
        c.end();
        this.scopes.pop();
        return;
      case "switch": {
        const t = this.typeOf(s.e);
        if (t !== "int" && t !== "uint") this.err(s.line, "switch over a non-int");
        const v = this.newLocal("int");
        this.emit(s.e);
        c.localSet(v);
        const m = s.clauses.length;
        c.block();
        this.frames.push({ kind: "break" });
        for (let i = 0; i < m; i++) {
          c.block();
          this.frames.push({ kind: "plain" });
        }
        // dispatch: br i lands at clause i's statements
        let def = m; // no default: leave the switch
        s.clauses.forEach((cl, i) => {
          for (const l of cl.labels) {
            if (l === "default") {
              def = i;
              continue;
            }
            c.localGet(v);
            c.i32Const(l | 0);
            c.i32Eq();
            c.brIf(i);
          }
        });
        c.br(def);
        for (let i = 0; i < m; i++) {
          this.frames.pop();
          c.end();
          this.scopes.push(new Map());
          for (const st of s.clauses[i]!.body) this.stmt(st);
          this.scopes.pop();
        }
        this.frames.pop();
        c.end();
        return;
      }
      case "break":
        c.br(this.depthOf((f) => f.kind === "break", s.line, "break"));
        return;
      case "goto":
        c.br(this.depthOf((f) => f.kind === "label" && f.label === s.label, s.line, `goto ${s.label} (only a backward goto to an enclosing block's label is in the subset)`));
        return;
      case "label":
        this.err(0, `label ${s.label} not directly in a block`);
        return;
      case "ret":
        if (s.e === undefined) this.err(s.line, "return without a value");
        this.emitAs(s.e, this.f.ret);
        c.return_();
        return;
    }
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    block: (typeof fnGenStmtsPart)["block"];
    stmt: (typeof fnGenStmtsPart)["stmt"];
  }
}
