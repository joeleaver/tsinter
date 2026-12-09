"""island-classify.py <dir-with-project-jsons> [--runtime] : classify island-census.mjs output.

Every dynamic-only site (SC2010-SC2013, SC2030) gets exactly one class:
  (a) static gap  -- JS that exists ahead of time but does not compile statically yet; the feature is named
  (b) runtime code -- source text that only exists at run time (new Function, eval, node:vm, sandbox engines)
  (c) unclear
Prints the per-project table, the static-gap features ranked by sites and projects, and (with --runtime) every
runtime-code scan hit. Reads only tsinter's own output; the laptop runs it (python3 -I)."""
import collections, json, os, re, sys

D = sys.argv[1]
SHOW_RUNTIME = "--runtime" in sys.argv
ORDER = ["rea", "openclaw", "deepseek", "opencode", "vue", "n8n", "shadcn", "pi", "paperclip", "opendesign"]

# Packages whose purpose is evaluating source text at run time: their island sites are (b), not (a).
RUNTIME_PACKAGES = {"isolated-vm", "quickjs-emscripten", "quickjs-emscripten-core", "quickjs-wasi", "vm2", "ses"}


def npm_reason(detail):
    """An --npm-static fallback reason -> the static-gap feature that would let the package compile."""
    d = detail or ""
    if "no runtime JS entry resolves" in d:
        return "@types pairing (types-only package attributed instead of its runtime package)"
    if "looks minified" in d:
        return "minified-package policy"
    if "no own .d.ts" in d:
        return "JS package without its own .d.ts (needs @types pairing or inference)"
    if "SC1012" in d:
        return "npm default import/export (SC1012)"
    if "SC1013" in d:
        return "npm namespace import (SC1013)"
    m = re.search(r"SC1010: the '([^']+)' module", d)
    if m:
        return "transitive dependency not compiled (%s)" % ("tslib" if m.group(1) == "tslib" else "other package")
    if "inferred export surface breaks" in d:
        return "inferred export surface of a bundled package"
    if "does not typecheck against its inferred surface" in d:
        return "program does not typecheck against inferred package surface"
    if "dynamic import" in d or "import()" in d:
        return "dynamic import()"
    return "npm fallback: " + d[:80]


def classify(site, fallback):
    msg = site["message"]
    code = site["code"]
    m = re.search(r"(?:importing|values from the) '([^']+)'", msg)
    if code == "SC2013" and m:
        pkg = m.group(1)
        rt = pkg[7:] if pkg.startswith("@types/") else pkg
        if rt in RUNTIME_PACKAGES or pkg in RUNTIME_PACKAGES:
            return "b", "sandbox engine package (%s)" % rt
        if "is declared by the" in msg:
            return "a", "declared-only npm member (S133)"
        return "a", npm_reason(fallback.get(pkg))
    if code == "SC2013":
        return "a", "npm declared-only member (S133)" if "declared by" in msg else "npm: " + msg[:60]
    if code == "SC2030":
        return "a", "npm embed failure (SC2030)"
    if code == "SC2012":
        if "'import()'" in msg:
            return "a", "dynamic import()"
        if ".toString()' on numbers" in msg:
            return "a", "Number.prototype.toString on dynamic values"
        return "a", "stdlib on dynamic values: " + re.sub(r" runs in .*| \(instantiating.*", "", msg)[:60]
    if code == "SC2011":
        t = re.match(r"values of type '(.*)' have no static representation", msg)
        if t:
            ty = t.group(1)
            if "QuickJS" in ty or "Isolate" in ty:
                return "b", "sandbox engine handle type"
            if "WeakMap" in ty or "WeakSet" in ty:
                return "a", "type shape: WeakMap/WeakSet values"
            if re.search(r"\bis [A-Z]\w*", ty) and "=>" in ty:
                return "a", "type shape: type-predicate function values"
            if "=>" in ty or ty.endswith("Hook") or ty.endswith("Hooks"):
                return "a", "type shape: function values of an unrepresented signature"
            if ty.startswith("Record<") or ty.startswith("Partial<Record") or ty.startswith("{ ["):
                return "a", "type shape: index-signature / mapped records"
            if " | " in ty:
                return "a", "type shape: unions of interfaces/records"
            if ty.startswith("Promise<"):
                return "a", "type shape: promise of a package type"
            return "a", "type shape: interface/record values"
        op = re.match(r"the '([^']+)' operator on 'any'", msg)
        if op:
            return "a", "operators on dynamic values (%s)" % ("bitwise/shift" if op.group(1) in ("<<", ">>", ">>>", "&", "|", "^", "~") else op.group(1))
        return "a", "dynamic values: " + re.sub(r"[:(].*", "", msg)[:60]
    if code == "SC2010":
        return "a", "engine-only construct: " + re.sub(r" requires the embedded.*", "", msg)[:60]
    return "c", msg[:70]


