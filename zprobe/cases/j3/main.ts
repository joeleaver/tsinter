import manifest from "./m.json" with { type: "json" };
interface Entry { slug: string; name: string; wave: 1 | 2 | 3 | 4 | "blocked"; status: "self_serve" | "blocked" }
interface Manifest { schemaVersion: 1; verifiedAt: string; entries: Entry[] }
export const R = manifest as Manifest;
export const CAND = R.entries.filter((e) => e.status === "self_serve").map((e) => e.slug);
console.log(CAND.join(","), R.entries.map((e) => String(e.wave)).join(","));
console.log(JSON.stringify(R.entries[1]));
