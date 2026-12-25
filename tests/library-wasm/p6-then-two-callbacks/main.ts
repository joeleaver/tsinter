// GH #1003: `p.then(a, b)` on a real promise and an awaited `() => void`
// result queue the same job.
import * as pw from "pw";

const ticks = (n: number): void => {
  let p = Promise.resolve();
  for (let i = 1; i <= n; i++) p = p.then(() => pw.log("o" + i));
};
const slow = async (): Promise<void> => { await null; await null; pw.log("slow"); };
const f: () => void = slow;
const nothing: () => void = () => {};

export function fulfilled(): void {
  ticks(5);
  const p: Promise<number> = Promise.resolve(5);
  void p.then((v) => pw.log("a " + v), () => pw.log("b")).then(() => pw.log("next"));
}
export function rejected(): void {
  ticks(5);
  const p: Promise<number> = Promise.reject(new Error("R"));
  void p.then((v) => pw.log("a " + v), (e: unknown) => pw.log("b " + String(e))).then(() => pw.log("next"));
}
export function voidResult(): void {
  ticks(8);
  const run = async (): Promise<void> => {
    await f();
    pw.log("waited");
    await nothing();
    pw.log("not waited");
  };
  void run();
}
export function voidCallbacks(): void {
  ticks(8);
  void Promise.resolve().then(f, f).then(() => pw.log("next"));
}
