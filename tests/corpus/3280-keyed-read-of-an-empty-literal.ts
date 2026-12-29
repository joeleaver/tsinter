// `fields[k]` in a generic function, where one instance's record is a literal
// `{}` (GH #1168): no key is there, so the loop adds nothing.
function make<F extends { [k: string]: string }>(fields: F): number {
  let n = 0;
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) n++;
  return n;
}
console.log(make({}), make({ a: "x" }));

// The shape of a library that takes named fields, some of them none at all.
function define<F extends Record<string, { t: string }>>(name: string, fields: F) {
  const out: string[] = [];
  for (const k of Object.keys(fields)) {
    const f = fields[k];
    if (f === undefined) throw new Error("no " + k);
    out.push(k + ":" + f.t);
  }
  return { name, fields, text: out.join() };
}
const ready = define("ready", {});
const hit = define("hit", { by: { t: "u8" }, at: { t: "f32" } });
console.log(ready, hit, JSON.stringify(ready), hit.fields.by.t);
