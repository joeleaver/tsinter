# The narrowing sweep

Generated programs about one question: what happens when a variable's value changes after a test has
narrowed it. [docs/design/narrowing-after-calls.md](../../docs/design/narrowing-after-calls.md) is the design;
this is its unit N0, the measure the later units are held to. Every program is built for the wasm-native lane,
run, and compared with Node's output; what came of it is one word in a checked-in table.

## Running it

It needs a build (`pnpm -r build`). The compiler's build (`scripts/compiler-build.mjs`) records how it ended, the
digest of what tsc read and the digest of what it left in `packages/compiler/dist`; a sweep refuses dist unless the
last build finished without errors, from the sources checked out, and dist is still what it left. The whole sweep is
for the heavy machine. A run's log names the sources it was built from, and `record` takes only a log of the built
compiler of the sources checked out.

    pnpm narrowing gate              # the one command a later unit must pass: nothing right becomes anything else
    pnpm narrowing check             # any difference from the tables fails
    pnpm narrowing check --sweep repros
    pnpm narrowing check --filter 'class/.*\|getter'
    pnpm narrowing run > run.log     # results only, for a change that moves rows on purpose …
    pnpm narrowing record run.log    # … whose tables are then written from that log, never by hand
    pnpm narrowing run --changed > run.log          # only the programs whose text has no row or another digest
    pnpm narrowing run --name 'repro|B1-local' > run.log   # only this program: an exact name (| is part of it); one --name each
    pnpm narrowing list              # the tables' counts
    pnpm narrowing show <name>       # one program's text
    pnpm narrowing assert            # narrowing assert mode (unit N1): exit 1 if a check fires

`assert` builds every program with `CompileOptions.narrowingAssert`: the narrowing analysis
(`packages/compiler/src/frontend/narrowing`) runs, and every narrowed read is checked at run time: a read it proves
fresh that holds another member stops with SC9003, a read it calls stale (or after-stale) with SC9004. It prints one
`ASSERT` line per program (its class, then `proven/after-stale/stale/validated` reads, then the SC9003 stop or `-`,
then the SC9004 stop or `-`) and a summary per sweep; it never compares with or writes the tables, whose classes are
of builds without the mode. An SC9003 (a check that *fires*, and the exit status 1) means a proven read was not what
the checker narrowed it to: either a write the analysis missed, or a narrowing that never held (a type predicate or
assertion that lies, a value of another shape from untyped code). Which one it is takes reading the program. An
SC9004 is the analysis right: a replacement it warned of, stopped where it happened, before the wrong value can reach
a later read the analysis rightly proves.

