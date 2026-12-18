/* The checked-in results: one row per program, `name<TAB>class<TAB>digest of the program's text`. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLASSES, UNRECORDABLE, type Class, type Verdict } from "./classify.js";
import type { Program } from "./cross.js";
import { digest, type Sweep } from "./sweeps.js";

export interface Row {
  class: Class;
  digest: string;
}
export type Table = Map<string, Row>;

const pathOf = (sweep: Sweep): string => join(import.meta.dirname, "tables", `${sweep}.tsv`);

export function parseTable(text: string): Table {
  const table: Table = new Map();
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const [name, cls, hash, ...rest] = line.split("\t");
    if (!CLASSES.includes(cls as Class) || hash === undefined || rest.length > 0) throw new Error(`not a table row: ${line}`);
    if (table.has(name!)) throw new Error(`two rows are named ${name}`);
    table.set(name!, { class: cls as Class, digest: hash });
  }
  return table;
}

export const readTable = (sweep: Sweep): Table => parseTable(readFileSync(pathOf(sweep), "utf8"));

/** The sweep's table, or none for a sweep not recorded yet (--changed then selects all its programs). */
export const readTableIfAny = (sweep: Sweep): Table => (existsSync(pathOf(sweep)) ? readTable(sweep) : new Map());

/** The text of a table: its rows in the order given. Refuses a row of a class that is never a result. */
export function formatTable(sweep: Sweep, table: Table): string {
  return [...table]
    .map(([name, row]) => {
      if (UNRECORDABLE.has(row.class)) throw new Error(`${sweep}: ${name} is a ${row.class}, which is not a result`);
      return `${name}\t${row.class}\t${row.digest}\n`;
    })
    .join("");
}

export const writeTable = (sweep: Sweep, table: Table): void => writeFileSync(pathOf(sweep), formatTable(sweep, table));

export interface Difference {
  name: string;
  from: string;
  to: string;
  detail: string;
  /** the gate fails on it: something right is no longer, or a new silent or unnamed failure */
  regression: boolean;
  /** something right now stops or refuses by name: under `loudLoss`, reported and not a regression */
  lost: boolean;
}

/** Results nothing may become: each is worse than any other class. */
const BAD: ReadonlySet<Class> = new Set<Class>(["wrong", "trap", "crash", "no-oracle", "timeout", "oracle-timeout", "mute"]);

/** What a right program may become under `loudLoss`: a named stop or refusal, never a silent or unnamed failure. */
const LOUD: ReadonlySet<Class> = new Set<Class>(["stop", "refused"]);

/** How the verdicts differ from the table, over the programs given and the table's other rows (`whole`). With
 * `loudLoss` (the narrowing overlay's measure, unit N3: nothing right becomes wrong or a trap), a right program that
 * now stops or refuses by name is `lost`, not a regression. */
export function compare(
  table: Table,
  programs: ReadonlyMap<string, Program>,
  verdicts: ReadonlyMap<string, Verdict>,
  whole: boolean,
  loudLoss = false,
): Difference[] {
  const out: Difference[] = [];
  for (const [name, program] of programs) {
    const row = table.get(name);
    const verdict = verdicts.get(name);
    const add = (from: string, to: string, regression: boolean, lost = false): void => {
      out.push({ name, from, to, detail: verdict?.detail ?? "", regression, lost });
    };
    if (verdict === undefined) add(row?.class ?? "(no row)", "(not run)", true);
    else if (row === undefined) add("(no row)", verdict.class, true);
    else if (row.digest !== digest(program.source)) add(`${row.class} (other text)`, verdict.class, true);
    else if (row.class !== verdict.class) {
      const lost = row.class === "right" && LOUD.has(verdict.class);
      add(row.class, verdict.class, (row.class === "right" && !(loudLoss && lost)) || BAD.has(verdict.class), lost);
    }
    else if (UNRECORDABLE.has(verdict.class)) add(row.class, verdict.class, true);
  }
  if (whole) {
    for (const [name, row] of table) {
      if (!programs.has(name)) out.push({ name, from: row.class, to: "(no program)", detail: "", regression: true, lost: false });
    }
  }
  return out;
}

/** `right 12, wrong 3, …`, over the classes that occur. */
export function tally(classes: Iterable<Class>): string {
  const counts = new Map<Class, number>();
  let all = 0;
  for (const c of classes) {
    counts.set(c, (counts.get(c) ?? 0) + 1);
    all++;
  }
  return `${all} programs: ${CLASSES.filter((c) => counts.has(c)).map((c) => `${c} ${counts.get(c)}`).join(", ")}`;
}
