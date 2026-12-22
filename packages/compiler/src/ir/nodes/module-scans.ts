/* Whole-module scans the WasmGC backend reads before it emits: does the
 * module hold a symbol, a bigint, a checked-dynamic value or an island
 * value anywhere. Each switches on machinery a module without the kind
 * does not carry, so such a module stays byte for byte what it was. */
import type { IrModule } from "./module.js";

/** True when the module contains any sym.* libCall or a symbol-kind type
 * anywhere in the IR: the switch that gives the dynamic world its SYMBOL
 * boxing (emitter.ts symModule). */
export function moduleUsesSymbol(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("sym.")) {
      found = true;
      return;
    }
    if (node.kind === "symbol") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module carries a bigint anywhere — a bigint-kind type or
 * a big.* libCall — the switch that gives the WasmGC lanes' dynamic world
 * its BIGINT kind's arms (dyn.ts), so a bigint-free module stays byte for
 * byte what it was. */
export function moduleUsesBigint(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "bigint" || (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("big."))) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when any IR node in a function body carries the checked-dynamic
 * type — whether a dyn value can exist at all (board #195: a caught
 * value's ToString can throw only then; backend/shared/may-throw.ts). */
export function moduleHasDynValues(mod: IrModule): boolean {
  return moduleHasTypeKind(mod, "dyn");
}

/** True when any IR node in a function body carries the island `jsval`
 * type (board #195's caught ToString routes a thrown island value through
 * the engine; backend/shared/may-throw.ts). */
export function moduleHasJsvalValues(mod: IrModule): boolean {
  return moduleHasTypeKind(mod, "jsval");
}

function moduleHasTypeKind(mod: IrModule, kind: "dyn" | "jsval"): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const t = (v as { type?: unknown }).type;
    if (t !== null && typeof t === "object" && (t as { kind?: unknown }).kind === kind) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  for (const fn of mod.functions) visit(fn.body);
  return found;
}

/** The name (after `%`) of the helpers that make a function with no dynamic
 * form a dynamic value (frontend/lowering/thenables/void-kept.ts). */
export const FORMLESS_FN = "void.function";

/** True when the module makes one: the switch for the stop where such a
 * function's `prototype` is read, which only its definition could tell. */
export const moduleHasFormlessFns = (mod: IrModule): boolean => mod.functions.some((f) => f.name.startsWith(`%${FORMLESS_FN}.`));
