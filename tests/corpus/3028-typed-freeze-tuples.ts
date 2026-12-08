// Integrity levels of tuples and of records held in fields (SEMANTICS.md
// S156): a tuple is frozen through any reference to it, its messages name
// '[object Array]', and a union answers per arm.
export {};

type V3 = [number, number, number];
interface Hit { point: V3; normal: V3; name: string }

const err = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, e instanceof TypeError, (e as Error).message);
  }
};

const end: V3 = [1, 2, 3];
const frozenEnd = Object.freeze(end);
console.log("tuple", frozenEnd === end, Object.isFrozen(end), Object.isSealed(end), Object.isExtensible(end));
err("tuple write", () => { end[1] = 9; });
console.log("tuple kept", end[0], end[1], end[2]);

const h: Hit = { point: [0, 1, 2], normal: [0, 0, 1], name: "floor" };
Object.freeze(h.point);
err("held tuple", () => { h.point[0] = 5; });
h.normal[2] = -1;
h.name = "wall";
console.log("record still open", h.normal[2], h.name, Object.isFrozen(h), Object.isFrozen(h.point));

const s: V3 = [4, 5, 6];
Object.seal(s);
s[0] = 40;
console.log("sealed tuple", s[0], Object.isFrozen(s), Object.isSealed(s));

function pick(flag: boolean): Hit | undefined {
  return flag ? h : undefined;
}
const maybe = pick(true);
const none = pick(false);
console.log("union", Object.isFrozen(maybe), Object.isFrozen(none), Object.isExtensible(none));
Object.preventExtensions(maybe);
console.log("union after", Object.isExtensible(maybe), Object.isSealed(maybe));
console.log("freeze undefined", Object.freeze(none));
