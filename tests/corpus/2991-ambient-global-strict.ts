// Ambient globals in a module (strict code): a `declare global` block names
// properties of the global object. In strict code, assigning a name nothing
// set throws the catchable ReferenceError instead of creating it; once
// something set it, the assignment writes it.
export {};

declare global {
  var gcount: number;
  function gname(): string;
}

const G = globalThis as unknown as Record<string, unknown>;

function show(what: string, f: () => unknown): void {
  try {
    console.log(what, f());
  } catch (e) {
    console.log(what, "threw", (e as Error).name, (e as Error).message);
  }
}

show("read unset", () => gcount);
show("call unset", () => gname());
show("write unset", () => {
  gcount = 1;
  return gcount;
});
console.log(typeof gcount, "gcount" in G);

G.gcount = 2;
G.gname = (): string => "named";
console.log(gcount, gname());
gcount = 5;
console.log(G.gcount, gcount + 1);
show("after", () => `${gname()} ${gcount}`);
