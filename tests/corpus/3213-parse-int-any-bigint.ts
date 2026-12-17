// The same conversions in a program that can hold a BigInt: a BigInt text
// is its decimal digits, a BigInt radix is a TypeError (GH #623, GH #187).
const big = 10n ** 20n;
const x: any = big;
console.log(parseInt(x), parseInt(x, 16));
const o: any = { valueOf() { return 8; } };
console.log(parseInt("17", o));
try { parseInt("1", 2n as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const S: any = String;
console.log(S(big), S(Symbol("b")));
