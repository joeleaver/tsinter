/* What the test files of process.emitWarning's report share: the programs'
 * helpers, and the comparison with Node, the process id left out. */
import { expect } from "vitest";
import { runBoth, type Out, type Row } from "./top10-paperclip-rows.js";

export type Backend = "wasm" | "wasm-native";
export const BACKENDS: readonly Backend[] = ["wasm", "wasm-native"];

/** Prints what a 'warning' listener sees. */
export const LISTENER = `process.on("warning", (w: any) => { console.log("listener", w.name, w.message, typeof w.code, String(w.code), typeof w.detail, String(w.detail)); });
`;
export const HELPERS = `export {};
function err(fields: any): any { const e: any = new Error("m"); for (const k of Object.keys(fields)) e[k] = fields[k]; return e; }
function getter(key: string, get: () => any): any { const e: any = new Error("m"); Object.defineProperty(e, key, { get }); return e; }
function attempt(id: string, e: any): void { console.log(id, e.name, e.code, e.message); }
`;

/** `call` where the TypeError reaches the enclosing `catch`. */
export const inTry = (id: string, call: string): string =>
  `try { ${call}; console.log("${id}", "returned"); } catch (e) { attempt("${id}", e); }\n`;

export const noPid = (o: Out): Out => ({ ...o, stderr: o.stderr.replace(/\(node:\d+\)/g, "(node:PID)") });

/** Runs `body` in Node and here, with no warning setting but those in `env`. */
export async function bothRuns(scratch: string, id: string, body: string, backend: Backend, env: Row["env"] = {}): Promise<{ node: Out; got: Out }> {
  const row: Row = { id: id.replace(/\W+/g, "-"), files: { "main.ts": HELPERS + body }, env: { NODE_NO_WARNINGS: undefined, NODE_OPTIONS: undefined, NODE_REDIRECT_WARNINGS: undefined, ...env } };
  const { node, got } = await runBoth(scratch, row, backend);
  return { node: noPid(node), got: noPid(got) };
}

/** Both print the same; answers Node's output. */
export async function same(scratch: string, id: string, body: string, backend: Backend, env: Row["env"] = {}): Promise<Out> {
  const { node, got } = await bothRuns(scratch, id, body, backend, env);
  expect(node.exitCode, id).toBe(0);
  expect(got, id).toEqual(node);
  return node;
}
