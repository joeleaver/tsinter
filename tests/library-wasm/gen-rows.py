# Generates the p1-* to p4-* rows of tests/library-wasm (lesson 21: rows from a spec,
# never hand-typed). Run from the repo root: python3 tests/library-wasm/gen-rows.py tests/library-wasm
# The game-* rows are hand-written sample games and are not touched here
# (p4-budget-coin copies game-coin).
import json, os, sys
root = sys.argv[1]
TSCONFIG = {"compilerOptions": {"strict": True, "target": "es2022", "module": "nodenext", "allowImportingTsExtensions": True, "noEmit": True}, "include": ["*.ts"]}
PW_ALL = {
 "spawn": ([["kind","u32"]], "u64"), "query_begin": ([["mask","u32"]], "u32"), "query_next": ([["c","u32"]], "u64"),
 "get_f32": ([["e","u64"],["c","u32"],["f","u32"]], "f32"), "set_f32": ([["e","u64"],["c","u32"],["f","u32"],["v","f32"]], None),
 "rand_u64": ([], "u64"),
 "note_f64": ([["x","f64"]], None), "note_f32": ([["x","f32"]], None), "note_s32": ([["x","s32"]], None), "note_u32": ([["x","u32"]], None),
 "note_s64": ([["x","s64"]], None), "note_u64": ([["x","u64"]], None), "note_bool": ([["x","bool"]], None),
 "give_f64": ([["k","u32"]], "f64"), "give_f32": ([["k","u32"]], "f32"), "give_s32": ([["k","u32"]], "s32"), "give_u32": ([["k","u32"]], "u32"),
 "give_s64": ([["k","u32"]], "s64"), "give_u64": ([["k","u32"]], "u64"), "give_bool": ([["k","u32"]], "bool"),
 "report": ([["code","u32"],["text","string"]], None), "log": ([["msg","string"]], None),
 "tally": ([["x","f64"]], None),
}
TS = {"f64":"number","f32":"number","s32":"number","u32":"number","s64":"bigint","u64":"bigint","bool":"boolean","string":"string"}
def dts(names):
    lines = ['declare module "pw" {']
    for n in names:
        ps, r = PW_ALL[n]
        lines.append(f'  export function {n}({", ".join(p[0]+": "+TS[p[1]] for p in ps)}): {TS[r] if r else "void"};')
    lines.append("}")
    return "\n".join(lines) + "\n"
def profile(names, exports, report=True, prefix=None, extra=None):
    imps = {}
    for n in names:
        ps, r = PW_ALL[n]
        e = {"params": ps}
        if r: e["result"] = r
        if n == "rand_u64": e["role"] = "random"
        imps[n] = e
    p = {"profile_format": 2, "emission": "wasm", "exports": exports, "imports": {"pw": imps}}
    if report:
        p["report"] = {"module": "pw", "name": "report"}
        if prefix is not None: p["report"]["prefix"] = prefix
    if extra: p.update(extra)
    return p
def row(name, files, drive, prof=None, expect=None, refuse=None, comment=""):
    d = os.path.join(root, name)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d): os.remove(os.path.join(d, f))
    json.dump(TSCONFIG, open(os.path.join(d, "tsconfig.json"), "w"), indent=2)
    for fn, text in files.items(): open(os.path.join(d, fn), "w").write(text)
    if prof is not None: open(os.path.join(d, "profile.json"), "w").write(json.dumps(prof, indent=2) + "\n")
    open(os.path.join(d, "drive.txt"), "w").write((f"# {comment}\n" if comment else "") + drive)
    if expect is not None: open(os.path.join(d, "expect.txt"), "w").write(expect)
    if refuse is not None: open(os.path.join(d, "refuse.txt"), "w").write(refuse + "\n")

NOTES = ["note_f64","note_f32","note_s32","note_u32","note_s64","note_u64","note_bool"]
GIVES = ["give_f64","give_f32","give_s32","give_u32","give_s64","give_u64","give_bool"]

# 1. every scalar class both ways, with a profile
row("p1-classes", {
 "pw.d.ts": dts(NOTES + GIVES + ["report"]),
 "main.ts": '''// Every scalar class across the boundary, both ways (design §2.2).
import * as pw from "pw";

export function echo(k: number): void {
  pw.note_f64(pw.give_f64(k));
  pw.note_f32(pw.give_f32(k));
  pw.note_s32(pw.give_s32(k));
  pw.note_u32(pw.give_u32(k));
  pw.note_s64(pw.give_s64(k));
  pw.note_u64(pw.give_u64(k));
  pw.note_bool(pw.give_bool(k));
}

export function f32Round(x: number): void {
  pw.note_f32(x);
}

export function mix(a: number, b: bigint, c: boolean, d: number, e: bigint, f: number): number {
  pw.note_s32(a);
  pw.note_u64(b);
  pw.note_bool(c);
  pw.note_f64(d);
  pw.note_s64(e);
  pw.note_f32(f);
  return a + d;
}

export function back(k: number): bigint {
  return pw.give_u64(k);
}

export function neg(): number {
  return -7;
}

export function flag(x: boolean): boolean {
  return !x;
}
'''}, "".join([f"call echo u32:{k}\n" for k in range(9)]) + '''call f32Round f64:0.1
call f32Round f64:16777217
call f32Round f64:-0
call mix s32:-5 u64:18446744073709551615 bool:true f64:2.5 s64:-9223372036854775808 f32:1.5 -> f64
call back u32:2 -> u64
call back u32:3 -> u64
call neg -> s32
call flag bool:false -> bool
call flag bool:true -> bool
''', profile(NOTES + GIVES + ["report"], {
   "echo": {"params": [["k","u32"]]}, "f32Round": {"params": [["x","f64"]]},
   "mix": {"params": [["a","s32"],["b","u64"],["c","bool"],["d","f64"],["e","s64"],["f","f32"]], "result": "f64"},
   "back": {"params": [["k","u32"]], "result": "u64"}, "neg": {"params": [], "result": "s32"},
   "flag": {"params": [["x","bool"]], "result": "bool"}}), comment="Every scalar class in and out (profile).")

# 2. no profile: defaults
row("p1-defaults", {
 "pw.d.ts": dts(["note_f64","note_s64","note_bool","give_f64","give_s64","give_bool"]),
 "main.ts": '''// No profile: number is f64, bigint s64, boolean bool; every export
// function is exported, plus an empty _initialize.
import { note_f64, note_s64, note_bool, give_f64, give_s64, give_bool } from "pw";

note_f64(1);

export function round(k: number): void {
  note_f64(give_f64(k));
  note_s64(give_s64(k));
  note_bool(give_bool(k));
}

export function add(a: number, b: bigint, c: boolean): bigint {
  note_f64(a);
  return c ? b + 1n : b - 1n;
}

export function big(): bigint {
  return 2n ** 63n;
}
'''}, '''call _initialize
call _initialize
repeat 6 round f64:$i
call add f64:0.5 s64:41 bool:true -> s64
call add f64:-0 s64:-9223372036854775808 bool:false -> s64
call big -> s64
call round f64:1
''', comment="Defaults; big() returns 2^63, out of s64: the boundary fence, then every call is poisoned.")

