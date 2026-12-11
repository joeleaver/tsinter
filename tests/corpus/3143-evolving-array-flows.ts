function holes(): void {
  const xs = [];
  xs.push(1);
  xs[4] = 5;
  console.log(xs.length, xs[2], xs.join("-"), 2 in xs);
  const zs = [];
  zs.push(1);
  zs.length = 3;
  console.log(zs.length, 1 in zs, zs.join());
}
holes();
const addAny = (a: any[]): void => { a.push("s"); };
function viaAny(): void {
  const xs = [];
  xs.push(1);
  addAny(xs);
  console.log(xs.join(), xs.length);
}
viaAny();
function viaWider(): void {
  const ys = [];
  ys.push("a");
  const zs: (string | number)[] = ys;
  zs.push(3);
  console.log(ys.join(), zs === ys);
}
viaWider();
function wider(): readonly (number | string)[] {
  const xs = [];
  xs.push(1);
  return xs;
}
console.log(wider().join());
