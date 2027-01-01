#!/usr/bin/env bash
# Reproduce tsinter's test toolchain in a fresh cloud session (Ubuntu 24.04,
# x86_64, Claude Code on the web). Run from the repo root:
#
#   bash scripts/cloud-setup.sh            # Node + pnpm deps + build + clang 21
#   source "${TSINTER_TOOLS:-/opt/tsinter-tools}/env.sh"   # then, in every shell
#
# What it installs, and why each source (see docs/cloud-env-probe.md at commit 9c730055d):
#   - Node v24.18.1 (the oracle) from the nodejs.org tarball, checked against
#     SHASUMS256.txt. The image's own node (v22) and /opt/node24 (v24.22.1) are
#     the wrong versions, so PATH must put this one first.
#   - pnpm 10 through corepack, then `pnpm install --frozen-lockfile` + build.
#   - clang 21.1.8 from the official LLVM GitHub release tarball. apt.llvm.org
#     is blocked by the session's egress proxy (403) and Ubuntu noble only ships
#     clang <= 20. The tarball's SHA256 is pinned below and also checked against
#     the digest in the release's sigstore attestation (.jsonl). The signature
#     itself is not verified (no cosign in the image).
#   - Optionally (SURVEY=1) @types/node + undici-types into the survey cache,
#     which tests/real-apps-round3/survey/plan.mjs expects at
#     $SURVEY_CACHE/node-types/node_modules. Tarballs only, no install scripts.
#
# Idempotent: finished steps are skipped. Needs ~2 GB download and ~3 GB disk
# for LLVM. SKIP_CLANG=1 skips clang (the wasm lane and census do not need it).
set -euo pipefail

NODE_VERSION=v24.18.1
LLVM_VERSION=21.1.8
LLVM_SHA256=b3b7f2801d15d50736acea3c73982994d025b01c2f035b91ae3b49d1b575732b
TOOLS=${TSINTER_TOOLS:-/opt/tsinter-tools}
DL=${TSINTER_DL:-$TOOLS/downloads}
REPO=$(cd "$(dirname "$0")/.." && pwd)

mkdir -p "$TOOLS" "$DL"
log() { printf '\n== %s\n' "$*"; }

