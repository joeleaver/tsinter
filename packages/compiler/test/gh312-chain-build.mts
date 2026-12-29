/* Builds a program for WasmGC in a process of its own, so that a test can end
 * a build that does not: `tsx gh312-chain-build.mts <entry> <out.wasm>`. */
import { dirname } from "node:path";
import { compile } from "../src/index.js";

const [entry, outPath] = process.argv.slice(2) as [string, string];
const res = await compile(entry, { outPath, outDir: dirname(outPath), backend: "wasm" });
if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