# 3. uncaught throw, report with prefix and code; poison
row("p1-uncaught", {
 "pw.d.ts": dts(["note_f64","report"]),
 "main.ts": '''// An exception escaping an export: report, trap, and the instance is
// stopped for good (SEMANTICS.md S140).
import * as pw from "pw";

let calls = 0;

export function step(n: number): number {
  calls++;
  pw.note_f64(calls);
  if (n === 3) throw new TypeError("step " + n + " is bad");
  try {
    if (n === 2) throw new RangeError("caught inside");
  } catch (e) {
    pw.note_f64(-1);
  }
  return calls * 10;
}

export function other(): void {
  pw.note_f64(99);
}
'''}, '''call step f64:1 -> f64
call step f64:2 -> f64
call step f64:3 -> f64
call step f64:4 -> f64
call other
''', profile(["note_f64","report"], {"step": {"params": [["n","f64"]], "result": "f64"}, "other": {"params": []}}, prefix="E "))

# 4. uncaught without a profile, string and plain-object throws
row("p1-uncaught-noprofile", {
 "pw.d.ts": dts(["note_f64"]),
 "main.ts": '''// No profile, no report import: the text is in the error buffer.
import { note_f64 } from "pw";

export function a(n: number): void {
  note_f64(n);
  if (n > 1) throw "plain string " + n;
}
'''}, '''call a f64:1
call a f64:2
call a f64:3
''')

# 5. unhandled rejection in the drain
row("p1-rejection", {
 "pw.d.ts": dts(["note_f64","report"]),
 "main.ts": '''// A rejection nobody handles is fatal at the export's drain, as in Node.
import * as pw from "pw";

export function ok(): void {
  Promise.reject(new Error("handled")).catch(() => pw.note_f64(7));
}

export function bad(): void {
  void Promise.reject(new Error("nobody listens"));
  pw.note_f64(1);
}
'''}, '''call ok
call bad
call ok
''', profile(["note_f64","report"], {"ok": {"params": []}, "bad": {"params": []}}))

# 6. drains: evaluation, then body, continuation across calls
row("p1-drain", {
 "pw.d.ts": dts(["note_f64","note_s64","report"]),
 "main.ts": '''// Module evaluation runs at the first export call, then a drain, then the
// body, then a drain. A task waiting on a promise resumes in the drain of
// the call that resolves it.
import * as pw from "pw";

pw.note_f64(1);
void Promise.resolve().then(() => pw.note_f64(2));

let wake: (() => void) | null = null;
async function task(): Promise<void> {
  pw.note_f64(10);
  await new Promise<void>((r) => {
    wake = r;
  });
  pw.note_f64(11);
  await null;
  pw.note_f64(12);
}

export function start(): void {
  pw.note_f64(3);
  void task();
  pw.note_f64(4);
}

export function tick(t: bigint): void {
  pw.note_s64(t);
  if (t === 2n && wake !== null) wake();
  void Promise.resolve(t).then((v) => pw.note_s64(v * 100n));
}
'''}, '''call start
repeat 4 tick u64:$i
''', profile(["note_f64","note_s64","report"], {"start": {"params": []}, "tick": {"params": [["t","u64"]]}}))

# 7. evaluation throws
row("p1-eval-throws", {
 "pw.d.ts": dts(["note_f64","report"]),
 "main.ts": '''// Module evaluation that throws: the first call (whichever) fails.
import * as pw from "pw";
import "./side.ts";

export function run(): void {
  pw.note_f64(2);
}
''', "side.ts": '''import * as pw from "pw";
pw.note_f64(1);
const xs: number[] = [];
if (xs.length === 0) throw new Error("no level loaded");
'''}, '''call run
call run
''', profile(["note_f64","report"], {"run": {"params": []}}))

# 8. boundary fences
row("p1-fences", {
 "pw.d.ts": dts(["note_u32","note_s32","note_s64","report"]),
 "main.ts": '''// SEMANTICS.md S143: a value that does not fit its class stops the
// instance; it never wraps.
import * as pw from "pw";

export function u(x: number): void {
  pw.note_u32(x);
}
export function s(x: number): void {
  pw.note_s32(x);
}
export function result(x: number): number {
  return x;
}
'''}, '''call u f64:4294967295
call u f64:-0
call s f64:-2147483648
call result f64:7 -> u32
call u f64:1.5
call u f64:1
''', profile(["note_u32","note_s32","note_s64","report"], {"u": {"params": [["x","f64"]]}, "s": {"params": [["x","f64"]]}, "result": {"params": [["x","f64"]], "result": "u32"}}))
row("p1-fence-result", {
 "pw.d.ts": dts(["report"]),
 "main.ts": '''// An export's result outside its class: the fence, then poison.
export function result(x: number): number {
  return x * 2;
}
export function wide(x: bigint): bigint {
  return x * 2n;
}
'''}, '''call result f64:3 -> u32
call wide u64:9223372036854775807 -> u64
call result f64:2147483648 -> u32
call result f64:1 -> u32
''', profile(["report"], {"result": {"params": [["x","f64"]], "result": "u32"}, "wide": {"params": [["x","u64"]], "result": "u64"}}))
row("p1-fence-nan", {
 "pw.d.ts": dts(["note_s64","report"]),
 "main.ts": '''import * as pw from "pw";
export function n(x: number): number {
  return x;
}
export function big(x: bigint): void {
  pw.note_s64(x * x);
}
'''}, '''call big s64:3037000499
call big s64:3037000500
''', profile(["note_s64","report"], {"n": {"params": [["x","f64"]], "result": "s32"}, "big": {"params": [["x","s64"]]}}))

# 9. Math.random from the host stream
row("p1-random", {
 "pw.d.ts": dts(["note_f64","rand_u64","report"]),
 "main.ts": '''// SEMANTICS.md S141: Math.random draws the host's stream.
import * as pw from "pw";

const first = Math.random();

export function draw(n: number): void {
  pw.note_f64(first);
  for (let i = 0; i < n; i++) pw.note_f64(Math.random());
  pw.note_f64(Math.floor(Math.random() * 6) + 1);
}
'''}, '''call draw f64:5
call draw f64:2
''', profile(["note_f64","rand_u64","report"], {"draw": {"params": [["n","f64"]]}}))

# 10. constant exports do not evaluate
row("p1-constant", {
 "pw.d.ts": dts(["note_f64","report"]),
 "main.ts": '''// A constant export (one `return <literal-typed>`) answers without module
// evaluation; the first other export call evaluates.
import * as pw from "pw";
import { ABI_VERSION } from "./abi.ts";

pw.note_f64(1);

export function version(): number {
  return ABI_VERSION;
}

export function ready(): boolean {
  return true;
}

export function run(): void {
  pw.note_f64(2);
}
''', "abi.ts": '''export const ABI_VERSION = 47;
'''}, '''call version -> u32
call ready -> bool
call version -> u32
call run
call version -> u32
call run
''', profile(["note_f64","report"], {"version": {"params": [], "result": "u32"}, "ready": {"params": [], "result": "bool"}, "run": {"params": []}}))

