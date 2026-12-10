// The program's API, published on the global object by main.ts with
// Object.assign: a `declare const` (not a property of typeof globalThis)
// and two `declare var`s.
interface Api {
  name: string;
  add(a: number, b: number): number;
}
declare const api: Api;
declare const version: string;
declare var first: number;
declare var second: string;
declare function greet(who: string): string;
