import a1 from "./defs/b.json" with { type: "json" };
import type { AppDef } from "./types.ts";
export const DEFS = [a1] as AppDef[];
const C = DEFS.filter((d) => d.slug !== "q");
console.log(JSON.stringify(C[0].methods[0]), C[0] === DEFS[0]);