# 11. depth (wasm-only expected output)
row("p1-depth", {
 "pw.d.ts": dts(["note_f64","report"]),
 "main.ts": '''// SEMANTICS.md S142: the call-depth limit (here the profile's 50) stops
// the instance with an uncatchable RangeError; within it, recursion works,
// and the counter unwinds through returns and caught exceptions.
import * as pw from "pw";

function down(n: number): number {
  return n === 0 ? 0 : 1 + down(n - 1);
}

function thrower(n: number): number {
  if (n === 0) throw new Error("bottom");
  return thrower(n - 1);
}

export function deep(n: number): void {
  for (let i = 0; i < 100; i++) {
    try {
      thrower(30);
    } catch (e) {
      // unwound through 31 frames
    }
  }
  pw.note_f64(down(n));
}

export function noCatch(n: number): void {
  try {
    pw.note_f64(down(n));
  } catch (e) {
    pw.note_f64(-1);
  }
}
'''}, '''call deep f64:45
call deep f64:45
call noCatch f64:60
call deep f64:1
''', profile(["note_f64","report"], {"deep": {"params": [["n","f64"]]}, "noCatch": {"params": [["n","f64"]]}}, extra={"max_depth": 50}),
 expect='''note_f64 45
note_f64 45
report 3 "Uncaught RangeError: Maximum call stack size exceeded"
noCatch trapped
error "Uncaught RangeError: Maximum call stack size exceeded"
report 4 "tsinter: deep: the instance stopped at an earlier failure"
deep trapped
error "tsinter: deep: the instance stopped at an earlier failure"
''')

# refusals
def refusal(name, main, ref, prof=None, extra_files=None):
    files = {"pw.d.ts": dts(["note_f64","report"]), "main.ts": main}
    if extra_files: files.update(extra_files)
    row(name, files, "call run\n", prof, refuse=ref)
P = lambda ex, extra=None: profile(["note_f64","report"], ex, extra=extra)
RUN = {"run": {"params": []}}
refusal("p1-refuse-date", 'export function run(): void {\n  const t = Date.now();\n  if (t < 0) throw new Error("x");\n}\n', "SC4026 the wall clock", P(RUN))
refusal("p1-refuse-perf", 'import * as pw from "pw";\nexport function run(): void {\n  pw.note_f64(performance.now());\n}\n', "SC4026 performance.now", P(RUN))
refusal("p1-refuse-timer", 'import * as pw from "pw";\nexport function run(): void {\n  setTimeout(() => pw.note_f64(1), 10);\n}\n', "SC4026 timers", P(RUN))
refusal("p1-refuse-console", 'export function run(): void {\n  console.log("hello");\n}\n', "SC4026 the console", P(RUN))
refusal("p1-refuse-random", 'import * as pw from "pw";\nexport function run(): void {\n  pw.note_f64(Math.random());\n}\n', "SC4026 Math.random", None)
refusal("p1-refuse-process", 'import * as pw from "pw";\nexport function run(): void {\n  pw.note_f64(process.argv.length);\n}\n', "SC4026 process", P(RUN))
refusal("p1-refuse-async-export", 'export async function run(): Promise<void> {\n  await null;\n}\n', "SC4004 is an async function", None)
refusal("p1-refuse-generic-export", 'export function run<T>(x: T): T {\n  return x;\n}\n', "SC4007 is generic", None)
refusal("p1-refuse-missing-export", 'export function walk(): void {}\n', "SC4002 the entry module has no `export function` by that name", P(RUN))
refusal("p1-refuse-class-misfit", 'export function run(x: number): void {}\n', "SC4003 does not fit class s64", P({"run": {"params": [["x","s64"]]}}))
refusal("p1-refuse-unbound-import", 'import * as pw from "pw";\nexport function run(): void {\n  pw.note_f64(1);\n}\n', "SC4024 the profile's imports.pw does not declare 'note_f64'", profile(["report"], RUN))
refusal("p1-refuse-profile", 'export function run(): void {}\n', "SC4027 'emission' must be \"wasm\"", {"profile_format": 2, "emission": "c"})
refusal("p1-refuse-tla", 'import * as pw from "pw";\nawait Promise.resolve();\nexport function run(): void {\n  pw.note_f64(1);\n}\n', "SC4026 top-level await", P(RUN))

# ── review round 1 (unit 1): constants, NaN, math, depth, report texts ───
def copyrow(name, src, expect=None):
    import shutil
    d = os.path.join(root, name)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d): os.remove(os.path.join(d, f))
    for f in os.listdir(src):
        if f in ("main.full",) or f.startswith("."): continue
        p = os.path.join(src, f)
        if os.path.isfile(p): shutil.copy(p, d)
    if expect is not None: open(os.path.join(d, "expect.txt"), "w").write(expect)

ERR_MAIN = '''// The failure text the module reports, for every kind of thrown value
// (SEMANTICS.md S140): Node's String() for errors and primitives, S007's
// spellings for other objects, UTF-8 with U+FFFD, cut at 4,096 bytes.
import * as pw from "pw";
class MyErr extends Error {
  constructor(m: string) {
    super(m);
    this.name = "MyErr";
  }
}
export function step(n: number): number {
  if (n === 1) throw "plain string";
  if (n === 2) throw 5;
  if (n === 3) throw new Error("ends with newline\\n");
  if (n === 4) throw new Error("x".repeat(5000));
  if (n === 5) throw new Error("uni \\u00e9\\u2603\\u{1d11e} lone \\ud800 end");
  if (n === 6) throw new MyErr("custom");
  if (n === 7) throw new Error("");
  if (n === 8) throw new Error("\\u00e9".repeat(2100));
  if (n === 9) throw null;
  if (n === 10) throw new TypeError("multi\\nline\\n\\n");
  if (n === 11) throw { a: 1 };
  if (n === 12) void Promise.resolve().then(() => {
    throw new Error("then-throw");
  });
  return n;
}
export function other(): void {
  pw.note_f64(99);
}
'''
for n in range(1, 13):
    row(f"p1-err-{n:02d}", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": ERR_MAIN},
        f"call step f64:{n} -> f64\ncall other\n",
        profile(["note_f64","report"], {"step": {"params": [["n","f64"]], "result": "f64"}, "other": {"params": []}}, prefix="E "))

