/* FnGen part: its error, locals, the scope chain and frame depths, and
 * declarations.
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import { CSubsetError } from "./error.js";
import type { CT, Stmt } from "./ast.js";
import { constOf } from "./parse.js";
import type { Sym, Frame } from "./codegen-support.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenScopePart = {
  err(line: number, msg: string): never {
    throw new CSubsetError(`${this.f.name}, line ${line}: ${msg}`);
  },

  newLocal(t: CT): number {
    this.locals.push(this.cc.valType(t));
    return this.nparams + this.locals.length - 1;
  },

  lookup(name: string, line: number): Sym {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const s = this.scopes[i]!.get(name);
      if (s !== undefined) return s;
    }
    const g = this.unit.globals.get(name);
    if (g !== undefined) return { kind: "const", c: g };
    return this.err(line, `unknown name ${name}`);
  },

  depthOf(pred: (f: Frame) => boolean, line: number, what: string): number {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (pred(this.frames[i]!)) return this.frames.length - 1 - i;
    }
    return this.err(line, `${what} outside any target`);
  },

  /** A sub-statement in its own scope (C99 6.8.4: selection and iteration
   * bodies are blocks). */
  scoped(s: Stmt): void {
    this.scopes.push(new Map());
    this.stmt(s);
    this.scopes.pop();
  },

  decl(this: FnGen, s: Extract<Stmt, { k: "decl" }>): void {
    const scope = this.scopes[this.scopes.length - 1]!;
    for (const d of s.decls) {
      if (s.isStatic) {
        scope.set(d.name, { kind: "const", c: constOf(d, s.line) });
        continue;
      }
      if (d.arr !== undefined) {
        if (d.list !== undefined || d.arr < 0) this.err(s.line, `initialized local array ${d.name}`);
        const t: CT = d.t === "double" ? "fa" : d.t === "int" ? "ia" : this.err(s.line, `array of ${d.t}`);
        const l = this.newLocal(t);
        // a fresh zeroed array per execution of the declaration; ieee754.cc writes
        // every element it reads before reading it
        this.code.i32Const(d.arr);
        this.code.arrayNewDefault(t === "fa" ? this.cc.fa : this.cc.ia);
        this.code.localSet(l);
        scope.set(d.name, { kind: "local", idx: l, t });
        continue;
      }
      const l = this.newLocal(d.t);
      // the name is in scope from its declarator on (C11 6.2.1p7)
      scope.set(d.name, { kind: "local", idx: l, t: d.t });
      if (d.init !== undefined) {
        this.emitAs(d.init, d.t);
        this.code.localSet(l);
      }
    }
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    err: (typeof fnGenScopePart)["err"];
    newLocal: (typeof fnGenScopePart)["newLocal"];
    lookup: (typeof fnGenScopePart)["lookup"];
    depthOf: (typeof fnGenScopePart)["depthOf"];
    scoped: (typeof fnGenScopePart)["scoped"];
    decl: (typeof fnGenScopePart)["decl"];
  }
}
