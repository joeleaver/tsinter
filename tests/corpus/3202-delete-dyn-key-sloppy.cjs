// GH #604: sloppy JavaScript (CommonJS)'s `delete o[k]` with an object key on a frozen
// object answers false (no TypeError), the key converted through toString.
const frozen = JSON.parse('{"a":1}');
Object.freeze(frozen);
const byName = "a";
const byObject = { toString() { return "a"; } };
console.log(delete frozen[byName], delete frozen[byObject], frozen);
const open = { a: 1, b: 2 };
console.log(delete open[byObject], open);
