/* SEMANTICS.md S156: Node's TypeError texts for a write an integrity level
 * refuses, as V8 spells them (measured, typed-freeze-design.md §3). `key`
 * and `recv` are IR string expressions, so a run-time key (a keyed write)
 * or a run-time class name (an instance of a subclass) composes the same
 * way a literal does. #398's typed-array texts ("Cannot freeze array buffer
 * views with elements") are in backend/wasm/dyn-typed-integrity.ts and,
 * for typed code, integrity-containers.ts. */
import { STRING, type IrExpr, type SrcLoc } from "../../ir/nodes.js";

/** A string literal. */
export const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

/** The concatenation of `parts`, literals folded together. */
export function concat(parts: (string | IrExpr)[], loc: SrcLoc): IrExpr {
  const merged: (string | IrExpr)[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (typeof p === "string" && typeof last === "string") merged[merged.length - 1] = last + p;
    else if (typeof p !== "string" && p.kind === "strLit" && typeof last === "string") merged[merged.length - 1] = last + p.value;
    else merged.push(typeof p !== "string" && p.kind === "strLit" ? p.value : p);
  }
  const exprs = merged.map((p) => (typeof p === "string" ? str(p, loc) : p));
  return exprs.reduce((left, right) => ({ kind: "strConcat", left, right, type: STRING, loc }));
}

/** A key as Node's messages name it: a run-time key that is a symbol's
 * reserved string reads `Symbol(desc)` (`dyn.keyText`); a literal key is
 * its own text. */
const keyText = (key: IrExpr): IrExpr =>
  key.kind === "strLit" ? key : ({ kind: "libCall", fn: "dyn.keyText", args: [key], type: STRING, loc: key.loc } as IrExpr);

/** An existing data property of a frozen object. `recv` is the object's
 * name: `#<Object>`, `#<C>`, `[object Array]`. */
export const readOnlyMessage = (key: IrExpr, recv: IrExpr, loc: SrcLoc): IrExpr =>
  concat(["Cannot assign to read only property '", keyText(key), "' of object '", recv, "'"], loc);

/** A new key on a non-extensible object (the key unquoted). */
export const addMessage = (key: IrExpr, loc: SrcLoc): IrExpr =>
  concat(["Cannot add property ", keyText(key), ", object is not extensible"], loc);

/** A present key of a sealed or frozen object. */
export const deleteMessage = (key: IrExpr, recv: IrExpr, loc: SrcLoc): IrExpr =>
  concat(["Cannot delete property '", keyText(key), "' of ", recv], loc);

/** A class field initializer defining a new field on a non-extensible
 * instance (a base constructor froze `this`). */
export const defineMessage = (key: IrExpr, loc: SrcLoc): IrExpr =>
  concat(["Cannot define property ", keyText(key), ", object is not extensible"], loc);

/** A class field initializer redefining a field a base already defined, on
 * a sealed or frozen instance. */
export const redefineMessage = (key: IrExpr, loc: SrcLoc): IrExpr => concat(["Cannot redefine property: ", keyText(key)], loc);

/** The S091 stop: a non-extensible object's optional field holds
 * undefined, and this representation cannot tell an absent key from a
 * present one holding undefined, which Node's answer depends on. */
export const S091_STOP =
  "of an optional field holding undefined on a non-extensible object is not supported yet (SEMANTICS.md S091: absent and undefined are one state here)";
