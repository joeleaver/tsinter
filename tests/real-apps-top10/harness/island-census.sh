#!/bin/bash
# island-census.sh [project...] : island-census.mjs over each project's workload entry (workloads.json cwd/entry,
# drivers placed the way lane.py places them), one node process per project, output to
# $RES/island/<project>.json (+ .log). rea and openclaw run last (the slowest; SURVEY_ISLAND_TIMEOUT seconds per project, default 2400): if its analysis outgrows the unit's memory cap, the
# OOM kill ends the unit after the others are written. On nico-top only:
#   SURVEY_HEAP_MB=10000 nico.sh <worktree> -- bash tests/real-apps-top10/harness/island-census.sh
H=$(cd "$(dirname "$0")" && pwd)
RES=${SURVEY_TOP10_RES:-$HOME/.cache/tsinter-dl/top10/res}
O=$RES/island; mkdir -p "$O"
ps=("$@"); [ ${#ps[@]} -eq 0 ] && ps=(deepseek opencode vue n8n shadcn pi paperclip opendesign rea openclaw)
for p in "${ps[@]}"; do
  read -r cwd entry < <(python3 -I - "$H" "$p" <<'PY'
import json, os, shutil, sys
h, p = sys.argv[1], sys.argv[2]
w = json.load(open(os.path.join(h, "workloads.json")))[p]
src = os.path.expanduser("~/.cache/tsinter-dl/top10/src/" + p)
def place(e):  # lane.py's placement: an @drivers/ file is copied into the project's driverDir
    if not e.startswith("@drivers/"):
        return os.path.join(src, e)
    ddir = os.path.join(src, w.get("driverDir", ".top10"))
    os.makedirs(ddir, exist_ok=True)
    s = os.path.join(h, "..", "drivers", e[len("@drivers/"):])
    d = os.path.join(ddir, os.path.basename(s.rstrip("/")))
    if os.path.isdir(s):
        shutil.rmtree(d, ignore_errors=True)
        shutil.copytree(s, d)
    else:
        shutil.copyfile(s, d)
    return d
for extra in w.get("driverFiles", []):
    place(extra)
print(os.path.join(src, w["cwd"]), place(w["entry"]))
PY
)
  echo "== $p ($(date +%T)) $entry"
  ( cd "$cwd" && NO_COLOR=1 timeout ${SURVEY_ISLAND_TIMEOUT:-2400} node ${SURVEY_HEAP_MB:+--max-old-space-size=$SURVEY_HEAP_MB} "$H/island-census.mjs" "$p" "$entry" \
      > "$O/$p.json" 2> "$O/$p.log" )
  rc=$?
  echo "   exit $rc, $(wc -c < "$O/$p.json") bytes; $(tail -c 300 "$O/$p.log" | tr '\n' ' ')"
  python3 -I -c '
import json,sys,collections
try: d=json.load(open(sys.argv[1]))
except Exception as e: print("   (no json)", e); sys.exit()
c=collections.Counter(s["code"] for s in d["sites"]); r=collections.Counter(x["pattern"] for x in d["runtime"])
print("   gate", d["gate"], d["preflightCodes"], "sites", dict(c), "runtime", dict(r), "fallback", [s["package"] for s in d["npmStatic"] if s["status"]=="fallback"])
' "$O/$p.json"
done
