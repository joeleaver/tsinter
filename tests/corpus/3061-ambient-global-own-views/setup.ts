// Builds the registry in TypeScript and publishes it on the global object,
// with a class instance beside it.
export class CounterImpl {
  n = 0;
  bump(): number {
    return ++this.n;
  }
}
const slots: Slot[] = [];
const counter = new CounterImpl();
function slot(name: string): Slot {
  for (const s of slots) if (s.name === name) return s;
  const s: Slot = { name, count: 0 };
  slots.push(s);
  return s;
}
slot("coin");
const impl: Registry = {
  slot,
  all: (): Slot[] => slots,
  last: undefined,
  first: slots[0]!,
};
const G = globalThis as unknown as Record<string, unknown>;
G.registry = impl;
G.counter = counter;
declare global {
  const counter: CounterImpl;
}
export const mine = { slots, counter };