# --- Node -------------------------------------------------------------------
NODE_DIR=$TOOLS/node-$NODE_VERSION-linux-x64
if [ ! -x "$NODE_DIR/bin/node" ]; then
  log "Node $NODE_VERSION"
  tarball=node-$NODE_VERSION-linux-x64.tar.xz
  curl -fsSL -o "$DL/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  curl -fsSL -o "$DL/$tarball" "https://nodejs.org/dist/$NODE_VERSION/$tarball"
  (cd "$DL" && grep " $tarball\$" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$DL/$tarball" -C "$TOOLS"
fi
export PATH=$NODE_DIR/bin:$PATH
hash -r
[ "$(node -v)" = "$NODE_VERSION" ] || { echo "node on PATH is $(node -v), want $NODE_VERSION" >&2; exit 1; }
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# package.json scripts call bare `pnpm` (`build` runs `pnpm -r`), so put a
# shim on PATH that pins pnpm 10 through corepack. Without it a clean PATH has
# no pnpm, and the image's /opt/node22/bin/pnpm is whatever version it ships.
mkdir -p "$TOOLS/bin"
cat >"$TOOLS/bin/pnpm" <<'EOF'
#!/usr/bin/env bash
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
exec corepack pnpm@10 "$@"
EOF
chmod +x "$TOOLS/bin/pnpm"
export PATH=$TOOLS/bin:$PATH
hash -r

# --- clang 21 ---------------------------------------------------------------
LLVM_DIR=$TOOLS/llvm-$LLVM_VERSION
if [ "${SKIP_CLANG:-0}" != 1 ] && [ ! -x "$LLVM_DIR/bin/clang" ]; then
  log "clang $LLVM_VERSION"
  f=LLVM-$LLVM_VERSION-Linux-X64.tar.xz
  base=https://github.com/llvm/llvm-project/releases/download/llvmorg-$LLVM_VERSION
  if ! echo "$LLVM_SHA256  $DL/$f" | sha256sum -c --status - 2>/dev/null; then
    curl -fsSL -o "$DL/$f" "$base/$f"
  fi
  echo "$LLVM_SHA256  $DL/$f" | sha256sum -c -
  curl -fsSL -o "$DL/$f.jsonl" "$base/$f.jsonl"
  attested=$(node -e '
    const b = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const p = JSON.parse(Buffer.from(b.dsseEnvelope.payload, "base64").toString());
    process.stdout.write(p.subject.find((s) => s.name === process.argv[2]).digest.sha256);
  ' "$DL/$f.jsonl" "$f")
  [ "$attested" = "$LLVM_SHA256" ] || { echo "attestation digest $attested != pinned $LLVM_SHA256" >&2; exit 1; }
  mkdir -p "$LLVM_DIR.tmp"
  # Only what the wasm-native lane uses: the clang driver, lld, llvm-ar,
  # the symbolizer (sanitizer reports) and the clang resource dir.
  tar -xJf "$DL/$f" -C "$LLVM_DIR.tmp" --strip-components=1 --wildcards \
    '*/bin/clang*' '*/bin/lld' '*/bin/ld.lld' '*/bin/llvm-ar' '*/bin/llvm-symbolizer' '*/lib/clang/*'
  mv "$LLVM_DIR.tmp" "$LLVM_DIR"
  [ "${KEEP_DOWNLOADS:-0}" = 1 ] || rm -f "$DL/$f"
fi
if [ -x "$LLVM_DIR/bin/clang" ]; then
  export PATH=$LLVM_DIR/bin:$PATH
  hash -r
fi

# --- wasmtime 47 (CLI + C API) ------------------------------------------------
# The library-mode harness (tests/harness/wasm-library.test.ts) runs every row
# on wasmtime too: the CLI for probes, the C API for its host
# (tests/harness/libmode/host.c). Official release tarballs, SHA256 pinned
# (the release API's asset digests, checked 2026-11-12). SKIP_WASMTIME=1 skips;
# the harness then skips its wasmtime column by name.
WASMTIME_VERSION=v47.0.0
WASMTIME_CLI_SHA256=abe28fca78aac37db4487760850222042bb753d1eb80830cb032fb1007cc25cf
WASMTIME_CAPI_SHA256=1c5786b650d983420b93d21330cb47db4f6ac048040c8d43d6921671660f6c2a
WASMTIME_DIR=$TOOLS/wasmtime-$WASMTIME_VERSION
if [ "${SKIP_WASMTIME:-0}" != 1 ] && [ ! -f "$WASMTIME_DIR/lib/libwasmtime.a" ]; then
  log "wasmtime $WASMTIME_VERSION"
  base=https://github.com/bytecodealliance/wasmtime/releases/download/$WASMTIME_VERSION
  mkdir -p "$WASMTIME_DIR.tmp/bin"
  for pair in "x86_64-linux:$WASMTIME_CLI_SHA256" "x86_64-linux-c-api:$WASMTIME_CAPI_SHA256"; do
    f=wasmtime-$WASMTIME_VERSION-${pair%%:*}.tar.xz
    curl -fsSL -o "$DL/$f" "$base/$f"
    echo "${pair#*:}  $DL/$f" | sha256sum -c -
  done
  tar -xJf "$DL/wasmtime-$WASMTIME_VERSION-x86_64-linux.tar.xz" -C "$WASMTIME_DIR.tmp/bin" --strip-components=1 --wildcards '*/wasmtime'
  tar -xJf "$DL/wasmtime-$WASMTIME_VERSION-x86_64-linux-c-api.tar.xz" -C "$WASMTIME_DIR.tmp" --strip-components=1 --wildcards '*/include/*' '*/lib/*'
  rm -rf "$WASMTIME_DIR" && mv "$WASMTIME_DIR.tmp" "$WASMTIME_DIR"
  [ "${KEEP_DOWNLOADS:-0}" = 1 ] || rm -f "$DL"/wasmtime-$WASMTIME_VERSION-*.tar.xz
fi
if [ -x "$WASMTIME_DIR/bin/wasmtime" ]; then
  export PATH=$WASMTIME_DIR/bin:$PATH
  hash -r
fi

# --- /usr/bin/time ------------------------------------------------------------
# wasmnative-host-rows' TLS back-pressure row measures max RSS with it; the
# image does not ship it (archive.ubuntu.com is reachable).
if [ ! -x /usr/bin/time ]; then
  log "apt: time"
  apt-get install -y -q time >/dev/null 2>&1 || { apt-get update -q >/dev/null && apt-get install -y -q time >/dev/null; }
fi

# --- env file ---------------------------------------------------------------
cat >"$TOOLS/env.sh" <<EOF
# Generated by scripts/cloud-setup.sh
export PATH=$TOOLS/bin:$( [ -x "$LLVM_DIR/bin/clang" ] && printf '%s:' "$LLVM_DIR/bin" )$( [ -x "$WASMTIME_DIR/bin/wasmtime" ] && printf '%s:' "$WASMTIME_DIR/bin" )$NODE_DIR/bin:\$PATH
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export SURVEY_MEMMAX=0   # no systemd user bus in the container: survey workers run uncapped
hash -r
# Run a test command in a bare environment. The session exports
# NODE_OPTIONS=--use-openssl-ca, proxy variables and a NO_PROXY that lists
# localhost; all of them reach the Node oracle and the compiled programs (the
# NO_PROXY one fails the proxy-optin host row). The tests need no network.
#   cleanenv corepack pnpm@10 exec vitest run tests/harness/wasm-differential.test.ts
cleanenv() {
  env -i HOME="\$HOME" PATH="\$PATH" TERM="\${TERM:-dumb}" COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \\
    \$(env | grep -E '^(SCRIPTC_|SURVEY_)' | tr '\n' ' ') "\$@"
}
EOF

# --- workspace --------------------------------------------------------------
log "pnpm install + build"
cd "$REPO"
pnpm install --frozen-lockfile
pnpm build

# --- survey prerequisite (optional) ------------------------------------------
if [ "${SURVEY:-0}" = 1 ]; then
  log "survey: @types/node into \$SURVEY_CACHE/node-types"
  node --input-type=module -e '
    import { join } from "node:path";
    const lib = await import(process.argv[1]);
    const tree = join(lib.ROOT, "node-types");
    lib.mkdirSync(tree, { recursive: true });
    const { manifest } = await lib.installClosure(tree, [{ name: "@types/node", range: "24.13.3" }]);
    console.log(manifest.map((m) => `${m.name}@${m.version}`).join(" "));
  ' "$REPO/tests/real-apps-round3/survey/lib.mjs"
fi

log "versions"
node -v
pnpm --version
command -v clang >/dev/null && clang --version | head -1
echo "now: source $TOOLS/env.sh"
