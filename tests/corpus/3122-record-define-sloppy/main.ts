// SEMANTICS.md S160: in sloppy code a write to a read-only defined key and
// a delete of a non-configurable one are skipped, as Node skips them.
const r: Record<string, number> = { a: 1 };
Object.defineProperty(r, "ro", { value: 7, enumerable: true });
Object.defineProperty(r, "nc", { value: 1, writable: true, enumerable: true });
r["ro"] = 8;
r["nc"] = 2;
delete r["ro"];
delete r["nc"];
delete r["a"];
console.log(r, Object.keys(r), r["ro"], r["nc"]);
const k = "ro";
r[k] = 9;
console.log(r[k], JSON.stringify(r));
