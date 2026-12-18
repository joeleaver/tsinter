/* The narrowing sweep's command line (tests/narrowing/README.md). `pnpm narrowing help` says what it takes. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

// Dynamic, so this module and the CommonJS-resolved .ts modules next to it load under tsx alike.
const { BUILT_COMPILER, judgeAll } = (await import("./pool.js")) as typeof import("./pool.js");
const { SWEEP_NAMES, digest, programsOf } = (await import("./sweeps.js")) as typeof import("./sweeps.js");
const { compare, readTable, tally, writeTable } = (await import("./table.js")) as typeof import("./table.js");
const { UNRECORDABLE } = (await import("./classify.js")) as typeof import("./classify.js");
const { RecordError, parseLog, recordSweep, sweepsToRecord } = (await import("./record.js")) as typeof import("./record.js");
const { sourceDigest, staleBuild } = (await import("./build.js")) as typeof import("./build.js");
type Sweep = import("./sweeps.js").Sweep;
type Program = import("./cross.js").Program;

const HELP = `pnpm narrowing <command> [--sweep name,…] [--filter regexp] [--name program]… [--changed] [--compiler module] [--overlay]
  check         build and run the programs and compare with the tables: exit 1 on any difference
  gate          the same, but only a regression fails: something right became anything else, anything became wrong,
                a trap, a crash or a timeout, or a program or row is missing, new or changed. With --overlay a right
                program that now stops or refuses by name is LOST: printed and counted, not failed (unit N3's measure:
                nothing right becomes wrong or a trap)
  run           print the results, without comparing
  record <log>  write the tables from the output of a run, check or gate: a whole run's log rewrites every row; the log
                of a run that selected programs rewrites only theirs, and keeps every other row as it is
  assert        build in narrowing assert mode (unit N1) and run: exit 1 if any check fires (a read the analysis
                proved fresh was not what it was narrowed to: a write the analysis
                missed, or a narrowing that never held); prints what each program checked, never compares or records
  list          print each table's counts
  show <name>   print a program
--filter, --name, --changed select programs: those whose name matches the regexp, those named (exactly; repeatable),
  those with no row or whose text is not what their row was recorded from (a generator change). Given together, a
  program must pass each
--overlay: check, gate and run build with the narrowing overlay (unit N3), against the tables of builds without it;
  record refuses such a log
Sweeps: ${SWEEP_NAMES.join(", ")}. Needs a build (pnpm -r build) of these sources.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    sweep: { type: "string" },
    filter: { type: "string" },
    name: { type: "string", multiple: true },
    changed: { type: "boolean" },
    compiler: { type: "string" },
    overlay: { type: "boolean" },
  },
});
const [command = "help", argument] = positionals;
const sweeps = values.sweep === undefined ? SWEEP_NAMES : (values.sweep.split(",") as Sweep[]);
const unknown = sweeps.find((s) => !SWEEP_NAMES.includes(s));

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}
if (unknown !== undefined) fail(`no sweep is named ${unknown}\n${HELP}`);

const filter = values.filter === undefined ? null : new RegExp(values.filter);
const names = values.name === undefined ? null : new Set(values.name);
/** The run takes only some programs: the tables' other rows are not compared, and `record` keeps them. */
const selecting = filter !== null || names !== null || values.changed === true;

/** Each sweep's programs, generated once: a sweep takes up to a few hundred milliseconds to generate. */
const generatedSweeps = new Map<Sweep, Map<string, Program>>();
function generated(name: Sweep): Map<string, Program> {
  let programs = generatedSweeps.get(name);
  if (programs === undefined) generatedSweeps.set(name, (programs = programsOf(name)));
  return programs;
}
if (names !== null) {
  const missing = [...names].filter((n) => !sweeps.some((s) => generated(s).has(n)));
  if (missing.length > 0) fail(`no program is named ${missing.join(", ")} in ${sweeps.join(", ")}`);
}