refusal("p1-refuse-const-u32", 'export function run(): number {\n  return -1;\n}\n', "SC4003 returns the constant -1, which is not a u32", P({"run": {"params": [], "result": "u32"}}))
refusal("p1-refuse-const-frac", 'const HALF = 1.5;\nexport function run(): number {\n  return HALF;\n}\n', "SC4003 returns the constant 1.5, which is not a s32", P({"run": {"params": [], "result": "s32"}}))
refusal("p1-refuse-node-module", 'import { cpus } from "node:os";\nexport function run(): number {\n  return cpus().length;\n}\n', "SC4026 the 'node:os' module", None)
refusal("p1-refuse-crypto", 'import { randomBytes } from "crypto";\nexport function run(): number {\n  return randomBytes(4).length;\n}\n', "SC4026 the 'crypto' module", None)
refusal("p1-refuse-microtask", 'import * as pw from "pw";\nexport function run(): void {\n  queueMicrotask(() => pw.note_f64(1));\n}\n', "SC4026 queueMicrotask", P(RUN))
refusal("p1-refuse-prefix", 'export function run(): void {}\n', "SC4027 'report.prefix' is longer than 256 bytes", {**P(RUN), "report": {"module": "pw", "name": "report", "prefix": "x" * 300}})
row("p1-nan-typed", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S146: a NaN stored into a typed array has the canonical
// payload, whatever the engine produced (Math.asin(2) is a NaN whose bits
// differ between Node and the module's own Math). Node's typed-array stores
// cannot be hooked, so this row's output is recorded.
import * as pw from "pw";

export function store(x: number): void {
  const f = new Float32Array(2);
  f[0] = Math.asin(x);
  f[1] = 0 / 0;
  const dv = new DataView(f.buffer);
  for (let i = 0; i < 8; i++) pw.note_f64(dv.getUint8(i));
}
'''}, "call store f64:2\n", profile(["note_f64","report"], {"store": {"params": [["x","f64"]]}}),
 expect="note_f64 0\nnote_f64 0\nnote_f64 192\nnote_f64 127\nnote_f64 0\nnote_f64 0\nnote_f64 192\nnote_f64 127\n")
row("p1-deep-clone", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S142: the runtime's recursive helpers count depth too, so a
// structured clone nested past max_depth stops by the counter on every
// engine (V8's own stack would end near 5,000 and wasmtime's near 6,000).
// Node clones far deeper, so this row's output is recorded.
import * as pw from "pw";

type N = { c: N | null; v: number };

export function clone(n: number): void {
  let t: N | null = null;
  for (let i = 0; i < n; i++) t = { c: t, v: i };
  const u = structuredClone(t);
  pw.note_f64(u === null ? -1 : u.v);
}
'''}, "call clone f64:100\ncall clone f64:5500\ncall clone f64:1\n", profile(["note_f64","report"], {"clone": {"params": [["n","f64"]]}}),
 expect='''note_f64 99
report 3 "Uncaught RangeError: Maximum call stack size exceeded"
clone trapped
error "Uncaught RangeError: Maximum call stack size exceeded"
report 4 "tsinter: clone: the instance stopped at an earlier failure"
clone trapped
error "tsinter: clone: the instance stopped at an earlier failure"
''')
# ── P2: pointer classes, tsinter:memory, result buffers, arity ────────────
PW_ALL.update({
 "emit_command": ([["cmd","string"]], None), "register_component": ([["name","string"]], "u32"),
 "put_bytes": ([["b","list<u8>"]], None), "put_u32s": ([["b","list<u32>"]], None), "put_f32s": ([["b","list<f32>"]], None),
 "read_text": ([["ptr","u32"],["cap","u32"]], "u32"), "get_vec3": ([["e","u64"],["c","u32"],["f","u32"],["out","u32"]], None),
})
TS.update({"list<u8>": "Uint8Array", "list<u32>": "Uint32Array", "list<f32>": "Float32Array"})
MEMDTS = '''// The program types tsinter:memory itself (the module is tsinter's; the
// Node column's shim implements the same names).
declare module "tsinter:memory" {
  export const mem: {
    scratch(n: number): number;
    alloc(n: number): number;
    free(p: number): void;
    u8(p: number): number;
    i32(p: number): number;
    u32(p: number): number;
    f32(p: number): number;
    f64(p: number): number;
    setU8(p: number, v: number): void;
    setI32(p: number, v: number): void;
    setU32(p: number, v: number): void;
    setF32(p: number, v: number): void;
    setF64(p: number, v: number): void;
    utf8(p: number, len: number): string;
    copyU8(p: number, n: number): Uint8Array;
    copyI32(p: number, n: number): Int32Array;
    copyU32(p: number, n: number): Uint32Array;
    copyF32(p: number, n: number): Float32Array;
  };
}
'''

STRS = ["log","emit_command","register_component","note_f64","report"]
row("p2-strings", {
 "pw.d.ts": dts(STRS),
 "main.ts": '''// Strings across the boundary (design §3.2): UTF-8 both ways, lone
// surrogates become U+FFFD (SEMANTICS.md S144), a string result lands in
// the result buffer (<name>_result_ptr/_len).
import * as pw from "pw";

export function say(s: string): string {
  pw.log(s);
  pw.log("len " + s.length);
  pw.emit_command("spawn " + s.toUpperCase());
  pw.note_f64(pw.register_component(s));
  return "<" + s + ">";
}

export function odd(): void {
  pw.log("lone \\ud800 high, lone \\udc00 low, pair \\ud83d\\ude00");
  pw.log("");
  pw.log("x".repeat(20000).length + " " + "y".repeat(3000));
}

export function many(n: number): void {
  for (let i = 0; i < n; i++) pw.register_component("c" + (i % 7));
  pw.log("done " + n);
}

export function echo(s: string): string {
  return s;
}
'''}, '''call say string:"hello" -> string
call say string:"h\\u00e9llo w\\u00f6rld \\u2603 \\ud834\\udd1e" -> string
call say string:"hello" -> string
call odd
call many f64:50000
call echo string:"a long result, longer than the next one" -> string
call echo string:"short" -> string
call echo string:"lone \\udc00 inbound" -> string
call echo string:"" -> string
dump
''', profile(STRS, {"say": {"params": [["s","string"]], "result": "string"}, "odd": {"params": []}, "many": {"params": [["n","f64"]]}, "echo": {"params": [["s","string"]], "result": "string"}}))

row("p2-strings-noprofile", {
 "pw.d.ts": dts(["log"]),
 "main.ts": '''// No profile: string crosses as (ptr, len); the alloc export is
// tsinter_alloc.
import { log } from "pw";

export function greet(name: string): string {
  log("hi " + name);
  return name + "!";
}
'''}, '''call greet string:"you" -> string
call greet string:"\\u00fcber" -> string
''')

LISTS = ["put_bytes","put_u32s","put_f32s","report"]
row("p2-lists", {
 "pw.d.ts": dts(LISTS),
 "main.ts": '''// Typed arrays to the host: copied element by element, little-endian;
// a view sends only its own elements.
import * as pw from "pw";

export function send(): void {
  const b = new Uint8Array([1, 2, 3, 250, 255]);
  pw.put_bytes(b);
  pw.put_bytes(b.subarray(1, 3));
  pw.put_bytes(new Uint8Array(0));
  pw.put_u32s(new Uint32Array([0, 1, 4294967295, 123456789]));
  pw.put_f32s(new Float32Array([0.5, -0, 1e-45, 3.4e38, 0.1]));
  const big = new Uint32Array(1000);
  for (let i = 0; i < big.length; i++) big[i] = i * 3;
  pw.put_u32s(big.subarray(995));
}
'''}, "call send\ncall send\n", profile(LISTS, {"send": {"params": []}}))

