// A tagged template's strings array is frozen (SEMANTICS.md S080's
// 2026-12-08 amendment, S156), and dynamic code sees it frozen: every way
// the array reaches an `any` or `unknown` slot answers Object.isFrozen,
// isSealed and isExtensible as Node does. An unrelated string[] beside it
// stays extensible.
export {};

function tag(strings: TemplateStringsArray, ...values: number[]): TemplateStringsArray {
  return strings;
}
const site = () => tag`a${1}b`;

const ask = (label: string, d: any): void => {
  console.log(label, Object.isFrozen(d), Object.isSealed(d), Object.isExtensible(d));
};

// Through a cast, a direct `any`, and `unknown`.
const cast: any = site() as unknown as string[];
ask("cast", cast);
const direct: any = site();
ask("direct", direct);
const unk: unknown = site();
console.log("unknown", Object.isFrozen(unk), Object.isSealed(unk), Object.isExtensible(unk));

// As an `any` or an `unknown` parameter.
function anyParam(d: any): void {
  ask("any param", d);
}
anyParam(site());
function unknownParam(d: unknown): void {
  console.log("unknown param", Object.isFrozen(d), Object.isSealed(d), Object.isExtensible(d));
}
unknownParam(site());

// A tag whose strings parameter is `any`, and one taking an `any[]` rest.
function anyTag(s: any, ...values: number[]): void {
  ask("any tag", s);
}
anyTag`c${2}d`;
function restTag(...args: any[]): void {
  ask("rest tag", args[0]);
}
restTag`e${3}f`;

// Inside an `any[]` and inside an object.
const arr: any[] = [site()];
console.log("in any[]", Object.isFrozen(arr[0]), Object.isExtensible(arr[0]));
const obj: any = { s: site() };
console.log("in object", Object.isFrozen(obj.s), Object.isExtensible(obj.s));

// An empty template: one empty span, still frozen.
const empty: any = tag``;
console.log("empty", empty.length, Object.isFrozen(empty), Object.isSealed(empty), Object.isExtensible(empty));

// Nested in a typed array of arrays: the inner view answers frozen, the
// outer array is an ordinary extensible one.
const nested: (readonly string[])[] = [site()];
const n: any = nested;
ask("nested inner", n[0]);
ask("nested outer", n);

// An unrelated string[], empty or not, is extensible and stays writable.
const plain: string[] = ["x"];
const p: any = plain;
ask("unrelated", p);
const none: string[] = [];
const q: any = none;
ask("unrelated empty", q);
q.push("y");
console.log("unrelated after push", none.length, none[0]);

// The site's array is unchanged and the same object at each evaluation.
console.log("site", site().join("|"), site().length, site() === site());
