// parseInt in a JavaScript source, where a radix or text of another static
// type converts as it does through `any` (GH #623).
console.log(parseInt("10", { valueOf() { return 16; } }));
const o = { n: 0, valueOf() { this.n++; return 16; }, toString() { this.n += 10; return "20"; } };
console.log(parseInt("10", o), o.n, parseInt(o), o.n, parseInt(o, o), o.n);
/** @param {string | number} x @param {string} [r] */
function f(x, r) { return parseInt(x, r); }
console.log(f("12"), f(3.7), f("11", "2"), parseInt(true, 36), parseInt(false, "36"), parseInt("11", null), parseInt("11", [2]));
class K { valueOf() { return 2; } }
console.log(parseInt("11", new K()));
console.log(parseInt("10", "16"), parseInt(3.9), parseInt(null));
console.log(parseInt([7]), parseInt(["8", 1]));
