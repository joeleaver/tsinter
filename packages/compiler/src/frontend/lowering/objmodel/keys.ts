/* Symbol keys on dynamic objects (SEMANTICS.md S016's symbol-keys
 * amendment): a symbol key's reserved property key, whether the program
 * names `Symbol` at all, and the reserved-prefix guard on a runtime
 * string key (dyn.ts keyGuard). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { STRING, type IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";

/** A symbol-typed key expression's reserved property key (symbols.ts
 * keyStr), or null when `e` is no symbol: the dynamic objects keep a
 * symbol-keyed property under that string (SEMANTICS.md S016's symbol-keys
 * amendment). WasmGC lanes only. */
export function symbolKeyOf(L: Lowerer, e: ts.Expression): IrExpr | null {
  if (!L.sharedDynamic || L.engine) return null;
  if (L.mapTypeOf(L.typeOf(e))?.kind !== "symbol") return null;
  const v = L.lowerExpr(e);
  if (v.type.kind !== "symbol") return null;
  return { kind: "libCall", fn: "sym.keyStr", args: [v], type: STRING, loc: locOf(e) } as IrExpr;
}

/** Does the program name `Symbol` anywhere (a symbol key can exist)? Only
 * then does a runtime string key on a dynamic receiver pass the reserved-
 * prefix check (dyn.ts keyGuard). */
const symbolPrograms = new WeakMap<Lowerer, boolean>();

export function programUsesSymbols(L: Lowerer): boolean {
  let v = symbolPrograms.get(L);
  if (v === undefined) {
    // the WHOLE program: every module lowered (dependencies, compiled npm
    // JavaScript) and every source the checker holds, declarations aside
    v = L.moduleOrder.some((sf) => sf.text.includes("Symbol")) ||
      L.program.getSourceFiles().some((sf) => !sf.isDeclarationFile && sf.text.includes("Symbol"));
    symbolPrograms.set(L, v);
  }
  return v;
}

/** A program's runtime string key on a dynamic receiver, checked against
 * the reserved symbol-key prefix where symbols exist (dyn.ts keyGuard). A
 * literal key spelled with the prefix refuses at compile time. */
export function guardDynKey(L: Lowerer, key: IrExpr, at: ts.Node): IrExpr {
  if (!L.sharedDynamic || key.type.kind !== "string") return key;
  if (key.kind === "strLit") {
    if ((key as { value: string }).value.startsWith("\uD800@@")) {
      L.unsupported("SC1090", at, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys)");
    }
    return key;
  }
  // a runtime key: the emitter checks it (emitter.ts keyGuard over every
  // dynamic keyed read, write, `in` and delete)
  return key;
}

/** guardDynKey for a key with no syntax node at hand: a literal spelled
 * with the reserved prefix stops at run time instead (the key's own
 * position). */
export function guardDynKeyLoc(L: Lowerer, key: IrExpr): IrExpr {
  if (!L.sharedDynamic || key.type.kind !== "string") return key;
  if (key.kind !== "strLit" || !(key as { value: string }).value.startsWith("\uD800@@")) return key;
  return { kind: "libCall", fn: "dyn.keyGuard", args: [key], type: STRING, loc: key.loc } as IrExpr;
}

/** `key`, the lowered key of a keyed READ, an ASSIGNMENT or Object.hasOwn on
 * a dynamic receiver: a dynamic value's conversion is left to the operation,
 * which in Node converts the key after it has tested the receiver, and after
 * an assignment's right side (backend/wasm/dynb/base.ts recvKey). Not for a
 * literal's computed key or hasOwnProperty.call, where the key converts
 * first. */
export function lateKey(key: IrExpr): IrExpr {
  return key.kind === "toString" && key.operand.type.kind === "dyn" ? { ...key, lateKey: true } : key;
}
