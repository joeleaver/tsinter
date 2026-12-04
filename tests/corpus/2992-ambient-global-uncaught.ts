// @exit: 1
// Reading an ambient global nothing set, with no catch around it, ends the
// program with Node's uncaught ReferenceError (exit 1); everything printed
// before it still matches.
declare const neverSet: number;
declare function setLater(): string;

(globalThis as unknown as Record<string, unknown>).setLater = (): string => "set";
console.log("before", setLater());
console.log("value", neverSet + 1);
console.log("not reached");
