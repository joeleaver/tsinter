// GH #726: element updates through `any` arrays and receivers, the logical
// assignments (&&=, ||=, ??=, which write only when the short-circuit does
// not hold) and ++/-- with ToNumeric, in statement and value position.
const log: string[] = [];
function note<T>(tag: string, v: T): T { log.push(tag); return v; }
function hide(v: any): any { return v; }

// `any` elements: the engine's operators.
const a: any[] = [1, "2", null, undefined, 5n, true];
a[0] += 1; a[1] += 1; a[2] += 1; a[3] += 1; a[4] += 1n; a[5] *= 3;
console.log(a);
const b: any[] = ["5", null, undefined, {}, 3n, "x", false];
b[0]++; b[1]++; b[2]--; b[3]++; b[4]++; b[5]--; b[6]++;
console.log(b.slice(0, 4), b.slice(4));
const c: any[] = ["7"];
const pv = c[0]++;
const qv = ++c[0];
const rv = (c[0] -= hide("2"));
console.log(pv, typeof pv, qv, rv, c);
const n5: any[] = [5n];
n5[0]--;
console.log(n5[0], typeof n5[0]);

// An `any` receiver with string and number keys.
const o: any = hide({ x: 1, s: "a", list: [1, 2] });
o["x"] += 2; o["s"] += "b"; o["n"] ??= 4; o["x"] &&= 0; o["x"] ||= "z";
o.list[1] **= 3; o["list"][0]--;
const ov = (o["m"] ??= "made");
console.log(o, ov);
const ar: any = hide([1, 2]);
ar[1] += 5; ar[2] ??= 0; ar["0"] += 1;
console.log(ar);

// The key converts to a property key at the read and again at the write;
// a short-circuited logical assignment converts it once.
let conversions = 0;
const key: any = { toString() { conversions++; return "k"; } };
const rec: any = hide({ k: 1, e: 0 });
rec[key] += 1;
console.log(rec.k, conversions);
conversions = 0;
rec[key] ??= 5;
console.log(rec.k, conversions);
conversions = 0;
rec[key] &&= 9;
console.log(rec.k, conversions);

// Logical assignment on typed elements.
const u: (number | undefined)[] = [undefined, 2];
u[0] ??= 9; u[1] ??= 8;
const l1 = (u[3] ??= 4);
console.log(String(u[0]), u[1], l1, u.length, String(u[2]));
const zs: number[] = [0, 5, NaN];
zs[0] ||= 3; zs[1] ||= 4; zs[0] &&= 7; zs[1] &&= 0; zs[2] ||= 1;
const l2 = (zs[1] ||= 11);
const l3 = (zs[1] &&= 12);
const l4 = (zs[0] ||= 99);
console.log(zs.join(","), l2, l3, l4);
const names: string[] = ["", "b"];
names[0] ||= "a"; names[1] &&= names[1] + "!"; names[5] ??= "late";
console.log(JSON.stringify(names));
const opt: Record<string, string[] | undefined> = {};
for (const k of ["p", "q", "p"]) (opt[k] ??= []).push(k);
console.log(JSON.stringify(opt));

// The right side runs only when the write happens, after the receiver and
// the key.
const vals: number[] = [0, 1];
function gv(): number[] { log.push("a"); return vals; }
gv()[note("k", 0)] ||= note("v", 5);
gv()[note("k", 1)] ||= note("v", 6);
gv()[note("k", 0)] &&= note("v", 7);
gv()[note("k", 1)] ??= note("v", 8);
console.log(vals.join(","), log.splice(0).join(" "));
const anyv: any[] = [null, 0];
hide(anyv)[note("k", 0)] ??= note("v", "x");
hide(anyv)[note("k", 1)] ??= note("v", "y");
console.log(anyv, log.splice(0).join(" "));
