#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -eq 0 ]]; then
  set -- plugins/*/
fi
for plugin in "$@"; do
  (
    cd "$plugin"
    printf '\n%s\n' "== ${plugin%/} =="
    bun install --frozen-lockfile
    bun test
    bun run typecheck
  )
done
