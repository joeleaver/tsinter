// The guest-stdlib shape: the host (here, setup.ts) installs functions and
// an API object on the global object; these declarations only type them.
declare function hostAdd(a: number): number;
declare const hostTwice: (a: number) => number;
interface PwApi {
  name: string;
  count: number;
  add(a: number, b: number): number;
  register(cb: (dt: number) => void): void;
  run(dt: number): void;
  inner: { level: number; bump(): number };
}
declare const pw: PwApi;
declare let mode: string;
declare const missing: number;
