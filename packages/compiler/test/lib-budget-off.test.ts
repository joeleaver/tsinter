/* SEMANTICS.md S153: the execution budget is opt-in. A library build whose
 * profile has no "budget" key, or `"budget": false`, is the same module byte
 * for byte, and carries none of the budget's machinery:
 *
 *   - no `tsinter_set_budget` / `tsinter_budget_left` export;
 *   - no mutable i64 global starting at 2^63-1 (the fuel);
 *   - no `%lib.budgetFail` function (the stop);
 *   - no ": budget exhausted" text in the data;
 *   - the contract's `budget` is null.
 *
 * The same program built with `"budget": true` has every one of them, so no
 * check here can pass by looking for the wrong thing. The program is the
 * sample game, tests/library-wasm/game-coin (the row p4-budget-coin runs it
 * budgeted against Node). */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { BUDGET_LEFT_EXPORT, BUDGET_SET_EXPORT } from "../src/backend/wasm/lib-budget.js";
import { decodeModule, Reader } from "../src/backend/wasm-decode.js";

const GAME = fileURLToPath(new URL("../../../tests/library-wasm/game-coin/", import.meta.url));
const I64_MAX = 0x7fff_ffff_ffff_ffffn;
const STOP_TEXT = ": budget exhausted";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-lib-budget-off-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Budget = "absent" | false | true;

/** game-coin built with its profile's budget key absent, false or true:
 * the module's bytes and the contract's `budget`. */
async function build(budget: Budget): Promise<{ bytes: Uint8Array; contractBudget: unknown }> {
  const profile = JSON.parse(await readFile(join(GAME, "profile.json"), "utf8")) as Record<string, unknown>;
  expect(profile["budget"], "game-coin's own profile leaves the budget out").toBeUndefined();
  if (budget !== "absent") profile["budget"] = budget;
  const tag = String(budget);
  const profilePath = join(scratch, `profile-${tag}.json`);
  await writeFile(profilePath, JSON.stringify(profile));
  const res = await compile(join(GAME, "main.ts"), {
    backend: "wasm",
    outPath: join(scratch, `coin-${tag}.wasm`),
    outDir: join(scratch, `coin-${tag}`),
    library: { profilePath },
  });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  const contract = res.library as { budget: unknown };
  return { bytes: new Uint8Array(await readFile(res.binaryPath)), contractBudget: contract.budget };
}

/** The budget's pieces as found in a module. */
function pieces(bytes: Uint8Array) {
  const m = decodeModule(bytes);
  const exportNames = m.allExports.map((e) => e.name);
  // A global's init expression `i64.const <v> end`.
  const fuelGlobals = m.globals.filter((g) => {
    if (g.t !== "i64" || !g.mut || g.initCode[0] !== 0x42) return false;
    const r = new Reader(g.initCode);
    r.u8();
    return r.slebBig() === I64_MAX && r.u8() === 0x0b && r.pos === g.initCode.length;
  }).length;
  const fnNames = [...m.names.values()];
  // The text as the data holds it, in either string encoding the backend uses.
  const data = Buffer.concat(m.datas.map((d) => Buffer.from(d.bytes)));
  const hasText = data.includes(Buffer.from(STOP_TEXT, "latin1")) || data.includes(Buffer.from(STOP_TEXT, "utf16le"));
  return {
    set: exportNames.includes(BUDGET_SET_EXPORT),
    left: exportNames.includes(BUDGET_LEFT_EXPORT),
    fuelGlobals,
    fail: fnNames.includes("%lib.budgetFail"),
    hasText,
    namedFunctions: fnNames.length,
  };
}

test("budget absent and budget false build the same module, with no budget in it", async () => {
  const absent = await build("absent");
  const off = await build(false);
  expect(Buffer.from(off.bytes).equals(Buffer.from(absent.bytes)), "budget false = budget absent, byte for byte").toBe(true);
  const p = pieces(absent.bytes);
  // the name section is there, so a missing stop name means a missing stop
  expect(p.namedFunctions).toBeGreaterThan(0);
  expect(p).toEqual({ set: false, left: false, fuelGlobals: 0, fail: false, hasText: false, namedFunctions: p.namedFunctions });
  expect(absent.contractBudget).toBeNull();
  expect(off.contractBudget).toBeNull();
});

test("budget true builds every piece the off checks look for", async () => {
  const on = await build(true);
  const p = pieces(on.bytes);
  expect(p).toEqual({ set: true, left: true, fuelGlobals: 1, fail: true, hasText: true, namedFunctions: p.namedFunctions });
  expect(on.contractBudget).toEqual({ set: BUDGET_SET_EXPORT, left: BUDGET_LEFT_EXPORT });
});
