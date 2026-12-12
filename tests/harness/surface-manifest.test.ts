/* The surface manifest is a shipped artifact with two contract properties:
 * the version spine is the exact published release version, and every
 * non-static entry carries the diagnostic code the compiler actually
 * raises for it. This suite holds the manifest to both:
 *
 * - staleness guard: the committed packages/compiler/surface-manifest.json
 *   regenerates byte-identically from the current tree (a table edit that
 *   changes the projection fails here until `pnpm manifest` is rerun and
 *   the result committed);
 * - schema and determinism: unique sorted ids, valid kind/status values,
 *   a code on every non-static entry, identical output across generations;
 * - the sampling harness: probe programs checked against the compiler
 *   itself — listed-static entries COMPILE, and for every sampled
 *   non-static entry the refusal's diagnostic code equals the entry's code
 *   (dynamic-only entries additionally analyze clean under --dynamic, and
 *   unsupported entries are refused under --dynamic too).
 *   The probes don't exercise every entry; they exist to catch the
 *   manifest lying. Two classes are probed in full, because they are where
 *   the legacy lowering and the default build disagree (GH #545): every
 *   dynamic-only entry, and every island-backed number/string method.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  analyze,
  compile,
  generateSurfaceManifest,
  ISLAND_SURFACE,
  renderAll,
  renderSurfaceManifest,
  type SurfaceManifest,
} from "@tsinter/compiler";
import { LEGACY_LANES } from "./legacy-lanes.js";
import {
  measureDynamicWitness,
  DYNAMIC_FENCE_EVIDENCE,
  probeDynamicFence,
  SurfaceProber,
} from "../../packages/compiler/src/coverage/surface-probes.js";

const repoRoot = join(import.meta.dirname, "../..");
const manifestPath = join(repoRoot, "packages/compiler/surface-manifest.json");
const readJson = (p: string): { version: string } =>
  JSON.parse(readFileSync(join(repoRoot, p), "utf8")) as { version: string };

// The version spine: the release workflow keys on packages/cli (the
// published `scriptc` package); sync-versions.mjs stamps the same string
// into runtime and compiler.
const releaseVersion = readJson("packages/cli/package.json").version;

const committed = readFileSync(manifestPath, "utf8");
const manifest = generateSurfaceManifest(releaseVersion);
const entryById = new Map(manifest.entries.map((e) => [e.id, e]));

describe("surface manifest generation", () => {
  test("the committed manifest regenerates byte-identically (staleness guard)", () => {
    expect(
      renderSurfaceManifest(manifest),
      "packages/compiler/surface-manifest.json is stale — run 'pnpm manifest' and commit the result",
    ).toBe(committed);
  });

  test("generation is deterministic", () => {
    expect(renderSurfaceManifest(generateSurfaceManifest(releaseVersion))).toBe(
      renderSurfaceManifest(manifest),
    );
  });

  test("the version spine is the exact published version string", () => {
    const parsed = JSON.parse(committed) as SurfaceManifest;
    expect(parsed.compilerVersion).toBe(releaseVersion);
    // The three packages publish in lockstep; a drifted stamp would make
    // the spine ambiguous for a version pin.
    expect(readJson("packages/compiler/package.json").version).toBe(releaseVersion);
    expect(readJson("packages/runtime/package.json").version).toBe(releaseVersion);
  });

  test("schema: ids unique and sorted, enums valid, codes on every non-static entry", () => {
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.entries.length).toBeGreaterThan(0);
    const ids = manifest.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
    for (const e of manifest.entries) {
      expect(e.id).toMatch(/^[a-z][a-z0-9-]*(\.[A-Za-z0-9$_-]+)+$/);
      expect(["syntax", "stdlib", "node-builtin", "diagnostic-fence"]).toContain(e.kind);
      expect(["static", "dynamic-only", "unsupported"]).toContain(e.status);
      if (e.status !== "static") {
        expect(e.code, `${e.id}: non-static entries must carry their diagnostic code`).toMatch(
          /^SC\d{4}$/,
        );
      }
    }
    // Every kind and every status class is populated — an empty class
    // means a projection source silently dropped out.
    for (const kind of ["syntax", "stdlib", "node-builtin", "diagnostic-fence"]) {
      expect(manifest.entries.some((e) => e.kind === kind), `no ${kind} entries`).toBe(true);
    }
    for (const status of ["static", "dynamic-only", "unsupported"]) {
      expect(manifest.entries.some((e) => e.status === status), `no ${status} entries`).toBe(true);
    }
  });
});

/* ── the sampling harness ────────────────────────────────────────────────
 * Each probe is one program exercising exactly one manifest entry. The
 * EXPECTATION is not written here — it is read from the manifest, so a
 * probe checks what the manifest CLAIMS: a status flip, a code change, or
 * an id rename in the manifest fails the probe until both agree again. */
