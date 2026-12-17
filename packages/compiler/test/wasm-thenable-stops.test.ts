/* Objects whose `then` their static type hides, at every place a promise is
 * resolved with a value (SEMANTICS.md S083): Node calls the `then`; this
 * tier ends the program by name (thenables/settle-points.ts,
 * given-value.ts), and never settles with the object itself. Programs where
 * the same slots hold objects without a `then` are corpus 3231's. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasmToTrap } from "./wasm-host.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-thenable-stops-"));
  await writeFile(join(scratch, "package.json"), '{"type":"module"}\n');
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const PRELUDE = `
class Base { n = 1; }
class Query extends Base { then(done: (v: Base) => void): void { console.log("then"); done(new Base()); } }
const pick = (query: boolean): Base => query ? new Query() : new Base();
const b = pick(true);
const after = () => { console.log("after"); };
console.log("start");
`;

async function stops(id: string, body: string): Promise<string> {
  const entry = join(scratch, `${id}.ts`);
  await writeFile(entry, `${PRELUDE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: join(scratch, `${id}.wasm`), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  const run = await runWasmToTrap(res.binaryPath);
  expect(run.stdout).toBe("start\n");
  return run.stderr;
}

const HIDDEN = "resolving a promise with a 'Query' held as 'Base', an object with a 'then' method not typed PromiseLike, is not supported yet";
const GIVEN = "resolving a promise with a 'Query' a callback returned, an object with a 'then' method not typed PromiseLike, is not supported yet";

test.each([
  ["await", "(async () => { await b; after(); })();", HIDDEN],
  ["async-return", "(async (): Promise<Base> => b)().then(after);", HIDDEN],
  ["promise-resolve", "Promise.resolve(b).then(after);", HIDDEN],
  ["executor", "new Promise<Base>((resolve) => { resolve(b); }).then(after);", HIDDEN],
  ["with-resolvers", "const w = Promise.withResolvers<Base>(); w.promise.then(after); w.resolve(b);", HIDDEN],
  ["then-callback", "Promise.resolve(1).then(() => b).then(after);", HIDDEN],
  ["promise-try", "Promise.try(() => b).then(after);", HIDDEN],
  ["finally-callback", "Promise.resolve(1).finally(() => b).then(after);", GIVEN],
  ["void-callback", "const f: () => void = () => b; (async () => { await f(); after(); })();", GIVEN],
])("an instance whose class hides its then from the slot: %s", async (id, body, message) => {
  expect(await stops(id, body)).toContain(message);
});

test("an instance of a class with a then, returned through a () => void", async () => {
  expect(await stops("void-instance", "const q = new Query(); const f: () => void = () => q; (async () => { await f(); after(); })();")).toContain(GIVEN);
});

test("a then found under an index signature", async () => {
  const body = 'const run = async (m: Record<string, () => void>) => { await m; after(); }; void run({ then: () => { console.log("then"); } });';
  expect(await stops("indexed", body)).toContain("resolving a promise with a '{ [key: string]: () => void }', an object with a 'then' method not typed PromiseLike, is not supported yet");
});
