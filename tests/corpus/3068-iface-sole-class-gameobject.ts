// A game-object handle in the shape of Playweft's PwObject (SEMANTICS.md
// S157): an interface whose one implementing class keeps its state in
// private fields, answers `exists` through `#idx in o`, freezes itself,
// and hands itself to callbacks typed by the interface.
export {};

interface NumberField { readonly kind: "number"; readonly name: string }
interface TextField { readonly kind: "text"; readonly name: string }
interface ChoiceField<Names extends string> { readonly kind: "choice"; readonly name: string; readonly names: Names[] }

interface PwObject {
  readonly index: number;
  readonly exists: boolean;
  readonly name: string;
  get(field: NumberField): number;
  get(field: TextField): string;
  get<Names extends string>(field: ChoiceField<Names>): Names;
  set(field: NumberField, value: number): void;
  set(field: TextField, value: string): void;
  each(fn: (self: PwObject, n: number) => void): number;
  destroy(): void;
}

const live: (GameObject | null)[] = [];

class GameObject implements PwObject {
  #idx: number;
  #nums = new Map<string, number>();
  #texts = new Map<string, string>();
  note = "";
  constructor(idx: number) {
    this.#idx = idx;
    Object.freeze(this);
  }
  static spawn(): GameObject {
    const o = new GameObject(live.length);
    live.push(o);
    return o;
  }
  static isLive(o: PwObject): boolean {
    return #idx in o && live[o.#idx] === o;
  }
  get index(): number {
    return this.#idx;
  }
  get exists(): boolean {
    return GameObject.isLive(this);
  }
  get name(): string {
    return "obj#" + this.#idx;
  }
  get(field: NumberField): number;
  get(field: TextField): string;
  get<Names extends string>(field: ChoiceField<Names>): Names;
  get(field: NumberField | TextField | ChoiceField<string>): number | string {
    if (field.kind === "number") return this.#nums.get(field.name) ?? 0;
    if (field.kind === "text") return this.#texts.get(field.name) ?? "";
    return field.names[this.#idx % field.names.length];
  }
  set(field: NumberField, value: number): void;
  set(field: TextField, value: string): void;
  set(field: NumberField | TextField, value: number | string): void {
    if (field.kind === "number" && typeof value === "number") this.#nums.set(field.name, value);
    else if (field.kind === "text" && typeof value === "string") this.#texts.set(field.name, value);
  }
  each(fn: (self: PwObject, n: number) => void): number {
    let n = 0;
    for (const o of live) {
      if (o !== null) fn(o, n++);
    }
    return n;
  }
  destroy(): void {
    live[this.#idx] = null;
  }
}

const hp: NumberField = { kind: "number", name: "hp" };
const title: TextField = { kind: "text", name: "title" };
const team: ChoiceField<"red" | "blue" | "green"> = { kind: "choice", name: "team", names: ["red", "blue", "green"] };

const objs: PwObject[] = [GameObject.spawn(), GameObject.spawn(), GameObject.spawn()];
objs[0].set(hp, 10);
objs[1].set(hp, 25);
objs[2].set(title, "boss");
for (const o of objs) {
  const t: "red" | "blue" | "green" = o.get(team);
  console.log(o.name, o.index, o.get(hp), JSON.stringify(o.get(title)), t, o.exists);
}

const first: PwObject = objs[0];
const seen: string[] = [];
const count = first.each((self, n) => {
  self.set(hp, self.get(hp) + n);
  seen.push(self.name);
});
console.log(count, seen.join(","), objs.map((o) => o.get(hp)).join(" "));

objs[1].destroy();
console.log(objs.map((o) => o.exists).join(" "), first.each(() => {}));
console.log(GameObject.isLive(objs[0]), Object.isFrozen(objs[2]));
console.log(objs[0] === live[0], objs[1] instanceof GameObject);
try {
  (objs[2] as GameObject).note = "x";
  console.log("written");
} catch (e) {
  console.log(e instanceof TypeError, JSON.stringify((objs[2] as GameObject).note));
}
