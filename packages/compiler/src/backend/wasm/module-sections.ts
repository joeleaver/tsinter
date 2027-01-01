/* The binary encoding of ModuleBuilder's heavier sections (module.ts keeps
 * the declarations and the section order): the type section with its rec
 * groups, the code section, and the function-names custom section. Each
 * writer takes what it encodes and adds one section to the module. */
import type { ByteWriter } from "./bytes.js";
import type { AttachedEngine, FuncDecl, TypeEntry } from "./module-types.js";
import { valTypeKey, writeStorage, writeValType, type StorageType, type ValType } from "./valtypes.js";

function writeComptype(s: ByteWriter, t: TypeEntry): void {
  if (t.kind === "func") {
    s.u8(0x60);
    s.uleb(t.params.length);
    for (const p of t.params) writeValType(s, p);
    s.uleb(t.results.length);
    for (const r of t.results) writeValType(s, r);
  } else if (t.kind === "array") {
    s.u8(0x5e); // array comptype: fieldtype = storage + mutability
    writeStorage(s, t.elem);
    s.u8(t.mutable ? 0x01 : 0x00);
  } else {
    s.u8(0x5f); // struct comptype: vec of fieldtypes
    s.uleb(t.fields.length);
    for (const f of t.fields) {
      writeStorage(s, f.storage);
      s.u8(f.mutable ? 0x01 : 0x00);
    }
  }
}

function writeSubtype(s: ByteWriter, t: TypeEntry): void {
  if (t.sub !== undefined) {
    s.u8(t.sub.final ? 0x4f : 0x50);
    s.uleb(t.sub.supers.length);
    for (const sup of t.sub.supers) s.uleb(sup);
  }
  writeComptype(s, t);
}

/** The type section (id 1). \`recStarts\` maps a rec group's first type
 * index to its member count; every other entry is its own singleton group. */
export function writeTypeSection(w: ByteWriter, types: readonly TypeEntry[], recStarts: ReadonlyMap<number, number>): void {
  // Rec groups count as ONE type-section entry each.
  let entryCount = 0;
  for (let i = 0; i < types.length; ) {
    const size = recStarts.get(i);
    entryCount++;
    i += size ?? 1;
  }
  w.section(1, (s) => {
    s.uleb(entryCount);
    for (let i = 0; i < types.length; ) {
      const size = recStarts.get(i);
      if (size !== undefined) {
        s.u8(0x4e);
        s.uleb(size);
        for (let k = 0; k < size; k++) writeSubtype(s, types[i + k]!);
        i += size;
      } else {
        writeSubtype(s, types[i]!);
        i += 1;
      }
    }
  });
}

/** For each type the first one that is the same type to an engine: rec
 * groups are equal when their members are, a reference inside the group
 * counted from its start and one to an earlier type by what THAT is equal
 * to. Interning can't tell: its keys hold our own indices. */
export function canonicalTypes(types: readonly TypeEntry[], recStarts: ReadonlyMap<number, number>): number[] {
  const canon: number[] = [];
  const groups = new Map<string, number>();
  for (let start = 0; start < types.length; ) {
    const size = recStarts.get(start) ?? 1;
    const ref = (t: number): string => (t < 0 ? `abs${t}` : t >= start ? `+${t - start}` : `${canon[t]!}`);
    const storage = (s: StorageType): string =>
      typeof s === "string" ? s : s.kind === "ref" ? `ref${s.nullable ? "?" : ""}${ref(s.typeIndex)}` : s.kind;
    const shape = (t: TypeEntry): string =>
      t.kind === "func" ? `${t.params.map(storage).join()}->${t.results.map(storage).join()}`
      : (t.kind === "array" ? [{ storage: t.elem, mutable: t.mutable }] : t.fields).map((f) => `${storage(f.storage)}${f.mutable ? "!" : ""}`).join();
    const key = types
      .slice(start, start + size)
      .map((t) => `${t.kind}<${t.sub?.supers.map(ref).join() ?? ""}${t.sub?.final === false ? " open" : ""}>${shape(t)}`)
      .join(";");
    const first = groups.get(key) ?? start;
    groups.set(key, first);
    for (let k = 0; k < size; k++) canon.push(first + k);
    start += size;
  }
  return canon;
}

/** The code section (id 10): each defined function's body, or the attached
 * engine's own re-indexed body. */
export function writeCodeSection(w: ByteWriter, funcs: readonly FuncDecl[], engine: AttachedEngine | null): void {
  w.section(10, (s) => {
    s.uleb(funcs.length);
    for (const f of funcs) {
      if (f.engineBody !== undefined) {
        // Size prefix included: the engine's body bytes, re-indexed.
        const r = engine!.bodies[f.engineBody]!;
        s.raw(engine!.code.subarray(r.start, r.end));
        continue;
      }
      const body = f.body;
      if (body === null) {
        throw new Error(`function "${f.name}" was declared but never given a body`);
      }
      s.framed((entry) => {
        // Locals compress into (count, type) runs, per the format.
        const runs: { count: number; type: ValType }[] = [];
        for (const l of body.locals) {
          const last = runs[runs.length - 1];
          if (last !== undefined && valTypeKey(last.type) === valTypeKey(l)) last.count++;
          else runs.push({ count: 1, type: l });
        }
        entry.uleb(runs.length);
        for (const r of runs) {
          entry.uleb(r.count);
          writeValType(entry, r.type);
        }
        entry.raw(body.code);
        entry.u8(0x0b);
      });
    }
  });
}

/** Name custom section (function names only): debug metadata so a trap's
 * stack names %init.0 instead of wasm-function[3]. \`importCount\` offsets
 * the defined functions' indices past the imports. */
export function writeNameSection(w: ByteWriter, importCount: number, funcs: readonly FuncDecl[]): void {
  w.section(0, (s) => {
    s.name("name");
    s.u8(0x01); // function-names subsection
    s.framed((sub) => {
      sub.uleb(funcs.length);
      funcs.forEach((f, i) => {
        sub.uleb(importCount + i);
        sub.name(f.name);
      });
    });
  });
}
