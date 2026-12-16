// GH #616: the `+` operator's ToPrimitive (the default hint: valueOf, then
// toString) takes a symbol or BigInt answer as the primitive it is. A
// string on either side then concatenates — a BigInt as its decimal text,
// a symbol as Node's "Cannot convert a Symbol value to a string" — and
// otherwise ToNumeric runs: a symbol is "Cannot convert a Symbol value to a
// number", two BigInts add, a BigInt beside a number is "Cannot mix BigInt
// and other types". GH #600: parseInt / parseFloat ToString their argument.
export {};

function show(label: string, f: () => unknown): void {
  try {
    console.log(label, f());
  } catch (e: any) {
    console.log(label, `${e.name}: ${e.message}`);
  }
}

const symTs: any = { toString() { return Symbol("s"); } };
const bigTs: any = { toString() { return 10n; } };
const symVo: any = { valueOf() { return Symbol("v"); } };
const bigVo: any = { valueOf() { return 10n; } };
const plain: any = {};
const sym: any = Symbol("r");
const big: any = 5n;
const log: string[] = [];
const loud: any = { valueOf() { log.push("loud.valueOf"); return 1; } };

show("p + symTs", () => "p" + symTs);
show("x + bigTs", () => "x" + bigTs);
show("x + bigVo", () => "x" + bigVo);
show("x + symVo", () => "x" + symVo);
show("symTs + p", () => symTs + "p");
show("1 + symTs", () => 1 + symTs);
show("1 + bigTs", () => 1 + bigTs);
show("bigTs + 1n", () => bigTs + 1n);
show("bigVo + bigVo", () => bigVo + bigVo);
show("plain + big", () => plain + big);
show("sym + 1", () => sym + 1);
show("big + sym", () => big + sym);
show("sym + str", () => sym + "x");
show("[1,2] + 1", () => ([1, 2] as any) + 1);
log.length = 0;
show("symVo + loud", () => symVo + loud);
console.log(log);

let acc: any = "a";
acc += bigTs;
console.log("acc += bigTs", acc);
try {
  acc += symTs;
} catch (e: any) {
  console.log("acc += symTs", e.message);
}
console.log("acc", acc);

const s0: any = Symbol("b");
const hex: any = { toString() { log.push("hex.toString"); return "0x1f"; } };
show("parseInt sym", () => parseInt(s0, 0));
show("parseInt sym no radix", () => parseInt(s0));
show("parseInt obj", () => parseInt(hex));
show("parseFloat sym", () => parseFloat(s0));
show("parseFloat obj", () => parseFloat(hex));
console.log(log);
