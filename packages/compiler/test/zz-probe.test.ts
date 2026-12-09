// TEMPORARY probe (never committed): compiles each case dir under zprobe/cases, prints diags with locations,
// Node vs wasm output.
import { test } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";
const root = join(import.meta.dirname, "../../../zprobe/cases");
const nodeTypes = join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules");
const only = process.env.ZCASE;
test("probe", async () => {
  for (const c of readdirSync(root).sort()) {
    if (only && !only.split(",").includes(c)) continue;
    const dir = mkdtempSync(join(tmpdir(), "zz-"));
    cpSync(join(root, c), dir, { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    if (existsSync(join(dir, "nm"))) cpSync(join(dir, "nm"), join(dir, "node_modules"), { recursive: true });
    for (const e of readdirSync(nodeTypes)) symlinkSync(join(nodeTypes, e), join(dir, "node_modules", e));
    if (existsSync(join(dir, "links.json"))) {
      for (const [l, t] of Object.entries(JSON.parse(readFileSync(join(dir, "links.json"), "utf8")) as Record<string, string>)) {
        mkdirSync(join(dir, l, ".."), { recursive: true });
        symlinkSync(t, join(dir, l));
      }
    }
    const entry = ["main.ts", "main.js"].map((f) => join(dir, f)).find((f) => existsSync(f))!;
    const npm = existsSync(join(dir, "npm.txt")) ? readFileSync(join(dir, "npm.txt"), "utf8").trim().split(",") : undefined;
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", ...(process.env.ZIR ? { emitIr: true } : {}), ...(npm ? { npmStatic: npm[0] === "auto" ? "auto" : npm } : {}) });
    console.log(`##### ${c} ok=${res.ok}`);
    if (process.env.ZIR) { for (const f of readdirSync(dir)) if (f.endsWith(".ir.json")) { const m = JSON.parse(readFileSync(join(dir, f), "utf8")); const want = process.env.ZIR.split(","); for (const fn of m.functions ?? []) if (want.some((w) => fn.name.includes(w))) console.log("IRFN", fn.name, JSON.stringify(fn.body).slice(0, 6000)); } }
    for (const d of res.diagnostics ?? []) {
      const l = d.loc as { file?: string; start?: number; line?: number; col?: number } | undefined;
      let where = "";
      if (l?.file && typeof l.start === "number" && existsSync(l.file)) {
        const src = readFileSync(l.file, "utf8"); const pre = src.slice(0, l.start); const line = pre.split("\n").length;
        where = `${l.file.replace(dir + "/", "")}:${line}:${l.start - pre.lastIndexOf("\n")} \`${src.slice(l.start, Math.min(l.start + 60, (l as { end?: number }).end ?? l.start + 60)).replace(/\n/g, " ")}\``;
      } else where = JSON.stringify(l);
      console.log(`  ${d.code} ${where} ${d.message.slice(0, 300)}`);
    }
    const node = spawnSync(process.execPath, [entry], { encoding: "utf8" });
    console.log(`--- node rc=${node.status}\n${node.stdout}${node.stderr ? "STDERR: " + node.stderr : ""}`);
    if (res.ok) {
      try {
        const r = await runWasm(res.binaryPath!);
        const same = String(r.stdout) === node.stdout && String(r.stderr) === node.stderr && r.exitCode === node.status;
        console.log(`--- wasm rc=${r.exitCode} ${same ? "SAME" : "DIFF"}\n${same ? "" : String(r.stdout) + (String(r.stderr) ? "STDERR: " + String(r.stderr) : "")}`);
      } catch (e) {
        console.log(`--- wasm THREW ${(e as Error).message}`);
        try { const t = await runWasmToTrap(res.binaryPath!); console.log(`STDOUT: ${t.stdout}\nSTDERR: ${t.stderr}`); } catch (e2) { console.log(`(rerun failed ${(e2 as Error).message})`); }
      }
    }
  }
}, 3_600_000);
