/* Runs a module `tsinter build --backend wasm` wrote, under this Node,
 * through the tests' JavaScript host (packages/compiler/test/wasm-host.ts):
 * its stdout and stderr pass through, and its exit code is the program's.
 * The release tier's Windows smoke uses it (ci-release.yml).
 *
 *   pnpm exec tsx scripts/run-wasm.mts <module.wasm> */
import { runWasm } from "../packages/compiler/test/wasm-host.ts";

const modulePath = process.argv[2];
if (modulePath === undefined) {
  process.stderr.write("usage: tsx scripts/run-wasm.mts <module.wasm>\n");
  process.exit(2);
}
const run = await runWasm(modulePath);
process.stdout.write(run.stdout);
process.stderr.write(run.stderr);
process.exit(run.exitCode);
