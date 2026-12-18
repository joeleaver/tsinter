/* The declaration shapes ModuleBuilder (module.ts) records and the section
 * writers (module-sections.ts) encode: struct fields, subtype info, the
 * type-section entries, declared functions and the spliced island engine.
 * Kept apart so the builder and its binary encoding share one vocabulary
 * without importing each other. */
import type { StorageType, ValType } from "./valtypes.js";

/** One struct field: storage plus mutability, exactly the binary
 * fieldtype. */
export interface FieldType {
  storage: StorageType;
  mutable: boolean;
}

/** Subtype declaration: supertypes plus finality. Absent = the plain
 * shorthand (final, no supertypes). */
export interface SubInfo {
  supers: number[];
  final: boolean;
}

export type TypeShape =
  | { kind: "func"; params: ValType[]; results: ValType[] }
  | { kind: "array"; elem: StorageType; mutable: boolean }
  | { kind: "struct"; fields: FieldType[] };

export type TypeEntry = TypeShape & { sub?: SubInfo };

export interface FuncDecl {
  typeIndex: number;
  name: string;
  body: { locals: ValType[]; code: Uint8Array } | null;
  /** An island-engine function (attachEngine): its body is the engine's
   * own, re-indexed — an index into the attached engine's `bodies`. */
  engineBody?: number;
}

/** The spliced island engine (attachEngine): its re-indexed code, its
 * table + element segment, its memory (memory 0) and data. */
export interface AttachedEngine {
  code: Uint8Array;
  bodies: { start: number; end: number }[];
  tableMin: number;
  tableMax: number | null;
  memoryMin: number;
  elemOffset: Uint8Array;
  elemFuncs: number[];
  dataSegments: Uint8Array[];
}

/** What the emitter gets back from attachEngine: merged function indices
 * of the engine's exports. */
export interface EngineLink {
  func(name: string): number;
}
