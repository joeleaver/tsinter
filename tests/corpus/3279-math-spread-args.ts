// Math.hypot with a spread, and Math.max / Math.min with a spread beside
// other arguments or several spreads: each spread is read out at its own
// place, left to right.
const xs: number[] = [4, -2, 9];
const ys: number[] = [11, -5];
const none: number[] = [];
console.log(Math.max(0, ...xs), Math.min(...xs, 1), Math.max(...xs, ...ys), Math.min(3, ...ys, ...xs, 2));
console.log(Math.max(0, ...none), Math.min(...none, 1), Math.max(...none, ...none), Math.hypot(...none));
const side: [number, number, number] = [2, 3, 6];
console.log(Math.hypot(...side), Math.hypot(...[3, 4]), Math.hypot(...xs, 0.1, ...ys), Math.hypot(0.1, ...new Float64Array([0.2, 0.3])));
console.log(Math.hypot(...[NaN], Infinity), Math.hypot(...xs, NaN), 1 / Math.max(-0, ...[0]), 1 / Math.min(...[0], -0));
console.log(Math.max(...ys, ys.push(50)), Math.max(ys.push(60), ...ys), ys.length);
const byName: Record<string, number[]> = {};
try {
  console.log(Math.max(0, ...byName["a"]!));
} catch (e) {
  console.log(String(e));
}
try {
  console.log(Math.max(...byName["a"]!, 0));
} catch (e) {
  console.log(String(e));
}
