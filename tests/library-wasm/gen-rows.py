# Generates the p1-* to p8-* and console-* rows of tests/library-wasm (lesson 21: rows from a spec,
# never hand-typed). Run from the repo root: python3 tests/library-wasm/gen-rows.py tests/library-wasm
# The game-* rows are hand-written sample games and are not touched here
# (p4-budget-coin copies game-coin).
#
# The rows are specified by phase in rows_p1.py .. rows_p8.py (and the
# console rows in rows_console.py, SEMANTICS.md S155), on the
# helpers in rowlib.py; importing a section writes its rows. The order
# matters: P2 adds host functions (rowlib.PW_ALL) that later sections use.
import sys
sys.dont_write_bytecode = True  # no __pycache__ among the rows
import rows_p1, rows_p2, rows_p3, rows_p4, rows_p5, rows_p6, rows_p7, rows_p8, rows_console  # noqa: F401  (imported for their rows)
