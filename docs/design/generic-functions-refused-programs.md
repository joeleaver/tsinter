# Building programs that are refused for a generic function in an `any` slot: parked

GH #870 has two halves. The first, PR #933, repairs programs that build but
silently lose a generic function from an `any`. The second, on this branch,
makes programs build that are refused today (`const f: any = id`, SC1090).
It works, with one known hole, and is parked until a real program needs it
(2026-12-23).

## What is on the branch
- The second lowering for refused programs, the stand-ins that stop when
  called (`mayStop`, `locatedStops`, `stopped*`), and the rows for them
  (`wasm-generic-fn-any-fields.test.ts`, 79 of the 184 GAF rows).
- A void check (`thenables/void-reads.ts`) that a review blocked.

## Why it needs a void check
What a `() => void` function really returned reads as undefined (GH #686). A
refused program that builds would turn a refusal into that silent wrong
answer. The check here lists the forms a read can take, and misses three.
With `const gf: any = id`, `const o = { x: 1 }` and
`const g: () => void = () => o`, these build and print the wrong value:

- text: `` `v=${g()}` ``, `` `v=${await h()}` `` with
  `async function h(): Promise<void> { return g(); }`, and a method's result;
- a function type taken from an `any`:
  `const r: (cb: () => void) => any = ((cb: any) => cb()) as any; r(g)`, also
  where `r` comes from a generic function in an `any`;
- a class that extends Error, with `m(): void { return o as any; }`: read
  through an `any`, thrown, or rejected.

So the check has to be turned around: refuse unless every such result is
provably dropped. The plan below comes from reading only. No code exists.

## Planned rule (asked only where develop refuses)
The program stays refused if a void result that may be a value can come from a function that returns something its type drops (`null` included).

1. **Results.** Every void-typed expression that can carry a program function's result (call, callValue, virtualCall, await, variable, any kind not listed as harmless) is a read, unless its place is known to drop it or pass it on.
   - *Drops:* a hook at the end of `lowerExpr` (exprs/dispatch.ts) marks the lowered node, in a WeakSet on the Lowerer, when its source place is an expression statement, the operand of `void`, the left of a comma or a `for` initializer or update. Parentheses, `as`, `!`, conditional arms, the right of `&&`, `||`, `??` and of a comma take their parent's place. A node copied later loses its mark, so it counts as read.
   - *Passes on:* the result of a function that returns void: read where that function is called. An unmarked void `exprStmt` in a void function counts as this too, so `forEach`'s helper needs no case of its own. In a function that returns a value, or inside a `seqExpr`, an unmarked one is a read.
   - Calls are followed with `reach` (void-results.ts). For other reads, any function that drops a value counts.
2. **Types.** Compare both sides of each conversion through fields, elements, results and parameters. A void function or promise that flows out to a value-giving type is a read. A dynamic function flowing in as void makes calls of void function values count (as `fromDynamic` does, but computed apart: S083 uses that one for programs develop builds). Mutable containers count both ways. Parameters flip the direction. Unknown type kinds count.
3. **Declared void.** A function or method declared `: void` or `: Promise<void>` that returns a value (needs a cast) refuses outright. A class method that returns a void call is a read.
4. **Classes.** An instance type stands for its bases and subclasses: fields and method signatures. Error subclasses always count as meeting dynamic code, thrown or not.

## How it covers the three kinds
- **Template literal:** the call sits unmarked in a `seqExpr`: read (1).
- **Parameter of a function type converted from `any`:** flows out through the flipped direction (2).
- **Error subclass with a void method:** the cast makes it refuse outright (3); its void fields by (4).

## Expected without special cases, to be confirmed by rows
- Refused, though Node drops the result: `p.finally(g)`, `forEach` on a tuple (their helpers run the callback inside a `seqExpr`).
- Timers and emitters take the function at its own type; only a conversion to a dynamic listener counts.
- Not looked at: whether a rejected non-Error always goes through a conversion (throws do: `thrownLift`).

## Left to do
- The code in place of void-reads.ts, with the eight programs above as rows.
- A row that fails if a program that builds today is ever asked.
- How many of the 79 GAF rows the new check refuses.
- S165 (h), and joining this with GH #992's own second lowering of refused
  programs: whichever lands later does that, so that a refused program is
  lowered once more, not twice.

Other bugs such programs can reach: #668, #731, #968, #969, #1007 (S171).
Main risk: rows refused because the lowering copies a marked node, or because
a class with void fields enters an `any`.

## Where to ask for the check
`GenericLowering.isWhole` (calls/generic-lowering.ts:71), today `if (this.mayStop) return !this.losesVoid;`. Make it a condition of its own there; #992 leaves the check out by not asking it. The answer is computed by `noteLostReads`, called once from `voidResultsPass` (void-results.ts:389). Today that function also returns early on `!mayStop`, so a second PR should keep that in mind if `mayStop` changes meaning. Keep it out of `mayGain`, `losesAny` and `lowerToIr`'s result.
