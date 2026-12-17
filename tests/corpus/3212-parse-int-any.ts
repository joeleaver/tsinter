// parseInt and Number.parseInt over `any` arguments: ToString of the text
// (an object's toString before its valueOf), ToNumber of the radix (valueOf
// first), both after every argument is evaluated and the text's first; a
// symbol, a throwing toString and an object with no primitive throw as in
// Node (GH #623).
const log: string[] = [];
const o: any = { toString() { log.push("toString"); return "0x1f"; }, valueOf() { log.push("valueOf"); return 7; } };
const r: any = { valueOf() { log.push("radix.valueOf"); return 16; }, toString() { log.push("radix.toString"); return "8"; } };
function radixFn(): number { log.push("radix expr"); return 16; }
console.log(parseInt(o), log.join(","));
log.length = 0;
console.log(parseInt(o, radixFn()), log.join(","));
log.length = 0;
console.log(parseInt(o, r), log.join(","));
log.length = 0;
console.log(parseInt("ff", r), Number.parseInt("ff", r), log.join(","));
const vals: any[] = ["  12px", -0, 1e21, 0.0000005, [], [" 9", 1], null, undefined, true, "", "-0x10", NaN, Infinity];
console.log(vals.map((v) => parseInt(v)).join(" "));
console.log(vals.map((v) => Number.parseInt(v, 36)).join(" "));
const radixes: any[] = [undefined, null, "16", 2.9, -1, 37, 1, 0, true, [16], "x"];
console.log(radixes.map((x) => parseInt("101", x)).join(" "));
try { parseInt(Symbol("s") as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { parseInt("1", Symbol("r") as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const bad: any = { toString() { throw new Error("boom"); } };
try { parseInt(bad); } catch (e) { console.log("caught", (e as Error).message); }
class Both {
  toString(): string {
    return "77";
  }
  valueOf(): number {
    return 8;
  }
}
const both: any = new Both();
console.log(parseInt(both), parseInt("11", both));
const bytes: any = Buffer.from("42abc");
console.log(parseInt(bytes), parseInt("11", new Uint8Array([7]) as any));
const none: any = { toString() { return {}; }, valueOf() { return {}; } };
try { parseInt(none); } catch (e) { console.log((e as Error).name, (e as Error).message); }
try { parseInt("1", none); } catch (e) { console.log((e as Error).name, (e as Error).message); }
