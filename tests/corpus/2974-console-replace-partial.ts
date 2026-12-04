// SEMANTICS.md S155: a console the program put on globalThis is an ordinary
// object to every console call. One with only `log` throws Node's TypeError
// for console.error; `undefined` there throws reading the member; a deleted
// `console` throws Node's ReferenceError; one defined with a getter runs
// the getter at every call. (2975 covers `this` and the order of reads.)
const G = globalThis as unknown as Record<string, unknown>;
const out = (s: string): void => {
  process.stdout.write(s + "\n");
};
const report = (e: unknown): void => {
  if (e instanceof Error) out(e.name + ": " + e.message);
  else out("non-error " + String(e));
};

G.console = {
  log: (x?: unknown): void => out("log " + String(x)),
};
console.log("only log");
try {
  console.error("no error member");
} catch (e) {
  report(e);
}
try {
  console.warn("no warn member");
} catch (e) {
  report(e);
}

G.console = undefined;
try {
  console.log("nothing there");
} catch (e) {
  report(e);
}

let reads = 0;
Object.defineProperty(G, "console", {
  get: (): unknown => {
    reads += 1;
    return { log: (x?: unknown): void => out("defined " + String(x) + " " + reads) };
  },
  configurable: true,
});
console.log("a");
console.log("b");

delete G.console;
try {
  console.log("gone");
} catch (e) {
  report(e);
}
out("done");
