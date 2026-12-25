/* What initAssembler (init.ts) decides for a module as a whole, as the
 * question of GH #1001 needs it: are two lowerings of one program emitted
 * alike (driver/ambient-union-build.ts)?
 *
 * Every yes-or-no field and every host function's index it sets is a gate,
 * and is compared. Anything else it sets is named here with the reason it is
 * not. A new field that is neither a boolean nor a host function does not
 * compile until it is in NOT_GATES; state set beside ASSEMBLER_INIT_FIELDS
 * fails wasm-install-part-assembler.test.ts until it is in SET_BESIDE, or in
 * SET_BY_CALL where a method called from there sets it. */
import type { Assembler } from "../emitter.js";
import { ASSEMBLER_INIT_FIELDS } from "./init.js";

type InitField = (typeof ASSEMBLER_INIT_FIELDS)[number];
type Gate = { [K in InitField]: K extends `${string}Func` ? K : Assembler[K] extends boolean ? K : never }[InitField];

/** The fields that are no gates, and why a module with the crossing need not
 * agree on them. Each reason is from reading. */
export const NOT_GATES: Readonly<Record<Exclude<InitField, Gate>, string>> = {
  strType: "a type's index",
  ropes: "a builder; what it builds follows nodesLive and strViewsLive",
  cursorGlobal: "a global's index",
  lib: "a library's boundary, which no lowering has",
  integrityLive: "the types with a slot for an integrity level: one more has it unset until code of the crossing sets it",
  extrasLive: "the types with a slot for named properties: one more has it unset until code of the crossing sets it",
  copyOriginLive: "the types whose copies carry a lost `then`: one more has it unset until code of the crossing sets it",
  bytesDyn: "a guess, corrected once the module is built (emitWasmModule)",
  i32Plan: "which numbers are kept as integers: the same values either way",
  mayThrow: "every function with the crossing, for mayThrowIndirect's reason (init.ts)",
};

/** What initAssembler sets or asks beside ASSEMBLER_INIT_FIELDS, by the
 * Assembler's member, and why it is not compared. */
export const SET_BESIDE: Readonly<Partial<Record<keyof Assembler, string>>> = {
  mb: "the module being built",
  refuse: "the caller's",
  nextTick: "a queue process.emitWarning needs early; empty, it runs nothing",
  bytesB: "its marks are a guess, corrected as bytesDyn is; its prototype and level slots are unset until code of the crossing sets them",
  libImports: "a library's boundary, which no lowering has",
  globalById: "the module's table",
  recordShapes: "the module's table (compared by shape-agreement.ts)",
  unionsById: "the module's table (compared by shape-agreement.ts)",
  tuplesOpen: "on with a shape that opens, which shape-agreement.ts lets the crossing add",
  qsParseShapes: "only refuses, and a refusal builds the program without the crossing",
  thisReaders: "calls set `this` as Node does wherever it is on",
  mayThrowMethods: "mayThrow's, by method name",
};

/** The Assembler's methods initAssembler calls that set state, by name, and
 * why that state is not compared. */
export const SET_BY_CALL: Readonly<Partial<Record<keyof Assembler, string>>> = {
  attachIslandEngine: "follows engineLive, which is compared",
  libInit: "a library's boundary, which no lowering has",
  concatHelper: "a function built when code asks for it",
  strTooLongHelper: "a function built when code asks for it",
};

/** The gates that are on. */
export function gatesOf(asm: Assembler): Set<string> {
  return new Set(ASSEMBLER_INIT_FIELDS.filter((f) => !Object.hasOwn(NOT_GATES, f) && asm[f] !== false && asm[f] !== null));
}
