#!/bin/bash
# paperclip e2e on nico (run from repo root of a clean pinned worktree): build + 5 cases on wasm (+wn if wasm builds)
LANES="wasm wn" bash tests/real-apps-top10/harness/run-all.sh paperclip; echo "RUNALL-RC $?"
R=~/.cache/tsinter-dl/top10/res/paperclip
echo "== HIST"; python3 -I tests/real-apps-top10/harness/build-hist.py $R/wasm/build.log 2>&1 | head -150
for p in "S125" "binding form with no lowering" "Promise<" "drizzle|PgColumn|dynamically-executed"; do
  f=$R/wasm/$(echo "$p" | tr -c 'a-zA-Z0-9' _ | cut -c1-20).tsv
  python3 -I tests/real-apps-top10/harness/build-sites.py $R/wasm/build.log "$p" > "$f" 2>/dev/null; echo "SITES $p: $(wc -l < "$f") -> $f"
done
echo "== CMP"; cat $R/cmp.txt 2>/dev/null | head -80
echo "== build.exit wasm: $(cat $R/wasm/build.exit 2>/dev/null)  wn: $(cat $R/wn/build.exit 2>/dev/null)"
