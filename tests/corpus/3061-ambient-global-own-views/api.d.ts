// A program-owned API (no JavaScript beside it) whose methods hand back
// records and arrays the program made.
declare interface Slot {
  name: string;
  count: number;
}
declare interface Registry {
  slot(name: string): Slot;
  all(): Slot[];
  readonly last: Slot | undefined;
  readonly first: Slot;
}
declare const registry: Registry;
