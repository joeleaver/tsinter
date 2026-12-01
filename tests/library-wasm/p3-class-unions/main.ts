// GH #171: field handles of several classes behind one overloaded `get`,
// narrowed by a literal field and by instanceof, across calls.
import * as pw from "pw";

class Field { readonly kind = "f32"; constructor(readonly at: number) {} }
class Vec3Field { readonly kind = "vec3"; constructor(readonly at: number) {} }
class Shape { hp = 10; constructor(readonly id: number) {} area(): number { return 0; } }
class Ball extends Shape { r = 2; override area(): number { return 3 * this.r * this.r; } }
class Brick extends Shape { r = 5; override area(): number { return this.r * 2; } }
class Wall { readonly solid = true; constructor(readonly id: number) {} }
type Thing = Shape | Ball | Wall;

const store: number[] = [];
for (let i = 0; i < 16; i++) store.push(i * 1.5);
function get(f: Field): number;
function get(f: Vec3Field): number[];
function get(f: Field | Vec3Field): number | number[] {
  if (f.kind === "f32") return store[f.at]!;
  return [store[f.at]!, store[f.at + 1]!, store[f.at + 2]!];
}

const things: Thing[] = [];
export function add(kind: number): void {
  const id = things.length;
  const asShape: Shape = kind === 1 ? new Ball(id) : kind === 2 ? new Brick(id) : new Shape(id);
  things.push(kind === 3 ? new Wall(id) : asShape);
}
function describe(t: Thing): string {
  if (t instanceof Ball) return `ball ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Brick) return `brick ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Wall) return `wall ${t.id} ${t.solid}`;
  return `shape ${t.id} a${t.area()} hp${t.hp}`;
}
function isSame(a: Thing, b: Thing): boolean { return a === b; }
let last: Thing | null = null;
export function step(t: bigint): string {
  const i = Number(t) % things.length;
  const now = things[i]!;
  if (now instanceof Shape) now.hp -= 1;
  const was = last;
  last = now;
  return `${describe(now)}; same ${was !== null && isSame(was, now)}; was ${was === null ? "none" : describe(was)}`;
}
export function read(at: number): void {
  pw.log(`${get(new Field(at))} ${get(new Vec3Field(at)).join(",")}`);
}
