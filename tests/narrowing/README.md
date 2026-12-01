# The narrowing sweep

Generated programs about one question: what happens when a variable's value changes after a test has
narrowed it. [docs/design/narrowing-after-calls.md](../../docs/design/narrowing-after-calls.md) is the design;
this is its unit N0, the measure the later units are held to. Every program is built for the wasm-native lane,
run, and compared with Node's output; what came of it is one word in a checked-in table.

## Running it

It needs a build (`pnpm -r build`), and the whole sweep is for the heavy machine.

    pnpm narrowing gate              # the one command a later unit must pass: nothing right becomes anything else
    pnpm narrowing check             # any difference from the tables fails
    pnpm narrowing check --sweep repros
    pnpm narrowing check --filter 'class/.*\|getter'
    pnpm narrowing run > run.log     # results only, for a change that moves rows on purpose …
    pnpm narrowing record run.log    # … whose tables are then written from that log, never by hand
    pnpm narrowing list              # the tables' counts
    pnpm narrowing show <name>       # one program's text

`gate` fails on a row that was right and is not, on one that became wrong, a trap, a crash or a timeout, and on a
program or row that is missing, new or of other text. A row that got better, or became a named stop from anything
but right, is printed (`CHANGED`) and allowed; `check` fails on those too.

## Where it runs, and how long

| | what | time on nico |
|---|---|---|
| normal suite | `tests/harness/narrowing.test.ts`: every repro and every 1000th program of each other sweep (built from source), the syntax accounting, the tables holding exactly the generator's programs, and the runner's failures (about half the time) | 78 s |
| on demand | `pnpm narrowing gate`: all 26,980 programs | 2,464 s with 12 processes (1,024 s of it `replaced`) |

`SCRIPTC_NARROWING_WORKERS` sets the number of processes; without it, one per core. A process that dies is a `crash`
result, so a machine short of memory shows as regressions: use fewer processes there.

## The classes

| class | |
|---|---|
| right | Node's stdout and exit code, and its stderr when it exits 0 |
| wrong | ran and differs without a word, an uncaught error Node does not throw included |
| stop | ended by name (`tsinter: unsupported …`, exit 1) after printing nothing Node does not print first |
| trap | a wasm trap or a signal |
| refused | the compiler refuses the program by name |
| crash | SC9001, an exception in the compiler, or its process died |
| rejected | does not type-check |
| no-oracle | Node cannot run it, so there is nothing to compare with |
| timeout, oracle-timeout | ours or Node did not finish; tried once more, then reported. Never recorded |

`right` is only ever a positive match: nothing that failed to run, and nothing unrecognised, can be it. A crashed
compiler process is restarted and the program it died on is a `crash`.

## The sweeps

| sweep | programs | source |
|---|---|---|
| repros | by name: the review's B1, M1–M4 and the filed issues | `repros.txt` |
| replaced | a kind of value × a use × a place, the value replaced between test and use | `cross.ts`, `kinds.ts`, `uses.ts` |
| natural | the same, the value *not* replaced | `cross.ts` |
| writers | who replaces it: call, await, getter, setter, callback, loop, … | `cross.ts` |
| slots | uses taken from the syntax tree: one for every expression slot of the parser's node table | `slots.ts` |
| writer-nodes | writers taken from the syntax tree: every node kind that can run code or write | `writer-nodes.ts` |
| random | 1,000 seeded programs that mix them | `random.ts` |

These are items 1, 2, 3, 5 and 6 of the design's section 7. Items 4, 7 and 8 test code that does not exist yet and
belong to the units that write it. `slots.ts` and `writer-nodes.ts` read the tables of the parser that the product
uses: a node kind or slot that TypeScript adds fails `tests/harness/narrowing.test.ts` until it is given programs or
named as one that needs none.

A table (`tables/<sweep>.tsv`) has one row per program: its name, class, and a digest of its text, so a changed
generator cannot pass for the programs that were measured.

## Main's results

Recorded 2026-12-01 on `b1d36816`; `pnpm narrowing list` prints them.

| sweep | programs | right | wrong | stop | trap | refused | crash | rejected |
|---|---|---|---|---|---|---|---|---|
| repros | 62 | 21 | 17 | 11 | 1 | 10 | 2 | |
| replaced | 10,700 | 3,593 | 487 | 2,795 | 526 | 2,943 | 36 | 320 |
| natural | 5,378 | 3,827 | | 8 | | 1,331 | 36 | 176 |
| writers | 4,880 | 1,224 | 324 | 1,240 | 306 | 1,586 | | 200 |
| slots | 2,452 | 729 | 50 | 529 | 121 | 610 | | 413 |
| writer-nodes | 2,508 | 528 | 28 | 451 | 159 | 1,276 | | 66 |
| random | 1,000 | 805 | 63 | 98 | 34 | | | |

The design counts 10,450 replaced programs: the prototype measured four uses (`arith`, `eq-lit`, `key`, `key-lit`: 250
programs) after that run, and they are in the table. Over the other 10,450 the table has the design's numbers (3,563
right, 484 wrong, 2,783 stop, 526 trap, 2,935 refused, 36 crash, 123 rejected), and no row of `replaced`, `natural` or
`writers` differs from the prototype's: 20,958 programs. The design's 2,928 writers programs are likewise the part of
these 4,880 measured first. `repros`, `slots`, `writer-nodes` and `random` are new here.
