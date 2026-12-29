/* What initAssembler (init.ts) decides for a module as a whole, as the
 * question of GH #1001 needs it: are two lowerings of one program emitted
 * alike (driver/ambient-union-build.ts)?
 *
 * Every yes-or-no field and every host function's index it sets is a gate,
 * and is compared, except `checksCalls`. Anything else it sets is named here
 * with the reason it is not. A new field that is neither a boolean nor a host function does not
 * compile until it is in NOT_GATES; one that initAssembler, or a method it
 * calls, changes beside ASSEMBLER_INIT_FIELDS fails wasm-init-gates.test.ts
 * until it is in SET_BESIDE, SET_WITH_ENGINE or SET_WITH_LIBRARY. */
import type { Assembler } from "../emitter.js";
import { ASSEMBLER_INIT_FIELDS } from "./init.js";

type InitField = (typeof ASSEMBLER_INIT_FIELDS)[number];
type Gate = { [K in InitField]: K extends "checksCalls" ? never : K extends `${string}Func` ? K : Assembler[K] extends boolean ? K : never }[InitField];

/** The fields that are no gates, and why a module with the crossing need not
 * agree on them. Each reason is from reading. */
export const NOT_GATES: Readonly<Record<Exclude<InitField, Gate>, string>> = {
  strType: "a type's index",
  ropes: "a builder; what it builds follows nodesLive and strViewsLive",
  cursorGlobal: "a global's index",
  lib: "a library's boundary, which no lowering has",
  mayMiss: "whether the bigint and symbol helpers test for a missing value: with the test they do the same for one that is there",
  integrityLive: "the types with a slot for an integrity level: one more has it unset until code of the crossing sets it",
  extrasLive: "the types with a slot for named properties: one more has it unset until code of the crossing sets it",
  copyOriginLive: "the types whose copies carry a lost `then`: one more has it unset until code of the crossing sets it",
  bytesDyn: "a guess, corrected once the module is built (emitWasmModule)",
  i32Plan: "which numbers are kept as integers: the same values either way",
  checksCalls: "whether the module's runtime calls are checked: read off the module that is built, by the types of what it throws, and either answer builds a whole module",
  mayThrow: "which functions may throw: follows mayThrowIndirect, and is not proven harmless either (GH #1051)",
  throwEscapes: "mayThrow's, asked only without the shared checks, about what a missing value does: it throws or ends the program by name",
};

/** The Assembler's other fields that initAssembler changes, itself or in a
 * method it calls, and why each is not compared. By field: a method may come
 * to set one more. */
export const SET_BESIDE: Readonly<Partial<Record<keyof Assembler, string>>> = {
  mb: "the module being built",
  nextTickField: "a queue process.emitWarning needs early; empty, it runs nothing",
  bytesField: "its marks are a guess, corrected as bytesDyn is; its prototype and level slots are unset until code of the crossing sets them",
  globalById: "the module's table",
  recordShapes: "the module's table (compared by shape-agreement.ts)",
  unionsById: "the module's table (compared by shape-agreement.ts)",
  tuplesOpen: "on with a shape that opens, which shape-agreement.ts lets the crossing add",
  qsParseShapes: "only refuses, and a refusal builds the program without the crossing",
  thisReaders: "calls set `this` as Node does wherever it is on",
  mayThrowMethods: "mayThrow's, by method name (GH #1051)",
};

/** What it changes besides only in a module with the island engine: the
 * engine's own state, and the helpers its host imports are built from. They
 * follow engineLive, which is compared. */
export const SET_WITH_ENGINE: readonly (keyof Assembler)[] = [
  "engineLink", "islInitField", "classesField", "concatFunc", "d2dFunc", "dateField",
  "ensureRyuTablesFunc", "errToStrFunc", "excField", "f64ToStrFunc", "helpers", "jsPowFunc",
  "lateBuilds", "litGlobals", "murmur3FuncIdx", "perfT0GlobalField", "powCoreFunc",
  "randCacheGlobal", "randCacheType", "randIndexGlobal", "randS0Global", "randS1Global",
  "randomHelperFuncIdx", "renderUncaughtFunc", "renderUncaughtRefFunc", "reportUncaughtFunc",
  "strsField",
];

/** What it changes besides only in a library: its boundary, which no lowering
 * has. */
export const SET_WITH_LIBRARY: readonly (keyof Assembler)[] = [
  "libImports", "libStateG", "libCodeG", "libErrLenG", "libDepthG", "libReportingG",
  "libStageBaseG", "libHeapTopG", "libFreeHeadG", "libTrapFunc", "libBudget",
];

/** The gates that are on. */
export function gatesOf(asm: Assembler): Set<string> {
  return new Set(ASSEMBLER_INIT_FIELDS.filter((f) => !Object.hasOwn(NOT_GATES, f) && asm[f] !== false && asm[f] !== null));
}
