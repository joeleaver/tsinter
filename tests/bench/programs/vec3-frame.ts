// Vec3 frame: what a game does per frame; integrate velocity and position, pass the held vec3 to an API member, read it back.
type Vec3 = [number, number, number];
class Body {
  readonly at = new Float64Array(3);
  teleport(p: readonly number[]): void {
    if (p.length !== 3) throw new Error("a vector has three numbers");
    this.at[0] = p[0]!;
    this.at[1] = p[1]!;
    this.at[2] = p[2]!;
  }
  position(): Vec3 {
    return [this.at[0]!, this.at[1]!, this.at[2]!];
  }
}
interface Thing {
  body: Body;
  pos: Vec3;
  vel: Vec3;
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const GRAVITY: Vec3 = [0, -9.8, 0];
const things: Thing[] = [];
for (let i = 0; i < 500; i++) things.push({ body: new Body(), pos: [i, 10, -i], vel: [1, i % 7, 0.5] });
function frame(dt: number): number {
  let low = 0;
  for (const t of things) {
    t.vel = add(t.vel, scale(GRAVITY, dt));
    t.pos = add(t.pos, scale(t.vel, dt));
    if (t.pos[1] < 0) {
      t.pos = [t.pos[0], -t.pos[1], t.pos[2]];
      t.vel = [t.vel[0], -t.vel[1] * 0.8, t.vel[2]];
    }
    t.body.teleport(t.pos);
    const back = t.body.position();
    low += back[1];
  }
  return low;
}
let sum = 0;
for (let f = 0; f < 20_000; f++) sum += frame(1 / 60);
console.log(sum);
