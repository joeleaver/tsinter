// The number-hint ToPrimitive (valueOf, then toString) of a dynamic value
// takes a symbol or BigInt answer as the primitive it is: unary `+` of
// either is its TypeError, `-` negates a BigInt, the arithmetic operators
// convert the left operand fully before the right (a symbol throws before
// the right's valueOf runs), a BigInt pairs with a BigInt and not with a
// number, and the relational operators compare a BigInt with a number.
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
const sym: any = Symbol("r");
const big: any = 5n;
const log: string[] = [];
const loud: any = { valueOf() { log.push("loud.valueOf"); return 2; } };

show("+symVo", () => +symVo);
show("+bigVo", () => +bigVo);
show("+symTs", () => +symTs);
show("+bigTs", () => +bigTs);
show("+sym", () => +sym);
show("-bigVo", () => -bigVo);
show("-bigTs", () => -bigTs);
show("-symVo", () => -symVo);
show("symVo * 1", () => symVo * 1);
show("bigVo * 1", () => bigVo * 1);
show("bigVo * 2n", () => bigVo * 2n);
show("bigTs * 2n", () => bigTs * 2n);
show("bigVo - big", () => bigVo - big);
show("bigVo ** 2n", () => bigVo ** 2n);
show("symTs ** 2", () => symTs ** 2);
show("bigVo % 3n", () => bigVo % 3n);
show("sym / 2", () => sym / 2);
show("symVo * loud", () => symVo * loud);
show("loud * symVo", () => loud * symVo);
console.log(log);
show("symVo < 1", () => symVo < 1);
show("symTs < 'a'", () => symTs < "a");
show("1 >= symVo", () => 1 >= symVo);
show("bigVo < 1", () => bigVo < 1);
show("bigVo > 1", () => bigVo > 1);
show("bigVo <= 10", () => bigVo <= 10);
show("bigVo < 20n", () => bigVo < 20n);
show("bigTs > big", () => bigTs > big);
show("sym < big", () => sym < big);
show("[3] * 2", () => ([3] as any) * 2);
show("Math.abs(bigVo)", () => Math.abs(bigVo));
show("Math.max(symVo)", () => Math.max(symVo));
// Number(value) is ToNumeric, then a BigInt answer becomes a number;
// a symbol answer is still ToNumber's TypeError.
show("Number(bigVo)", () => Number(bigVo));
show("Number(bigTs)", () => Number(bigTs));
show("Number(big)", () => Number(big));
show("Number(symVo)", () => Number(symVo));
show("Number(sym)", () => Number(sym));
show("map(Number)", () => [bigVo, big, "7"].map(Number));
const NumCtor: any = (1 as any).constructor;
show("ctor Number(bigVo)", () => NumCtor(bigVo));
