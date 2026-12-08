declare module "pw" {
  export function put_f64s(b: Float64Array): void;
  export function note_f64(x: number): void;
  export function report(code: number, text: string): void;
}
