// node island-census.mjs <project> <entry> > json
// The QuickJS-removal measurement (docs/design/runtime-evaluator.md §1): every place one top-10 workload would
// need the embedded engine, and every place its code builds code from strings at run time.
//
//  1. analyze() as the WasmGC lanes lower (backend "wasm", --npm-static auto, no --dynamic), past the type-check
//     gate (sites.mjs's hook: SC0001/SC0002 no longer stop the analysis; such runs carry gate: true). Every
//     diagnostic or deferred fence whose code is dynamic-only (FENCE_CODES status "dynamic-only": SC2010-SC2013)
//     or SC2030, with file:line and the source line.
//  2. The --npm-static verdicts (static, or island fallback with the reason).
//  3. A text scan for runtime code (new Function, Function(), eval, node:vm, Function constructors reached through
//     .constructor, string timers, sandbox engines, computed import()) over (a) every non-.d.ts program file
//     analyze() loaded (program modules and statically compiled npm modules) and (b) the JS reachable from each
//     island-fallback package's entry by a naive static require/import crawl (what the island would embed).
//
// Reads files only; runs no project code. On nico-top only, through nico.sh (island-census.sh).
import { registerHooks, createRequire } from "node:module";
import { readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = process.env.ISLAND_REPO ?? join(dirname(fileURLToPath(import.meta.url)), "../../..");
const FENCE_SET = 'new Set(["SC1010", "SC1012", "SC1013", "SC1014", "SC1015"])';
registerHooks({
  load(url, ctx, next) {
    const r = next(url, ctx);
    if (url.endsWith("packages/compiler/dist/index.js")) {
      const s = String(r.source);
      if (!s.includes(FENCE_SET)) throw new Error("analyze() preflight gate moved; update island-census.mjs");
      return { ...r, source: s.replace(FENCE_SET, 'new Set(["SC1010", "SC1012", "SC1013", "SC1014", "SC1015", "SC0001", "SC0002"])') };
    }
    return r;
  },
});
const { analyze } = await import(join(REPO, "packages/compiler/dist/index.js"));
// FENCE_CODES' "dynamic-only" codes (diagnostics/diagnostic.ts) plus SC2030 (package code the island cannot embed)
const DYN = new Set(["SC2010", "SC2011", "SC2012", "SC2013", "SC2030"]);

const [project, entry] = process.argv.slice(2);
const t0 = Date.now();
// The WasmGC lanes' lowering; if it throws an internal error (an ICE is a finding of its own, recorded), the
// legacy lowering's analysis stands in, marked, so the project still gets a census.
let lowering = "wasm", ice = null, res;
try {
  res = analyze(entry, { npmStatic: "auto", backend: "wasm" });
} catch (e) {
  ice = String(e && e.stack ? e.stack : e).split("\n").slice(0, 4).join(" | ");
  lowering = "legacy (wasm lowering threw)";
  res = analyze(entry, { npmStatic: "auto" });
}
const { coverage, sourceTexts } = res;

// line lookup through a per-text table of line starts (a big bundle can hold thousands of hits: splitting the
// whole text per hit was quadratic)
const LINES = new Map();
const lineOf = (text, pos) => {
  let starts = LINES.get(text);
  if (starts === undefined) {
    starts = [0];
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
    LINES.set(text, starts);
  }
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
  const end = lo + 1 < starts.length ? starts[lo + 1] - 1 : text.length;
  return { line: lo + 1, src: text.slice(starts[lo], Math.min(end, starts[lo] + 400)).trim().slice(0, 200) };
};
const texts = new Map(sourceTexts);
const textOf = (f) => {
  if (!texts.has(f)) {
    try { texts.set(f, readFileSync(f, "utf8")); } catch { texts.set(f, null); }
  }
  return texts.get(f);
};

const preflightCodes = {};
const sites = [];
for (const [kind, list] of [["D", coverage.diagnostics ?? []], ["F", coverage.runtimeFences ?? []]]) {
  for (const d of list) {
    if (d.code === "SC0001" || d.code === "SC0002") preflightCodes[d.code] = (preflightCodes[d.code] ?? 0) + 1;
    if (!DYN.has(d.code)) continue;
    const loc = d.loc ?? { file: "", start: 0 };
    const t = loc.file ? textOf(loc.file) : null;
    const { line, src } = t !== null ? lineOf(t, loc.start) : { line: 0, src: "" };
    sites.push({ kind, code: d.code, message: d.message, file: loc.file, line, src });
  }
}

// ---- runtime-code scan ----
const PATTERNS = [
  ["new Function", /\bnew\s+Function\s*\(/g],
  ["Function()", /(?<![\w$.])Function\s*\(/g],
  ["eval", /(?<![\w$.])(?:(?:globalThis|window|global|self)\s*\.\s*)?eval\s*\(|\(\s*0\s*,\s*eval\s*\)/g],
  ["node:vm", /(?:from\s*|require\s*\(\s*|import\s*\(\s*)['"](?:node:)?vm['"]/g],
  [".constructor(string)", /\.constructor\s*\(\s*['"`]/g],
  ["Async/GeneratorFunction", /\b(?:Async(?:Generator)?Function|GeneratorFunction)\b/g],
  ["string timer", /\bset(?:Timeout|Interval|Immediate)\s*\(\s*['"`]/g],
  ["sandbox engine", /['"](?:isolated-vm|quickjs-emscripten[\w-]*|vm2|@n8n\/tournament|ses)['"]/g],
  ["WebAssembly compile", /\bWebAssembly\s*\.\s*(?:compile|instantiate|Module)\b/g],
  ["computed import()", /(?<![\w$.])import\s*\(\s*(?!['"`]|\s*\))/g],
];
function scan(file, text, origin, out) {
  LINES.delete(text);
  for (const [name, re] of PATTERNS) {
    let hits = 0;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (name === "Function()" && /new\s+$/.test(text.slice(Math.max(0, m.index - 8), m.index))) continue;
      const { line, src } = lineOf(text, m.index);
      if (/^\s*(\/\/|\*|\/\*)/.test(src)) continue; // comment lines
      out.push({ pattern: name, origin, file, line, src });
      if (++hits >= 200) { out.push({ pattern: name, origin, file, line: -1, src: "(more hits capped)" }); break; }
    }
  }
  LINES.delete(text);
}
const runtime = [];
let programFiles = 0;
for (const [f, t] of sourceTexts) {
  if (f.endsWith(".d.ts") || typeof t !== "string") continue;
  programFiles++;
  scan(f, t, "program", runtime);
}

// island-fallback packages: crawl from the resolved entry
const req = createRequire(join(process.cwd(), "noop.js"));
const JS = new Set([".js", ".cjs", ".mjs", ""]);
function crawl(entryFile, budget = 4000) {
  const seen = new Set();
  const stack = [entryFile];
  while (stack.length > 0 && seen.size < budget) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const t = textOf(f);
    if (t === null) continue;
    const r = createRequire(f);
    const specRe = /(?:require\s*\(\s*|from\s+|import\s*\(\s*|import\s+|export\s+\*\s+from\s+)['"]([^'"\n]+)['"]/g;
    let m;
    while ((m = specRe.exec(t)) !== null) {
      const spec = m[1];
      if (spec.startsWith("node:") || /^[a-z_]+$/.test(spec) && isBuiltin(spec)) continue;
      try {
        const p = r.resolve(spec);
        if (JS.has(extname(p)) && existsSync(p) && statSync(p).isFile()) stack.push(p);
      } catch {}
    }
  }
  return seen;
}
import { builtinModules } from "node:module";
const BUILTINS = new Set(builtinModules);
function isBuiltin(s) { return BUILTINS.has(s); }
const island = {};
for (const s of coverage.npmStatic ?? []) {
  if (s.status !== "fallback") continue;
  const pkg = s.package.startsWith("@types/") ? (s.package.slice(7).includes("__") ? "@" + s.package.slice(7).replace("__", "/") : s.package.slice(7)) : s.package;
  let entryFile = null;
  try { entryFile = req.resolve(pkg); } catch {}
  if (entryFile === null) { island[s.package] = { runtimePackage: pkg, entry: null, files: 0 }; continue; }
  const files = crawl(entryFile);
  const before = runtime.length;
  for (const f of files) {
    const t = textOf(f);
    if (t !== null) scan(f, t, "island:" + pkg, runtime);
  }
  island[s.package] = { runtimePackage: pkg, entry: entryFile, files: files.size, runtimeHits: runtime.length - before };
}

process.stdout.write(
  JSON.stringify(
    {
      project,
      entry,
      ms: Date.now() - t0,
      lowering,
      ice,
      preflightFailed: coverage.preflightFailed,
      gate: Object.keys(preflightCodes).length > 0,
      preflightCodes,
      stats: coverage.stats,
      npmStatic: coverage.npmStatic ?? [],
      island,
      programFiles,
      sites,
      runtime,
    },
    null,
    1,
  ),
);
