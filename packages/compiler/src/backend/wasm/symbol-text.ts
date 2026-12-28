/* A symbol's text, for symbols.ts's SymBuilder. */
import { Code } from "./code.js";
import type { ModuleBuilder, ValType } from "./module.js";

/** In a helper from a symbol (local 0) to a string: a missing one answers
 * "undefined". Nothing in a program that can't hold one. */
export function missingIsUndefinedText(c: Code, deps: { mayMiss: boolean; lit: (c: Code, s: string) => void }): void {
  if (!deps.mayMiss) return;
  c.localGet(0);
  c.refIsNull();
  c.ifVoid();
  deps.lit(c, "undefined");
  c.return_();
  c.end();
}

/** %w.sym.toString($sym) -> string: `"Symbol(" + (desc ?? "") + ")"`, for a
 * described and an anonymous symbol alike. It never reads the registry key: a
 * registered symbol's text is its description's too. A missing symbol (the
 * slot's undefined, SEMANTICS.md S119) is "undefined": inspection prints it
 * so, and a `toString()` in the program has thrown before the call. */
export function symToStringHelper(
  mb: ModuleBuilder,
  symRef: ValType,
  symType: number,
  descField: number,
  deps: { mayMiss: boolean; strRef: () => ValType; lit: (c: Code, s: string) => void; concat: () => number },
): number {
  const idx = mb.declareFunc(mb.funcType([symRef], [deps.strRef()]), "%w.sym.toString");
  const c = new Code();
  const D = 1;
  missingIsUndefinedText(c, deps);
  c.localGet(0);
  c.structGet(symType, descField);
  c.localSet(D);
  c.localGet(D);
  c.refIsNull();
  c.ifResult(deps.strRef());
  deps.lit(c, "Symbol()");
  c.else_();
  deps.lit(c, "Symbol(");
  c.localGet(D);
  c.call(deps.concat());
  deps.lit(c, ")");
  c.call(deps.concat());
  c.end();
  mb.setBody(idx, [deps.strRef()], c.bytes());
  return idx;
}
