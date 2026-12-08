// Integrity levels of typed arrays in sloppy code (SEMANTICS.md S156): a
// file with no module syntax runs as CommonJS, where a refused element or
// `length` store is skipped silently (the assignment still answers its
// right-hand side). The array mutators throw in both modes, after the same
// partial effects as in strict code.

const run = (label: string, f: () => string): void => {
  try {
    console.log(label, "ok", f());
  } catch (e) {
    console.log(label, (e as Error).name, (e as Error).message);
  }
};

const a: number[] = [1, 2, 3];
Object.freeze(a);
run("set", () => { const v = (a[0] = 9); return `${v} ${JSON.stringify(a)}`; });
run("set past end", () => { a[5] = 9; return JSON.stringify(a); });
run("length", () => { a.length = 0; return JSON.stringify(a); });
run("destructure", () => { [a[0], a[1]] = [7, 8]; return JSON.stringify(a); });
run("push", () => String(a.push(1)));
run("pop", () => String(a.pop()));
run("sort", () => JSON.stringify(a.sort()));
run("fill", () => JSON.stringify(a.fill(1)));
run("reverse", () => JSON.stringify(a.reverse()));

const s: number[] = [1, 2, 3, 4];
Object.seal(s);
s[0] = 0;
s[4] = 5;
s.length = 2;
console.log(JSON.stringify(s));
// Sealed: shift moves the elements down, then its delete throws.
run("sealed shift", () => String(s.shift()));
console.log(JSON.stringify(s));
run("sealed splice", () => JSON.stringify(s.splice(1, 2)));
console.log(JSON.stringify(s));

const p: string[] = ["x"];
Object.preventExtensions(p);
p[0] = "y";
p[1] = "z";
console.log(JSON.stringify(p), Object.isFrozen(p), Object.isSealed(p), Object.isExtensible(p));
run("pe unshift", () => String(p.unshift("w")));
run("pe splice at end", () => JSON.stringify(p.splice(1, 0, "v")));
console.log(JSON.stringify(p), p.pop(), JSON.stringify(p), Object.isFrozen(p));
