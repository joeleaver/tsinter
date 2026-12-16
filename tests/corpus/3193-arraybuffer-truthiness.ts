// An ArrayBuffer is an object, so it is truthy whatever its length: in a
// condition, under !, && and ||, and as a filter(Boolean) element.
const empty = new ArrayBuffer(0);
const four = new ArrayBuffer(4);
if (empty) console.log("empty buffer is truthy");
if (!four) console.log("unreachable");
else console.log("four-byte buffer is truthy");
console.log(!empty, !!four);
console.log((empty && four).byteLength, (empty || four).byteLength);
const n = four ? four.byteLength : -1;
console.log(n);

const bufs: ArrayBuffer[] = [empty, four, new ArrayBuffer(2)];
const kept = bufs.filter(Boolean);
console.log(kept.length, kept.map((b) => b.byteLength).join(","));

// The union arm answers the same way: only undefined drops.
const maybe: (ArrayBuffer | undefined)[] = [undefined, empty, undefined, four];
console.log(maybe.filter(Boolean).length);
