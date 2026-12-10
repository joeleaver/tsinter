// Builds the API in TypeScript and publishes it on the global object, the way
// a guest stdlib does for game code that reads `declare const api`.
let made = 0;
const sounds = new Map<string, Sound>();
const impl: Api = {
  field(comp: string, name: string): Field {
    made++;
    return { comp: comp.length, field: name.length, width: 1, kind: "f32", name: comp + "." + name };
  },
  vec3(comp: string, name: string): Vec3Field {
    made++;
    return { comp: comp.length, field: name.length, width: 3, kind: "vec3", name: comp + "." + name };
  },
  sound(name: string): Sound {
    let s = sounds.get(name);
    if (s === undefined) {
      s = { sound: name };
      sounds.set(name, s);
    }
    return s;
  },
  count(): number {
    return made;
  },
};
const G = globalThis as unknown as Record<string, unknown>;
G.api = impl;
export const local: Api = impl;