MEMS = ["read_text","get_vec3","spawn","set_f32","note_f64","log","report"]
row("p2-memory", {
 "pw.d.ts": dts(MEMS), "memory.d.ts": MEMDTS,
 "main.ts": '''// tsinter:memory: an out-buffer (get_vec3), the hostStr retry shape
// (read_text), reads and writes of every width, the heap and the copies.
import * as pw from "pw";
import { mem } from "tsinter:memory";

let e = 0n;
let heap = 0;

export function setup(): void {
  e = pw.spawn(1);
  pw.set_f32(e, 2, 0, 1.5);
  pw.set_f32(e, 2, 1, -2.25);
  pw.set_f32(e, 2, 2, 1e10);
  heap = mem.alloc(64);
  mem.setF64(heap, Math.PI);
}

export function vec(): void {
  const p = mem.scratch(12);
  pw.get_vec3(e, 2, 0, p);
  pw.note_f64(mem.f32(p));
  pw.note_f64(mem.f32(p + 4));
  pw.note_f64(mem.f32(p + 8));
}

export function text(): void {
  let cap = 4;
  let p = mem.scratch(cap);
  let n = pw.read_text(p, cap);
  if (n > cap) {
    cap = n;
    p = mem.scratch(cap);
    n = pw.read_text(p, cap);
  }
  pw.log(mem.utf8(p, n));
  const bytes = mem.copyU8(p, n);
  pw.note_f64(bytes.length);
  pw.note_f64(bytes[1]!);
}

export function widths(): void {
  const p = mem.scratch(32);
  mem.setU8(p, 200);
  mem.setI32(p + 4, -5);
  mem.setU32(p + 8, 4000000000);
  mem.setF32(p + 12, 0.1);
  mem.setF64(p + 16, -0.5);
  pw.note_f64(mem.u8(p));
  pw.note_f64(mem.i32(p + 4));
  pw.note_f64(mem.u32(p + 4));
  pw.note_f64(mem.u32(p + 8));
  pw.note_f64(mem.i32(p + 8));
  pw.note_f64(mem.f32(p + 12));
  pw.note_f64(mem.f64(p + 16));
  const f = mem.copyF32(p + 12, 1);
  pw.note_f64(f[0]!);
  const u = mem.copyU32(p + 4, 2);
  pw.note_f64(u[0]! + u[1]!);
  const i = mem.copyI32(p + 4, 1);
  pw.note_f64(i[0]!);
  pw.note_f64(mem.f64(heap));
}

export function heapChurn(): void {
  // free then alloc: the block comes back; a fresh one grows the heap
  for (let k = 0; k < 100; k++) {
    const a = mem.alloc(100 + k);
    mem.setU8(a, k);
    mem.free(a);
  }
  const big = mem.alloc(200000);
  mem.setU32(big + 199996, 77);
  pw.note_f64(mem.u32(big + 199996));
  mem.free(big);
  pw.note_f64(mem.f64(heap));
}
'''}, '''call setup
call vec
call text
call widths
call heapChurn
call vec
call widths
''', profile(MEMS, {"setup": {"params": []}, "vec": {"params": []}, "text": {"params": []}, "widths": {"params": []}, "heapChurn": {"params": []}}))

for nm, body, ex in [
  ("p2-mem-fence-read", "pw.note_f64(mem.u8(2147483647));", "read"),
  ("p2-mem-fence-u8", "mem.setU8(mem.scratch(4), 300);", "u8"),
  ("p2-mem-fence-neg", "pw.note_f64(mem.f64(-8));", "neg"),
  ("p2-mem-fence-len", "pw.log(mem.utf8(mem.scratch(4), 1.5));", "len"),
]:
    row(nm, {"pw.d.ts": dts(["note_f64","log","report"]), "memory.d.ts": MEMDTS,
             "main.ts": f'''// tsinter:memory's checks: a fence, never a silent wrap or an engine trap.
import * as pw from "pw";
import {{ mem }} from "tsinter:memory";

export function run(): void {{
  pw.note_f64(1);
  {body}
}}
'''}, "call run\ncall run\n", profile(["note_f64","log","report"], {"run": {"params": []}}))

row("p2-heap-scratch-fence", {"pw.d.ts": dts(["note_f64","report"]), "memory.d.ts": MEMDTS,
 "main.ts": '''// The heap grows below the scratch arena, so a heap block that must grow it
// while this call's scratch is live is a fence (a tsinter limit, S122):
// Node's shim has no such limit, so this row's output is recorded.
import * as pw from "pw";
import { mem } from "tsinter:memory";

export function ok(): void {
  const a = mem.alloc(16);
  const s = mem.scratch(16);
  mem.setU8(s, 1);
  mem.free(a);
  const b = mem.alloc(16);
  pw.note_f64(mem.u8(s));
  mem.free(b);
}

export function bad(): void {
  const s = mem.scratch(16);
  mem.setU8(s, 1);
  mem.alloc(100000);
}
'''}, "call ok\ncall ok\ncall bad\n", profile(["note_f64","report"], {"ok": {"params": []}, "bad": {"params": []}}),
 expect='''note_f64 1
note_f64 1
report 2 "tsinter: mem.alloc needs to grow the heap while this call's scratch is in use; allocate before using mem.scratch in the call"
bad trapped
error "tsinter: mem.alloc needs to grow the heap while this call's scratch is in use; allocate before using mem.scratch in the call"
''')

row("p2-refuse-arity", {"pw.d.ts": dts(["get_vec3","report"]),
 "main.ts": 'import * as pw from "pw";\nexport function run(): void {\n  pw.get_vec3(1n, 2, 3, 4);\n}\n'},
 "call run\n", profile(["get_vec3","report"], {"run": {"params": []}}, extra={"max_import_params": 3}),
 refuse="SC4025 pw.get_vec3 has 4 wasm parameters; this profile's limit is 3")
row("p2-refuse-mem-name", {"pw.d.ts": dts(["report"]), "memory.d.ts": MEMDTS.replace("    free(p: number): void;", "    free(p: number): void;\n    zap(p: number): void;"),
 "main.ts": 'import { mem } from "tsinter:memory";\nexport function run(): void {\n  mem.zap(1);\n}\n'},
 "call run\n", None, refuse="SC4003 is not a tsinter:memory function")

