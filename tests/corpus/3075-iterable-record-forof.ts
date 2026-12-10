// Iterable records: a record type declaring `[Symbol.iterator](): Iterator<T>`
// filled by an object literal's method. for-of runs Node's protocol: one
// GetIterator per loop, next() per step, `done` decides, `value` is read only
// when not done, and return() runs when a `break` leaves the loop early, never
// on exhaustion and never when next() throws.
interface Countdown {
  readonly from: number;
  [Symbol.iterator](): Iterator<number>;
}

const log: string[] = [];
const flush = (label: string): void => {
  console.log(label + ": " + log.join(" "));
  log.length = 0;
};

function countdown(from: number, name: string): Countdown {
  const c: Countdown = {
    from,
    [Symbol.iterator]() {
      log.push(name + ".open");
      let n = c.from;
      return {
        next: () => {
          log.push(name + ".next");
          return n > 0 ? { value: n--, done: false } : { value: undefined, done: true };
        },
        return: () => {
          log.push(name + ".return");
          return { value: undefined, done: true };
        },
      };
    },
  };
  return c;
}

// Exhaustion: no return().
const c3 = countdown(3, "c3");
let total = 0;
for (const v of c3) total += v;
console.log("total", total);
flush("exhaust");

// Early break: return() once, after the last next().
for (const v of c3) {
  console.log("saw", v);
  if (v === 2) break;
}
flush("break");

// continue keeps the loop open; a fresh loop opens a fresh iterator.
for (const v of c3) {
  if (v % 2 === 1) continue;
  console.log("even", v);
}
flush("continue");

// Each loop over the same record calls [Symbol.iterator]() again, and the
// method reads the record's current state.
const c2 = countdown(2, "c2");
for (const a of c2) for (const b of c2) console.log("pair", a, b);
flush("nested same");

// A destructuring head and a pre-declared target.
interface Pairs {
  [Symbol.iterator](): Iterator<[string, number]>;
}
const pairs: Pairs = {
  [Symbol.iterator]() {
    const items: [string, number][] = [["a", 1], ["b", 2]];
    let i = 0;
    return { next: () => (i < items.length ? { value: items[i++]!, done: false } : { value: undefined, done: true }) };
  },
};
for (const [k, v] of pairs) console.log(k, v);
let last = 0;
for (last of countdown(2, "v")) log.push("v=" + last);
console.log("target head", last);
flush("heads");

// A next() that throws: the error propagates and return() is not called.
const faulty: Countdown = {
  from: 1,
  [Symbol.iterator]() {
    let calls = 0;
    return {
      next: () => {
        calls++;
        if (calls === 2) throw new Error("next failed on call " + calls);
        return { value: calls, done: false };
      },
      return: () => {
        log.push("faulty.return");
        return { value: undefined, done: true };
      },
    };
  },
};
try {
  for (const v of faulty) console.log("faulty value", v);
} catch (e) {
  console.log("caught", (e as Error).message);
}
flush("throwing next");

// An endless iterator never finishes on its own; break closes it.
const forever: Countdown = {
  from: 0,
  [Symbol.iterator]() {
    let i = 0;
    return {
      next: () => ({ value: i++, done: false }),
      return: () => {
        log.push("forever.return");
        return { value: undefined, done: true };
      },
    };
  },
};
for (const v of forever) {
  if (v > 2) break;
  log.push("f" + v);
}
flush("doneless");
