// GH #623 item 1: Array.prototype.join on a static array with an `any`
// separator converts it at run time, as Node does: undefined is ",", any
// other value is ToString(separator) — a number, null, a BigInt, an
// object through its own toString (ToPrimitive's string hint, so toString
// before valueOf) — and a symbol, or an object whose toString answers one,
// is Node's "Cannot convert a Symbol value to a string" TypeError, thrown
// even when the array is empty. The receiver is evaluated first.
export {};

function show(label: string, f: () => unknown): void {
  try {
    console.log(label, f());
  } catch (e: any) {
    console.log(label, `${e.name}: ${e.message}`);
  }
}

const anySym: any = Symbol("s");
const anyNum: any = 7;
const anyBig: any = 10n;
const anyUndef: any = undefined;
const anyNull: any = null;
const anyBool: any = false;
const anyStr: any = "--";
const anyObj: any = { toString() { return "-o-"; } };
const anyBoth: any = { valueOf() { return 1; }, toString() { return "+t+"; } };
const anyPlain: any = {};
const anyArr: any = [1, 2];
const anyStrSym: any = { toString() { return Symbol("x"); } };

const nums = [1, 2, 3];
const strs = ["a", "b"];
const flags = [true, false];
const bigs = [1n, 2n];
const maybe: (string | undefined)[] = ["p", undefined, "q"];

show("sym", () => nums.join(anySym));
show("empty sym", () => ([] as number[]).join(anySym));
show("num", () => nums.join(anyNum));
show("big", () => strs.join(anyBig));
show("undef", () => nums.join(anyUndef));
show("null", () => nums.join(anyNull));
show("bool", () => flags.join(anyBool));
show("str", () => strs.join(anyStr));
show("obj", () => nums.join(anyObj));
show("both", () => strs.join(anyBoth));
show("plain", () => strs.join(anyPlain));
show("arr", () => strs.join(anyArr));
show("strsym", () => strs.join(anyStrSym));
show("bigs", () => bigs.join(anyObj));
show("maybe", () => maybe.join(anyNum));

const log: string[] = [];
const loud: any = { toString() { log.push("sep.toString"); return "/"; } };
function recv(): number[] {
  log.push("receiver");
  return [4, 5];
}
console.log(recv().join(loud), log.join(" > "));
