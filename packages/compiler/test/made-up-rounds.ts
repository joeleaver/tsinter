/* The switches of the rounds (frontend/lowering/lowering-rounds.ts) by letters,
 * and lists of rounds with made-up new forms, for the tests over made-up
 * lowerings: lowering-rounds.test.ts, lowering-rounds-phantoms.test.ts and
 * lowering-rounds-failed-builds.test.ts. */
import { expect } from "vitest";
import type * as ts from "../src/frontend/ts7/adapter.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import { type Round, roundsWith, type RunRound, type Switch, type Tried, tryRounds } from "../src/frontend/lowering/lowering-rounds.js";
import { RefusedWithoutThem } from "../src/frontend/lowering/own-module-types.js";
import { PhantomsRuledOut } from "../src/frontend/lowering/phantom-lift.js";
import type { Lift } from "../src/frontend/lowering/refusal-lifts.js";
import { fibModule } from "./fixtures/fib-ir.js";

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
export const P = "phantom field";
export const X = "types of modules that a file implements";
export const LETTER: Record<string, string> = { [T]: "T", [F]: "F", [G]: "G", [S]: "S", [I]: "I", [B]: "B", [L]: "L", [C]: "C", [R]: "R", [P]: "P", [X]: "X", [N]: "N", [M]: "M" };
export const nameOf = (on: Round): string => on.map((s) => LETTER[s]).join("") || "-";

/** A program without a file, so none that implements a module. */
export const NO_FILES = { getSourceFiles: () => [] } as unknown as ts.Program;

/** The rounds before the new forms' pair. */
export const DEVELOPS = roundsWith([]).slice(0, 6);
/** Up to that pair, with one new form, and with two. */
export const ONE = roundsWith([N]).slice(0, 8);
export const TWO = roundsWith([N, M]).slice(0, 8);
/** Up to there, with the phantom fields beside a form. */
export const PHANTOMS = roundsWith([N, P]).slice(0, 8);
/** Without new forms, and with the types of modules that a file implements. */
export const WITH_FILES = roundsWith([]);

/** How a round ends: refused with these codes, or as said. "stops" is the early
 * stop, where the round may. */
export type End = readonly string[] | "builds" | "throws" | "stops" | "ruled out";
export interface Made {
  /** The switches a round asks for; one it has is not noted. Default: all. */
  asks?: readonly string[] | ((round: string) => readonly string[]);
  /** The new forms on in a round that changed nothing in it. */
  idle?: (round: string) => readonly string[];
  /** By round; the others are refused with their own name. */
  ends?: Record<string, End>;
  from?: number;
  rounds?: readonly Round[];
  /** Built with --dynamic. */
  noTypes?: boolean;
  /** Without the rounds that have a new form. */
  noForms?: boolean;
  /** The program has no module that a file of its own implements. */
  noFiles?: boolean;
  /** A lowering before these asked for the phantom fields. */
  phantomsAsked?: boolean;
}

export function made(how: Made): { ran: string[]; tried: Tried } {
  const ran: string[] = [];
  const run: RunRound = (on, mayStop) => {
    const name = nameOf(on);
    ran.push(name);
    const end = how.ends?.[name] ?? [name];
    if (end === "throws") throw new Error(`died in ${name}`);
    if (end === "ruled out") throw new PhantomsRuledOut();
    if (end === "stops" && mayStop) throw new RefusedWithoutThem();
    const asks = typeof how.asks === "function" ? how.asks(name) : (how.asks ?? [T, F, G]);
    const diagnostics = end === "builds" ? [] : (end === "stops" ? [name] : end).map((code) => ({ code }));
    return { result: { module: end === "builds" ? fibModule : null, diagnostics } as unknown as LowerResult, asked: new Set(asks.filter((s) => !on.includes(s as Switch)) as Switch[]), idle: new Set((how.idle?.(name) ?? []) as Switch[]) };
  };
  return { ran, tried: tryRounds(how.rounds ?? DEVELOPS, how.from ?? 1, run, how.noTypes, how.noForms, () => how.noFiles === true, how.phantomsAsked) };
}
export const ranFor = (how: Made): string[] => made(how).ran;
export const codes = (r: LowerResult): string[] => r.diagnostics.map((d) => d.code);
/** What a program refused in every round says, or throws. */
export function said(how: Made): string[] | string {
  const { tried } = made(how);
  expect(tried.built).toBeNull();
  try {
    return codes(tried.refusal());
  } catch (e) {
    return (e as Error).message;
  }
}
