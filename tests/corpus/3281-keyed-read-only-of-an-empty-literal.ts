// The only instance is the literal `{}` (GH #1168).
function make<F extends { [k: string]: string }>(fields: F): number {
  let n = 0;
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) n++;
  return n;
}
console.log(make({}));
