#!/usr/bin/env bash
# old-compiler-changed.sh <base>: does HEAD's tree differ from <base> in anything the old compiler's
# tests cover? Prints the files and writes old=true|false to $GITHUB_OUTPUT. Any git error fails the
# job, and with it the tier's summary check.
#
# The new compiler gets its own folders and its own checks. Its files never belong in this list.
set -euo pipefail
base=$1
files=$(git diff --name-only --no-renames "$base" HEAD -- \
  packages/cli packages/compiler packages/runtime tests scripts tools .github/actions \
  package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json vitest.config.ts \
  eslint.config.mjs .node-version ':(exclude,glob)**/*.md')
if [ -n "$files" ]; then
  echo "The old compiler changed, so its tests run:"
  printf '%s\n' "$files"
  echo "old=true" >> "$GITHUB_OUTPUT"
else
  echo "The old compiler did not change, so its tests don't run."
  echo "old=false" >> "$GITHUB_OUTPUT"
fi