interface Probe {
  id: string;
  source: string;
  /** Extra files beside main.ts (relative path → text), e.g. a package. */
  files?: Record<string, string>;
}

const PROBES: Probe[] = [
  // status static — these must compile to a binary
  { id: "syntax.compound-assignment.plus", source: 'let x = 1;\nx += 2;\nconsole.log(x);\n' },
  { id: "stdlib.string.charCodeAt", source: 'console.log("abc".charCodeAt(0));\n' },
  { id: "stdlib.array.push", source: "const xs: number[] = [1];\nxs.push(2);\nconsole.log(xs.length);\n" },
  { id: "stdlib.math.floor", source: "console.log(Math.floor(1.5));\n" },
  { id: "stdlib.map.has", source: 'const m = new Map<string, number>();\nm.set("a", 1);\nconsole.log(m.has("a"));\n' },
  { id: "stdlib.date.now", source: "console.log(Date.now() > 0);\n" },
  { id: "stdlib.number.toFixed", source: "const n = 1.2345;\nconsole.log(n.toFixed(2));\n" },
  // The island-backed methods (ISLAND_SURFACE), one probe each. The legacy
  // lowering ran them in the embedded engine (dynamic-only, SC2012); the
  // default build lowers them, so a manifest that went back to the legacy
  // view fails these.
  { id: "stdlib.number.toPrecision", source: "console.log((2).toPrecision(3));\n" },
  { id: "stdlib.number.toString", source: "console.log((10).toString(2));\n" },
  { id: "stdlib.string.at", source: 'console.log("ab".at(1));\n' },
  { id: "stdlib.string.replace", source: 'console.log("ab".replace("a", "c"));\n' },
  { id: "stdlib.string.replaceAll", source: 'console.log("aba".replaceAll("a", "c"));\n' },
  { id: "node-builtin.process.pid", source: "console.log(process.pid > 0);\n" },
  { id: "node-builtin.perf_hooks.performance.now", source: "console.log(performance.now() >= 0);\n" },
  { id: "node-builtin.path.join", source: 'import { join } from "node:path";\nconsole.log(join("a", "b"));\n' },
  { id: "node-builtin.os.EOL", source: 'import { EOL } from "node:os";\nconsole.log(EOL.length);\n' },
  // The dynamic family's witnesses (DYNAMIC_FENCE_EVIDENCE), one probe
  // each, read from the generator's own evidence table so the two can't
  // drift. Whatever status the manifest lists for them is checked below:
  // dynamic-only entries must analyze clean under --dynamic, unsupported
  // ones must be refused under --dynamic too. Every dynamic-only entry has
  // its probe here (the coverage test checks the two sets are equal).
  // SC2011 is a dynamic-family code, but on the default build --dynamic
  // does not compile its sites either, so it is measured unsupported.
  ...Object.entries(DYNAMIC_FENCE_EVIDENCE).flatMap(([code, evidence]): Probe[] =>
    evidence !== undefined && "witness" in evidence
      ? [{ id: `diagnostic.${code.toLowerCase()}`, ...evidence.witness }]
      : [],
  ),
  // status unsupported — refused with the entry's code, with and without
  // --dynamic
  { id: "syntax.debugger-statements", source: "debugger;\nconsole.log(0);\n" },
  {
    id: "syntax.delete-expressions",
    source:
      'type Hybrid = { base: string; [k: string]: string };\nconst h: Hybrid = { base: "b", extra: "e" };\ndelete h["extra"];\nconsole.log(h.base);\n',
  },
  // Class-instance field/getter destructures graduated (corpus 2429); the
  // METHOD-extraction refusal carries the sample now.
  { id: "diagnostic.sc1031", source: "class C {\n  f = 1;\n  m(): number {\n    return this.f;\n  }\n}\nconst { m } = new C();\nconsole.log(m());\n" },
  { id: "diagnostic.sc1120", source: "console.log(/cat/d.source);\n" },
  {
    id: "node-builtin.zlib.gzipSync",
    source: 'import { gzipSync } from "node:zlib";\ngzipSync("data");\nconsole.log(0);\n',
  },
];

