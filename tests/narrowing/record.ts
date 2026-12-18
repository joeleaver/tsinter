/* `pnpm narrowing record <log>`: the tables a run's log gives (tests/narrowing/README.md, "Recording").
 *
 * A log of a WHOLE run (no --filter, --name or --changed) rewrites each table it records from its rows alone: every
 * program the generator makes must have a row there. A log of a SELECTED run (`SELECTION some`, and one
 * `SELECT <sweep> <n>` line per sweep it ran) rewrites only the rows of the programs it ran, and keeps every other
 * row as the table has it. Either way the log must have ended (its END line) and be of the built compiler of these
 * sources, every row must be of a program the generator makes now with the same text, and no row may be a run that
 * gave no result (UNRECORDABLE). A selected log is refused also for a sweep with fewer rows than it selected, and
 * for a crash the table does not already hold for the same text: a compiler process that died on a machine short of memory is a
 * crash too, and only a whole sweep tells the two apart. */
import { CLASSES, UNRECORDABLE, type Class, type Verdict } from "./classify.js";
import type { Program } from "./cross.js";
import { digest, SWEEP_NAMES, type Sweep } from "./sweeps.js";
import type { Row, Table } from "./table.js";

/** A log `record` will not write tables from; its message says why. */
export class RecordError extends Error {}

function fail(message: string): never {
  throw new RecordError(message);
}

export interface LogRow {
  verdict: Verdict;
  digest: string;
}

export interface RunLog {
  compiler: string | null;
  ended: boolean;
  /** the run selected programs (--filter, --name, --changed): only their rows may be rewritten */
  selected: boolean;
  /** a selected run: how many programs it selected in each sweep it ran */
  selects: Map<Sweep, number>;
  rows: Map<Sweep, Map<string, LogRow>>;
}

const isSweep = (s: string | undefined): s is Sweep => SWEEP_NAMES.includes(s as Sweep);

/** Reads a run's log: its COMPILER, SELECTION, SELECT, ROW and END lines; every other line is ignored. */
export function parseLog(text: string): RunLog {
  const log: RunLog = { compiler: null, ended: false, selected: false, selects: new Map(), rows: new Map() };
  let selection: string | null = null;
  for (const line of text.split("\n")) {
    if (/^END \d+ programs/.test(line)) log.ended = true;
    else if (line.startsWith("COMPILER ")) log.compiler = line.slice("COMPILER ".length);
    else if (line.startsWith("SELECTION ")) {
      const word = line.slice("SELECTION ".length);
      if ((word !== "whole" && word !== "some") || (selection !== null && selection !== word)) fail(`not a selection: ${line}`);
      selection = word;
    } else if (line.startsWith("SELECT\t")) {
      const [, sweep, count, ...rest] = line.split("\t");
      if (!isSweep(sweep) || !/^\d+$/.test(count ?? "") || rest.length > 0) fail(`not a selection: ${line}`);
      if (log.selects.has(sweep)) fail(`${sweep} is selected twice`);
      log.selects.set(sweep, Number(count));
    } else if (line.startsWith("ROW\t")) {
      const [, sweep, program, cls, hash, detail = ""] = line.split("\t");
      if (!isSweep(sweep) || program === undefined || !CLASSES.includes(cls as Class) || hash === undefined) fail(`not a result: ${line}`);
      const rows = log.rows.get(sweep) ?? new Map<string, LogRow>();
      if (rows.has(program)) fail(`${sweep}: two results for ${program}`);
      log.rows.set(sweep, rows.set(program, { verdict: { class: cls as Class, detail }, digest: hash }));
    }
  }
  log.selected = selection === "some";
  if (log.selected && log.selects.size === 0) fail("the log of a selected run has no SELECT line");
  if (!log.selected && log.selects.size > 0) fail("SELECT lines in the log of a run that selected nothing");
  for (const sweep of log.rows.keys()) {
    if (log.selected && !log.selects.has(sweep)) fail(`results for ${sweep}, which the run did not select`);
  }
  return log;
}

/** Checks the log as a whole before any table is written: it ended, and it is of `compiler` (the built compiler of
 * these sources, as main.mts names it). Returns the sweeps to record: of `wanted`, all of them for a whole run's log
 * (which must hold each), and those the run selected for a selected run's log. */
