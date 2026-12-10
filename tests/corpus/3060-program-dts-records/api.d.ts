// A project's API written as a declaration file with no JavaScript beside it
// (Playweft's pw-engine.d.ts shape): every value of these types is made by
// the program's own TypeScript, so they compile like types declared in .ts.
declare interface Field {
  readonly comp: number;
  readonly field: number;
  readonly width: 1;
  readonly kind: string;
  readonly name: string;
}
declare interface Vec3Field {
  readonly comp: number;
  readonly field: number;
  readonly width: 3;
  readonly kind: string;
  readonly name: string;
}
declare interface Sound {
  readonly sound: string;
}
declare interface Blueprint {
  readonly blueprint: string;
  readonly id?: string;
}
declare interface Clock {
  get seconds(): number;
  readonly rate: number;
}
declare interface Api {
  field(comp: string, name: string): Field;
  vec3(comp: string, name: string): Vec3Field;
  sound(name: string): Sound;
  count(): number;
}
declare const api: Api;
