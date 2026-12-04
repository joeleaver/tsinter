// A typed function stored on a dynamic object (Playweft bridge.ts:60): its
// `number[]` parameters are the very arrays dynamic code passed in. The
// function iterates them through an array literal at the head of a
// `for…of`, beside a fresh `[]` and a `contacts ?? []`. The literal's
// elements are typed `number[]` slots, which never hold a dynamic value,
// but the literal is a temporary only the loop reads, so it is built as
// the array Node builds, each element the caller's own array
// (SEMANTICS.md S125 amendment (M), part A). A second boxed function
// writes through its parameter, and the caller sees the write.
const G = globalThis as any;
const PHASE = 3;

G.register = (name: string, reads: number[], writes: number[], withs: number[], without: number[], phase?: number, contacts?: number[]): number => {
  const decl: number[] = [phase ?? PHASE];
  // An empty section keeps its place: a section's position is its identity.
  for (const sec of [reads, writes, withs, without, [], contacts ?? []]) {
    decl.push(sec.length);
    for (const id of sec) decl.push(id);
  }
  console.log(name, decl.join(","));
  return decl.length;
};

G.fill = (out: number[]): void => {
  out.push(9);
  out[0] = 7;
};

const box: any = { ids: [1, 2] };
box.ids.push(5); // the program writes dynamic values
console.log(G.register("move", box.ids, [3], [], [4]));
console.log(G.register("hit", [], [4], [1, 2], [], 1, [7, 8]));
G.fill(box.ids);
console.log(box.ids);
console.log(G.register("again", box.ids, box.ids, [], []));
