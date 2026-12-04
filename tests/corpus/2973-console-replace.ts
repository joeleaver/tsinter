// SEMANTICS.md S155: `globalThis.console` is a writable data property, and
// every console call reads it. A program that puts its own console there
// (the way Playweft's bridge installs a host-backed one) has every later
// console.log/error call it, with the console as `this` and the arguments
// as given (no formatting: a %-string reaches it raw). Calls before the
// write print as usual; the object reads back as itself.
const G = globalThis as unknown as Record<string, unknown>;
const lines: string[] = [];
const show = (v: unknown): string => {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "function") return "fn";
  if (v === undefined) return "undefined";
  return JSON.stringify(v) ?? String(v);
};
const at = (lvl: string) => (a?: unknown, b?: unknown, c?: unknown, d?: unknown): void => {
  const parts: string[] = [show(a), show(b), show(c), show(d)];
  lines.push(lvl + " " + parts.join(" "));
};

console.log("before", 1, [2, 3]);
console.error("before on stderr");

const mine: Record<string, unknown> = {
  log: at("L"),
  error: at("E"),
  warn: at("W"),
  info: at("I"),
  debug: at("D"),
};
G.console = mine;
console.log("hi", 1, true);
console.error("bad", 2);
console.warn("careful");
console.info({ k: "v", n: [1, 2] });
console.debug(undefined, null);
console.log("%s and %d", "fmt", 7);
let n = 0;
console.log(n++, n++, ++n);
const arr = [1, 2];
console.log(arr, arr.push(3));
console.log(() => 1);
console.log();

process.stdout.write((G.console === mine) + " " + (G["console"] === mine) + "\n");
process.stdout.write(lines.join("\n") + "\n");

// Replacing it again: the newest one answers.
const second: Record<string, unknown> = {
  log: (x?: unknown): void => {
    process.stdout.write("second " + show(x) + "\n");
  },
};
G.console = second;
console.log("again");
process.stdout.write((G.console === second) + "\n");
