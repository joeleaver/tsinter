/* The closed-union signature tables: strIntrinsic and regexIntrinsic per
 * method, and libCall per library function (spread from lib-fn-sigs-*.ts). */
import {
  type IrLibFn,
  type IrRegexIntrinsicMethod,
  type IrStrIntrinsicMethod,
  type IrType,
  arrayOf,
  BOOL,
  F64,
  REGEX,
  STRING,
  VOID,
} from "../nodes.js";
import { LIB_FN_SIGS_BASICS } from "./lib-fn-sigs-basics.js";
import { LIB_FN_SIGS_NET } from "./lib-fn-sigs-net.js";
import { LIB_FN_SIGS_OBJECTS } from "./lib-fn-sigs-objects.js";

/** Per-method signature for strIntrinsic: `argTypes` lists every argument
 * position (optional ones included); `minArgs` is how many may be omitted
 * from the end (backends fill the documented defaults). Exported for the
 * frontend's lib-boundary pass (lib-boundary.ts), which coerces or fences
 * checked-dynamic arguments against the same table the validator enforces. */
export const STR_INTRINSIC_SIGS: Record<
  IrStrIntrinsicMethod,
  { argTypes: IrType[]; minArgs: number; result: IrType }
> = {
  length: { argTypes: [], minArgs: 0, result: F64 },
  charCodeAt: { argTypes: [F64], minArgs: 1, result: F64 },
  charAt: { argTypes: [F64], minArgs: 1, result: STRING },
  indexOf: { argTypes: [STRING, F64], minArgs: 1, result: F64 },
  includes: { argTypes: [STRING, F64], minArgs: 1, result: BOOL },
  startsWith: { argTypes: [STRING], minArgs: 1, result: BOOL },
  endsWith: { argTypes: [STRING], minArgs: 1, result: BOOL },
  slice: { argTypes: [F64, F64], minArgs: 0, result: STRING },
  substring: { argTypes: [F64, F64], minArgs: 1, result: STRING },
  repeat: { argTypes: [F64], minArgs: 1, result: STRING },
  trim: { argTypes: [], minArgs: 0, result: STRING },
  trimStart: { argTypes: [], minArgs: 0, result: STRING },
  trimEnd: { argTypes: [], minArgs: 0, result: STRING },
  split: { argTypes: [STRING], minArgs: 1, result: arrayOf(STRING) },
  padStart: { argTypes: [F64, STRING], minArgs: 2, result: STRING },
  padEnd: { argTypes: [F64, STRING], minArgs: 2, result: STRING },
  toLowerCase: { argTypes: [], minArgs: 0, result: STRING },
  toUpperCase: { argTypes: [], minArgs: 0, result: STRING },
  isWellFormed: { argTypes: [], minArgs: 0, result: BOOL },
  toWellFormed: { argTypes: [], minArgs: 0, result: STRING },
  localeCompare: { argTypes: [STRING], minArgs: 1, result: F64 },
  localeCompareBase: { argTypes: [STRING], minArgs: 1, result: F64 },
  cpAt: { argTypes: [F64], minArgs: 1, result: STRING },
};

/** Per-method signature for regexIntrinsic. test/source/flags take the
 * regex as receiver; replace/replaceAll/split/match/matchAll/matchAllInto/
 * search all take the STRING as receiver with the regex as args[0]
 * (mirroring the source syntax — exec(s) lowers to match with the operands
 * swapped, so it shares match's own row rather than getting its own). All
 * positions are required — the surface has no optionals. */
export const REGEX_INTRINSIC_SIGS: Record<
  IrRegexIntrinsicMethod,
  { receiver: IrType; argTypes: IrType[]; result: IrType }
> = {
  test: { receiver: REGEX, argTypes: [STRING], result: BOOL },
  // match's result is the program-dependent `string[] | null` union —
  // VOID here is the process.envGet sentinel; the regexIntrinsic case
  // checks the union's arms.
  match: { receiver: STRING, argTypes: [REGEX], result: VOID },
  matchAll: { receiver: STRING, argTypes: [REGEX], result: arrayOf(arrayOf(STRING)) },
  matchAllInto: { receiver: STRING, argTypes: [REGEX, arrayOf(F64)], result: arrayOf(arrayOf(STRING)) },
  groupNames: { receiver: REGEX, argTypes: [], result: arrayOf(STRING) },
  search: { receiver: STRING, argTypes: [REGEX], result: F64 },
  source: { receiver: REGEX, argTypes: [], result: STRING },
  flags: { receiver: REGEX, argTypes: [], result: STRING },
  replace: { receiver: STRING, argTypes: [REGEX, STRING], result: STRING },
  replaceAll: { receiver: STRING, argTypes: [REGEX, STRING], result: STRING },
  split: { receiver: STRING, argTypes: [REGEX], result: arrayOf(STRING) },
  // Board #301 (lastIndex modelled): see IrRegexIntrinsicMethod.
  matchInto: { receiver: STRING, argTypes: [REGEX, arrayOf(F64)], result: VOID },
  exec: { receiver: REGEX, argTypes: [STRING], result: VOID },
  execInto: { receiver: REGEX, argTypes: [STRING, arrayOf(F64)], result: VOID },
  lastIndex: { receiver: REGEX, argTypes: [], result: F64 },
  setLastIndex: { receiver: REGEX, argTypes: [F64], result: VOID },
  collect: { receiver: STRING, argTypes: [REGEX, arrayOf(F64)], result: arrayOf(arrayOf(STRING)) },
  collectAll: { receiver: STRING, argTypes: [REGEX, arrayOf(F64)], result: arrayOf(arrayOf(STRING)) },
  splitLimit: { receiver: STRING, argTypes: [REGEX, F64], result: arrayOf(STRING) },
  strReplace: { receiver: STRING, argTypes: [STRING, STRING], result: STRING },
  strReplaceAll: { receiver: STRING, argTypes: [STRING, STRING], result: STRING },
  strCollect: { receiver: STRING, argTypes: [STRING, arrayOf(F64)], result: arrayOf(arrayOf(STRING)) },
  strCollectAll: { receiver: STRING, argTypes: [STRING, arrayOf(F64)], result: arrayOf(arrayOf(STRING)) },
};

/** Closed-union signature table for `libCall` (mirrors ambient/scriptc.d.ts).
 * All argument positions are required — the surface has no optionals.
 * readFileSync's second argument is the (always-"utf8") encoding: it is
 * evaluated for JS-exact side-effect order and ignored by the runtime.
 * A `null` argument slot is program-dependent (a builtin-error receiver) —
 * the libCall case checks it specially, like process.envGet's result.
 * Exported for the frontend's lib-boundary pass (lib-boundary.ts). */
export const LIB_FN_SIGS: Record<IrLibFn, { argTypes: (IrType | null)[]; result: IrType }> = {
  ...LIB_FN_SIGS_BASICS,
  ...LIB_FN_SIGS_NET,
  ...LIB_FN_SIGS_OBJECTS,
};
