// Dual members in sloppy code: a write to a getter-only member is skipped
// silently, as is a write to a frozen data member; a setter still runs on
// a frozen value. CommonJS (package.json here), so the code is sloppy.
interface Knob { scale: number }
let backing = 1;
const ro: Knob = { get scale() { return 2; } };
ro.scale = 3;
console.log(ro.scale);
const rw: Knob = { get scale() { return backing; }, set scale(v: number) { backing = v; } };
const frozen = Object.freeze(rw);
(frozen as Knob).scale = 9;
console.log(frozen.scale, backing);
const data: Knob = Object.freeze({ scale: 4 });
(data as Knob).scale = 5;
console.log(data.scale);
