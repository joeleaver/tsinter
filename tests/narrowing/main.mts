/* The narrowing sweep's command line (tests/narrowing/README.md). `pnpm narrowing help` says what it takes. */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

// Dynamic, so this module and the CommonJS-resolved .ts modules next to it load under tsx alike.
const { BUILT_COMPILER, judgeAll } = (await import("./pool.js")) as typeof import("./pool.js");
const { SWEEP_NAMES, digest, programsOf } = (await import("./sweeps.js")) as typeof import("./sweeps.js");
const { ACCEPTED, withoutProgram, withoutSweep } = (await import("./accepted.js")) as typeof import("./accepted.js");
const { compare, failsGate, readTable, tally, writeTable } = (await import("./table.js")) as typeof import("./table.js");
const { CLASSES, UNRECORDABLE } = (await import("./classify.js")) as typeof import("./classify.js");
const { sourceDigest, staleBuild } = (await import("./build.js")) as typeof import("./build.js");
type Sweep = import("./sweeps.js").Sweep;
type Verdict = import("./classify.js").Verdict;
type Class = import("./classify.js").Class;

const HELP = `pnpm narrowing <command> [--sweep name,…] [--filter regexp] [--compiler module] [--overlay]
  check         build and run the programs and compare with the tables: exit 1 on any difference
  gate          the same, but only a regression fails: something right became anything else, anything became wrong,
                a trap, a crash or a timeout, or a program or row is missing, new or changed. A right program that
                now stops or refuses by name is printed as LOST. With --overlay, one on the accepted list
                (accepted.ts) that ends at the very stop listed there is ACCEPTED, which does not fail; any other
                result of it does, right included (a stale entry), and so does a listed name with no program or sweep
  run           print the results, without comparing
  record <log>  write the tables from the output of a whole run or check
  assert        build in narrowing assert mode (unit N1) and run: exit 1 if any check fires (a read the analysis
                proved fresh was not what it was narrowed to: a write the analysis
                missed, or a narrowing that never held); prints what each program checked, never compares or records
  list          print each table's counts
  show <name>   print a program
--overlay: check, gate and run build with the narrowing overlay (unit N3), against the tables of builds without it;
  record refuses such a log
Sweeps: ${SWEEP_NAMES.join(", ")}. Needs a build (pnpm -r build) of these sources.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { sweep: { type: "string" }, filter: { type: "string" }, compiler: { type: "string" }, overlay: { type: "boolean" } },
});
const [command = "help", argument] = positionals;
const sweeps = values.sweep === undefined ? SWEEP_NAMES : (values.sweep.split(",") as Sweep[]);
const unknown = sweeps.find((s) => !SWEEP_NAMES.includes(s));

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}
if (unknown !== undefined) fail(`no sweep is named ${unknown}\n${HELP}`);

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
  let failures = 0;
  let lost = 0;
  let allowed = 0;
  let total = 0;
  // The accepted list is of the gate with the overlay: without it those programs are right, and `check` allows nothing.
  const list = overlay && compareTables && !failOnAny ? ACCEPTED : [];
  for (const a of withoutSweep(list, SWEEP_NAMES)) {
    console.log(`REGRESSION ${a.sweep} ${a.name}: the accepted list names it, and no sweep is named ${a.sweep}`);
    failures++;
  }
  for (const name of sweeps) {
    const all = programsOf(name);
    const accepted = list.filter((a) => a.sweep === name);
    for (const a of withoutProgram(accepted, all)) {
      console.log(`REGRESSION ${name} ${a.name}: the accepted list names it, and the generator makes no such program`);
      failures++;
    }
    const filter = values.filter === undefined ? null : new RegExp(values.filter);
    const programs = filter === null ? all : new Map([...all].filter(([n]) => filter.test(n)));
    if (programs.size === 0) continue;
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
    for (const d of compare(readTable(name), programs, verdicts, filter === null, accepted)) {
      console.log(`${d.kind.toUpperCase()} ${name} ${d.name}: ${d.from} -> ${d.to} ${d.detail}`);
      if (d.kind === "lost") lost++;
      if (d.kind === "accepted") allowed++;
      if (failOnAny || failsGate(d)) failures++;
    }
  }
  if (total === 0) fail("no program matches");
  console.log(`END ${total} programs, ${failures} failures${compareTables ? ` (${lost} lost), ${allowed} accepted` : ""}, ${Math.round((Date.now() - started) / 1000)} s`);
  return failures === 0 ? 0 : 1;
}

/** Writes the tables a log holds whole: every program's row, of the text the generator makes now, and the END line. */
function record(log: string): void {
  const results = new Map<string, Map<string, { verdict: Verdict; digest: string }>>();
  let ended = false;
  let compiler: string | null = null;
  for (const line of readFileSync(log, "utf8").split("\n")) {
    if (/^END \d+ programs/.test(line)) ended = true;
    if (line.startsWith("COMPILER ")) compiler = line.slice("COMPILER ".length);
    if (!line.startsWith("ROW\t")) continue;
    const [, name, program, cls, hash, detail = ""] = line.split("\t") as [string, string, string, string, string, string?];
    if (!CLASSES.includes(cls as Class)) fail(`not a result: ${line}`);
    const rows = results.get(name) ?? new Map();
    if (rows.has(program)) fail(`${name}: two results for ${program}`);
    results.set(name, rows.set(program, { verdict: { class: cls as Class, detail }, digest: hash }));
  }
  if (!ended) fail(`${log} has no END line: the run did not finish`);
  const here = `built ${sourceDigest()}`;
  if (compiler !== here) fail(`${log} is the results of ${compiler ?? "an unnamed compiler"}, not of the built compiler of these sources (${here})`);
  for (const name of sweeps) {
    const rows = results.get(name);
    if (rows === undefined) fail(`${log} has no results for ${name}`);
    const programs = programsOf(name);
    for (const [program, row] of rows) {
      const p = programs.get(program);
      if (p === undefined || digest(p.source) !== row.digest) fail(`${name}: ${program} is not the program that ran`);
    }
    writeTable(name, programs, new Map([...rows].map(([n, r]) => [n, r.verdict])));
    console.log(`${name}: ${tally([...rows.values()].map((r) => r.verdict.class))}`);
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
    const all = programsOf(name);
    const filter = values.filter === undefined ? null : new RegExp(values.filter);
    const programs = filter === null ? all : new Map([...all].filter(([n]) => filter.test(n)));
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
    const found = sweeps.map((s) => programsOf(s).get(argument ?? "")).find((p) => p !== undefined);
    console.log(found?.source ?? fail(`no program is named ${argument}`));
    break;
  }
  default:
    console.log(HELP);
    process.exitCode = command === "help" ? 0 : 2;
}