const probeRoot = mkdtempSync(join(tmpdir(), "scr-surface-manifest-"));

function probeFile(probe: Probe): string {
  const dir = join(probeRoot, probe.id.replace(/[^A-Za-z0-9]+/g, "-"));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "main.ts");
  writeFileSync(file, probe.source);
  for (const [rel, text] of Object.entries(probe.files ?? {})) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return file;
}

describe("surface manifest sampling harness", () => {
  test("the probe set covers every status class", () => {
    const byStatus = new Map<string, number>();
    for (const p of PROBES) {
      const entry = entryById.get(p.id);
      expect(entry, `probe id ${p.id} is not in the manifest`).toBeDefined();
      byStatus.set(entry!.status, (byStatus.get(entry!.status) ?? 0) + 1);
    }
    expect(byStatus.get("static") ?? 0).toBeGreaterThanOrEqual(5);
    expect(byStatus.get("unsupported") ?? 0).toBeGreaterThanOrEqual(4);
  });

  test("every dynamic-only entry has its own probe", () => {
    // Set equality, not a count: an entry the manifest newly lists as
    // dynamic-only fails here until a probe proves the default build
    // refuses it with that code. Entries already probed fail in their own
    // test below when their status changes — the legacy view's island
    // methods fail as static probes, and SC2011 listed dynamic-only fails
    // its --dynamic check.
    const listed = manifest.entries.filter((e) => e.status === "dynamic-only").map((e) => e.id).sort();
    const probed = PROBES.map((p) => p.id).filter((id) => entryById.get(id)?.status === "dynamic-only").sort();
    expect(probed).toEqual(listed);
    expect(listed.length).toBeGreaterThan(0);
  });

  test("every island-backed number and string method has its own probe", () => {
    const probed = new Set(PROBES.map((p) => p.id));
    for (const receiver of ["number", "string"] as const) {
      for (const name of Object.keys(ISLAND_SURFACE[receiver])) {
        expect(probed.has(`stdlib.${receiver}.${name}`), `no probe for stdlib.${receiver}.${name}`).toBe(true);
      }
    }
  });

  test.for(PROBES.map((p) => [p.id, p] as const))("%s", async ([, probe]) => {
    const entry = entryById.get(probe.id);
    expect(entry, `probe id ${probe.id} is not in the manifest`).toBeDefined();
    const file = probeFile(probe);
    if (entry!.status === "static") {
      const outDir = join(file, "..", "out");
      // The flagless default build is a legacy lane (legacy-lanes.ts): off it,
      // the probe builds --backend wasm, and "static" means the FRONTEND
      // lowered it — a wasm tier refusal (SC3xxx, backend coverage) still
      // counts, any other diagnostic does not.
      const result = await compile(file, { outPath: join(outDir, LEGACY_LANES ? "bin" : "bin.wasm"), outDir, ...(LEGACY_LANES ? {} : { backend: "wasm" as const }) });
      if (!result.ok && !LEGACY_LANES && result.diagnostics.every((d) => d.code.startsWith("SC3"))) return;
      if (!result.ok) {
        expect.unreachable(
          `${probe.id} is listed static but did not compile:\n` +
            renderAll(result.diagnostics, result.sourceTexts, { color: false }),
        );
      }
      return;
    }
    // Non-static: the refusal's code must equal the entry's code — the
    // property external tooling depends on most.
    const { coverage } = analyze(file);
    expect(coverage.preflightFailed, `${probe.id}: probe must reach lowering`).toBe(false);
    const codes = [...new Set(coverage.diagnostics.map((d) => d.code))];
    expect(codes, `${probe.id}: expected exactly the listed refusal code`).toEqual([entry!.code]);
    if (entry!.status === "dynamic-only") {
      const dyn = analyze(file, { dynamic: true }).coverage;
      expect(
        dyn.diagnostics.map((d) => `${d.code}: ${d.message}`),
        `${probe.id}: dynamic-only entries must analyze clean under --dynamic`,
      ).toEqual([]);
      expect(dyn.stats.statementsFailed).toBe(0);
    }
    if (entry!.status === "unsupported") {
      // Refused both ways — else it is dynamic-only, and the manifest
      // demoted it.
      const dyn = analyze(file, { dynamic: true }).coverage;
      expect(
        dyn.diagnostics.length > 0 || dyn.stats.statementsFailed > 0,
        `${probe.id}: unsupported entries must be refused under --dynamic too`,
      ).toBe(true);
    }
  });

  test("every witnessed dynamic-family entry listed unsupported is refused under --dynamic", () => {
    // The generator's evidence table, independent of PROBES: a witness
    // whose entry the manifest lists unsupported must not compile under
    // --dynamic, or the entry is really dynamic-only.
    const prober = new SurfaceProber();
    try {
      for (const [code, evidence] of Object.entries(DYNAMIC_FENCE_EVIDENCE)) {
        if (evidence === undefined || !("witness" in evidence)) continue;
        const entry = entryById.get(`diagnostic.${code.toLowerCase()}`);
        if (entry?.status !== "unsupported") continue;
        expect(
          prober.verdict(evidence.witness, true).lowered,
          `${entry.id} is listed unsupported, but --dynamic compiles its witness`,
        ).toBe(false);
      }
    } finally {
      prober.dispose();
    }
  });
});

