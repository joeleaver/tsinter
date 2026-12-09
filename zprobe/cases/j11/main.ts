import a1 from "./defs/b.json" with { type: "json" };
import type { AppDef } from "./types.ts";
export const DEFS = [a1] as AppDef[];
console.log(JSON.stringify(DEFS[0].methods[0]));
