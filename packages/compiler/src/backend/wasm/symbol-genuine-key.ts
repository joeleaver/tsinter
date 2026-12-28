/* Whether a reserved property key is a symbol's own, for symbols.ts's
 * SymBuilder. */
import { Code } from "./code.js";
import { I32, type ModuleBuilder } from "./module.js";

/** %w.sym.isGenuineKey(flat 6-unit reserved key) -> i32: is it the very
 * string keyStr built for the symbol its id names? `s` is the string array's
 * type, `keyStrs` the global of the key strings by id, `keyStrsT` its type. */
export function isGenuineKeyHelper(mb: ModuleBuilder, s: number, keyStrs: () => number, keyStrsT: () => number): number {
  const idx = mb.declareFunc(mb.funcType([{ kind: "ref", nullable: true, typeIndex: s }], [I32]), "%w.sym.isGenuineKey");
  const ks = keyStrs();
  const kt = keyStrsT();
  const c = new Code();
  const ID_ = 1;
  c.localGet(0);
  c.i32Const(4);
  c.arrayGetU(s);
  c.i32Const(16);
  c.i32Shl();
  c.localGet(0);
  c.i32Const(5);
  c.arrayGetU(s);
  c.i32Or();
  c.localSet(ID_);
  c.globalGet(ks);
  c.refIsNull();
  c.ifResult(I32);
  c.i32Const(1);
  c.else_();
  c.localGet(ID_);
  c.globalGet(ks);
  c.arrayLen();
  c.i32GeU();
  c.end();
  c.ifVoid();
  c.i32Const(0);
  c.return_();
  c.end();
  c.globalGet(ks);
  c.localGet(ID_);
  c.arrayGet(kt);
  c.localGet(0);
  c.refEq();
  mb.setBody(idx, [I32], c.bytes());
  return idx;
}