projects = {}
for p in ORDER:
    f = os.path.join(D, p + ".json")
    try:
        projects[p] = json.load(open(f))
    except Exception as e:  # missing or truncated (e.g. an OOM-killed analysis)
        projects[p] = {"error": str(e)}

feat_sites = collections.Counter()
feat_projects = collections.defaultdict(set)
rows = []
for p, d in projects.items():
    if "error" in d:
        rows.append((p, "n/a", "", "", "", "", d["error"][:60]))
        continue
    fallback = {s["package"]: s.get("detail") for s in d["npmStatic"] if s["status"] == "fallback"}
    cls = collections.Counter()
    for s in d["sites"]:
        c, feat = classify(s, fallback)
        cls[c] += 1
        if c == "a":
            feat_sites[feat] += 1
            feat_projects[feat].add(p)
    rt = [x for x in d["runtime"]]
    rows.append((p, str(len(d["sites"])), str(cls["a"]), str(cls["b"]), str(cls["c"]),
                 str(len([s for s in d["npmStatic"] if s["status"] == "fallback"])),
                 "gate" if d.get("gate") else ""))

print("| project | dyn-only sites | (a) static gap | (b) runtime code | (c) unclear | island-fallback packages | note |")
print("|---|---|---|---|---|---|---|")
for r in rows:
    print("| " + " | ".join(r) + " |")
print()
print("| static-gap feature | sites | projects |")
print("|---|---|---|")
for feat, n in sorted(feat_sites.items(), key=lambda kv: (-len(feat_projects[kv[0]]), -kv[1])):
    print("| %s | %d | %d (%s) |" % (feat, n, len(feat_projects[feat]), ", ".join(sorted(feat_projects[feat]))))

if SHOW_RUNTIME:
    print()
    for p, d in projects.items():
        if "error" in d:
            continue
        print("=== %s  (program files scanned: %d; island packages: %s)" % (
            p, d["programFiles"], {k: v.get("files") for k, v in d["island"].items()}))
        for x in d["runtime"]:
            print("  %-22s %-28s %s:%d  %s" % (x["pattern"], x["origin"][:28], x["file"].split("/src/" + p + "/")[-1], x["line"], x["src"][:150]))

# --strip <outdir>: a committable copy of each project's census, without source lines (no third-party text
# beyond file paths, package names and tsinter's own diagnostic messages)
if "--strip" in sys.argv:
    out = sys.argv[sys.argv.index("--strip") + 1]
    os.makedirs(out, exist_ok=True)
    for p, d in projects.items():
        if "error" in d:
            continue
        root = "/src/" + p + "/"
        rel = lambda f: f.split(root)[-1] if f else f
        fallback = {s["package"]: s.get("detail") for s in d["npmStatic"] if s["status"] == "fallback"}
        s2 = []
        for s in d["sites"]:
            c, feat = classify(s, fallback)
            s2.append({"kind": s["kind"], "code": s["code"], "class": c, "feature": feat, "message": s["message"],
                       "file": rel(s["file"]), "line": s["line"]})
        r2 = [{"pattern": x["pattern"], "origin": x["origin"], "file": rel(x["file"]), "line": x["line"]} for x in d["runtime"]]
        json.dump({"project": p, "gate": d.get("gate"), "preflightCodes": d.get("preflightCodes"), "stats": d.get("stats"),
                   "programFiles": d.get("programFiles"), "npmStatic": d["npmStatic"],
                   "island": {k: {"runtimePackage": v.get("runtimePackage"), "files": v.get("files"), "runtimeHits": v.get("runtimeHits")}
                              for k, v in d["island"].items()},
                   "sites": s2, "runtime": r2}, open(os.path.join(out, p + ".json"), "w"), indent=1)
