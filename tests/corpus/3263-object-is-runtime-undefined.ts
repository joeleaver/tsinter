// GH #665: Object.is where an operand can be undefined or null only at run
// time. Those pairs answered a constant false.
function hide(v: unknown): unknown { return v; }
function hideAny(v: any): any { return v; }

// A dynamic value against undefined and null, in both orders.
const u: unknown = hide(undefined);
const z: unknown = hide(null);
console.log(Object.is(u, undefined), Object.is(undefined, u), Object.is(u, null), Object.is(null, u), Object.is(u, void 0));
console.log(Object.is(z, undefined), Object.is(undefined, z), Object.is(z, null), Object.is(null, z));
const au: any = hideAny(undefined);
const az: any = hideAny(null);
console.log(Object.is(au, undefined), Object.is(null, au), Object.is(undefined, az), Object.is(az, null));
const sym = Symbol("s");
const held: unknown[] = [NaN, 0, -0, "", "undefined", false, hide(10n), hide(sym), hide({ a: 1 }), hide([1]), hide(() => undefined)];
for (const v of held) {
  if (Object.is(v, undefined) || Object.is(undefined, v) || Object.is(v, null) || Object.is(null, v)) console.log("wrong", typeof v);
}
console.log(held.findIndex((v) => Object.is(v, undefined)), [1, u, z].findIndex((v) => Object.is(v, null)));
try {
  throw undefined;
} catch (e) {
  console.log("caught", Object.is(e, undefined), Object.is(null, e));
}

// A union that lowers to a dynamic value, and optional properties.
function dated(k: number): number | Date | undefined { return k > 0 ? k : undefined; }
function datedNull(k: number): number | Date | null { return k > 0 ? k : null; }
console.log(Object.is(dated(0), undefined), Object.is(undefined, dated(1)), Object.is(datedNull(0), null), Object.is(null, datedNull(1)));
type Opts = { n?: number; d?: Date; s?: string | null; u?: unknown };
const none: Opts = {};
const some: Opts = { n: 0, s: null, u: null };
console.log(Object.is(none.n, undefined), Object.is(undefined, none.d), Object.is(none.s, undefined), Object.is(none.u, undefined));
console.log(Object.is(some.n, undefined), Object.is(some.s, undefined), Object.is(null, some.s), Object.is(some.u, null));

// Through a generic.
function isUndef<T>(v: T): boolean { return Object.is(v, undefined); }
function isNull<T>(v: T): boolean { return Object.is(null, v); }
console.log(isUndef(u), isUndef(au), isUndef(dated(0)), isUndef(1), isUndef("s"), isUndef(sym), isUndef(z));
console.log(isNull(z), isNull(az), isNull(datedNull(0)), isNull(1), isNull(u));

// A call typed as returning undefined.
let log = "";
function undef(): undefined { log += "u"; return undefined; }
console.log(Object.is(undef(), undefined), Object.is(undefined, undef()), Object.is(undef(), undef()), Object.is(undef(), null), log);

// An array read past the end holds undefined whatever its element type.
const ns: number[] = [1];
const ss: string[] = [];
const bs: boolean[] = [];
function maybe(k: number): number | undefined { return k > 0 ? k : undefined; }
console.log(Object.is(ns[5], undef()), Object.is(undef(), ss[0]), Object.is(bs[0], undef()), Object.is(ns[0], undef()));
console.log(Object.is(ns[5], ss[0]), Object.is(bs[0], ns[5]), Object.is(ns[0], ss[0]), Object.is(ns[5], ""));
console.log(Object.is(maybe(0), ss[0]), Object.is(bs[0], maybe(0)), Object.is(maybe(1), ss[0]), Object.is(maybe(0), "x"));
console.log(Object.is(bs[0], null), Object.is(null, bs[0]), bs[0] === null, bs[0] !== null);

// Both arguments run once, in order, and the first keeps the value it had.
log = "";
function tick<T>(s: string, v: T): T { log += s; return v; }
console.log(Object.is(tick("a", u), undefined), Object.is(null, tick("b", z)), log);
let slot: unknown = undefined;
function setSlot(): undefined { log += "s"; slot = 1; return undefined; }
console.log(Object.is(slot, setSlot()), Object.is(setSlot(), slot), slot, log);
log = "";
console.log(Object.is(tick("c", ns[5]), tick("d", ss[0])), Object.is(tick("e", ns[0]), tick("f", ss[0])), log);

// A comma's dropped operands run; its result is undefined or null.
log = "";
console.log(Object.is((undef(), undefined), undefined), Object.is(u, (tick("g", 1), undefined)), Object.is((tick("h", 1), null), u), log);