# ── review round 1 (unit 2): the heap, scratch, BOM, lists ──────────────
HEAPROW = '''// SEMANTICS.md S147: tsinter:memory's heap, modelled byte for byte by the
// Node column: zeroed blocks, first-fit reuse in free order, the same
// addresses, and named stops for bad frees, corrupted headers and the 1 GiB
// limit.
import * as pw from "pw";
import { mem } from "tsinter:memory";

const keep = mem.alloc(16);
mem.setU32(keep, 1234);

export function addrs(): void {
  const a = mem.alloc(24);
  const b = mem.alloc(8);
  pw.note_f64(a);
  pw.note_f64(b - a);
  mem.setU32(a, 99);
  mem.setU32(a + 8, 77);
  mem.free(a);
  const c = mem.alloc(16);
  pw.note_f64(c === a ? 1 : 0);
  pw.note_f64(mem.u32(c) + mem.u32(c + 8));
  mem.free(c);
  mem.free(b);
  const s = mem.scratch(32);
  pw.note_f64(mem.u32(s + 4));
  pw.note_f64(mem.u32(keep));
}

export function bad(k: number): void {
  const a = mem.alloc(16);
  if (k === 1) mem.free(a + 8);
  if (k === 2) {
    mem.free(a);
    mem.free(a);
  }
  if (k === 3) mem.free(12);
  if (k === 4) {
    mem.free(a);
    mem.setU32(a - 4, 7);
    mem.alloc(8);
  }
  if (k === 5) mem.alloc(2147483647);
  if (k === 6) mem.alloc(1073741824);
  pw.note_f64(k);
}
'''
for k in range(1, 7):
    row(f"p2-heap-{k}", {"pw.d.ts": dts(["note_f64","report"]), "memory.d.ts": MEMDTS, "main.ts": HEAPROW},
        f"call addrs\ncall addrs\ncall bad f64:{k}\ncall addrs\n",
        profile(["note_f64","report"], {"addrs": {"params": []}, "bad": {"params": [["k","f64"]]}}))

row("p2-first-call-arg", {"pw.d.ts": dts(["log","report"]), "memory.d.ts": MEMDTS, "main.ts": '''// The first call carries a string while the module's top level allocates:
// the argument is decoded before module evaluation, so the heap can grow.
import * as pw from "pw";
import { mem } from "tsinter:memory";

const table = mem.alloc(4096);
mem.setU32(table, 5);

export function echo(s: string): string {
  pw.log(s + " " + mem.u32(table));
  return "<" + s + ">";
}

export function two(s: string, t: string): string {
  const p = mem.alloc(70000);
  mem.setU8(p, 1);
  return s + "|" + t;
}
'''}, 'call echo string:"hello" -> string\ncall two string:"aa" string:"bbb" -> string\ncall echo string:"' + "y" * 3000 + '" -> string\ncall two string:"q" string:"r" -> string\ncall echo string:"x" -> string\n',
 profile(["log","report"], {"echo": {"params": [["s","string"]], "result": "string"}, "two": {"params": [["s","string"],["t","string"]], "result": "string"}}))

row("p2-bom", {"pw.d.ts": dts(["log","report"]), "memory.d.ts": MEMDTS, "main.ts": '''// SEMANTICS.md S144: a leading byte-order mark is kept, as bytes and as text.
import * as pw from "pw";
import { mem } from "tsinter:memory";

export function bom(s: string): string {
  pw.log(s);
  pw.log(String(s.length) + " " + String(s.charCodeAt(0)));
  const p = mem.scratch(6);
  mem.setU8(p, 0xef);
  mem.setU8(p + 1, 0xbb);
  mem.setU8(p + 2, 0xbf);
  mem.setU8(p + 3, 0x41);
  pw.log(String(mem.utf8(p, 4).length));
  return s;
}
'''}, 'call bom string:"\\ufeffhi" -> string\n', profile(["log","report"], {"bom": {"params": [["s","string"]], "result": "string"}}))

row("p2-lists-inout", {"pw.d.ts": dts(["put_bytes","put_u32s","put_f32s","report"]), "main.ts": '''// Lists both ways: views send their own elements, NaN elements are
// canonical (S146), a list result lands in the result buffer.
import * as pw from "pw";

export function send(): void {
  const f = new Float32Array([Math.asin(2), -(0 / 0), 1.5, NaN]);
  pw.put_f32s(f);
  pw.put_f32s(f.subarray(1, 3));
  const u8 = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  pw.put_bytes(u8.subarray(1, 8));
  const u = new Uint32Array([1, 2, 3, 4]);
  pw.put_u32s(u.subarray(1));
}

export function echoB(b: Uint8Array): Uint8Array {
  pw.put_bytes(b);
  return b.subarray(1);
}

export function sumU(b: Uint32Array): number {
  let t = 0;
  for (const x of b) t += x;
  return t;
}
'''}, "call send\ncall echoB list<u8>:[9,8,7,6] -> list<u8>\ncall echoB list<u8>:[1] -> list<u8>\ncall sumU list<u32>:[1,2,4294967295] -> f64\n",
 profile(["put_bytes","put_u32s","put_f32s","report"], {"send": {"params": []}, "echoB": {"params": [["b","list<u8>"]], "result": "list<u8>"}, "sumU": {"params": [["b","list<u32>"]], "result": "f64"}}))

