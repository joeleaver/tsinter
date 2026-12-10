/// <reference path="./globals.d.ts" />
// `Object.assign(globalThis, { k, … })` installs each property of the
// literal on the global object, in order, after every value is evaluated;
// later reads of the ambient globals see them.
function show(what: string, f: () => unknown): void {
  try {
    console.log(what, f());
  } catch (e) {
    console.log(what, "threw", (e as Error).name, (e as Error).message);
  }
}

show("api before", () => api.name);
console.log("typeof before", typeof api, typeof version, typeof first, typeof greet);

const impl = {
  name: "impl",
  add: (a: number, b: number): number => a + b,
};
Object.assign(globalThis, { api: impl });
show("api after", () => api.name);
show("api.add", () => api.add(2, 3));
console.log("typeof after", typeof api);

// Several entries, shorthand and quoted keys, several sources: every value
// is evaluated first (so `second` sees `first` still unset), then each key
// is written in order.
let calls = 0;
{
  // the shorthand key names a block-scoped local, which shadows the global
  const version = "1.2.3";
  Object.assign(
    globalThis,
    { version, "first": (calls++, 10) },
    { second: `first was ${typeof globalThis.first}`, greet: (who: string): string => `hi ${who}` },
  );
}
console.log("calls", calls);
show("version", () => version);
show("first", () => first);
show("second", () => second);
show("greet", () => greet("pw"));

// Writing again replaces the values.
Object.assign(globalThis, { first: first + 1, second: "again" });
console.log("replaced", first, second, globalThis.first);

// An empty source installs nothing.
Object.assign(globalThis, {});
console.log("empty ok", typeof globalThis.first);