/** The programs of a sweep that the run takes. */
function selected(name: Sweep): Map<string, Program> {
  const all = generated(name);
  if (!selecting) return all;
  const table = values.changed === true ? readTable(name) : null;
  return new Map(
    [...all].filter(
      ([n, p]) =>
        (filter === null || filter.test(n)) &&
        (names === null || names.has(n)) &&
        (table === null || table.get(n)?.digest !== digest(p.source)),
    ),
  );
}

async function sweep(compareTables: boolean, failOnAny: boolean): Promise<number> {
  const started = Date.now();
  const compiler = values.compiler ?? BUILT_COMPILER;
  if (compiler === BUILT_COMPILER) {
    const stale = staleBuild();
    if (stale !== null) fail(stale);
  }
  // `record` takes only a log of the built compiler of these sources,
  // built without the overlay.
  const overlay = values.overlay === true;
  console.log(`COMPILER ${compiler === BUILT_COMPILER ? `built ${sourceDigest()}` : `other ${compiler}`}${overlay ? " overlay" : ""}`);
  console.log(`SELECTION ${selecting ? "some" : "whole"}`);
  let failures = 0;
  let lost = 0;
  let total = 0;
  let dropOnly = 0;
  for (const name of sweeps) {
    const programs = selected(name);
    if (programs.size === 0) {
      // --changed: a sweep whose only change is programs the generator no longer makes still goes in the log, with
      // nothing run, so that `record` drops their rows.
      if (values.changed === true && [...readTable(name).keys()].some((n) => !generated(name).has(n))) {
        console.log(["SELECT", name, 0].join("\t"));
        dropOnly++;
      }
      continue;
    }
    if (selecting) console.log(["SELECT", name, programs.size].join("\t"));
    const from = Date.now();
    const verdicts = await judgeAll([...programs.values()], {
      compiler,
      overlay,
      onVerdict: (p, v) => console.log(["ROW", name, p.name, v.class, digest(p.source), v.detail].join("\t")),
    });
    total += verdicts.size;
    console.log(`SWEEP ${name} ${tally([...verdicts.values()].map((v) => v.class))} (${Math.round((Date.now() - from) / 1000)} s)`);
    if (!compareTables) {
      failures += [...verdicts.values()].filter((v) => UNRECORDABLE.has(v.class)).length;
      continue;
    }
    for (const d of compare(readTable(name), programs, verdicts, !selecting, overlay && !failOnAny)) {
      const word = d.regression ? "REGRESSION" : d.lost ? "LOST" : "CHANGED";
      console.log(`${word} ${name} ${d.name}: ${d.from} -> ${d.to} ${d.detail}`);
      if (d.regression || failOnAny) failures++;
      else if (d.lost) lost++;
    }
  }
  if (total === 0 && dropOnly === 0) fail("no program matches");
  console.log(`END ${total} programs, ${failures} failures${overlay ? `, ${lost} lost` : ""}, ${Math.round((Date.now() - started) / 1000)} s`);
  return failures === 0 ? 0 : 1;
}

/** Writes the tables a run's log gives (record.ts): all of each table for a whole run's log, only the rows of the
 * programs it ran for a selected run's log. Every table is worked out before any is written, so a refusal writes
 * nothing. */
function record(log: string): void {
  try {
    const parsed = parseLog(readFileSync(log, "utf8"));
    const recorded = sweepsToRecord(parsed, `built ${sourceDigest()}`, sweeps, log).map(
      (name) => [name, recordSweep(name, parsed, generated(name), parsed.selected ? readTable(name) : new Map())] as const,
    );
    for (const [name, r] of recorded) {
      writeTable(name, r.table);
      const kept = r.table.size - r.updated;
      const dropped = r.dropped.length > 0 ? `; dropped the rows of ${r.dropped.length} programs the generator no longer makes` : "";
      console.log(`${name}: ${r.updated} rows from ${log}${parsed.selected ? `, ${kept} kept` : ""}${dropped}; ${tally([...r.table.values()].map((row) => row.class))}`);
    }
  } catch (e) {
    if (e instanceof RecordError) fail(e.message);
    throw e;
  }
}