`--overlay` builds every program with `CompileOptions.narrowingOverlay` (unit N3): the checker is asked again with
every stale narrowed read widened, and the reads it needs narrowed are checked. `pnpm narrowing gate --overlay` is
that unit's measure: against the tables (which are of builds without it), nothing right may become wrong, a trap, a
crash or a timeout. A right program that now stops or refuses by name is `LOST`: printed and counted on the END
line, not failed (what the overlay loses that way is N4's to win back). `check --overlay` fails on those too.
`record` refuses the log of such a run.

A run that takes only some programs (`--name`, `--changed` or `--filter`) is a *selected* run: it compares only the
programs it ran, and its log says so (`SELECTION some`, then one `SELECT <sweep> <count>` line per sweep it ran). Its
`record` writes only those programs' rows and keeps every other row as it was, and it refuses, writing no table:

- a log that did not complete: no `END` line, or a sweep with fewer `ROW` lines than its `SELECT` count;
- a row that is a timeout, oracle-timeout or mute (never recorded), or a new crash (a crash is recorded only over a
  crash the table already holds for the same text: a process that died is not a result to write);
- a kept row whose program is not in the table with the same text (its digest differs): run that program too, which
  `--changed` does.

Rows of programs the generator no longer makes are dropped; `--changed` lists a sweep with only such rows as
`SELECT <sweep> 0`, so `record` drops them. A whole run's log still writes every row of the sweeps it ran. A PR that
moves a few rows on purpose runs `--changed` (or `--name` for the programs whose result its change moves) and records
that, never the whole sweep; the whole tables keep their full sweep on `develop` (below).

`gate` fails on a row that was right and is not, on one that became wrong, a trap, a crash or a timeout, and on a
program or row that is missing, new or of other text. A row that got better, or became a named stop from anything
but right, is printed (`CHANGED`) and allowed; `check` fails on those too.

## Where it runs, and how long

| | what | time on nico |
|---|---|---|
| normal suite | `tests/harness/narrowing.test.ts`: every repro and every 1000th program of each other sweep (built from source), the syntax accounting, the tables holding exactly the generator's programs, and the runner's failures (about half the time) | 78 s |
| on demand | `pnpm narrowing gate`: all 26,980 programs | 2,464 s with 12 processes, 3,195 s with 10 (about 45% of it `replaced`) |
| per PR that moves rows | `pnpm narrowing run --changed` or `--name …`, then `record`: only those programs | seconds to minutes, on any machine |
| on `develop` | `pnpm narrowing gate`: the whole tables, at least weekly and after a merge that moves rows | as on demand |

The full sweep stays off the PR and landing tiers: at 40 to 55 minutes on nico's 12 processes it would more than
double the landing run. Until a scheduled workflow runs it weekly on `develop`, the master session runs it on nico.

`SCRIPTC_NARROWING_WORKERS` sets the number of processes; without it, one per core. A process that dies is a `crash`
result, so a machine short of memory shows as regressions: use fewer processes there.

## The classes

| class | |
|---|---|
| right | Node's stdout, exit code and stderr; when Node ends by an uncaught error, what it wrote first and the same error by name and message (`Uncaught TypeError: …`) or the same thrown value (`Uncaught 5`) |
| wrong | ran and differs without a word, an uncaught error Node does not throw included |
| stop | ended by name (`tsinter: unsupported: … [SC####…]`, exit 1) after printing only what Node printed first |
| trap | a wasm trap or a signal |
| refused | the compiler refuses the program by name |
| crash | SC9001 (whatever else the build said), a diagnostic with no code, an exception in the compiler, its process died, or its executable did not start |
| rejected | does not type-check |
| no-oracle | Node's type stripping cannot take it, so there is nothing to compare with (a SyntaxError the program throws is not this) |
| mute | Node printed nothing and exited 0, so nothing can be compared: never recorded, the program must print |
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

**What never runs on main.** 27 of the 60 writer forms and 14 of the 105 slot uses build no program on main, so they
measure nothing yet:

- refused, a lowering main lacks (they measure once it lands): class declarations and expressions inside functions
  (`ClassDeclaration`, `ClassExpression`, `ClassStaticBlockDeclaration`, `HeritageClause`, `ExpressionWithTypeArguments`,
  `Decorator`, `TemplateExpression`, and the slots `Decorator.expression`, `ExpressionWithTypeArguments.expression:1`);
  `new Proxy` (`ForInStatement`, `DeleteExpression`, `ElementAccessExpression:2`, `BinaryExpression:6`); computed and
  `any` keys (`BinaryExpression:5`, `ComputedPropertyName`, `ForOfStatement:2`); constructing what is not a declared
  class (`Constructor`, `PropertyDeclaration`); spreading a generator (`SpreadElement:1`, `:2`), destructuring one
  (`ArrayBindingPattern`); accessor spread (`SpreadAssignment`); enum members computed at run time (`EnumDeclaration`,
  `EnumMember`); `==` (`BinaryExpression:3`); `Function.prototype.call` (`CallExpression:4`); a tag that is not a
  top-level function (`TaggedTemplateExpression`); and the slots `BinaryExpression.left:9`, `:10` (`&&=`, `||=`),
  `PrefixUnaryExpression.operand:3`, `BinaryExpression.left:11` (`instanceof` of a class not declared);
- rejected by the type checker in every place the generator puts them: `using` (`VariableDeclarationList`: the
  product's lib has no `Disposable`), and the slots `ExportAssignment.expression` and `QualifiedName.left` (module-level
  syntax, in a function), `DeleteExpression.expression:2` (`delete` of a name), `EnumMember.initializer` and
  `PropertyDeclaration.initializer:1`, `:2` (the variable is not in scope there), `ExpressionWithTypeArguments.expression:2`
  and `SpreadElement.expression:2` (type errors for most kinds; the two programs that type-check are refused).

Every program prints: one that Node runs to exit 0 without a word is `mute`, which no table may hold.

A table (`tables/<sweep>.tsv`) has one row per program: its name, class, and a digest of its text, so a changed
generator cannot pass for the programs that were measured.

## Main's results

Recorded 2026-12-03 on develop `ce31bbad` with unit N3's callee spelling (27 `slots` rows wrong → right);
`pnpm narrowing list` prints them.

| sweep | programs | right | wrong | stop | trap | refused | crash | rejected |
|---|---|---|---|---|---|---|---|---|
| repros | 62 | 23 | 16 | 13 | 1 | 7 | 2 | |
| replaced | 10,700 | 3,616 | 487 | 3,074 | 526 | 2,641 | 36 | 320 |
| natural | 5,378 | 3,977 | | 8 | | 1,181 | 36 | 176 |
| writers | 4,880 | 1,224 | 324 | 1,240 | 306 | 1,586 | | 200 |
| slots | 2,452 | 756 | 23 | 529 | 121 | 610 | | 413 |
| writer-nodes | 2,508 | 537 | 28 | 464 | 159 | 1,276 | | 44 |
| random | 1,000 | 805 | 63 | 98 | 34 | | | |

The first record (2026-12-01, `28808995`) is the one the design's numbers below compare with.

The design counts 10,450 replaced programs: the prototype measured four uses (`arith`, `eq-lit`, `key`, `key-lit`: 250
programs) after that run, and they are in the table. Over the other 10,450 the table has the design's numbers (3,563
right, 484 wrong, 2,783 stop, 526 trap, 2,935 refused, 36 crash, 123 rejected), and no row of `replaced`, `natural` or
`writers` differs from the prototype's: 20,958 programs. The design's 2,928 writers programs are likewise the part of
these 4,880 measured first. `repros`, `slots`, `writer-nodes` and `random` are new here.
