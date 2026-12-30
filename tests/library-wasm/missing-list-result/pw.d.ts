declare module "pw" {
  export function put_bytes(b: Uint8Array): void;
  export function report(code: number, text: string): void;
}
