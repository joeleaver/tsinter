/* The boundary of a WasmGC library module: what its exports and imports take
 * and return, in the classes a host sees. */

import { iceDiag } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { wasmLibArityDiag, wasmLibExportUnresolvedDiag, wasmLibSignatureDiag } from "../diagnostics/registry/wasm-library.js";
import {
  type IrModule,
  type IrType,
  type SrcLoc,
  typeEquals,
  wasmLibClassType,
  wasmLibListClass,
  type IrWasmLib,
  type IrWasmLibClass,
} from "../ir/nodes.js";
import { validateModule } from "../ir/validate/module.js";
import type { EntryExportInfo } from "../frontend/lib-exports.js";
import type { LibHostState } from "../frontend/lib-host.js";
import { DEFAULT_MAX_DEPTH, type WasmLibProfile } from "../library/wasm-profile.js";
import { wasmLibIrRefusals } from "./wasm-library-refusals.js";

/** What the entry module and its profile say of the boundary. */
export interface LibraryEntry {
  readonly profile: WasmLibProfile | null;
  readonly host: LibHostState;
  /** The exported functions: the profile's, or every `export function`. */
  readonly exportNames: readonly string[];
  readonly entryInfo: ReadonlyMap<string, EntryExportInfo>;
  /** What the exports that return a constant return. */
  readonly constants: ReadonlyMap<string, number | string | boolean>;
  readonly entryLoc: SrcLoc;
}

/** Gives `mod` its boundary (IrModule.wasmLib) and validates it: what is wrong
 * with it, or nothing. */
export function setLibraryBoundary(mod: IrModule, { profile, host, exportNames, entryInfo, constants, entryLoc }: LibraryEntry): ScrDiagnostic[] {
  const diags: ScrDiagnostic[] = [];
  // The exports' IR functions and classes.
  const fnByName = new Map(mod.functions.map((f) => [f.name, f]));
  const exports: IrWasmLib["exports"] = [];
  for (const name of exportNames) {
    const info = entryInfo.get(name)!;
    const fn = fnByName.get(name);
    if (fn === undefined) {
      diags.push(wasmLibExportUnresolvedDiag(name, "the export did not lower to a compiled function", info.loc));
      continue;
    }
    const what = `library export '${name}'`;
    const declared = profile?.exports.get(name);
    const params: IrWasmLibClass[] = [];
    if (declared !== undefined && declared.params.length !== fn.params.length) {
      diags.push(wasmLibSignatureDiag(what, `has ${fn.params.length} parameter(s), the profile ${declared.params.length}`, info.loc));
      continue;
    }
    let bad = false;
    fn.params.forEach((p, i) => {
      const cls = declared !== undefined ? (declared.params[i]!.cls as IrWasmLibClass) : wasmLibDefaultClass(p.type);
      const t = cls === null ? null : wasmLibClassType(cls);
      if (cls === null || t === null || !typeEquals(t, p.type)) {
        bad = true;
        diags.push(wasmLibSignatureDiag(what, `parameter ${i + 1} ('${p.name}') is '${p.type.kind}', which ${cls === null ? "has no class" : `does not fit class ${cls}`}`, info.loc));
      } else params.push(cls);
    });
    const rt = fn.returnType;
    let result: IrWasmLibClass | null = null;
    if (declared !== undefined ? declared.result !== null : rt.kind !== "void") {
      result = declared !== undefined ? (declared.result as IrWasmLibClass) : wasmLibDefaultClass(rt);
      const t = result === null ? null : wasmLibClassType(result);
      if (result === null || t === null || !typeEquals(t, rt)) {
        bad = true;
        diags.push(wasmLibSignatureDiag(what, `the result is '${rt.kind}', which ${result === null ? "has no class" : `does not fit class ${result}`}`, info.loc));
      }
    } else if (rt.kind !== "void") {
      bad = true;
      diags.push(wasmLibSignatureDiag(what, `returns '${rt.kind}', but the profile declares no result`, info.loc));
    }
    if (bad) continue;
    let constant = constants.get(name);
    if (constant !== undefined && result !== null) {
      // SEMANTICS.md S143 at compile time: a constant that does not fit
      // its integer class refuses (it would be the fence on every call).
      if (result === "s64" || result === "u64" || typeof constant === "string") constant = undefined;
      else if (result === "s32" || result === "u32") {
        const [lo, hi] = result === "s32" ? [-2147483648, 2147483647] : [0, 4294967295];
        if (typeof constant !== "number" || !Number.isInteger(constant) || constant < lo || constant > hi) {
          diags.push(wasmLibSignatureDiag(what, `returns the constant ${String(constant)}, which is not a ${result} (SEMANTICS.md S143)`, info.loc));
          continue;
        }
      }
    }
    const buffers = info.buffers.filter((i) => params[i] === "list<u8>");
    exports.push({ name, fnName: name, params, ...(buffers.length > 0 ? { buffers } : {}), result, ...(constant !== undefined && result !== null ? { constant } : {}) });
  }
  diags.push(...wasmLibIrRefusals(mod, profile));
  if (diags.length > 0) return diags;
  mod.wasmLib = {
    exports,
    imports: host.imports(),
    report: profile?.report ?? null,
    alloc: profile?.alloc ?? null,
    maxDepth: profile?.maxDepth ?? DEFAULT_MAX_DEPTH,
    budget: profile?.budget ?? false,
    initialize: profile === null,
  };
  // SC4025: the wasm-level arity cap (wasm-bindgen's JS closures take at
  // most 8), counted on every import a call reaches; a pointer class is
  // two wasm parameters.
  if (profile?.maxImportParams != null) {
    const limit = profile.maxImportParams;
    const seenArity = new Set<string>();
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const n of node) visit(n);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const o = node as { kind?: unknown; module?: string; name?: string; loc?: SrcLoc };
      if (o.kind === "hostCall" && o.module !== "tsinter:memory") {
        const key = `${o.module}.${o.name}`;
        const imp = mod.wasmLib!.imports.find((i) => i.module === o.module && i.name === o.name);
        if (imp !== undefined && !seenArity.has(key)) {
          seenArity.add(key);
          const arity = imp.params.reduce((n, c) => n + (c === "string" || c.startsWith("list<") ? 2 : 1), 0);
          if (arity > limit) diags.push(wasmLibArityDiag(key, arity, limit, o.loc ?? entryLoc));
        }
      }
      for (const v of Object.values(o)) if (v !== null && typeof v === "object") visit(v);
    };
    for (const f of mod.functions) visit(f.body);
    if (diags.length > 0) return diags;
  }
  const validation = validateModule(mod);
  return validation.map((v) => iceDiag(v.message, v.loc));
}

function wasmLibDefaultClass(t: IrType): IrWasmLibClass | null {
  switch (t.kind) {
    case "f64":
      return "f64";
    case "bool":
      return "bool";
    case "bigint":
      return "s64";
    case "string":
      return "string";
    case "bytes":
      return wasmLibListClass(t.elem);
    default:
      return null;
  }
}
