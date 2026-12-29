/* The switches of the rounds (frontend/lowering/lowering-rounds.ts) by letters,
 * and lists of rounds with made-up new forms, for the tests over made-up
 * lowerings: lowering-rounds.test.ts and lowering-rounds-failed-builds.test.ts. */
import type * as ts from "../src/frontend/ts7/adapter.js";
import { type Round, roundsWith } from "../src/frontend/lowering/lowering-rounds.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";

export const T = "types of own modules";
export const F = "field of the records left";
export const G = "getter for a method";
/** New forms, made up. */
export const N = "newer" as Lift;
export const M = "newest" as Lift;
/** Those there are. */
export const S = "spread of a converted list";
export const I = "index record as fixed fields";
export const B = "in beside a primitive";
export const L = "module implemented by a file";
export const C = "class instance as its structure";
export const R = "read of a tested list";
export const X = "types of modules that a file implements";
export const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [S]: "S", [I]: "I", [B]: "B", [L]: "L", [C]: "C", [R]: "R", [X]: "X", [N]: "N", [M]: "M" };
export const nameOf = (on: Round): string => on.map((s) => LETTER[s]).join("") || "-";

/** A program without a file, so none that implements a module. */
export const NO_FILES = { getSourceFiles: () => [] } as unknown as ts.Program;

/** The rounds before the new forms' pair. */
export const DEVELOPS = roundsWith([]).slice(0, 6);
/** Up to that pair, with one new form, and with two. */
export const ONE = roundsWith([N]).slice(0, 8);
export const TWO = roundsWith([N, M]).slice(0, 8);
/** Without new forms, and with the types of modules that a file implements. */
export const WITH_FILES = roundsWith([]);
