// Built-in functions lower as values only as an array iteration
// method's callback, where the callee is the standard library and
// nothing can observe the function's identity. Every other value use
// keeps its named refusal: stored in a binding, passed to user code,
// compared, placed in an array, a sort comparator, a Map's forEach, and
// the callback form with a thisArg. A Number predicate over a record
// element refuses as its direct call does.
const f = Number.isFinite;
console.log([1].every(f));
function apply(h: (x: number) => number): number {
  return h(-1);
}
console.log(apply(Math.abs));
console.log(Number.isNaN === Number.isNaN);
console.log([parseFloat].length);
console.log([3, 1, 2].sort(Math.max as unknown as (a: number, b: number) => number));
new Map([[1, 2]]).forEach(Math.abs);
console.log(["1"].map(parseInt, null));
console.log([{ a: 1 }].map(Number.isFinite));
