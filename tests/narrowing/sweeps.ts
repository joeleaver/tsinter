/* The sweeps: each a set of generated programs with a checked-in table of results, tables/<sweep>.tsv. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { naturalPrograms, replacedPrograms, writerPrograms, type Program } from "./cross.js";
import { randomProgram, randomPrograms } from "./random.js";
import { slotPrograms } from "./slots.js";
import { writerNodePrograms } from "./writer-nodes.js";

/** The reviews' and the issues' programs, by name: `//// name` and the program. */
function reproPrograms(): Program[] {
  const text = readFileSync(join(import.meta.dirname, "repros.txt"), "utf8");
  return text
    .split(/^\/\/\/\/ /m)
    .slice(1)
    .map((chunk) => {
      const end = chunk.indexOf("\n");
      return { name: `repro|${chunk.slice(0, end)}`, source: chunk.slice(end + 1) };
    });
}

export const SWEEPS = {
  repros: reproPrograms,
  replaced: replacedPrograms,
  natural: naturalPrograms,
  writers: writerPrograms,
  slots: slotPrograms,
  "writer-nodes": writerNodePrograms,
  random: randomPrograms,
} as const;

export type Sweep = keyof typeof SWEEPS;
export const SWEEP_NAMES = Object.keys(SWEEPS) as Sweep[];

/** A sweep's programs, by name: two programs of one name would share a row. */
export function programsOf(sweep: Sweep): Map<string, Program> {
  const programs = new Map<string, Program>();
  for (const p of SWEEPS[sweep]()) {
    if (programs.has(p.name)) throw new Error(`${sweep}: two programs are named ${p.name}`);
    programs.set(p.name, p);
  }
  return programs;
}

/** The random programs of the seeds `from` to `to`: the sweep's, and any past it. */
export function seededPrograms(from: number, to: number): Map<string, Program> {
  const programs = new Map<string, Program>();
  for (let seed = from; seed <= to; seed++) {
    const p = randomProgram(seed);
    programs.set(p.name, p);
  }
  return programs;
}

/** What a table row keeps of a program's text: a changed program must not pass for the recorded one. */
export function digest(source: string): string {
  return createHash("sha256").update(source).digest("hex").slice(0, 8);
}
