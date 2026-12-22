import { note_f64, note_bool, give_f64 } from "pw";

const five = (): number => 5;
const g: () => void = five;
const nothing = (): undefined => { note_f64(0); return undefined; };

export function run(k: number): number {
  const kept = g();
  note_bool(kept === undefined);
  return "a,b,c".split(",", nothing()).length + give_f64(k);
}
