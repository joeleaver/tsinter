// A record union told apart by a member that is `null` on one arm and an
// array on the other, built by JSON.parse (Playweft's controls.ts): the
// `=== null` test reads the member of either arm, and narrows the value so
// that what only the other arm has can be read.
export {};

interface Row {
  readonly set: string;
  readonly slot: string | null;
}
type Read =
  | { readonly rows: Row[]; readonly listening: boolean; readonly enabled: boolean }
  | { readonly rows: null; readonly listening: boolean };

const read = (text: string): Read => JSON.parse(text) as Read;
const list = (text: string): readonly Row[] => {
  const r = read(text);
  if (r.rows === null) throw new TypeError("not a set");
  return Object.freeze(r.rows.map((row) => Object.freeze(row)));
};
const enabled = (text: string): boolean => {
  const r = read(text);
  if (r.rows === null) throw new TypeError("not a set");
  return r.enabled;
};

const texts = [
  '{"rows":[{"set":"walk","slot":null},{"set":"drive","slot":"up"}],"listening":false,"enabled":true}',
  '{"rows":[],"listening":true,"enabled":false}',
  '{"rows":null,"listening":true}',
];
for (const text of texts) {
  console.log(read(text).listening, read(text).rows);
  try {
    const rows = list(text);
    console.log(rows, rows.length, Object.isFrozen(rows), enabled(text));
  } catch (e) {
    console.log(e instanceof TypeError, (e as Error).message);
  }
}

// A member the parsed text leaves out is undefined, not null.
const absent = read('{"listening":true}');
console.log(absent.rows === null, absent.rows === undefined, absent.rows, absent.listening);