# P3: game-code blockers (design §9.1)
row("p3-class-unions", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// GH #171: field handles of several classes behind one overloaded `get`,
// narrowed by a literal field and by instanceof, across calls.
import * as pw from "pw";

class Field { readonly kind = "f32"; constructor(readonly at: number) {} }
class Vec3Field { readonly kind = "vec3"; constructor(readonly at: number) {} }
class Shape { hp = 10; constructor(readonly id: number) {} area(): number { return 0; } }
class Ball extends Shape { r = 2; override area(): number { return 3 * this.r * this.r; } }
class Brick extends Shape { r = 5; override area(): number { return this.r * 2; } }
class Wall { readonly solid = true; constructor(readonly id: number) {} }
type Thing = Shape | Ball | Wall;

const store: number[] = [];
for (let i = 0; i < 16; i++) store.push(i * 1.5);
function get(f: Field): number;
function get(f: Vec3Field): number[];
function get(f: Field | Vec3Field): number | number[] {
  if (f.kind === "f32") return store[f.at]!;
  return [store[f.at]!, store[f.at + 1]!, store[f.at + 2]!];
}

const things: Thing[] = [];
export function add(kind: number): void {
  const id = things.length;
  const asShape: Shape = kind === 1 ? new Ball(id) : kind === 2 ? new Brick(id) : new Shape(id);
  things.push(kind === 3 ? new Wall(id) : asShape);
}
function describe(t: Thing): string {
  if (t instanceof Ball) return `ball ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Brick) return `brick ${t.id} r${t.r} a${t.area()} hp${t.hp}`;
  if (t instanceof Wall) return `wall ${t.id} ${t.solid}`;
  return `shape ${t.id} a${t.area()} hp${t.hp}`;
}
function isSame(a: Thing, b: Thing): boolean { return a === b; }
let last: Thing | null = null;
export function step(t: bigint): string {
  const i = Number(t) % things.length;
  const now = things[i]!;
  if (now instanceof Shape) now.hp -= 1;
  const was = last;
  last = now;
  return `${describe(now)}; same ${was !== null && isSame(was, now)}; was ${was === null ? "none" : describe(was)}`;
}
export function read(at: number): void {
  pw.log(`${get(new Field(at))} ${get(new Vec3Field(at)).join(",")}`);
}
'''}, "call add u32:0\ncall add u32:1\ncall add u32:2\ncall add u32:3\n"
     + "".join(f"call step u64:{i} -> string\n" for i in [0, 1, 1, 2, 3, 3, 0, 5])
     + "call read u32:2\ncall read u32:0\n",
 profile(["log","report"], {"add": {"params": [["kind","u32"]]}, "step": {"params": [["t","u64"]], "result": "string"}, "read": {"params": [["at","u32"]]}}))

row("p3-callbacks", {"pw.d.ts": dts(["log","note_f64","report"]), "main.ts": '''// GH #167: the host calls function values the program registered, through
// ids it handed out: closures, an arrow calling a method, replaced, removed,
// unknown, throwing inside, held in a Map instead of an array, registering and calling another while running, and a promise
// reaction that settles in the same call's drain.
import * as pw from "pw";

type Callback = (x: number) => number;
const slots: (Callback | null)[] = [];
function register(f: Callback): number {
  slots.push(f);
  return slots.length - 1;
}
class Counter {
  total = 0;
  bump(x: number): number { this.total += x; return this.total; }
}
const counter = new Counter();

export function setup(kind: number): number {
  switch (kind) {
    case 0: return register((x) => x * 2);
    case 1: {
      let calls = 0;
      return register((x) => { calls++; return calls * 100 + x; });
    }
    case 2: return register((x) => counter.bump(x));
    case 3: return register((x) => {
      try { throw new Error(`inner ${x}`); } catch (e) { pw.log((e as Error).message); }
      return -x;
    });
    case 4: return register((x) => call(0, call(1, x)));
    case 5: return register((x) => {
      void Promise.resolve(x).then((v) => pw.note_f64(v + 0.5));
      pw.note_f64(x);
      return x;
    });
    default: return register((x) => register((y) => x * 1000 + y));
  }
}
export function call(id: number, x: number): number {
  const f = slots[id];
  if (f === undefined || f === null) return -1;
  return f(x);
}
export function replace(id: number): void {
  const was = slots[id];
  slots[id] = (x) => (was ? was(x) : 0) + 1;
}
export function remove(id: number): void { slots[id] = null; }

const systems = new Map<number, () => void>();
let ticks = 0;
export function install(id: number): void {
  systems.set(id, () => { ticks += id; if (ticks > 20) systems.delete(id); pw.note_f64(ticks); });
}
export function runSystem(id: number): boolean {
  const f = systems.get(id);
  if (f) f();
  return f !== undefined;
}
export function runSystems(): number {
  for (const f of systems.values()) f();
  return systems.size;
}
export function sum(): number { return counter.total; }
'''}, "".join(f"call setup u32:{k} -> u32\n" for k in range(7))
     + "repeat 3 call u32:0 f64:4 -> f64\nrepeat 3 call u32:1 f64:4 -> f64\nrepeat 3 call u32:2 f64:1.5 -> f64\ncall sum -> f64\n"
     + "call call u32:3 f64:7 -> f64\ncall call u32:4 f64:1 -> f64\ncall call u32:5 f64:9 -> f64\n"
     + "call call u32:6 f64:3 -> f64\ncall call u32:7 f64:5 -> f64\n"
     + "call replace u32:0\ncall call u32:0 f64:4 -> f64\ncall replace u32:0\ncall call u32:0 f64:4 -> f64\n"
     + "call remove u32:1\ncall call u32:1 f64:4 -> f64\ncall call u32:4 f64:1 -> f64\ncall replace u32:1\ncall call u32:1 f64:4 -> f64\n"
     + "call call u32:99 f64:4 -> f64\n"
     + "call runSystem u32:1 -> bool\ncall install u32:1\ncall install u32:7\ncall runSystem u32:1 -> bool\ncall runSystem u32:7 -> bool\n"
     + "call runSystems -> u32\ncall runSystems -> u32\ncall runSystem u32:7 -> bool\ncall install u32:7\ncall runSystems -> u32\n",
 profile(["log","note_f64","report"], {"install": {"params": [["id","u32"]]}, "runSystem": {"params": [["id","u32"]], "result": "bool"}, "runSystems": {"params": [], "result": "u32"}, "setup": {"params": [["kind","u32"]], "result": "u32"}, "call": {"params": [["id","u32"],["x","f64"]], "result": "f64"}, "replace": {"params": [["id","u32"]]}, "remove": {"params": [["id","u32"]]}, "sum": {"params": [], "result": "f64"}}))

# ── P4: the execution budget (SEMANTICS.md S153, design §4.1, GH #172) ───
# A stop's text and the budget left are the module's: V8 and wasmtime must
# print the same; where the number depends on the code's shape the expected
# output has `?` (the harness masks it and compares the engines exactly).
B = lambda names, ex: profile(names + ["report"], ex, extra={"budget": True})
STOPPED = lambda name: f'report 4 "tsinter: {name}: the instance stopped at an earlier failure"\n{name} trapped\nerror "tsinter: {name}: the instance stopped at an earlier failure"\n'
def stop(ex, where=None):
    t = f"tsinter: {ex}: budget exhausted" + (f" in {where}" if where else "")
    return f'report 6 "{t}"\n{ex} trapped\nerror "{t}"\n'

row("p4-budget-spin", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: `while (true) {}` stops when the budget runs out, with
// code 6, and the instance is stopped for good (S140).
import * as pw from "pw";

export function ok(): void { pw.note_f64(1); }
export function spin(): void {
  while (true) {}
}
'''}, "call ok\nbudget 100000\nleft\ncall spin\ncall ok\nleft\n",
 B(["note_f64"], {"ok": {"params": []}, "spin": {"params": []}}),
 expect="note_f64 1\nleft 100000\n" + stop("spin", "spin") + STOPPED("ok") + "left 0\n")

row("p4-budget-point", {"pw.d.ts": dts(["tally","report"]), "main.ts": '''// SEMANTICS.md S153: the stop's point is the module's, not the engine's: the
// last value the loop reported is the same on V8 and wasmtime.
import * as pw from "pw";

export function count(): void {
  let i = 0;
  let j = 0;
  while (true) {
    i++;
    if (++j === 3) {
      j = 0;
      pw.tally(i);
    }
  }
}
'''}, "budget 250000\ncall count\ndump\n",
 B(["tally"], {"count": {"params": []}}),
 expect=stop("count", "count") + "entities 0\ncomponents \ntally ?\n")

row("p4-budget-catch", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: a budget stop is a trap, not an exception: a catch-all
// loop around the spinning call still stops (its catch runs only for the
// script's own throws).
import * as pw from "pw";

function boom(): void { throw new Error("boom"); }
function spin(): void {
  while (true) {}
}

export function run(): void {
  let k = 0;
  while (true) {
    try {
      if (k++ < 3) boom();
      else spin();
    } catch {
      pw.note_f64(k);
    } finally {
      pw.note_f64(-k);
    }
  }
}
'''}, "budget 100000\ncall run\n",
 B(["note_f64"], {"run": {"params": []}}),
 expect="".join(f"note_f64 {k}\nnote_f64 -{k}\n" for k in (1, 2, 3)) + stop("run", "spin"))

row("p4-budget-calls", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: the budget is the host's to set; an export call does
// not reset it. work(10000) costs a little over 10000 units (one per
// iteration), so 25000 is
// two calls' worth: set once, the third call stops; set again before each
// call, every call finishes. A negative budget is unlimited.
import * as pw from "pw";

let total = 0;
export function work(n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += i;
  total += s;
  return s;
}
export function sum(): number { return total; }
'''}, "budget 25000\nleft\ncall work f64:10000 -> f64\nbudget 25000\ncall work f64:10000 -> f64\nbudget -1\nleft\ncall work f64:1000000 -> f64\nbudget 25000\ncall work f64:10000 -> f64\ncall work f64:10000 -> f64\ncall sum -> f64\nleft\ncall work f64:10000 -> f64\nleft\ncall sum -> f64\n",
 B(["note_f64"], {"work": {"params": [["n","f64"]], "result": "f64"}, "sum": {"params": [], "result": "f64"}}),
 expect="left 25000\nwork -> 49995000\nwork -> 49995000\nleft 9223372036854775807\nwork -> 499999500000\nwork -> 49995000\nwork -> 49995000\nsum -> 500199480000\nleft ?\n" + stop("work", "work") + "left 0\n" + STOPPED("sum"))

row("p4-budget-sort", {"pw.d.ts": dts(["tally","report"]), "main.ts": '''// SEMANTICS.md S153: the runtime's own loops are charged in proportion to
// their work: a sort stops inside the sort, at the same comparison on V8 and
// wasmtime.
import * as pw from "pw";

const xs: number[] = [];
export function build(n: number): void {
  for (let i = 0; i < n; i++) xs.push((i * 7919) % 100003);
}
export function sortIt(): void {
  let compared = 0;
  xs.sort((a, b) => {
    compared++;
    pw.tally(compared);
    return a - b;
  });
  pw.tally(-1);
}
'''}, "call build f64:100000\nbudget 500000\ncall sortIt\ndump\n",
 B(["tally"], {"build": {"params": [["n","f64"]]}, "sortIt": {"params": []}}),
 expect=stop("sortIt") + "entities 0\ncomponents \ntally ?\n")

row("p4-budget-json", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: JSON.parse of a big text is charged as it goes: with a
// small budget it stops inside the parse.
import * as pw from "pw";

let text = "";
export function build(n: number): void {
  const rows: { id: number; name: string; tags: string[] }[] = [];
  for (let i = 0; i < n; i++) rows.push({ id: i, name: "row " + i, tags: ["a", "b" + (i % 10)] });
  text = JSON.stringify(rows);
  pw.note_f64(text.length);
}
export function parse(): void {
  const v = JSON.parse(text) as unknown[];
  pw.note_f64(v.length);
}
'''}, "call build f64:20000\ncall parse\nbudget 20000\ncall parse\n",
 B(["note_f64"], {"build": {"params": [["n","f64"]]}, "parse": {"params": []}}),
 expect="note_f64 977781\nnote_f64 20000\n" + stop("parse"))

row("p4-budget-regex", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: catastrophic backtracking stops: the regex engine's
// steps are charged.
import * as pw from "pw";

export function test(n: number): void {
  pw.note_f64(/^(a+)+$/.test("a".repeat(n) + "b") ? 1 : 0);
}
'''}, "call test f64:8\nbudget 1000000\ncall test f64:40\n",
 B(["note_f64"], {"test": {"params": [["n","f64"]]}}),
 expect="note_f64 0\n" + stop("test"))

row("p4-budget-ample", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// SEMANTICS.md S153: with budget to spare the module prints exactly what
// Node prints, and what the module built without the budget prints (the
// harness builds both): closures, methods, getters, generators, async
// bodies, sorts, JSON, regexes and maps all run as they do in Node.
import * as pw from "pw";

class Acc {
  readonly items: number[] = [];
  add(x: number): this { this.items.push(x); return this; }
  get total(): number { return this.items.reduce((a, b) => a + b, 0); }
}

function* pairsOf(xs: readonly number[]): Generator<[number, number]> {
  for (let i = 0; i + 1 < xs.length; i += 2) yield [xs[i]!, xs[i + 1]!];
}

function* naturals(): Generator<number> {
  let i = 0;
  while (true) yield i++;
}

async function later(x: number): Promise<number> {
  await null;
  return x * 2;
}

export function run(n: number): void {
  const acc = new Acc();
  for (const x of naturals()) {
    if (x >= n) break;
    acc.add((x * 37) % 101);
  }
  pw.log(`total ${acc.total}`);
  let pairs = 0;
  for (const p of pairsOf(acc.items)) pairs += p[0] * p[1];
  pw.log(`pairs ${pairs}`);
  const diffs: number[] = [];
  for (const p of pairsOf(acc.items)) diffs.push(p[0] - p[1]);
  const sorted = diffs.sort((a, b) => b - a);
  pw.log(`sorted ${sorted.slice(0, 5).join(",")}`);
  const m = new Map<string, number>();
  for (let i = 0; i < n; i++) m.set("k" + (i % 50), (m.get("k" + (i % 50)) ?? 0) + i);
  pw.log(`map ${m.size} ${m.get("k7")}`);
  const json = JSON.stringify({ sorted: sorted.slice(0, 20), size: m.size });
  pw.log(`json ${json.length} ${(JSON.parse(json) as { size: number }).size}`);
  pw.log(`regex ${"a1b22c333".replace(/\\d+/g, (d) => `[${d.length}]`)}`);
  void later(n).then((v) => pw.log(`later ${v}`));
}
'''}, "budget 1000000000\ncall run f64:500\nleft\ncall run f64:2000\nbudget -1\ncall run f64:10\nleft\n",
 B(["log"], {"run": {"params": [["n","f64"]]}}))

# The sample game with a profile, under a budget with plenty to spare:
# Node's output, and the harness's unbudgeted build's. Copied from game-coin
# (hand-written) so the two cannot drift.
GAME = os.path.join(root, "game-coin")
GAME_PROFILE = json.load(open(os.path.join(GAME, "profile.json")))
GAME_PROFILE["budget"] = True
row("p4-budget-coin", {f: open(os.path.join(GAME, f)).read() for f in sorted(os.listdir(GAME)) if f.endswith(".ts")},
 "budget 100000000000\n" + "".join(l + "\n" for l in open(os.path.join(GAME, "drive.txt")).read().splitlines() if not l.startswith("#")) + "left\n",
 GAME_PROFILE, comment="game-coin with the budget on (SEMANTICS.md S153)")
