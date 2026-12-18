// The bridge: reads host values into fresh arrays.
import * as raw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
function f64sAt(k: number): [number, number, number] {
  const out: [number, number, number] = [raw.give_f64(k), raw.give_f64(k + 1), raw.give_f64(k + 2)];
  return out;
}
G.pw_getVec3 = (idx: number, c: number, f: number): [number, number, number] => f64sAt(idx + c + f);
G.pw_getQuat = (idx: number, c: number, f: number): [number, number, number, number] => [raw.give_f64(idx), raw.give_f64(c), raw.give_f64(f), 1];
