// Ambient globals declared in an included .d.ts, installed on the global
// object by another module (setup.ts), used from this one: calls through a
// declared function and a function-typed const, member reads, member calls
// with a callback, writes through members, a `let` reassigned through the
// binding and through the global object, and a name nothing installed (the
// catchable ReferenceError).
/// <reference path="./globals.d.ts" />
import "./setup.ts";

console.log(hostAdd(1), hostTwice(4), typeof hostAdd, typeof pw);
console.log(pw.name, pw.count, pw.add(2, 3));
pw.register((dt) => console.log("tick", dt + pw.count));
pw.run(10);
pw.count = 5;
pw.run(1);
console.log(pw.inner.level, pw.inner.bump(), pw.inner.bump(), (pw.inner.level = 9), pw.inner.level);

console.log(mode);
(globalThis as unknown as Record<string, unknown>).mode = "b";
console.log(mode);
mode = "c";
console.log((globalThis as unknown as Record<string, unknown>).mode, mode);

try {
  console.log(missing);
} catch (e) {
  console.log((e as Error).name, (e as Error).message);
}
console.log(typeof missing);

const log = (s: string): void => console.log(s);
[1, 2].forEach((n) => log(String(hostAdd(n))));
console.log(Math.max(hostAdd(1), 2));
