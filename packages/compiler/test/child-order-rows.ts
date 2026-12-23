/* What the rows on child process options share (wasm-operand-order-child,
 * wasm-child-env-value and wasm-child-input): a prelude, and every way to
 * start a child with the same options. */
import type { Row } from "./u3u4-rows.js";

const CHILD = `import { type ChildProcess, execFile, execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
let n = 0;
const up = (): number => ++n;
const root = (deep: boolean): string => (deep ? "/usr" : "/");
const say = <T>(tag: string, v: T): T => { n++; console.log(tag); return v; };
const show = (c: ChildProcess): void => {
  let all = "";
  c.stdout?.on("data", (d) => { all += d.toString(); });
  c.stdout?.on("end", () => { console.log(all.trim(), n); });
};\n`;
export const row = (id: string, src: string): Row => ({ id, entry: "main.ts", src: `${CHILD}${src}\nexport {};`, spawns: true });

/** Every way to call, with these options, a shell that prints $A-$B; `o`
 * ends in a comma or is empty. spawn takes no conditional spread beside a
 * piped stdio (refused by name), so those options leave it out; so does
 * `spawns: false`. */
export const everywhere = (o: string, spawns = !o.includes("...(")): string => `const S = "echo $A-$B; pwd";
const go = async (): Promise<void> => {
  reset(); console.log("execSync", execSync(S, { ${o} encoding: "utf8" }).trim());
  reset(); console.log("execFileSync", execFileSync("sh", ["-c", S], { ${o} encoding: "utf8" }).trim());
  reset(); const { stdout } = await run("sh", ["-c", S], { ${o} encoding: "utf8" }); console.log("execFile", stdout.trim());
  ${!spawns ? "" : 'reset(); show(spawn("sh", ["-c", S], { ' + o + ' stdio: ["ignore", "pipe", "pipe"] }));'}
};
void go();`;
