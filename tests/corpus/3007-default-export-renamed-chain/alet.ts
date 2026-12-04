// `export default v` of a `let`: the default snapshots 1; the later
// write reaches `v`, never the default.
let v = 1;
export default v;
v = 2;
console.log("alet v", v);
