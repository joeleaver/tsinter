// SEMANTICS.md S155: in library mode a console call that runs before the
// program put its console on globalThis stops by name; after, it reaches
// the program's console.
import * as pw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
export function install(): void {
  G.console = { log: (m?: unknown): void => pw.log("I " + String(m)) };
}
export function say(m: string): void {
  console.log(m);
}