/* ── the generator's own guards (surface-probes.ts) ──────────────────────
 * Generation must fail, not drift, when its evidence stops holding. */
describe("surface manifest probe guards", () => {
  test("a witness the default build no longer refuses fails generation", () => {
    const prober = new SurfaceProber();
    try {
      // Lowers cleanly: it witnesses nothing.
      expect(() => measureDynamicWitness(prober, "SC2012", { source: "console.log(1);\n" })).toThrow(
        /the SC2012 witness no longer witnesses it — the default build lowered it/,
      );
      // Refused, but by another code than the one it claims.
      expect(() =>
        measureDynamicWitness(prober, "SC2013", { source: 'const p = import("node:path");\nconsole.log(typeof p);\n' }),
      ).toThrow(/the SC2013 witness no longer witnesses it — the default build refused it with \[SC2012\]/);
    } finally {
      prober.dispose();
    }
  });

  test("a dynamic-only code with no evidence fails generation", () => {
    const prober = new SurfaceProber();
    try {
      expect(() => probeDynamicFence(prober, "SC2099")).toThrow(/SC2099 has no witness or unreached reason/);
    } finally {
      prober.dispose();
    }
  });

  test("each evidence row shows in the manifest: a witnessed entry, or a coverage note", () => {
    // The generator projects the dynamic family's codes through
    // DYNAMIC_FENCE_EVIDENCE: a witnessed code is an entry (dynamic-only or
    // unsupported, as measured), an unreached one is named in a coverage
    // note — never silently absent.
    for (const code of Object.keys(DYNAMIC_FENCE_EVIDENCE)) {
      const evidence = DYNAMIC_FENCE_EVIDENCE[code]!;
      const entry = entryById.get(`diagnostic.${code.toLowerCase()}`);
      if ("witness" in evidence) expect(entry?.code, `${code} has a witness but no entry`).toBe(code);
      else expect(manifest.coverage.some((n) => n.startsWith(`${code} `)), `${code} is unreached but unexplained`).toBe(true);
    }
  });
});
