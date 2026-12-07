// A method of a JavaScript object literal answering Object.freeze of a
// fresh literal hands its caller the frozen object itself, as Node does
// (SEMANTICS.md S125 amendment (M), part C; Playweft stdlib.js:796): it is
// frozen, the freeze is shallow, a strict-mode write to it throws, every
// call answers a new object, and a method answering a shared frozen object
// answers that same object at every call.
"use strict";

/** @returns {[number, number, number, number, number, number] | undefined} */
function closestRaw(x) {
  return x > 0 ? [x, x * 2, x + 1, x + 2, x + 3, x / 4] : undefined;
}

const ORIGIN = Object.freeze({ t: 0, distance: 0, point: [0, 0, 0], offset: 0 });

const curve = {
  closest(point) {
    const c = closestRaw(point[0]);
    if (!c) throw new Error("object.curve: this object has no Curve.");
    return Object.freeze({ t: c[0], distance: c[1], point: [c[2], c[3], c[4]], offset: c[5] });
  },
  origin() {
    return ORIGIN;
  },
};

const r = curve.closest([1, 0, 0]);
console.log(r.t, r.distance, r.point, r.offset);
console.log(Object.isFrozen(r), Object.isFrozen(r.point), Object.keys(r).join());

// The freeze is shallow: the nested array still takes writes.
r.point[0] = 42;
r.point.push(7);
console.log(r.point, r.point.length);

// A strict-mode write to the frozen object throws, and changes nothing.
try {
  r.t = 5;
  console.log("no throw");
} catch (e) {
  console.log(e instanceof TypeError, e.message);
}
try {
  r.extra = 1;
  console.log("no throw");
} catch (e) {
  console.log(e instanceof TypeError, e.message);
}
console.log(r.t, "extra" in r, JSON.stringify(r));

// Every call answers a new object; the shared one is the same each time.
const a = curve.closest([2, 0, 0]);
const b = curve.closest([2, 0, 0]);
console.log(a === b, a.t === b.t, a.point === b.point, JSON.stringify(a));
const o1 = curve.origin();
const o2 = curve.origin();
console.log(o1 === o2, o1 === ORIGIN, Object.isFrozen(o1));
o1.point[1] = 9;
console.log(ORIGIN.point, o2.point);
try {
  o2.offset = 1;
} catch (e) {
  console.log(e.constructor.name, ORIGIN.offset);
}

// A missing curve throws from the method, caught by the caller.
try {
  curve.closest([-1, 0, 0]);
} catch (e) {
  console.log(e.message);
}

// A typed array the program writes, beside the dynamic results.
const scratch = [1];
scratch.push(r.t);
scratch.push(a.distance);
console.log(scratch);
