/* The checked-in results: one row per program, `name<TAB>class<TAB>digest of the program's text`. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isAcceptedStop, type AcceptedStop } from "./accepted.js";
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

export function writeTable(sweep: Sweep, programs: ReadonlyMap<string, Program>, verdicts: ReadonlyMap<string, Verdict>): void {
  const lines = [...programs.values()].map((p) => {
    const verdict = verdicts.get(p.name);
    if (verdict === undefined) throw new Error(`${sweep}: no verdict for ${p.name}`);
    if (UNRECORDABLE.has(verdict.class)) throw new Error(`${sweep}: ${p.name} is a ${verdict.class}, which is not a result`);
    return `${p.name}\t${verdict.class}\t${digest(p.source)}\n`;
  });
  writeFileSync(pathOf(sweep), lines.join(""));
}

export interface Difference {
  name: string;
  from: string;
  to: string;
  detail: string;
  kind: Kind;
}

/** What a difference is to the gate:
 * - `regression`: something right became a silent or unnamed failure, anything became one, or a program, row or entry
 *   of the accepted list is missing, new, stale or changed;
 * - `lost`: something right now stops or refuses by name;
 * - `accepted`: the same, at the stop the accepted list names for it (accepted.ts);
 * - `changed`: anything else, an improvement for instance. */
export type Kind = "regression" | "lost" | "accepted" | "changed";

/** Whether `pnpm narrowing gate` fails on it. */
export const failsGate = (d: Difference): boolean => d.kind === "regression" || d.kind === "lost";

/** Results nothing may become: each is worse than any other class. */
const BAD: ReadonlySet<Class> = new Set<Class>(["wrong", "trap", "crash", "no-oracle", "timeout", "oracle-timeout", "mute"]);

/** A named stop or refusal: what a right program is `lost` to. */
const LOUD: ReadonlySet<Class> = new Set<Class>(["stop", "refused"]);

/** How the verdicts differ from the table, over the programs given and the table's other rows (`whole`). `accepted`
 * are the sweep's entries of the accepted list: one whose program ran and is right is stale, a regression. */
export function compare(
  table: Table,
  programs: ReadonlyMap<string, Program>,
  verdicts: ReadonlyMap<string, Verdict>,
  whole: boolean,
  accepted: readonly AcceptedStop[] = [],
): Difference[] {
  const out: Difference[] = [];
  const entries = new Map(accepted.map((a) => [a.name, a]));
  for (const [name, program] of programs) {
    const row = table.get(name);
    const verdict = verdicts.get(name);
    const entry = entries.get(name);
    const add = (from: string, to: string, kind: Kind, detail = verdict?.detail ?? ""): void => {
      out.push({ name, from, to, detail, kind });
    };
    if (verdict === undefined) add(row?.class ?? "(no row)", "(not run)", "regression");
    else if (row === undefined) add("(no row)", verdict.class, "regression");
    else if (row.digest !== digest(program.source)) add(`${row.class} (other text)`, verdict.class, "regression");
    else if (entry !== undefined && (row.class !== "right" || verdict.class === "right")) {
      add(row.class, verdict.class, "regression", "the accepted list names it, and it is no right program that stops: remove the entry");
    } else if (row.class !== verdict.class) {
      if (BAD.has(verdict.class)) add(row.class, verdict.class, "regression");
      else if (row.class !== "right") add(row.class, verdict.class, "changed");
      else if (!LOUD.has(verdict.class)) add(row.class, verdict.class, "regression");
      else if (entry !== undefined && verdict.class === "stop" && isAcceptedStop(entry, verdict.stop)) add(row.class, verdict.class, "accepted", entry.reason);
      else add(row.class, verdict.class, "lost");
    } else if (UNRECORDABLE.has(verdict.class)) add(row.class, verdict.class, "regression");
  }
  if (whole) {
    for (const [name, row] of table) {
      if (!programs.has(name)) out.push({ name, from: row.class, to: "(no program)", detail: "", kind: "regression" });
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
