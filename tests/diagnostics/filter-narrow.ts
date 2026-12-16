// Narrowing filters re-tag one union arm per retained element, through a
// checked narrowing (corpus 3188: inferred and hand-written predicates,
// predicate values). A multi-arm target stays fenced: the union-to-union
// re-tag doesn't exist.
const xs: (string | number | undefined)[] = ["a", 1, undefined];

// Multi-arm narrowing: string | number is not a single arm.
const defined = xs.filter((x) => x !== undefined);
console.log(defined.length);