/** `assert`: every program built in narrowing assert mode; one ASSERT line each, a summary per sweep. */
async function assertSweep(): Promise<number> {
  const started = Date.now();
  const compiler = values.compiler ?? BUILT_COMPILER;
  if (compiler === BUILT_COMPILER) {
    const stale = staleBuild();
    if (stale !== null) fail(stale);
  }
  console.log(`COMPILER ${compiler === BUILT_COMPILER ? `built ${sourceDigest()}` : `other ${compiler}`}`);
  const sum = { programs: 0, built: 0, checked: 0, afterStale: 0, stale: 0, validated: 0, gaveUp: 0, unitsGivenUp: 0, fired: 0, caught: 0 };
  for (const name of sweeps) {
    const programs = selected(name);
    if (programs.size === 0) continue;
    const from = Date.now();
    const here = { programs: 0, built: 0, checked: 0, afterStale: 0, stale: 0, validated: 0, gaveUp: 0, unitsGivenUp: 0, fired: 0, caught: 0 };
    await judgeAll([...programs.values()], {
      compiler,
      assert: true,
      onVerdict: (p, v) => {
        here.programs++;
        const a = v.assert;
        if (a !== undefined) {
          here.built++;
          here.checked += a.checked;
          here.afterStale += a.afterStale;
          here.stale += a.stale;
          here.validated += a.validated;
          here.unitsGivenUp += a.unitsGivenUp;
          if (a.gaveUp !== null) here.gaveUp++;
          if (a.fired !== null) here.fired++;
          if (a.caught !== null) here.caught++;
        }
        const counts = a === undefined ? "-" : `${a.checked}/${a.afterStale}/${a.stale}/${a.validated}${a.gaveUp !== null ? ` gave-up(${a.gaveUp})` : ""}${a.unitsGivenUp > 0 ? ` units-given-up(${a.unitsGivenUp})` : ""}`;
        console.log(["ASSERT", name, p.name, v.class, counts, a?.fired ?? "-", a?.caught ?? "-"].join("\t"));
      },
    });
    const line = (s: typeof sum): string =>
      `${s.programs} programs, ${s.built} built: ${s.checked} proven reads, ${s.fired} fired (SC9003); ${s.afterStale} after-stale and ${s.stale} stale reads, ${s.caught} caught (SC9004); ${s.validated} validated; ${s.gaveUp} programs given up, ${s.unitsGivenUp} units given up`;
    console.log(`SWEEP ${name} ${line(here)} (${Math.round((Date.now() - from) / 1000)} s)`);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += here[k];
  }
  if (sum.programs === 0) fail("no program matches");
  console.log(`END ${sum.programs} programs, ${sum.built} built: ${sum.checked} proven reads, ${sum.fired} fired, ${sum.caught} stale reads caught, ${Math.round((Date.now() - started) / 1000)} s`);
  return sum.fired === 0 ? 0 : 1;
}

switch (command) {
  case "check":
    process.exitCode = await sweep(true, true);
    break;
  case "gate":
    process.exitCode = await sweep(true, false);
    break;
  case "run":
    process.exitCode = await sweep(false, false);
    break;
  case "record":
    record(argument ?? fail(HELP));
    break;
  case "assert":
    if (values.overlay === true) fail(`assert builds in assert mode only\n${HELP}`);
    process.exitCode = await assertSweep();
    break;
  case "list":
    for (const s of sweeps) console.log(`${s}: ${tally([...readTable(s).values()].map((r) => r.class))}`);
    break;
  case "show": {
    const found = sweeps.map((s) => generated(s).get(argument ?? "")).find((p) => p !== undefined);
    console.log(found?.source ?? fail(`no program is named ${argument}`));
    break;
  }
  default:
    console.log(HELP);
    process.exitCode = command === "help" ? 0 : 2;
}
