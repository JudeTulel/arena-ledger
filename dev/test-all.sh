#!/usr/bin/env bash
# One command to check everything: unit tests, lint, then the live suites.
#
#   dev/test-all.sh            unit tests + arena + private-room rewards (~2 min)
#   dev/test-all.sh --full     also the Quick Play boost suite (~7 min more)
#   dev/test-all.sh --restart  stop the node first, so state is clean
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

full=no
restart=no
for arg in "$@"; do
  case "$arg" in
    --full|--slow) full=yes ;;
    --restart)     restart=yes ;;
    *) die "unknown argument: $arg" ;;
  esac
done

[ "$restart" = yes ] && "$GNO_DEV_DIR/down.sh"

node_up || "$GNO_DEV_DIR/up.sh" >/dev/null

export PATH="$HOME/.gno/bin:$PATH"
rc=0

echo "=== gno test: arena quirks (pure functions) ==="
(cd "$WORKSPACE/arena" && gno test .) || rc=1
echo
echo "=== gno test: arena_rewards ==="
(cd "$REPO_DIR/contracts/rewards" && gno test .) || rc=1
echo
echo "=== gno lint: workspace ==="
while IFS= read -r dir; do
  printf '  %-40s ' "${dir#"$WORKSPACE"/}"
  if (cd "$dir" && gno lint . >/dev/null 2>&1); then echo ok; else echo FAIL; rc=1; fi
done < <(find "$WORKSPACE" "$REPO_DIR/contracts" -name gnomod.toml -printf '%h\n')
echo
echo "=== live: arena ==="
"$GNO_DEV_DIR/smoke-arena.sh" || rc=1
echo
echo "=== live: arena_rewards private rooms (waits ~80s for the vote window) ==="
"$GNO_DEV_DIR/smoke-rewards.sh" || rc=1

if [ "$full" = yes ]; then
  echo
  echo "=== live: Quick Play + automatic boost (three rounds, ~5 min) ==="
  "$GNO_DEV_DIR/smoke-public.sh" || rc=1
else
  echo
  echo "skipped: dev/smoke-public.sh (Quick Play boost, ~5 min) — pass --full to run it"
fi

echo
[ "$rc" = 0 ] && echo "ALL SUITES PASSED" || echo "SOME SUITES FAILED"
exit "$rc"
