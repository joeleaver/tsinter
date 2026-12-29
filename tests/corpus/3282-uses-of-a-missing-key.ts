// What a program does with the undefined `o[k]` answers for a literal `{}`,
// beside a record that has the key (GH #1168).
function text<F extends { [k: string]: string }>(o: F, k: string): string {
  console.log(o[k], `${o[k]}`, [o[k]], { v: o[k] }, typeof o[k], String(o[k]), o[k] + "!");
  console.log(o[k] ? 1 : 2, o[k] ?? "d", o[k] || "e", !o[k], o[k] === o[k + "z"], o[k] == null);
  const v = o[k];
  let z = "s";
  z = v!;
  const pass = (s: string): string => (s === undefined ? "U" : s);
  console.log(v, z, z === undefined, pass(o[k]!), JSON.stringify({ v: o[k] }), JSON.stringify([o[k]]));
  const r: Record<string, string> = {};
  r[k] = o[k]!;
  console.log(Object.keys(r).length, r[k], r);
  try {
    console.log(o[k]!.length);
  } catch (x) {
    console.log(String(x));
  }
  return o[k]!;
}
const texts = [text({}, "q"), text({ a: "x" }, "a")];
console.log(texts, texts[0] === undefined);

// A key whose type names one value.
function named<F extends { [k: string]: string }>(o: F, k: "a"): boolean {
  return o[k] === undefined && o["b"] === undefined;
}
console.log(named({}, "a"), named({ a: "x" }, "a"));

function call<F extends { [k: string]: () => string }>(o: F, k: string): void {
  try {
    console.log(o[k]!());
  } catch (x) {
    console.log(String(x));
  }
}
call({}, "q");
call({ a: () => "A" }, "a");

function count<F extends { [k: string]: number }>(o: F, k: string): void {
  console.log(o[k]! + 1, o[k] === 0, o[k]! > 0, [o[k]]);
}
count({}, "q");
count({ a: 1 }, "a");

function flag<F extends { [k: string]: boolean }>(o: F, k: string): void {
  console.log(o[k] === false, o[k] === undefined, !o[k], o[k]);
}
flag({}, "q");
flag({ a: true }, "a");

function any<F extends { [k: string]: unknown }>(o: F, k: string): void {
  const v = o[k];
  console.log(v === undefined, typeof v, v);
}
any({}, "q");
any({ a: 1 }, "a");

function list<F extends { [k: string]: number[] }>(o: F, k: string): void {
  const v = o[k];
  console.log(v === undefined, v?.length, v);
}
list({}, "q");
list({ a: [1] }, "a");

function either<F extends { [k: string]: string | number }>(o: F, k: string): void {
  const v = o[k];
  console.log(v === undefined, typeof v, v);
}
either({}, "q");
either({ a: 1 }, "a");
