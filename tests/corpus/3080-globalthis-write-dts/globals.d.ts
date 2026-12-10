// The program's own ambient globals: nothing defines them until main.ts
// writes them through `globalThis.k = v`.
declare var installed: (who: string) => string;
declare var counter: number;
declare function wait(seconds: number): string;
declare var label: string;
declare var maybe: number | undefined;
declare var hook: ((n: number) => void) | undefined;
