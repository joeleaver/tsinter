/* `pnpm narrowing record` (tests/narrowing/record.ts): which logs it writes tables from, and what it writes. Pure: no
 * program is built or run, and no table file is touched. */
import { describe, expect, test } from "vitest";
import type { Program } from "../narrowing/cross.js";
import { hasGoneRows, parseLog, RecordError, recordSweep, selectPrograms, sweepsToRecord, type RunLog } from "../narrowing/record.js";
import { digest } from "../narrowing/sweeps.js";
import { formatTable, parseTable, type Table } from "../narrowing/table.js";

const COMPILER = "built abc123";
const prog = (name: string, source = `// ${name}\n`): Program => ({ name, source });
const programs = new Map([prog("a"), prog("b"), prog("c")].map((p) => [p.name, p]));
const tableOf = (rows: [string, string, string?][]): Table =>
  parseTable(rows.map(([n, cls, hash]) => `${n}\t${cls}\t${hash ?? digest(`// ${n}\n`)}\n`).join(""));
const row = (name: string, cls: string, sweep = "repros", hash = digest(`// ${name}\n`)) => ["ROW", sweep, name, cls, hash, "d"].join("\t");

/** A log as main.mts writes it. */
function logText(rows: string[], { selects = null as [string, number][] | null, end = true, compiler = COMPILER } = {}): string {
  return [
    `COMPILER ${compiler}`,
    `SELECTION ${selects === null ? "whole" : "some"}`,
    ...(selects ?? []).map(([s, n]) => `SELECT\t${s}\t${n}`),
    ...rows,
    "SWEEP repros …",
    ...(end ? ["END 3 programs, 0 failures, 1 s"] : []),
  ].join("\n");
}

/** What record writes for sweep `repros` from `text`, over `programs` and the table `old`. */
function recorded(text: string, old: Table, progs = programs): { text: string; updated: number; dropped: string[] } {
  const log: RunLog = parseLog(text);
  expect(sweepsToRecord(log, COMPILER, ["repros"])).toEqual(["repros"]);
  const r = recordSweep("repros", log, progs, old);
  return { text: formatTable("repros", r.table), updated: r.updated, dropped: r.dropped };
}

const refused = (f: () => unknown, message: RegExp): void => {
  expect(f).toThrow(RecordError);
  expect(f).toThrow(message);
};

const OLD = tableOf([
  ["a", "right"],
  ["b", "wrong"],
  ["c", "stop"],
]);

describe("a whole run's log", () => {
  test("rewrites the table from its rows alone, in the generator's order", () => {
    const r = recorded(logText([row("c", "right"), row("a", "trap"), row("b", "crash")]), new Map());
    expect(r.text).toBe(formatTable("repros", tableOf([["a", "trap"], ["b", "crash"], ["c", "right"]])));
    expect(r.updated).toBe(3);
  });
  test("needs a row for every program, and every sweep asked for", () => {
    refused(() => recorded(logText([row("a", "right"), row("b", "right")]), OLD), /repros: no verdict for c/);
    refused(() => sweepsToRecord(parseLog(logText([row("a", "right")])), COMPILER, ["repros", "random"]), /no results for random/);
  });
  test("a log with no SELECTION line is a whole run's (logs from before it)", () => {
    expect(parseLog(`COMPILER ${COMPILER}\n${row("a", "right")}\nEND 1 programs`).selected).toBe(false);
  });
});

describe("a selected run's log", () => {
  const sel = (rows: string[], n = rows.length, extra = {}) => logText(rows, { selects: [["repros", n]], ...extra });

  test("rewrites only the rows it ran and keeps every other row as it was", () => {
    const r = recorded(sel([row("b", "right")]), OLD);
    expect(r.text).toBe(formatTable("repros", tableOf([["a", "right"], ["b", "right"], ["c", "stop"]])));
    expect(r.updated).toBe(1);
    expect(r.dropped).toEqual([]);
  });
  test("a kept row is kept byte for byte, its class and digest both", () => {
    const old = tableOf([["a", "refused"], ["b", "wrong"], ["c", "crash"]]);
    const r = recorded(sel([row("b", "wrong")]), old);
    expect(r.text).toBe(formatTable("repros", old));
  });
  test("drops the rows of programs the generator no longer makes, and records a sweep where that is all", () => {
    const old = tableOf([["a", "right"], ["b", "wrong"], ["c", "stop"], ["gone", "right", "00000000"]]);
    const r = recorded(sel([]), old);
    expect(r.text).toBe(formatTable("repros", OLD));
    expect(r.dropped).toEqual(["gone"]);
  });
  test("refuses a run that did not complete: fewer results than it selected, or no END line", () => {
    refused(() => recorded(sel([row("a", "right")], 2), OLD), /selected 2 programs and has 1 results: it did not complete/);
    refused(() => sweepsToRecord(parseLog(sel([row("a", "right")], 1, { end: false })), COMPILER, ["repros"]), /no END line/);
  });
  test("refuses a row that gave no result, and a crash the table does not hold already", () => {
    for (const cls of ["timeout", "oracle-timeout", "mute"]) {
      refused(() => recorded(sel([row("a", cls)]), OLD), new RegExp(`a is a ${cls}, which is not a result`));
    }
    refused(() => recorded(sel([row("a", "crash")]), OLD), /a crashed \(d\); a selected run records no new crash/);
    // The table's own crash, crashing again, is that result.
    const old = tableOf([["a", "crash"], ["b", "wrong"], ["c", "stop"]]);
    expect(recorded(sel([row("a", "crash")]), old).text).toBe(formatTable("repros", old));
    // A crash of other text is new: the program changed since its row was recorded.
    const otherText = tableOf([["a", "crash", "00000000"], ["b", "wrong"], ["c", "stop"]]);
    refused(() => recorded(sel([row("a", "crash")]), otherText), /a crashed \(d\); a selected run records no new crash/);
  });
  test("refuses a row of a program that is not the one that ran, and a kept row of other text or none", () => {
    refused(() => recorded(sel([row("a", "right", "repros", "00000000")]), OLD), /a is not the program that ran/);
    refused(() => recorded(sel([row("zz", "right")]), OLD), /zz is not the program that ran/);
    const changed = new Map(programs).set("c", prog("c", "// c, changed\n"));
    refused(() => recorded(sel([row("a", "right")]), OLD, changed), /c is not the program its row was recorded from.*--changed selects it/);
    const added = new Map(programs).set("d", prog("d"));
    refused(() => recorded(sel([row("a", "right")]), OLD, added), /d has no row.*--changed selects it/);
  });
  test("records only the sweeps it selected, and refuses one it did not select", () => {
    const log = parseLog(sel([row("a", "right")]));
    expect(sweepsToRecord(log, COMPILER, ["repros", "random"])).toEqual(["repros"]);
    refused(() => sweepsToRecord(log, COMPILER, ["random"]), /ran none of random/);
    refused(() => recordSweep("random", log, programs, OLD), /random: the run did not select it/);
  });
});

describe("any log", () => {
  test("is refused if another compiler made it, an overlay build included", () => {
    refused(() => sweepsToRecord(parseLog(logText([], { compiler: "built other" })), COMPILER, ["repros"]), /results of built other/);
    refused(() => sweepsToRecord(parseLog(logText([], { compiler: `${COMPILER} overlay` })), COMPILER, ["repros"]), /overlay/);
  });
  test("is refused if its lines are malformed or contradict each other", () => {
    refused(() => parseLog(`${row("a", "right")}\n${row("a", "wrong")}`), /two results for a/);
    refused(() => parseLog(row("a", "fine")), /not a result/);
    refused(() => parseLog(["ROW", "nosweep", "a", "right", "x"].join("\t")), /not a result/);
    refused(() => parseLog("SELECTION some\nSELECTION whole"), /not a selection/);
    refused(() => parseLog("SELECTION some\nSELECT\trepros\tx"), /not a selection/);
    refused(() => parseLog("SELECTION some\nSELECT\trepros\t1\nSELECT\trepros\t1"), /selected twice/);
    refused(() => parseLog("SELECTION some"), /no SELECT line/);
    refused(() => parseLog("SELECTION whole\nSELECT\trepros\t1"), /run that selected nothing/);
    refused(() => parseLog(`SELECTION some\nSELECT\trandom\t1\n${row("a", "right")}`), /results for repros, which the run did not select/);
  });
  test("a table never holds a row that is not a result", () => {
    expect(() => formatTable("repros", new Map([["a", { class: "timeout", digest: "0" }]]))).toThrow(/a is a timeout, which is not a result/);
  });
});

describe("what a run selects", () => {
  const names = (m: Map<string, Program>): string[] => [...m.keys()];
  const none = { filter: null, names: null, table: null };
  test("--filter, --name and --changed each narrow it, and together a program must pass each", () => {
    expect(names(selectPrograms(programs, none))).toEqual(["a", "b", "c"]);
    expect(names(selectPrograms(programs, { ...none, filter: /^[ab]$/ }))).toEqual(["a", "b"]);
    expect(names(selectPrograms(programs, { ...none, names: new Set(["c", "a"]) }))).toEqual(["a", "c"]);
    // --changed: no row (c), or a row of other text (b); a is as recorded.
    const table = tableOf([["a", "right"], ["b", "wrong", "00000000"]]);
    expect(names(selectPrograms(programs, { ...none, table }))).toEqual(["b", "c"]);
    expect(names(selectPrograms(programs, { filter: /^[ab]$/, names: new Set(["b", "c"]), table }))).toEqual(["b"]);
    expect(names(selectPrograms(programs, { ...none, table: OLD }))).toEqual([]);
  });
  test("a table with rows of programs the generator no longer makes is listed", () => {
    expect(hasGoneRows(programs, OLD)).toBe(false);
    expect(hasGoneRows(programs, tableOf([["a", "right"], ["gone", "wrong"]]))).toBe(true);
    expect(hasGoneRows(programs, new Map())).toBe(false);
  });
});
