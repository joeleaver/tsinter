# The helpers every rows_p*.py section shares: the host functions a row can
# import, and writing a row's directory. The root is the generator's one
# argument (gen-rows.py's header says how it runs).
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

