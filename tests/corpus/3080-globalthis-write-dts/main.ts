/// <reference path="./globals.d.ts" />
// `globalThis.k = v` writes the global object's property: a later bare read
// of the ambient global (declared in globals.d.ts) sees the value; before
// the write, the bare name throws Node's ReferenceError while the property
// read `globalThis.k` answers undefined.
function show(what: string, f: () => unknown): void {
  try {
    console.log(what, f());
  } catch (e) {
    console.log(what, "threw", (e as Error).name, (e as Error).message);
  }
}

show("counter before", () => counter);
show("wait before", () => wait(1));
show("maybe before", () => maybe);
console.log("typeof before", typeof counter, typeof wait, typeof installed, typeof globalThis.installed, typeof globalThis.hook);
console.log("property before", globalThis.maybe === undefined, globalThis.maybe);

globalThis.counter = 1;
globalThis.wait = (seconds: number): string => `waited ${seconds}s`;
globalThis.installed = (who) => `hello ${who}`;
globalThis.label = "first";
globalThis.maybe = 5;

show("counter after", () => counter);
show("wait after", () => wait(2));
show("installed after", () => installed("pw"));
show("maybe after", () => maybe);
console.log("typeof after", typeof counter, typeof wait, typeof installed, typeof globalThis.wait, typeof globalThis.hook);

// The stdlib's install-once dispatcher: write a hook only when nothing
// defined one, decided by `typeof globalThis.hook`.
function installHook(tag: string): void {
  if (typeof globalThis.hook === "function") {
    console.log("hook already there, kept for", tag);
    return;
  }
  globalThis.hook = (n: number): void => {
    console.log("hook", tag, n);
  };
  console.log("hook installed by", tag);
}
installHook("a");
installHook("b");
console.log("typeof hook", typeof hook);

// A second write replaces the value; reads see it live.
globalThis.counter = counter + 41;
globalThis.label = `${label}+second`;
console.log("again", counter, label, globalThis.counter, globalThis.label);

// Clearing a slot to undefined: the property stays, so the bare read is
// undefined, not a ReferenceError.
globalThis.maybe = undefined;
console.log("cleared", typeof maybe, maybe === undefined, maybe);

// The value is evaluated once, before the write.
let n = 0;
globalThis.counter = ++n * 10;
console.log("evaluated", n, counter);
