// GH #656: exec() and match() results shared with dynamic code are real
// match arrays too: `index`, `input` and `groups` survive the crossing,
// whether the result crosses at once or from a typed binding later.
function show(v: any): void {
  console.log(v, v === null ? "-" : v.index, v === null ? "-" : v.input);
}

// exec(), directly into an any.
const re = /(\d)(x)?/;
const ex: any = re.exec("ab1c");
console.log(ex, ex.index, ex.input, ex.groups, ex.length);
console.log(JSON.stringify(ex), Object.keys(ex), Array.isArray(ex));
show(re.exec("none"));

// match() without /g is exec's result; with /g a plain array.
const ma: any = "zz9".match(/(?<d>\d)/);
console.log(ma, ma.groups.d, Object.keys(ma.groups));
const mg: any = "a1b2".match(/\d/g);
console.log(mg, mg.index, Object.keys(mg));

// A typed result, shared later.
const typed = /(?<w>[a-z]+)-(?<n>\d+)/.exec("id: abc-42");
const later: any = typed;
console.log(later);
if (typed !== null) console.log(typed.index, typed[1]);

// Rows of a typed for-of kept in an any[].
const rows: any[] = [];
for (const m of "x=1,y=2".matchAll(/(\w)=(\d)/g)) rows.push(m);
console.log(rows.map((r) => `${r[1]}@${r.index}/${r.input.length}`).join(" "));
console.log(rows[1]);

// A pattern known only at run time, its names included.
function pattern(name: string): RegExp {
  return new RegExp(`(?<${name}>[0-9]+)|(?<other>[a-z]+)`, "g");
}
const dyn: any = [..."ab 12".matchAll(pattern("num"))];
console.log(dyn);
const plain: any = new RegExp("(" + "o" + ")", "g").exec("foo");
console.log(plain);

// Duplicate names in alternatives: the one that took part.
const dup: any = [..."ab".matchAll(/(?<y>a)|(?<y>b)/g)];
console.log(dup[0].groups, dup[1].groups, dup[1]);

// Typed printing of a match in the same program.
const m2 = "q7".match(/(\d)/);
console.log(m2);
