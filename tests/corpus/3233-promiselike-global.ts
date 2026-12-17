// A PromiseLike<void> crossing dynamic code both ways: a function put on
// globalThis, called through its ambient declaration and through `any`. The
// promise and the thenable stay themselves, so an await keeps Node's timing.
const ticks = (name: string, n: number): void => { let p = Promise.resolve(); for (let i = 1; i <= n; i++) p = p.then(() => { console.log(name + i); }); };
const native: PromiseLike<void> = Promise.resolve();
const lazy = (n: number): PromiseLike<void> => ({ then(done, failed) {
  console.log("then " + n);
  return new Promise<void>((res) => { setTimeout(res, 1); }).then(done, failed);
} });
(globalThis as any).wait = (n: number): PromiseLike<void> => n === 0 ? native : lazy(n);
async function r(n: number): Promise<void> { return wait(n); }
async function m() {
  ticks("a", 6); wait(9);
  await wait(0); console.log("1");
  await wait(1); console.log("2");
  ticks("b", 6);
  await r(0); console.log("3"); await r(2); console.log("4");
  const w = wait(3); console.log(typeof w); await w; await w; console.log("5");
  wait(4).then(() => { console.log("6"); }, undefined);
  await wait(5).then(() => wait(6)); console.log("7");
  const x: any = wait(0); console.log(typeof x.then); await x;
  const y: any = wait(7); console.log(typeof y.then, y.then.length);
  y.then(() => { console.log("cb"); return undefined; }, null).then(() => { console.log("cb2"); throw new Error("z"); }).then(undefined, (e: any) => { console.log(String(e)); });
  y.then(undefined, 0 ? null : undefined);
}
// Functions from dynamic code as `() => void`, and the other way around.
const slow = async () => { await null; await null; console.log("slow"); };
const dynSlow: any = slow; const dynFive: any = () => 5; const dynBad: any = async () => { throw new Error("B"); };
const go: () => void = dynSlow; const five: () => void = dynFive; const bad: () => void = dynBad;
const typed: () => void = slow; const back: () => unknown = typed;
async function dynamic() {
  ticks("d", 12);
  await go(); console.log("go"); await five(); console.log("five");
  try { await bad(); } catch (e) { console.log("b " + String(e)); }
  ticks("e", 12);
  await back(); console.log("back");
  await Promise.resolve().then(go).finally(go); console.log("chain");
}
m().then(() => { setTimeout(() => { void dynamic(); }, 10); });
declare function wait(n: number): PromiseLike<void>;