export function sweepsToRecord(log: RunLog, compiler: string, wanted: readonly Sweep[], name = "the log"): Sweep[] {
  if (!log.ended) fail(`${name} has no END line: the run did not finish`);
  if (log.compiler !== compiler) {
    fail(`${name} is the results of ${log.compiler ?? "an unnamed compiler"}, not of the built compiler of these sources (${compiler})`);
  }
  if (!log.selected) {
    for (const sweep of wanted) if (!log.rows.has(sweep)) fail(`${name} has no results for ${sweep}`);
    return [...wanted];
  }
  const out = wanted.filter((s) => log.selects.has(s));
  if (out.length === 0) fail(`${name} ran none of ${wanted.join(", ")}`);
  return out;
}

export interface Recorded {
  /** the sweep's whole new table, in the generator's order */
  table: Table;
  /** rows the log gave */
  updated: number;
  /** rows of programs the generator no longer makes, left out (a selected log only) */
  dropped: string[];
}

/** One sweep's new table, in the generator's order: the log's row of each program it ran and, for a selected run's
 * log, the table's own row (`old`) of every other program, which must be of the program's present text. */
export function recordSweep(sweep: Sweep, log: RunLog, programs: ReadonlyMap<string, Program>, old: Table): Recorded {
  const rows = log.rows.get(sweep) ?? new Map<string, LogRow>();
  if (log.selected) {
    const selected = log.selects.get(sweep) ?? fail(`${sweep}: the run did not select it`);
    if (rows.size !== selected) fail(`${sweep}: the run selected ${selected} programs and has ${rows.size} results: it did not complete`);
  }
  for (const [program, row] of rows) {
    const p = programs.get(program);
    if (p === undefined || digest(p.source) !== row.digest) fail(`${sweep}: ${program} is not the program that ran`);
    const cls = row.verdict.class;
    if (UNRECORDABLE.has(cls)) fail(`${sweep}: ${program} is a ${cls}, which is not a result`);
    const before = old.get(program);
    if (log.selected && cls === "crash" && (before?.class !== "crash" || before.digest !== row.digest)) {
      fail(`${sweep}: ${program} crashed (${row.verdict.detail}); a selected run records no new crash, a whole sweep does`);
    }
  }
  const table: Table = new Map();
  for (const [name, p] of programs) {
    const ran = rows.get(name);
    if (ran !== undefined) {
      table.set(name, { class: ran.verdict.class, digest: ran.digest });
      continue;
    }
    if (!log.selected) fail(`${sweep}: no verdict for ${name}`);
    const kept: Row | undefined = old.get(name);
    if (kept === undefined) fail(`${sweep}: ${name} has no row, and the run did not select it (--changed selects it)`);
    if (kept.digest !== digest(p.source)) fail(`${sweep}: ${name} is not the program its row was recorded from, and the run did not select it (--changed selects it)`);
    table.set(name, kept);
  }
  const dropped = log.selected ? [...old.keys()].filter((n) => !programs.has(n)) : [];
  return { table, updated: rows.size, dropped };
}

/** What a run takes of a sweep's programs (`all`, in the generator's order): with no selection all of them, else
 * those that pass each of `filter` (the name matches), `names` (named exactly) and, when `table` is given
 * (--changed), having no row there or a row of other text. */
export function selectPrograms(
  all: ReadonlyMap<string, Program>,
  { filter, names, table }: { filter: RegExp | null; names: ReadonlySet<string> | null; table: Table | null },
): Map<string, Program> {
  return new Map(
    [...all].filter(
      ([n, p]) =>
        (filter === null || filter.test(n)) &&
        (names === null || names.has(n)) &&
        (table === null || table.get(n)?.digest !== digest(p.source)),
    ),
  );
}

/** Whether `table` has rows of programs the generator no longer makes (`all`): --changed then lists the sweep, with
 * nothing run, so that `record` drops them. */
export const hasGoneRows = (all: ReadonlyMap<string, Program>, table: Table): boolean => [...table.keys()].some((n) => !all.has(n));
