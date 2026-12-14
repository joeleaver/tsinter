/* Assembler part: GH #141, the Node error classes the runtime builds as
 * a plain Error under a class tag: the constructor read off the tag,
 * the vt a builtin error is stamped with, and the tag tests.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { RUNTIME_PLAIN_ERROR_TAGS, FOREIGN_ERROR_TAG } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsPlainErrorPart = {
  /** The runtime builds several of Node's error classes as a plain `Error`
   * carrying the class's name (URIError, ReferenceError, AggregateError,
   * AssertionError, EvalError): an `%Error`'s constructor is read off the
   * class tag it was BUILT with (GH #141, errVtGlobal) — a rename never
   * moves it. An untagged plain Error answers Error; one rebuilt from a
   * foreign name (a host's, the engine's, a marker-carrying object's)
   * stops by name. */
  emitPlainErrorCtor(c: Code, er: number, fence: (text: string) => void): void {
    const named = (name: string, arity: number, isClass: boolean): void => {
      this.emitErrHasTag(c, er, name);
      c.ifVoid();
      c.call(this.ctorPlaceholderHelper(`%Error:${name}`, name, arity, isClass));
      c.return_();
      c.end();
    };
    named("URIError", 1, false);
    named("ReferenceError", 1, false);
    named("EvalError", 1, false);
    named("AggregateError", 2, false);
    // node:assert's AssertionError is a JavaScript class in Node.
    named("AssertionError", 1, true);
    this.emitErrHasTag(c, er, FOREIGN_ERROR_TAG);
    c.ifVoid();
    fence("reading 'constructor' of an error rebuilt from a host's, the embedded engine's or a marker-carrying object's name and message (Node answers the original's class; this tier does not know it — SEMANTICS.md S015)");
    c.end();
    c.call(this.ctorPlaceholderHelper("%Error:Error", "Error", 1, false));
    c.return_();
  },

  /** GH #141: the vt a builtin error of `className` built under `name` is
   * stamped with — %Error's class tag for the five names the runtime
   * builds a plain Error under (RUNTIME_PLAIN_ERROR_TAGS), the class's own
   * vt otherwise. */
  errVtGlobal(className: string, name: string): number {
    if (className === "%Error" && RUNTIME_PLAIN_ERROR_TAGS.includes(name)) return this.classes.vtAliasGlobal("%Error", name);
    return this.classes.vtGlobal(className);
  },

  /** GH #141: push the vt of a plain Error the runtime REBUILDS from a name
   * it reads at run time (local `nameLocal`, a string; a null reads as
   * Error): untagged for "Error", the class tag for the runtime's five,
   * and the foreign tag for any other name — unless `others` is "plain",
   * where any other name is an untagged Error (a name the tier itself
   * gave: structuredClone's clone). */
  emitPlainErrVtByName(c: Code, nameLocal: number, others: "foreign" | "plain"): void {
    const vtRef = this.classes.ciRef();
    c.localGet(nameLocal);
    c.refIsNull();
    c.localGet(nameLocal);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(nameLocal);
    this.pushStrLitInto(c, "Error");
    c.call(this.strEqHelper());
    c.end();
    c.i32Or();
    c.ifResult(vtRef);
    c.globalGet(this.classes.vtGlobal("%Error"));
    c.else_();
    for (const nm of RUNTIME_PLAIN_ERROR_TAGS) {
      c.localGet(nameLocal);
      this.pushStrLitInto(c, nm);
      c.call(this.strEqHelper());
      c.ifResult(vtRef);
      c.globalGet(this.classes.vtAliasGlobal("%Error", nm));
      c.else_();
    }
    c.globalGet(others === "foreign" ? this.classes.vtAliasGlobal("%Error", FOREIGN_ERROR_TAG) : this.classes.vtGlobal("%Error"));
    for (let i = 0; i < RUNTIME_PLAIN_ERROR_TAGS.length; i++) c.end();
    c.end();
  },

  /** GH #141: push whether error local `er` carries %Error's class tag
   * `tag` (its vt IS that tag's global). */
  emitErrHasTag(c: Code, er: number, tag: string): void {
    c.localGet(er);
    c.structGet(this.exc().errT, 0);
    c.globalGet(this.classes.vtAliasGlobal("%Error", tag));
    c.refEq();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitPlainErrorCtor: (typeof errorsPlainErrorPart)["emitPlainErrorCtor"];
    errVtGlobal: (typeof errorsPlainErrorPart)["errVtGlobal"];
    emitPlainErrVtByName: (typeof errorsPlainErrorPart)["emitPlainErrVtByName"];
    emitErrHasTag: (typeof errorsPlainErrorPart)["emitErrHasTag"];
  }
}
