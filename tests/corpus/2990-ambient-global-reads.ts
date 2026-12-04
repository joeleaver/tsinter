// Ambient globals (`declare const` / `declare let` / `declare function`)
// are bindings of the global object: a use reads globalThis's property at
// the time it runs. Something else (here, this program itself) sets them;
// a read before anything sets the name throws Node's catchable
// ReferenceError "<name> is not defined".
declare const k: number;
declare function hostAdd(a: number): number;
declare let mode: string;
declare let unsetYet: number;
declare const bag: any;
declare const api: {
  name: string;
  count: number;
  add(a: number, b: number): number;
  inner: { level: number; label(): string };
};

const G = globalThis as unknown as Record<string, unknown>;

function show(what: string, f: () => unknown): void {
  try {
    console.log(what, f());
  } catch (e) {
    console.log(what, "threw", (e as Error).name, (e as Error).message);
  }
}

// Never set: a catchable ReferenceError, by name; typeof answers "undefined".
show("k before", () => k);
show("hostAdd before", () => hostAdd(1));
show("api before", () => api.count);
console.log(typeof k, typeof hostAdd, typeof api);

// Set, then read: each use reads the property now.
G.k = 7;
G.hostAdd = (a: number): number => a + 1;
G.mode = "first";
G.api = {
  name: "api",
  count: 1,
  add: (a: number, b: number): number => a + b,
  inner: { level: 3, label: (): string => "inner" },
};
console.log(k, hostAdd(1), hostAdd(k), mode);
console.log(typeof k, typeof hostAdd, typeof api, typeof api.add);
console.log(api.name, api.count, api.add(2, 3), api.inner.level, api.inner.label());

// A later write through the global object is visible through the binding.
G.k = 8;
G.mode = "second";
console.log(k, mode);

// Writes through the binding land on the global object.
mode = "third";
api.count = 5;
api.inner.level = 9;
console.log(G.mode, mode, api.count, api.inner.level);

// An `any` global is the live object: compound, element, ++ and delete
// writes land on it.
G.bag = { n: 1, list: [1] };
bag.n += 2;
bag.n++;
bag["m"] = 5;
delete bag.list;
console.log(JSON.stringify(G.bag), bag.n);

// Replacing the function replaces what the declared name calls.
G.hostAdd = (a: number): number => a * 10;
console.log(hostAdd(4));
[1, 2].forEach((n) => console.log("each", hostAdd(n)));

// The corpus runs as ES modules (strict code): assigning a name nothing
// set throws; the sloppy-script form that creates it is pinned in
// packages/compiler/test/wasm-ambient-globals.test.ts.
show("write unset", () => {
  unsetYet = 3;
  return unsetYet;
});
console.log(typeof unsetYet, "unsetYet" in G);

// Builtins are untouched.
console.log(Math.max(k, 2), typeof console.log);
