// Installs the globals globals.d.ts declares, the way a host bridge does.
const G = globalThis as unknown as Record<string, unknown>;
G.hostAdd = (a: number): number => a + 1;
G.hostTwice = (a: number): number => a * 2;
const cbs: ((dt: number) => void)[] = [];
let bumps = 0;
G.pw = {
  name: "pw",
  count: 1,
  add: (a: number, b: number): number => a + b,
  register: (cb: (dt: number) => void): void => {
    cbs.push(cb);
  },
  run: (dt: number): void => {
    for (const cb of cbs) cb(dt);
  },
  inner: { level: 3, bump: (): number => ++bumps },
};
G.mode = "a";
export {};
