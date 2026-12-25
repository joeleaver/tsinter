// `t ?? xs` where the left is a tuple (or a tuple-armed union) and the
// default an array: the result is the array type. The default runs only
// where the left is null or undefined, and is handed on as itself.
type Quat = [number, number, number, number];
interface Pose {
  position: number[];
  rotation: number[];
}

const unit = (v: readonly number[]): Quat => {
  const n = Math.hypot(v[0]!, v[1]!, v[2]!, v[3]!);
  return [v[0]! / n, v[1]! / n, v[2]! / n, v[3]! / n];
};
const own: Pose = { position: [1, 2, 3], rotation: [0, 0, 0, 1] };

const pose = (p: number | undefined, r: readonly number[] | undefined, under: string | null): Pose => {
  const position = p === undefined ? undefined : [p, p, p];
  const rotation = r === undefined ? undefined : unit(r);
  const made = {
    position: position ?? (under === null ? own.position : [0, 0, 0]),
    rotation: rotation ?? own.rotation,
  };
  if (under !== null || position !== undefined || rotation !== undefined) console.log(JSON.stringify(made));
  return made;
};
const a = pose(undefined, undefined, null);
const b = pose(7, [0, 0, 0, 2], null);
const c = pose(undefined, [0, 3, 0, 4], "root");
console.log(a.position === own.position, a.rotation === own.rotation);
console.log(b.rotation === own.rotation, c.position === own.position);
b.rotation[0] = 5;
b.rotation.push(6);
console.log(b, c, own);

// Evaluated once, in order; the default lazily.
const log: string[] = [];
const q = (n: number): [number, number] | undefined => {
  log.push("q" + n);
  return n > 0 ? [n, n] : undefined;
};
const dflt = (): number[] => {
  log.push("d");
  return [0];
};
const boom = (): number[] => {
  throw new Error("not a tuple");
};
const join = (x: number[], y: number[], z: string): string => x.concat(y).join() + z;
console.log(join(q(1) ?? dflt(), q(0) ?? dflt(), "c" + log.push("c")));
console.log(q(2) ?? boom(), q(0) ?? q(4) ?? dflt());
try {
  console.log(q(0) ?? boom());
} catch (e) {
  console.log((e as Error).message);
}
console.log(log.join());

// Each pass takes its own value; the default is the one shared array.
const shared: number[] = [];
const all: number[][] = [];
for (let i = 0; i < 4; i++) {
  const r = q(i % 2) ?? shared;
  r.push(i);
  all.push(r);
}
console.log(all, shared, all[0] === all[2], all[1] === all[3]);
